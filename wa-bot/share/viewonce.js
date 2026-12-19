// ============================================================
//  viewonce.js — Buka foto/video sekali-lihat (fitur .vv) buat bot Baileys
// ============================================================
//
//  Cara kerja: WA ngebuang data download (url/mediaKey) dari salinan media di
//  reply, jadi view-once gak bisa didownload dari pesan yang di-reply. Makanya
//  tiap view-once yang MASUK disimpan dulu (cuma referensinya, di memori, maks
//  50 / 1 jam). Pas ada yang reply + .vv, medianya didownload dari simpanan itu.
//
//  Catatan jujur: sejak update WhatsApp, isi view-once SERING gak dikirim lagi
//  ke perangkat tertaut (termasuk bot). Kalau bot gak pernah nerima isinya,
//  .vv gak bisa buka — itu batasan WA, bukan bug.
//
//  Pakai (di handler messages.upsert):
//    const { rememberViewOnce, openViewOnce } = require('./viewonce');
//    sock.ev.on('messages.upsert', async ({ messages }) => {
//        for (const msg of messages) {
//            rememberViewOnce(msg);                       // WAJIB, paling atas, sebelum filter apa pun
//            const text = msg.message?.conversation || msg.message?.extendedTextMessage?.text || '';
//            if (text.trim().toLowerCase() === '.vv') {
//                const r = await openViewOnce(sock, msg);
//                if (!r.ok) await sock.sendMessage(msg.key.remoteJid, { text: r.reason }, { quoted: msg });
//            }
//        }
//    });
//
//  Tips: kalau socket kamu pakai browser selain Android, coba
//    makeWASocket({ ..., browser: Browsers.android('13') })
//  — di bot asal fitur ini, itu dipakai biar view-once lebih sering ikut kekirim.
// ============================================================

let B;
try { B = require('baileys'); } catch { B = require('@whiskeysockets/baileys'); }
const { downloadMediaMessage, downloadContentFromMessage } = B;

const MAX = 50;
const TTL_MS = 60 * 60 * 1000;
const cache = new Map(); // id pesan asli → { msg, type, ts }

const unwrapViewOnce = (m) =>
    m?.viewOnceMessage?.message || m?.viewOnceMessageV2?.message || m?.viewOnceMessageV2Extension?.message || null;

/** Panggil buat SETIAP pesan masuk. Nyimpen view-once biar bisa dibuka .vv nanti. */
function rememberViewOnce(msg) {
    const inner = unwrapViewOnce(msg?.message);
    const mc = inner || msg?.message;
    const media = mc?.imageMessage || mc?.videoMessage;
    if (!media || !(inner || media.viewOnce) || !msg.key?.id) return;
    const now = Date.now();
    for (const [k, v] of cache) if (now - v.ts > TTL_MS) cache.delete(k);
    while (cache.size >= MAX) cache.delete(cache.keys().next().value);
    cache.set(msg.key.id, { msg: { key: msg.key, message: mc }, type: mc.imageMessage ? 'image' : 'video', ts: now });
}

async function downloadBuffer(msg, mediaMsg, mediaType) {
    try {
        const buf = await downloadMediaMessage(msg, 'buffer', {});
        if (buf?.length) return buf;
        throw new Error('empty buffer');
    } catch {
        const stream = await downloadContentFromMessage(mediaMsg, mediaType);
        const chunks = [];
        for await (const c of stream) chunks.push(c);
        return Buffer.concat(chunks);
    }
}

/**
 * Proses ".vv" yang me-reply view-once. Kirim ulang medianya ke chat yang sama.
 * @returns {Promise<{ok:true} | {ok:false, reason:string}>}
 */
async function openViewOnce(sock, msg, { caption = '👁 *View Once*' } = {}) {
    const jid = msg.key.remoteJid;
    const ctx = msg.message?.extendedTextMessage?.contextInfo;
    const q = ctx?.quotedMessage;
    const qVO = unwrapViewOnce(q) || ((q?.imageMessage || q?.videoMessage) ? q : null);
    const cached = cache.get(ctx?.stanzaId);

    if (!cached && !(qVO?.imageMessage || qVO?.videoMessage)) {
        return { ok: false, reason: '⚠️ Reply ke foto/video sekali-lihat dulu, lalu ketik .vv' };
    }
    const qMedia = qVO?.imageMessage || qVO?.videoMessage;
    if (!cached && !qMedia?.mediaKey) {
        return { ok: false, reason: '⚠️ View-once ini gak bisa dibuka: isinya gak pernah dikirim WhatsApp ke bot. Buka langsung lewat HP.' };
    }
    try {
        const isImg = cached ? cached.type === 'image' : !!qVO.imageMessage;
        const src = cached ? cached.msg : {
            message: qVO,
            key: { remoteJid: jid, fromMe: ctx?.participant === sock.user?.id, id: ctx?.stanzaId || msg.key.id, participant: ctx?.participant },
        };
        const media = isImg ? src.message.imageMessage : src.message.videoMessage;
        const buf = await downloadBuffer(src, media, isImg ? 'image' : 'video');
        await sock.sendMessage(jid, isImg ? { image: buf, caption } : { video: buf, caption }, { quoted: msg });
        return { ok: true };
    } catch (e) {
        return { ok: false, reason: `⚠️ Gagal buka view-once: ${e.message}` };
    }
}

module.exports = { rememberViewOnce, openViewOnce };
