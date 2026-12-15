// ============================================================
//  PENJAGA — anti-bug buat NOMOR WA PRIBADI owner (bukan nomor bot)
// ============================================================
// Jalan sebagai perangkat tertaut kedua di nomor owner, terpisah dari bot.js
// (folder login sendiri: auth-penjaga/). Sengaja pasif: gak bales chat, gak
// online, gak baca riwayat. Kerjanya cuma ngecek pesan masuk pakai aturan
// yang sama dengan bot (antibug.js), lalu kalau ada pesan bug:
//   - chat pribadi : pengirim diblokir + pesan dihapus "untuk saya"
//   - grup         : kalau owner admin → pesan dihapus buat semua & pengirim
//                    dikeluarin (kecuali dia admin); kalau bukan admin →
//                    pesan dihapus "untuk saya"
//   - laporan dikirim ke chat "pesan ke diri sendiri" owner
//
// BATASAN: pesan tetap sampai ke HP duluan (WA ngirim ke semua perangkat
// sekaligus), jadi ini gak bisa nyegah HP nge-lag/crash pas pesannya masuk.
// Gunanya: pelaku langsung keblokir/keluar, dan pesan bug-nya dibersihin.
//
// Login pertama: isi PENJAGA_NUMBER di .env, jalanin `node penjaga.js`,
// masukin pairing code di HP: WA › Perangkat tertaut › Tautkan dengan nomor telepon.

'use strict';

const fs   = require('fs');
const path = require('path');
const {
    default: makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    fetchLatestWaWebVersion,
    Browsers,
    isJidBroadcast,
    jidNormalizedUser,
} = require('baileys');
const { Boom } = require('@hapi/boom');
const pino     = require('pino');
const { deteksiBug } = require('./antibug');

// .env loader yang sama dengan bot.js (environment yang udah diset menang).
(function loadDotEnv(file) {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return; }
    for (const line of raw.split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (!m || line.trimStart().startsWith('#')) continue;
        let val = m[2];
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
        else val = val.replace(/(^|\s+)#.*$/, '').trim();
        if (process.env[m[1]] === undefined) process.env[m[1]] = val;
    }
})(path.join(__dirname, '.env'));

const NOMOR = (process.env.PENJAGA_NUMBER || '').replace(/\D/g, '').replace(/^0/, '62'); // 08xx → 628xx
const AUTH_DIR = path.join(__dirname, 'auth-penjaga');
const LAPOR_JEDA_MS = 10 * 60 * 1000;   // laporan maks 1x per pengirim per 10 menit
const META_TTL_MS   = 5 * 60 * 1000;

const logger = pino({ level: 'silent' });
const jam = () => new Date().toLocaleTimeString('id-ID', { hour12: false });
const log = (...a) => console.log(`[${jam()}]`, ...a);
const nomorDari = (jid) => String(jid || '').split('@')[0].split(':')[0];

const laporTerakhir = new Map();
const metaCache = new Map();   // gid → { meta, ts }
let menyambung = false;

