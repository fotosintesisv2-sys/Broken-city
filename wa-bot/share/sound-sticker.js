// ============================================================
//  sound-sticker.js — Sticker bersuara (fitur .sv) buat bot Baileys
// ============================================================
//
//  Bikin 1 sticker bersuara ASLI WhatsApp dari video: sticker animasi yang
//  suaranya ada di dalam sticker itu sendiri (bukan sticker + voice note).
//
//  Syarat:
//    - Baileys >= 7.1.1 (skema protobuf yang kenal `audioStickerMessage`).
//      Paket npm "baileys" atau "@whiskeysockets/baileys" dua-duanya bisa.
//    - ffmpeg + ffprobe dengan libwebp & libopus (ffmpeg Termux udah ada).
//    - Node >= 20.
//
//  Pakai:
//    const { sendSoundSticker, getMessage } = require('./sound-sticker');
//    const r = await sendSoundSticker(sock, jid, videoBuffer, { square: false, seconds: 30 });
//    // r = { ok: true|false|null, error?, seconds, shortened, fps, size }
//
//  Penting — retry pesan: kalau di makeWASocket kamu belum ada `getMessage`,
//  pasang punya modul ini biar HP penerima yang minta kirim ulang tetap dapet:
//    makeWASocket({ ..., getMessage: async (key) => getMessage(key) })
//  Kalau udah punya getMessage sendiri, gabungin:
//    getMessage: async (key) => getMessage(key) || await getMessageLama(key)
// ============================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');
const { randomBytes, randomUUID } = require('crypto');

let B;
try { B = require('baileys'); } catch { B = require('@whiskeysockets/baileys'); }
const { prepareWAMessageMedia, generateWAMessageFromContent, proto } = B;

const STICKER_MAX_BYTES = 950 * 1024;  // lebih dari ini WA suka nolak / nge-lag
const MAX_SECONDS = 30;                // batas WA buat suara sticker bersuara

// ── util ─────────────────────────────────────────────────────
const cmd = (c) => new Promise((res, rej) =>
    exec(c, { maxBuffer: 200 * 1024 * 1024 }, (e, o, er) => e ? rej(new Error(er || e.message)) : res(o.trim())));
const ffErr = (e) => {
    const lines = String(e?.message || e || '').split('\n').map(l => l.trim()).filter(Boolean);
    return (lines.slice(-2).join(' | ') || 'error tidak diketahui').slice(0, 300);
};
const tmp = (ext) => path.join(os.tmpdir(), `sv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`);
const clean = (...files) => { for (const f of files) { try { if (f) fs.unlinkSync(f); } catch {} } };

function withTimeout(promise, ms, label) {
    let t;
    return Promise.race([
        promise,
        new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${label} macet (lebih dari ${Math.round(ms / 1000)} detik)`)), ms); }),
    ]).finally(() => clearTimeout(t));
}

async function hasAudioStream(file) {
    try {
        return (await cmd(`ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "${file}"`)).length > 0;
    } catch { return false; }
}

// ── encode sticker ───────────────────────────────────────────
// square=false: video utuh, sisa ruang transparan. square=true: dipotong tengah.
// fps start_time=0 + aresample first_pts=0 (di audio) = gambar & suara sejajar.
function stickerVideoFilter(fps, size, square) {
    return `fps=${fps}:start_time=0,` + (square
        ? `scale=${size}:${size}:force_original_aspect_ratio=increase,crop=${size}:${size},setsar=1`
        : `scale=${size}:${size}:force_original_aspect_ratio=decrease,` +
          `format=rgba,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1`);
}

// Total durasi animasi webp (jumlah durasi frame ANMF), ms.
function webpAnimDurationMs(buf) {
    let ms = 0;
    for (let i = 12; i + 8 <= buf.length;) {
        const n = buf.readUInt32LE(i + 4);
        if (buf.toString('ascii', i, i + 4) === 'ANMF' && n >= 16) ms += buf.readUIntLE(i + 8 + 12, 3);
        i += 8 + n + (n & 1);
    }
    return ms;
}

// Paling atas = paling halus. Ukuran file naik lurus sama fps (30fps ≈ 3x,
// 60fps ≈ 6x dari 10fps) → fps tinggi cuma muat buat video pendek; anak tangga
// yang perkiraannya kegedean dilewati otomatis.
const LADDER = [
    { fps: 60, size: 512, q: 60 },
    { fps: 30, size: 512, q: 60 },
    { fps: 20, size: 512, q: 60 },
    { fps: 10, size: 512, q: 60 },
    { fps: 8,  size: 448, q: 55 },
    { fps: 6,  size: 384, q: 50 },
    { fps: 5,  size: 320, q: 45 },
    { fps: 4,  size: 320, q: 40 },
    { fps: 4,  size: 256, q: 35 },
];

async function encodeSoundSticker(inp, targetSec, { square = false, log = () => {} } = {}) {
    let srcDur = 0;
    try { srcDur = parseFloat(await cmd(`ffprobe -v quiet -show_entries format=duration -of csv=p=0 "${inp}"`)) || 0; } catch {}
    const wanted = Math.max(1, srcDur > 0 ? Math.min(targetSec, srcDur) : targetSec);
    let t = wanted;
    const encode = (a, sec, out) => cmd(
        `ffmpeg -y -i "${inp}" -t ${sec.toFixed(2)} -an -vcodec libwebp ` +
        `-filter:v "${stickerVideoFilter(a.fps, a.size, square)}" ` +
        `-loop 0 -preset default -compression_level 6 -q:v ${a.q} "${out}"`);
    let last = null;
    const predict = (a) => last ? last.bytes * (a.fps / last.a.fps) * (a.size / last.a.size) ** 2 * (t / last.t) * 0.94 ** (last.a.q - a.q) : 0;

    let srcFps = 0;
    try {
        const r = await cmd(`ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 "${inp}"`);
        const [nu, de] = r.split('/').map(Number);
        srcFps = de > 0 ? nu / de : nu || 0;
    } catch {}
    const ladder = LADDER.filter((a, i) => i === LADDER.length - 1 || !(srcFps > 0) || a.fps <= srcFps + 1);

    // Sampel murah (10fps, maks 3 dtk) buat nebak ukuran anak tangga lain.
    {
        const base = ladder.find(a => a.fps === 10) || ladder[0], probe = tmp('webp');
        const ps = Math.min(3, t);
        try { await encode(base, ps, probe); last = { a: base, t: ps, bytes: fs.statSync(probe).size }; } catch {} finally { clean(probe); }
    }
    let lastErr = null;
    for (let round = 0; round < 4; round++) {
        for (const a of ladder) {
            if (last && predict(a) > STICKER_MAX_BYTES * 1.1) continue;
            const out = tmp('webp');
            try {
                await encode(a, t, out);
                const buf = fs.readFileSync(out);
                log(`[SV] encode ${t.toFixed(1)}s ${a.fps}fps ${a.size}px q${a.q} → ${Math.round(buf.length / 1024)}KB`);
                if (buf.length <= STICKER_MAX_BYTES) {
                    const ms = webpAnimDurationMs(buf);
                    return { path: out, seconds: ms > 0 ? ms / 1000 : t, shortened: t < wanted - 0.05, cfg: a };
                }
                last = { a, t, bytes: buf.length };
            } catch (e) { lastErr = new Error(ffErr(e)); }
            clean(out);
        }
        if (!last) break;
        // Tangga terbawah pun kegedean → pendekin durasinya.
        const nt = Math.floor(t * (STICKER_MAX_BYTES / predict(LADDER[LADDER.length - 1])) * 0.9 * 10) / 10;
        if (!(nt >= 1) || nt >= t) break;
        t = nt;
    }
    throw new Error(lastErr?.message || 'Video terlalu berat buat dijadiin sticker (coba durasi lebih pendek)');
}

// Audio: OGG/Opus mono 48 kHz, panjangnya = panjang animasi.
async function extractStickerAudio(inp, seconds) {
    const sec = Math.min(Math.max(0.5, Number(seconds) || 8), MAX_SECONDS);
    const out = tmp('ogg');
    try {
        await cmd(`ffmpeg -y -i "${inp}" -map 0:a:0 -vn -af "aresample=async=1:first_pts=0" -t ${sec.toFixed(3)} -ac 1 -ar 48000 -c:a libopus -b:a 64k -vbr on "${out}"`);
    } catch (e) { clean(out); throw new Error(`Gagal ambil audio (butuh ffmpeg dengan libopus): ${ffErr(e)}`); }
    if (!fs.existsSync(out) || fs.statSync(out).size < 200) { clean(out); throw new Error('Gagal ambil audio dari video'); }
    return out;
}

// EXIF sticker WA (TIFF big-endian, tag 0x5741 "WA" berisi JSON) — sama persis
// dengan sticker bersuara asli.
function webpAddExif(buf, meta) {
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP' || buf.toString('ascii', 12, 16) !== 'VP8X') {
        throw new Error('webp bukan format VP8X, EXIF gak bisa ditempel');
    }
    const json = Buffer.from(JSON.stringify(meta), 'utf8');
    const head = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x57, 0x41, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0x1a, 0, 0, 0, 0]);
    head.writeUInt32BE(json.length, 14);
    const exif = Buffer.concat([head, json]);
    const parts = [buf.subarray(0, 12)];
    for (let i = 12; i + 8 <= buf.length;) {
        const n = buf.readUInt32LE(i + 4), end = Math.min(buf.length, i + 8 + n + (n & 1));
        if (buf.toString('ascii', i, i + 4) !== 'EXIF') parts.push(buf.subarray(i, end));
        i = end;
    }
    const chunk = Buffer.alloc(8 + exif.length + (exif.length & 1));
    chunk.write('EXIF', 0, 'ascii'); chunk.writeUInt32LE(exif.length, 4); exif.copy(chunk, 8);
    parts.push(chunk);
    const out = Buffer.concat(parts);
    out[20] |= 0x08;                       // VP8X flag: ada EXIF
    out.writeUInt32LE(out.length - 8, 4);  // ukuran RIFF
    return out;
}

// relayMessage() gak nunggu ack server — ini yang nunggu, biar tahu kalau ditolak.
function waitServerAck(sock, id, ms) {
    return new Promise((resolve) => {
        const ev = 'CB:ack,class:message';
        let t = null;
        let on = null;
        const done = (v) => { clearTimeout(t); sock.ws.off(ev, on); resolve(v); };
        on = (node) => {
            if (node?.attrs?.id !== id) return;
            done(node.attrs.error ? { ok: false, error: node.attrs.error } : { ok: true });
        };
        t = setTimeout(() => done({ ok: null }), ms);
        sock.ws.on(ev, on);
    });
}

// Cache pesan yang dikirim modul ini, buat getMessage() (retry dari HP penerima).
const sentCache = new Map();
function getMessage(key) { return sentCache.get(key?.id)?.message || undefined; }

/**
 * Bikin & kirim sticker bersuara.
 * @param sock         socket Baileys
 * @param jid          chat tujuan
 * @param videoBuffer  Buffer video (harus ada suaranya)
 * @param opts.square  true = kotak penuh (dipotong tengah), false = sesuai ukuran video
 * @param opts.seconds panjang maks (1–30, default 30)
 * @param opts.packName nama pack di info sticker
 * @param opts.log     fungsi log (default console.log)
 * @returns {Promise<{ok:boolean|null, error?:string, seconds:number, shortened:boolean, fps:number, size:number}>}
 *          ok=true diterima server · ok=false ditolak (error = kode) · ok=null gak ada konfirmasi
 *          Throw Error kalau video gak ada suaranya / encode / upload gagal.
 */
async function sendSoundSticker(sock, jid, videoBuffer, opts = {}) {
    const { square = false, packName = 'Sticker Bersuara', log = console.log } = opts;
    const seconds = Math.min(MAX_SECONDS, Math.max(1, Number(opts.seconds) || MAX_SECONDS));
    const inp = tmp('mp4');
    fs.writeFileSync(inp, videoBuffer);
    let stickerPath = null, audioPath = null;
    try {
        if (!(await hasAudioStream(inp))) throw new Error('Video ini gak ada suaranya');
        const st = await withTimeout(encodeSoundSticker(inp, seconds, { square, log }), 420000, 'Encode sticker');
        stickerPath = st.path;
        audioPath = await withTimeout(extractStickerAudio(inp, st.seconds), 60000, 'Ambil audio');
        const stickerBuf = webpAddExif(fs.readFileSync(stickerPath), {
            'sticker-pack-id': randomUUID(),
            'sticker-pack-name': packName,
            'sticker-pack-publisher': '',
            emojis: ['🔊'],
            'is-from-user-created-pack': 1,
        });

        const upOpts = { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 60000 };
        const [{ stickerMessage }, { audioMessage }] = await withTimeout(Promise.all([
            prepareWAMessageMedia({ sticker: stickerBuf }, upOpts),
            prepareWAMessageMedia({ audio: fs.readFileSync(audioPath), mimetype: 'audio/ogg; codecs=opus', ptt: false }, upOpts),
        ]), 150000, 'Upload media');

        // Struktur = sticker bersuara asli dari HP:
        //   audioStickerMessage.message.stickerMessage{ ..., audioMessage }
        const waMsg = generateWAMessageFromContent(jid, {
            audioStickerMessage: {
                message: {
                    stickerMessage: {
                        ...stickerMessage,
                        height: 64, width: 64,
                        isAnimated: true, isAvatar: false, isAiSticker: false, isLottie: false,
                        premium: 0,
                        emojis: '🔊',
                        contextInfo: {
                            mediaDomainInfo: {
                                mediaKeyDomain: proto.MediaKeyDomain.MEDIA_KEY_DOMAIN_E2EE,
                                e2EeMediaKey: stickerMessage.mediaKey,
                            },
                        },
                        audioMessage,
                    },
                },
            },
            messageContextInfo: { messageSecret: randomBytes(32) },
        }, { userJid: sock.user?.id });

        // Stanza harus type=media + mediatype=sticker. Baileys cuma nulis mediatype
        // kalau ada message.stickerMessage di level atas → taruh di PROTOTYPE:
        // Baileys bisa baca, tapi encoder protobuf cuma encode properti sendiri,
        // jadi isi pesan yang dikirim tetap sama.
        const relayMsg = Object.assign(Object.create({ stickerMessage: true }), waMsg.message);
        sentCache.set(waMsg.key.id, { ...waMsg, message: relayMsg });
        while (sentCache.size > 100) sentCache.delete(sentCache.keys().next().value);

        const ackP = waitServerAck(sock, waMsg.key.id, 30000);
        await withTimeout(sock.relayMessage(jid, relayMsg, {
            messageId: waMsg.key.id,
            additionalAttributes: { type: 'media' },
        }), 60000, 'Kirim pesan');
        const ack = await ackP;
        return { ...ack, seconds: st.seconds, shortened: st.shortened, fps: st.cfg.fps, size: st.cfg.size, key: waMsg.key };
    } finally {
        clean(inp, stickerPath, audioPath);
    }
}

module.exports = { sendSoundSticker, getMessage, encodeSoundSticker, extractStickerAudio, webpAddExif };