async function mulai() {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    if (!state.creds.registered && !NOMOR) {
        console.log('❌ Isi PENJAGA_NUMBER di .env (nomor WA pribadimu, contoh 6281234567890), lalu jalanin lagi.');
        process.exit(1);
    }

    let version;
    try { ({ version } = await fetchLatestWaWebVersion()); } catch { /* pakai bawaan Baileys */ }

    const sock = makeWASocket({
        auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
        logger,
        version,
        printQRInTerminal: false,
        // Bawaan Baileys (perangkat tertaut tipe Chrome). Sengaja BUKAN Browsers.android
        // kayak bot.js: mode Android gak bisa ditautkan ke WhatsApp Business, dan
        // penjaga gak butuh view-once (alasan bot.js pakai mode Android).
        browser: Browsers.macOS('Chrome'),
        // Pasif: jangan tandai online (biar notif di HP tetap bunyi) & jangan sinkron riwayat.
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: () => false,
        shouldIgnoreJid: (jid) => isJidBroadcast(jid),
        getMessage: async () => undefined,
    });
    sock.ev.on('creds.update', saveCreds);

    let kodeDiminta = false;
    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
        if (qr && !sock.authState.creds.registered && !kodeDiminta) {
            kodeDiminta = true;
            sock.requestPairingCode(NOMOR)
                .then(code => console.log(`🔑 Pairing code penjaga: ${code?.match(/.{1,4}/g)?.join('-') || code}\n   Di HP: WA › Perangkat tertaut › Tautkan perangkat › Tautkan dengan nomor telepon`))
                .catch(e => { kodeDiminta = false; console.log('⚠️ Gagal minta pairing code:', e.message); });
        }
        if (connection === 'open') log(`🛡 Penjaga aktif di +${nomorDari(sock.user?.id)}`);
        if (connection === 'close') {
            const code = new Boom(lastDisconnect?.error)?.output?.statusCode;
            if (code === DisconnectReason.loggedOut) {
                // Belum pernah berhasil ditautkan (mis. Ctrl+C sebelum kodenya dimasukin):
                // data login setengah jadi ditolak WA → buang & minta pairing code baru.
                if (!sock.authState.creds.registered) {
                    log('♻️ Penautan sebelumnya belum selesai, mulai ulang & minta pairing code baru...');
                    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
                    setTimeout(() => mulai().catch(e => console.error('Gagal mulai ulang:', e)), 2000);
                    return;
                }
                console.log('❌ Penjaga di-logout dari HP. Hapus folder auth-penjaga lalu tautkan ulang.');
                process.exit(1);
            }
            log(`🔌 Putus (kode ${code}), nyambung lagi 5 detik...`);
            if (menyambung) return;
            menyambung = true;
            setTimeout(() => { menyambung = false; mulai().catch(e => console.error('Gagal nyambung:', e)); }, 5000);
        }
    });

    const metaGrup = async (gid) => {
        const c = metaCache.get(gid);
        if (c && Date.now() - c.ts < META_TTL_MS) return c.meta;
        const meta = await sock.groupMetadata(gid);
        metaCache.set(gid, { meta, ts: Date.now() });
        return meta;
    };
    // Status admin satu peserta grup (dicocokin lewat nomor & LID).
    const adminDi = (meta, ids) => {
        const cari = ids.filter(Boolean).map(nomorDari);
        const p = meta.participants.find(x => [x.id, x.lid, x.phoneNumber, x.jid].filter(Boolean).map(nomorDari).some(n => cari.includes(n)));
        return !!p?.admin;
    };

    const hapusUntukSaya = (msg) => sock.chatModify({
        deleteForMe: { key: msg.key, timestamp: Number(msg.messageTimestamp) || Math.floor(Date.now() / 1000), deleteMedia: true },
    }, msg.key.remoteJid);

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return;
        for (const msg of messages) {
            try {
                if (!msg?.message || msg.key?.fromMe) continue;
                const alasan = deteksiBug(msg.message);
                if (!alasan) continue;

                const chat    = msg.key.remoteJid;
                const isGroup = chat?.endsWith('@g.us');
                const pengirim = isGroup ? (msg.key.participant || '') : chat;
                const tindakan = [];
                log(`⚠️ Pesan bug dari +${nomorDari(pengirim)} di ${chat}: ${alasan}`);

                if (isGroup) {
                    let meta = null;
                    try { meta = await metaGrup(chat); } catch (e) { log('gagal ambil data grup:', e?.message); }
                    const sayaAdmin = meta && adminDi(meta, [sock.user?.id, sock.user?.lid]);
                    if (sayaAdmin) {
                        await sock.sendMessage(chat, { delete: msg.key })
                            .then(() => tindakan.push('pesan dihapus buat semua'))
                            .catch(e => log('gagal hapus:', e?.message));
                        if (!adminDi(meta, [pengirim, msg.key.participantAlt])) {
                            await sock.groupParticipantsUpdate(chat, [pengirim], 'remove')
                                .then(r => { if (String(r?.[0]?.status) === '200') tindakan.push('pengirim dikeluarin'); else log('kick ditolak WA, kode', r?.[0]?.status); })
                                .catch(e => log('gagal kick:', e?.message));
                        }
                    } else {
                        await hapusUntukSaya(msg)
                            .then(() => tindakan.push('pesan dihapus untuk kamu (kamu bukan admin grup)'))
                            .catch(e => log('gagal hapus untuk saya:', e?.message));
                    }
                } else {
                    await sock.updateBlockStatus(pengirim, 'block')
                        .then(() => tindakan.push('pengirim diblokir'))
                        .catch(e => log('gagal blokir:', e?.message));
                    await hapusUntukSaya(msg)
                        .then(() => tindakan.push('pesan dihapus untuk kamu'))
                        .catch(e => log('gagal hapus untuk saya:', e?.message));
                }
                log(`✅ Tindakan: ${tindakan.join(', ') || '-'}`);

                // Laporan ke chat "pesan ke diri sendiri".
                const kunci = `${chat}|${nomorDari(pengirim)}`;
                if (Date.now() - (laporTerakhir.get(kunci) || 0) > LAPOR_JEDA_MS && sock.user?.id) {
                    laporTerakhir.set(kunci, Date.now());
                    if (laporTerakhir.size > 500) laporTerakhir.delete(laporTerakhir.keys().next().value);
                    await sock.sendMessage(jidNormalizedUser(sock.user.id), { text: [
                        '🛡 *PENJAGA ANTI-BUG*',
                        `👤 Pengirim  +${nomorDari(pengirim)}`,
                        `💬 Di  ${isGroup ? (metaCache.get(chat)?.meta?.subject || chat) : 'chat pribadi'}`,
                        `⚠️ Ciri  ${alasan}`,
                        `✅ Tindakan  ${tindakan.join(', ') || '-'}`,
                    ].join('\n') }).catch(e => log('gagal kirim laporan:', e?.message));
                }
            } catch (e) { log('error:', e?.message); }
        }
    });
}

mulai().catch(e => { console.error('Penjaga gagal start:', e); process.exit(1); });
