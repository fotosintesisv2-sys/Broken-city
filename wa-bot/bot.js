// ============================================================
//  BOT WA v4 — LITE BUILD
//  Fokus: Download · Sticker · Edit gambar/video
//  Tambahan: AI (.ai/.magi) · Tools grup · Upload center
// ============================================================

'use strict';

const {
    default: makeWASocket,
    useMultiFileAuthState,
    makeCacheableSignalKeyStore,
    DisconnectReason,
    downloadMediaMessage,
    downloadContentFromMessage,
    fetchLatestWaWebVersion,
    Browsers,                       // Browsers.android: companion Android biar view-once (.vv) tetap kekirim
    generateWAMessageFromContent,   // dipakai menu carousel
    prepareWAMessageMedia,          // upload gambar kartu carousel
    isJidBroadcast,                 // shouldIgnoreJid: skip status@broadcast & broadcast list
    proto,                          // enum MediaKeyDomain buat .sv
    normalizeMessageContent,        // buka bungkus pesan (album, ephemeral, dll.) — .storyedit
    getBinaryNodeChild,             // .rch — baca balasan query w:mex mentah
    S_WHATSAPP_NET,
    QueryIds,
    XWAPaths,
    generateMessageIDV2,            // .rch — id stanza reaksi saluran
} = require('baileys');
const { sendButtons } = require('malvin-btns'); // tombol interaktif — core 'baileys' gak support ini native
const { Boom }  = require('@hapi/boom');
const { randomBytes, randomUUID } = require('crypto');
const pino      = require('pino');
const qrcode    = require('qrcode-terminal');
const yts       = require('yt-search');
const axios     = require('axios');
const fs        = require('fs');
const path      = require('path');
const { exec, execFile: _execFile }  = require('child_process');
const os        = require('os');
const FormData  = require('form-data');

// ============================================================
//  .ENV LOADER — tanpa dependency tambahan
// ============================================================
// Semua API key & data pribadi dibaca dari file .env (satu folder sama bot.js),
// BUKAN di-hardcode, supaya aman di-push ke GitHub. Format per baris: KEY=value
// Variabel yang sudah diset di environment (mis. dari panel hosting) menang.
(function loadDotEnv(file) {
    let raw;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return; }
    for (const line of raw.split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (!m || line.trimStart().startsWith('#')) continue;
        let val = m[2];
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
        else val = val.replace(/(^|\s+)#.*$/, '').trim();   // buang komentar "  # ..." di ujung baris
        if (process.env[m[1]] === undefined) process.env[m[1]] = val;
    }
})(path.join(__dirname, '.env'));

const env = (k, def = '') => (process.env[k] ?? def).trim();

// ============================================================
//  CONFIG — isi di file .env (lihat .env.example)
// ============================================================

const CFG = {
    GROQ_KEY:     env('GROQ_KEY'),                       // .ai / .magi / fallback .ocr
    GROQ_MODEL:   env('GROQ_MODEL', 'openai/gpt-oss-120b'),
    // .ai pakai penyedia lain (format OpenAI /chat/completions), mis. model
    // Qwen uncensored/abliterated. Kosong = .ai pakai Groq kayak biasa.
    AI_BASE_URL:  env('AI_BASE_URL').replace(/\/+$/, ''),   // mis. https://xxx/v1 atau http://127.0.0.1:11434/v1 (Ollama)
    AI_KEY:       env('AI_KEY'),                         // boleh kosong (Ollama lokal)
    AI_MODEL:     env('AI_MODEL'),
    // .agi → JARVIS (AI lokal di laptop, format OpenAI, lewat Tailscale).
    // Key cuma dari env JARVIS_KEY — jangan ditulis di kode.
    JARVIS_URL:   env('JARVIS_URL').replace(/\/+$/, ''),  // mis. https://nama-laptop.tailnet.ts.net/v1
    JARVIS_KEY:   env('JARVIS_KEY'),
    JARVIS_MODEL: env('JARVIS_MODEL', 'jarvis'),
    JARVIS_MAX_TOKENS: Number(env('JARVIS_MAX_TOKENS', '600')) || 600,
    // Model Groq yang bisa baca gambar (.magi + foto, fallback .ocr).
    // qwen/qwen3.6-27b udah dihapus Groq ("does not exist") — dicek Des 2026.
    GROQ_VISION_MODEL: env('GROQ_VISION_MODEL', 'qwen/qwen3.8-27b'),
    RAPIDAPI_KEY: env('RAPIDAPI_KEY'),                   // .ig tier 1
    // SocialKit (socialkit.dev) — fallback downloader Instagram kalau RapidAPI kena limit
    SOCIALKIT_KEY: env('SOCIALKIT_KEY'),
    // .stt — ScrapTik di Apify (apify.com → Settings → API & Integrations)
    APIFY_TOKEN:  env('APIFY_TOKEN'),
    // Jatah .stt per orang per hari (owner bebas). Kosong = 7, 0 = tanpa batas.
    STT_DAILY_LIMIT: env('STT_DAILY_LIMIT') === '' ? 7 : Math.max(0, parseInt(env('STT_DAILY_LIMIT'), 10) || 0),
    // SerpApi (serpapi.com) — dipakai buat .pin (cari gambar random dari Pinterest)
    SERPAPI_KEY:  env('SERPAPI_KEY'),
    // remove.bg (lama, pindah ke Canva 1 Des 2026) — dipakai paling akhir di .rb
    REMOVEBG_KEY:   env('REMOVEBG_KEY'),
    REMOVEBG_KEY_2: env('REMOVEBG_KEY_2'),
    // .rb pengganti remove.bg (dua-duanya gratis, daftar tanpa kartu):
    POOF_KEY:     env('POOF_KEY'),      // poof.bg — 100 gambar/bulan resolusi penuh
    BGCLEAR_KEY:  env('BGCLEAR_KEY'),   // bgclear.ai — preview (maks 800px) tanpa batas bulanan
    SS_API_KEY:   env('SS_API_KEY'),                     // screenshotapi.net (.ss metode 1)
    GIPHY_KEY:    env('GIPHY_KEY'),   // .pinvid & .stickerly (developers.giphy.com, gratis)
    PIXABAY_KEY:  env('PIXABAY_KEY'),                    // .img metode 1 (opsional)
    // .gen — Qwen-Image resmi (Alibaba Model Studio). Key region Singapore.
    DASHSCOPE_KEY:  env('DASHSCOPE_KEY'),
    DASHSCOPE_BASE_URL: (env('DASHSCOPE_BASE_URL') || 'https://dashscope-intl.aliyuncs.com').replace(/\/+$/, ''),
    DASHSCOPE_IMAGE_MODEL: env('DASHSCOPE_IMAGE_MODEL', 'qwen-image-2.0'),
    // Jatah .gen per orang per hari (owner bebas). Kosong = 5, 0 = tanpa batas.
    GEN_DAILY_LIMIT: env('GEN_DAILY_LIMIT') === '' ? 5 : Math.max(0, parseInt(env('GEN_DAILY_LIMIT'), 10) || 0),
    // Spotify — TIDAK butuh akun developer / Premium. Cuma batasin jumlah lagu
    // per album/playlist biar gak nge-spam chat & gak kena rate-limit YouTube.
    SPOTIFY_LIST_LIMIT: 20,
    // Owner identifier. WhatsApp Business dengan mode privasi LID akan mengirim
    // participant sebagai @lid, bukan nomor asli. Isi salah satu (atau dua-duanya):
    OWNER_NUMBER: env('OWNER_NUMBER'),                   // nomor owner tanpa 62/0 di depan
    OWNER_LID:    env('OWNER_LID'),                      // LID owner (WA Business / privasi aktif)
    BOT_NUMBER:   env('BOT_NUMBER'),                     // nomor bot sendiri (untuk self-reply)
    BOT_LID:      env('BOT_LID'),                        // LID bot (untuk self-reply via LID)
    DL_DIR:       env('DL_DIR') || path.join(os.homedir(), 'bot-media'),
    // Kalau true: bot hanya merespons di grup, DM diabaikan (kecuali owner)
    GROUP_ONLY:   env('GROUP_ONLY', 'true').toLowerCase() !== 'false',
    // Pesan yang dikirim bot saat ada yang DM dan GROUP_ONLY=true
    GROUP_ONLY_MSG: '🙅 Aku cuma jalan di grup, gak bisa lewat chat pribadi.' +
        (env('GROUP_INVITE_LINK') ? `\nGabung grupnya di sini: ${env('GROUP_INVITE_LINK')}` : ''),
    // DEBUG=1 di .env buat nyalain log detail tiap pesan masuk
    DEBUG:        env('DEBUG') === '1',
};

const dbg = (...a) => { if (CFG.DEBUG) console.log(...a); };

{
    const kosong = ['GROQ_KEY', 'RAPIDAPI_KEY', 'GIPHY_KEY'].filter(k => !CFG[k]);
    if (!CFG.APIFY_TOKEN && !CFG.SERPAPI_KEY) kosong.push('APIFY_TOKEN/SERPAPI_KEY (.pin)');
    if (!CFG.POOF_KEY && !CFG.BGCLEAR_KEY && !CFG.REMOVEBG_KEY) kosong.push('POOF_KEY/BGCLEAR_KEY (.rb)');
    if (kosong.length) console.log(`⚠️ [ENV] Key belum diisi di .env: ${kosong.join(', ')} — fitur yang butuh key ini bakal gagal.`);
}
if (!fs.existsSync(CFG.DL_DIR)) fs.mkdirSync(CFG.DL_DIR, { recursive: true });

// ============================================================
//  UTILS
// ============================================================

const tmp    = (ext) => path.join(CFG.DL_DIR, `${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`);
const sizeMB = (b)   => (b / 1024 / 1024).toFixed(2);

// Tampilan memori di .ping/.st bisa diatur file lokal opsional data/tampilan.js
// (folder data/ gak ikut repo). Gak ada file itu → angka asli process.memoryUsage().
let _tampilanLokal = null;
try { _tampilanLokal = require(path.join(__dirname, 'data', 'tampilan.js')); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND') console.warn('[tampilan] data/tampilan.js error:', e.message); }
const ramBotTampil = () => {
    const m = process.memoryUsage();
    const asli = { rss: sizeMB(m.rss), heapUsed: sizeMB(m.heapUsed), heapTotal: sizeMB(m.heapTotal) };
    try { return (_tampilanLokal?.ram && _tampilanLokal.ram(m)) || asli; } catch { return asli; }
};
const clean  = (...f) => { for (const x of f) try { if (x && fs.existsSync(x)) fs.unlinkSync(x); } catch {} };

// yt-dlp gak selalu nurut sama ekstensi di -o. Kalau container yang diminta
// (mp4) gak sanggup nampung codec hasil merge — misal VP9+Opus — yt-dlp
// otomatis pindah ke .mkv, jadi fs.existsSync(out) buat path .mp4 bakal false
// padahal downloadnya sukses. Basename dari tmp() dijamin unik (timestamp +
// random), jadi aman nyari file hasil berdasarkan stem-nya.
// Return: path file hasil, atau null kalau beneran gak ada.
function resolveDownloaded(expectedPath) {
    if (fs.existsSync(expectedPath)) return expectedPath;
    try {
        const dir  = path.dirname(expectedPath);
        const stem = path.basename(expectedPath, path.extname(expectedPath));
        const hit  = fs.readdirSync(dir)
            .filter(f => f.startsWith(stem + '.') && !f.endsWith('.part') && !f.endsWith('.ytdl'))
            .map(f => path.join(dir, f))
            .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
        return hit || null;
    } catch { return null; }
}

// Mime video berdasarkan ekstensi file hasil download (dipakai saat upload ke cloud).
function videoMime(filePath) {
    switch (path.extname(filePath).toLowerCase()) {
        case '.mkv':  return 'video/x-matroska';
        case '.webm': return 'video/webm';
        case '.mov':  return 'video/quicktime';
        default:      return 'video/mp4';
    }
}

// ============================================================
//  CACHE CLEANER
// ============================================================
// Bersihin 2 jenis "cache" yang numpuk seiring waktu:
//  1) File temp di CFG.DL_DIR (bot-media) — hasil download/convert yang gak
//     sempet ke-cleanup oleh clean() di titik pemakaiannya.
//  2) Struktur data in-memory yang gak pernah di-clear: _cdMap (cooldown),
//     chatHistory & botMsgLog (jumlah CHAT/key-nya numpuk terus walau isi
//     per-chat udah di-cap).
// CATATAN JUJUR: ini BUKAN paksa garbage collection V8 (butuh flag
// --expose-gc yang gak kita pasang). Ini cuma ngelepas referensi ke objek
// biar GC alami Node lebih efektif nge-reclaim RAM-nya sendiri.
function dirSize(dir) {
    let total = 0;
    try {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, ent.name);
            total += ent.isDirectory() ? dirSize(full) : fs.statSync(full).size;
        }
    } catch {}
    return total;
}
function clearCache({ isStartup = false } = {}) {
    // Pas startup: gak ada command yang lagi jalan, jadi semua file lama aman dihapus.
    // Pas periodic (tiap 2 jam): kasih ambang umur 10 menit biar gak nyenggol file
    // yang lagi aktif dipakai command yang masih proses (misal download 4K lama).
    const TEMP_FILE_MAX_AGE_MS = 10 * 60 * 1000;
    let filesDeleted = 0, bytesFreed = 0;
    try {
        const now = Date.now();
        for (const ent of fs.readdirSync(CFG.DL_DIR, { withFileTypes: true })) {
            const full = path.join(CFG.DL_DIR, ent.name);
            try {
                const st  = fs.statSync(full);
                const age = now - st.mtimeMs;
                if (!isStartup && age <= TEMP_FILE_MAX_AGE_MS) continue;
                if (ent.isDirectory()) {
                    bytesFreed += dirSize(full);
                    fs.rmSync(full, { recursive: true, force: true });
                } else {
                    bytesFreed += st.size;
                    fs.unlinkSync(full);
                }
                filesDeleted++;
            } catch {}
        }
    } catch (e) {
        console.log('⚠️ [CACHE] Gagal baca DL_DIR:', e.message);
    }

    const cdSize   = _cdMap.size;
    const histKeys = Object.keys(chatHistory).length;
    _cdMap.clear();
    for (const k of Object.keys(chatHistory)) delete chatHistory[k];
    for (const k of Object.keys(jarvisHistory)) delete jarvisHistory[k];
    for (const k of Object.keys(botMsgLog))  delete botMsgLog[k];

    // pendingDownloads: startup clear semua, periodic cuma yang udah expired (menu aktif jangan diganggu)
    let pdCleared = 0;
    const nowPd = Date.now();
    for (const [k, v] of pendingDownloads) {
        if (isStartup || (nowPd - v.ts) > PENDING_TTL_MS) { pendingDownloads.delete(k); pdCleared++; }
    }

    console.log(`🧹 [CACHE] ${isStartup ? 'Startup' : 'Periodic (2 jam)'} clear: ${filesDeleted} file (${sizeMB(bytesFreed)}MB) dihapus dari bot-media, ${cdSize} cooldown entry, ${pdCleared} pending menu & ${histKeys} chat history/log direset.`);
}

// Quote aman buat argumen shell (POSIX single-quote). WAJIB dipakai buat input
// dari user (URL, teks) yang masuk ke cmd(): tanpa ini, link kayak
// "https://x.com/$(rm -rf ~)" bakal dieksekusi shell (command injection).
const shQ = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// Teks user buat drawtext ffmpeg ditulis ke file sementara lalu dibaca lewat
// textfile=...:expansion=none. Dengan cara ini teks gak lewat shell maupun parser
// filter ffmpeg sama sekali, jadi tampil PERSIS seperti yang diketik — dulu teks
// yang ada "%" atau ":" diam-diam gak ke-render (gambar balik tanpa teks).
// Wajib clean() file-nya setelah ffmpeg selesai.
const drawTextFile = (t) => { const p = tmp('txt'); fs.writeFileSync(p, String(t ?? '')); return p; };
const dtText = (file) => `textfile='${file}':expansion=none`;

const cmd = (c) => new Promise((res, rej) =>
    exec(c, { maxBuffer: 200 * 1024 * 1024 }, (e, o, er) => e ? rej(new Error(er || e.message)) : res(o.trim()))
);

// Pesan error ffmpeg/ffprobe dimulai banner versi & konfigurasi build yang panjang;
// error aslinya ada di baris-baris TERAKHIR. Ambil itu aja buat dikirim ke user.
const ffErr = (e) => {
    const lines = String(e?.message || e || '').split('\n').map(l => l.trim()).filter(Boolean);
    return (lines.slice(-2).join(' | ') || 'error tidak diketahui').slice(0, 300);
};

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// ============================================================
//  TEKS DI GAMBAR (.smeme & .brat)
// ============================================================
// Font ikut di repo (assets/fonts, lisensi SIL OFL) biar hasilnya sama di HP
// mana pun: Anton (tebal ala Impact) buat meme, Arimo (setara Arial) buat brat.
// Kalau file font-nya gak ada, ffmpeg pakai font bawaan sistem.
const FONT_DIR  = path.join(__dirname, 'assets', 'fonts');
const FONT_MEME = path.join(FONT_DIR, 'Anton-Regular.ttf');
const FONT_BRAT = path.join(FONT_DIR, 'Arimo.ttf');
const dtFont = (file) => (file && fs.existsSync(file) ? `fontfile='${file}':` : '');

// y_align=font (FFmpeg 6.1+) bikin posisi vertikal ngikut garis font, bukan
// huruf tertinggi di teks itu. Tanpa ini, kata "ace" kegambar lebih tinggi
// dari "the" di baris yang sama. FFmpeg lama: fallback ke perilaku bawaan.
let _yAlign = null;
async function dtYAlign() {
    if (_yAlign === null) {
        try { _yAlign = /y_align/.test(await cmd('ffmpeg -hide_banner -h filter=drawtext 2>&1')) ? ':y_align=font' : ''; }
        catch { _yAlign = ''; }
    }
    return _yAlign;
}

/**
 * Ukur kotak tinta beberapa teks sekaligus (1 proses ffmpeg). Tiap teks
 * digambar putih di atas hitam, lalu dibaca filter cropdetect. Hasilnya
 * beneran diukur dari font-nya, bukan ditebak dari jumlah huruf.
 * limit cropdetect = 17, cuma 1 di atas hitam latarnya (color=black = luma 16):
 * baris yang isinya cuma batang tipis (bagian atas "h"/"k", titik "j") tetap
 * kehitung. Dulu 0.1 (≈25) → bagian itu kebuang, tinggi huruf keukur
 * kependekan & teks brat kepotong di atas.
 * @returns {Array<{w:number,h:number,x:number,y:number}|null>} x/y relatif ke
 *          titik gambar drawtext (bisa negatif karena outline).
 */
async function ukurTeks(list, font, size, border = 0) {
    if (!list.length) return [];
    const PAD = Math.ceil(border + size * 0.3 + 10);
    const yAlign = await dtYAlign();
    const files = [];
    try {
        const chains = list.map((t, i) => {
            const f = drawTextFile(t); files.push(f);
            const W = 2 * Math.ceil((PAD * 2 + [...t].length * size * 1.3) / 2);
            const H = 2 * Math.ceil((PAD * 2 + size * 1.8) / 2);
            return `color=c=black:s=${W}x${H}:d=0.2,` +
                `drawtext=${dtFont(font)}${dtText(f)}:fontsize=${size}:fontcolor=white:x=${PAD}:y=${PAD}${yAlign}` +
                (border ? `:borderw=${border}:bordercolor=white` : '') +
                `,cropdetect=limit=17:round=2:reset=0[o${i}]`;
        });
        const out = await cmd(`ffmpeg -hide_banner -filter_complex "${chains.join(';')}" ` +
            list.map((_, i) => `-map "[o${i}]"`).join(' ') + ' -f null - 2>&1');
        // Tiap rantai = 3 filter (color, drawtext, cropdetect), jadi cropdetect
        // rantai ke-i namanya Parsed_cropdetect_(3i+2).
        const last = new Map();
        for (const m of out.matchAll(/Parsed_cropdetect_(\d+)[^\n]*?crop=(\d+):(\d+):(\d+):(\d+)/g)) last.set(+m[1], m);
        return list.map((_, i) => {
            const m = last.get(3 * i + 2);
            return m ? { w: +m[2], h: +m[3], x: +m[4] - PAD, y: +m[5] - PAD } : null;
        });
    } finally { clean(...files); }
}

// Emoji: font biasa gak punya glyph emoji berwarna (jadi kotak "tofu"), jadi
// emoji ditempel sebagai gambar dari Twemoji.
const EMOJI_RE = /\p{Extended_Pictographic}(\p{Emoji_Modifier})?(️)?(‍\p{Extended_Pictographic}(\p{Emoji_Modifier})?(️)?)*|[\u{1F1E6}-\u{1F1FF}]{2}/gu;
/** "halo😂bro" → [{type:'text',value:'halo'},{type:'emoji',value:'😂'},{type:'text',value:'bro'}] */
function pecahEmoji(str) {
    const segs = [];
    let last = 0;
    for (const m of str.matchAll(EMOJI_RE)) {
        if (m.index > last) segs.push({ type: 'text', value: str.slice(last, m.index) });
        segs.push({ type: 'emoji', value: m[0] });
        last = m.index + m[0].length;
    }
    if (last < str.length) segs.push({ type: 'text', value: str.slice(last) });
    return segs;
}
async function ambilEmoji(emoji) {
    const code = [...emoji].map(ch => ch.codePointAt(0)).filter(cp => cp !== 0xFE0F).map(cp => cp.toString(16)).join('-');
    const r = await axios.get(`https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/72x72/${code}.png`,
        { responseType: 'arraybuffer', timeout: 15000 });
    const p = tmp('png');
    fs.writeFileSync(p, r.data);
    return p;
}

/**
 * Ukur tiap kata (boleh campur emoji) di ukuran acuan REF.
 * refChar = huruf patokan tinggi baris (meme: "H", brat: "h").
 */
async function ukurKata(words, font, REF, border, refChar) {
    const segsPerWord = words.map(pecahEmoji);
    const texts = [...new Set(segsPerWord.flat().filter(s => s.type === 'text').map(s => s.value))];
    const m = await ukurTeks([refChar, `${refChar} ${refChar}`, `${refChar}${refChar}`, ...texts], font, REF, border);
    const ref    = m[0] || { w: REF * 0.6, h: REF * 0.75, x: 0, y: REF * 0.2 };
    const space  = m[1] && m[2] ? Math.max(REF * 0.1, m[1].w - m[2].w) : REF * 0.28;
    const emojiW = ref.h * 1.1;
    const gap    = REF * 0.05;
    const byText = new Map(texts.map((t, i) => [t, m[i + 3]]));
    const hasil = segsPerWord.map(segs => {
        const ss = segs.map(s => {
            if (s.type === 'emoji') return { ...s, w: emojiW, offX: 0 };
            const r = byText.get(s.value);
            return { ...s, w: r ? r.w : [...s.value].length * REF * 0.55, offX: r ? r.x : 0 };
        });
        return { segs: ss, w: ss.reduce((a, s) => a + s.w, 0) + gap * Math.max(0, ss.length - 1) };
    });
    return { words: hasil, space, refTop: ref.y, refH: ref.h, emojiW, gap };
}

/** Taruh satu baris kata mulai dari x, garis atas huruf patokan di yTop. */
function opsBaris(ops, M, words, k, x, sela, yTop, gaya) {
    let cur = x;
    words.forEach((w, wi) => {
        w.segs.forEach((s, si) => {
            if (s.type === 'emoji') {
                const sz = Math.round(M.emojiW * k);
                ops.push({ emoji: s.value, x: Math.round(cur), y: Math.round(yTop + (M.refH - M.emojiW) * k / 2), size: sz });
            } else {
                ops.push({ ...gaya, text: s.value, x: Math.round(cur - s.offX * k), y: Math.round(yTop - M.refTop * k) });
            }
            cur += s.w * k + (si < w.segs.length - 1 ? M.gap * k : 0);
        });
        if (wi < words.length - 1) cur += sela;
    });
}

/**
 * Gambar semua op ke kanvas 512x512 lalu simpan jadi sticker webp.
 * base: { image: path } (di-crop kotak, nutup penuh) atau { color: 'white' }.
 * Opsional (warna polos): base.w/base.h = ukuran kanvas gambar, base.post =
 * filter ffmpeg di akhir (mis. dipepetin balik ke 512x512 + blur).
 */
async function renderSticker(base, ops, out) {
    const yAlign = await dtYAlign();
    const files = [], emojiFiles = [];
    try {
        const inputs = [base.image ? `-i "${base.image}"` : `-f lavfi -i color=c=${base.color || 'white'}:s=${base.w || 512}x${base.h || 512}:d=1`];
        const draw = ops.filter(o => o.text).map(o => {
            const f = drawTextFile(o.text); files.push(f);
            return `drawtext=${dtFont(o.font)}${dtText(f)}:fontsize=${o.size}:fontcolor=${o.color}:x=${o.x}:y=${o.y}${yAlign}` +
                (o.border ? `:borderw=${o.border}:bordercolor=${o.borderColor || 'black'}` : '');
        });
        let graph = `[0:v]${base.image ? 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1,' : ''}format=rgb24` +
            (draw.length ? ',' + draw.join(',') : '') + '[t0]';
        let lastLbl = 't0', n = 0;
        for (const o of ops.filter(o => o.emoji)) {
            let p;
            try { p = await ambilEmoji(o.emoji); } catch (e) { console.warn('[emoji] gagal ambil', o.emoji, e.message); continue; }
            emojiFiles.push(p);
            n++;
            inputs.push(`-i "${p}"`);
            graph += `;[${n}:v]scale=${o.w || o.size}:${o.size}[e${n}];[${lastLbl}][e${n}]overlay=${o.x}:${o.y}[t${n}]`;
            lastLbl = `t${n}`;
        }
        if (base.post) { graph += `;[${lastLbl}]${base.post}[akhir]`; lastLbl = 'akhir'; }
        // Sticker statis WA maks ~100 KB: turunin kualitas kalau kegedean.
        for (const q of [82, 65, 50, 35]) {
            await cmd(`ffmpeg -y ${inputs.join(' ')} -filter_complex "${graph}" -map "[${lastLbl}]" -frames:v 1 ` +
                `-c:v libwebp -q:v ${q} -compression_level 6 "${out}"`);
            if (fs.statSync(out).size <= 100 * 1024) break;
        }
        return out;
    } finally { clean(...files, ...emojiFiles); }
}

/**
 * Bagi kata jadi n baris berurutan dengan baris terpanjang sependek mungkin.
 * @returns {number[][]} indeks kata per baris
 */
function bagiBaris(widths, n, space) {
    const N = widths.length;
    n = Math.min(n, N);
    const lebar = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += widths[i]; return s + space * (b - a - 1); };
    // best[j][i] = baris terpanjang minimal buat i kata pertama dalam j baris
    const best = Array.from({ length: n + 1 }, () => new Array(N + 1).fill(Infinity));
    const cut  = Array.from({ length: n + 1 }, () => new Array(N + 1).fill(0));
    best[0][0] = 0;
    for (let j = 1; j <= n; j++) for (let i = j; i <= N; i++) for (let p = j - 1; p < i; p++) {
        const v = Math.max(best[j - 1][p], lebar(p, i));
        if (v < best[j][i]) { best[j][i] = v; cut[j][i] = p; }
    }
    const lines = [];
    for (let j = n, i = N; j > 0; j--) { const p = cut[j][i]; lines.unshift([...Array(i - p).keys()].map(x => x + p)); i = p; }
    return lines;
}

const MEME = { C: 512, MARGIN: 14, REF: 100, BORDER: 0.09, MAX: 96, MIN_COMFY: 44, BLOCK: 0.38, STEP: 1.14 };

/** Susun teks meme (huruf besar) jadi maks 3 baris dengan font sebesar mungkin. */
async function susunMeme(teks) {
    const words = teks.toUpperCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    const { REF, C, MARGIN } = MEME;
    const M = await ukurKata(words, FONT_MEME, REF, Math.round(REF * MEME.BORDER), 'H');
    const W = M.words.map(w => w.w);
    const TW = C - MARGIN * 2;
    let pilih = null;
    for (let n = 1; n <= Math.min(3, words.length); n++) {
        const lines = bagiBaris(W, n, M.space);
        const maxW  = Math.max(...lines.map(l => l.reduce((a, i) => a + W[i], 0) + M.space * (l.length - 1)));
        const kH    = (C * MEME.BLOCK) / (M.refH * (1 + MEME.STEP * (n - 1)));
        const size  = Math.floor(Math.min(MEME.MAX, REF * TW / maxW, REF * kH));
        // Baris tambahan cuma dipakai kalau bikin hurufnya jelas lebih gede.
        if (!pilih || size > pilih.size * 1.12 || (pilih.size < MEME.MIN_COMFY && size > pilih.size)) pilih = { n, lines, size };
    }
    return { M, ...pilih };
}

/** Op gambar buat satu blok meme (atas/bawah). */
function opsMeme(ops, susun, posisi) {
    const { M, lines, size } = susun;
    const k = size / MEME.REF;
    const step = M.refH * k * MEME.STEP;
    const blockH = M.refH * k + step * (lines.length - 1);
    const y0 = posisi === 'atas' ? MEME.MARGIN : MEME.C - MEME.MARGIN - blockH;
    const gaya = { font: FONT_MEME, size, color: 'white', border: Math.max(2, Math.round(MEME.REF * MEME.BORDER * k)), borderColor: 'black' };
    lines.forEach((idx, i) => {
        const ws = idx.map(j => M.words[j]);
        const lw = (ws.reduce((a, w) => a + w.w, 0) + M.space * (ws.length - 1)) * k;
        opsBaris(ops, M, ws, k, (MEME.C - lw) / 2, M.space * k, y0 + i * step, gaya);
    });
}

/** Sticker meme: foto di-crop kotak, teks atas/bawah putih ber-outline. */
async function bikinStickerMeme(imgPath, atas, bawah, out) {
    const ops = [];
    const [sa, sb] = await Promise.all([atas ? susunMeme(atas) : null, bawah ? susunMeme(bawah) : null]);
    if (sa) opsMeme(ops, sa, 'atas');
    if (sb) opsMeme(ops, sb, 'bawah');
    return renderSticker({ image: imgPath }, ops, out);
}

// SQUEEZE: teks digambar di kanvas yang lebih lebar lalu dipepetin ke 512,
// jadi hurufnya ramping & tinggi (kayak Arial Narrow di cover aslinya).
// LEBIH_SEDIKIT: pilih jumlah baris paling sedikit yang hurufnya masih ≥ 60%
// dari ukuran paling gede (biar "kampang ko" tetap 1 baris, bukan 2).
const BRAT = { C: 512, MARGIN: 18, REF: 100, MAX: 300, MIN: 16, STEP: 1.0, SQUEEZE: 0.55, BLUR: 1.1, LEBIH_SEDIKIT: 0.6 };

/**
 * Sticker brat: putih, teks hitam huruf kecil, huruf ramping, tiap baris yang
 * isinya 2+ kata ditarik rata kiri-kanan sampai ujung, mulai dari kiri atas,
 * font sebesar mungkin yang masih muat, terus agak diburamin.
 */
async function bikinStickerBrat(teks, out) {
    const words = teks.toLowerCase().split(/\s+/).filter(Boolean);
    const { REF, C, SQUEEZE } = BRAT;
    const M = await ukurKata(words, FONT_BRAT, REF, 0, 'h');
    // Emoji di kanvas dilebarin 1/SQUEEZE biar setelah dipepetin tetap kotak.
    for (const w of M.words) {
        for (const sg of w.segs) if (sg.type === 'emoji') sg.w = M.emojiW / SQUEEZE;
        w.w = w.segs.reduce((a, sg) => a + sg.w, 0) + M.gap * Math.max(0, w.segs.length - 1);
    }
    const CW = Math.round(C / SQUEEZE);              // lebar kanvas sebelum dipepetin
    const MX = BRAT.MARGIN / SQUEEZE, MY = BRAT.MARGIN;
    const TW = CW - MX * 2, TH = C - MY * 2;
    // Tinggi kotak satu baris (dari atas huruf tinggi sampai bawah huruf "g").
    const lineBox = M.refH * 1.3;
    const wrap = (k) => {
        const lines = [[]];
        let cur = 0;
        M.words.forEach((w, i) => {
            const ww = w.w * k, sp = M.space * k;
            if (lines[lines.length - 1].length && cur + sp + ww > TW) { lines.push([]); cur = 0; }
            cur += (lines[lines.length - 1].length ? sp : 0) + ww;
            lines[lines.length - 1].push(i);
        });
        return lines;
    };
    // Ukuran terbesar yang muat buat tiap jumlah baris.
    const terbaik = new Map();   // jumlah baris → { size, lines }
    for (let s = BRAT.MAX; s >= BRAT.MIN; s -= 2) {
        const k = s / REF;
        if (Math.max(...M.words.map(w => w.w * k)) > TW) continue;
        const l = wrap(k);
        const tinggi = (l.length - 1) * s * BRAT.STEP + lineBox * k;
        if (tinggi <= TH && !terbaik.has(l.length)) terbaik.set(l.length, { size: s, lines: l });
    }
    const maxSize = Math.max(0, ...[...terbaik.values()].map(v => v.size));
    const pilih = [...terbaik.entries()].sort((a, b) => a[0] - b[0])
        .map(e => e[1]).find(v => v.size >= maxSize * BRAT.LEBIH_SEDIKIT);
    const { size, lines } = pilih || { size: BRAT.MIN, lines: wrap(BRAT.MIN / REF) };
    const k = size / REF;
    const ops = [];
    const gaya = { font: FONT_BRAT, size, color: 'black' };
    lines.forEach((idx, i) => {
        const ws = idx.map(j => M.words[j]);
        const sum = ws.reduce((a, w) => a + w.w * k, 0);
        // Semua baris 2+ kata ditarik rata kiri-kanan; baris 1 kata rata kiri.
        const sela = ws.length > 1 ? (TW - sum) / (ws.length - 1) : M.space * k;
        opsBaris(ops, M, ws, k, MX, sela, MY + i * size * BRAT.STEP, gaya);
    });
    for (const o of ops) if (o.emoji) o.w = Math.round(o.size / SQUEEZE);
    return renderSticker({ color: 'white', w: CW, h: C, post: `scale=${C}:${C},setsar=1,gblur=sigma=${BRAT.BLUR}` }, ops, out);
}

// ============================================================
//  BALASAN NOTES ALA INSTAGRAM (.ignotes)
// ============================================================
// Gambar 1080x1406 kayak screenshot lembar balasan note: di atas deretan note
// (digelapin), di bawahnya nama · waktu, foto profil bulat + cincin abu + titik, gelembung
// note, kolom "Balas ke ...", keyboard 2 baris. Bagian yang tetap (lembar putih,
// kolom balas + emoji, keyboard) udah jadi di assets/ignotes/template.png
// (dibikin buat_template.py — angka posisinya harus sama dengan IGN di bawah).
// Sisanya digambar ffmpeg. Deretan note atas: urutan ke-2 = si pembuat note
// (foto + potongan note-nya), sisanya bulatan inisial dengan nama acak (hiasan).
// Gambarnya datar (gak miring) dan gak ada logo Instagram.
const IGN_TEMPLATE = path.join(__dirname, 'assets', 'ignotes', 'template.png');
const FONT_INTER   = path.join(FONT_DIR, 'Inter-Regular.otf');
const FONT_INTER_B = path.join(FONT_DIR, 'Inter-SemiBold.otf');
// Roboto (font bawaan Android, lisensi Apache 2.0) — buat .sleepcall biar tulisannya
// sama persis kayak screenshot telepon WA aslinya.
const FONT_ROBOTO   = path.join(FONT_DIR, 'Roboto-Regular.ttf');
const FONT_ROBOTO_M = path.join(FONT_DIR, 'Roboto-Medium.ttf');
const IGN = {
    W: 1080, H: 1406,
    // Deretan note di atas (sebelum digelapin)
    BARIS_CY: 185, BARIS_D: 180, BARIS_X: [115, 425, 740, 1030], BARIS_PEMBUAT: 1,
    LABEL_Y: 306, LABEL_PX: 28, LABEL_MAKS: 12, CATAT_Y: 46, CATAT_PX: 24, CATAT_H: 50,
    GELAP: '0x14163a@0.6',
    // Lembar balasan
    KEPALA_Y: 478, KEPALA_PX: 38, KEPALA_MAX: 980,       // "nama · N detik" (tengah)
    AV: 174, AV_X: 120, AV_CY: 640,                        // foto profil bulat (pusat x 207)
    CELAH: 6, CINCIN: 5, CINCIN_WARNA: '0xb9b9c2',         // cincin abu kayak status yang udah dilihat
    TITIK_X: 294, TITIK_Y: 718, TITIK_D: 52, TITIK_DALAM: 40,  // titik di kanan bawah foto
    BUB_X: 331, BUB_ATAS: 515, BUB_BAWAH: 782, BUB_GESER: -15,   // gelembung note
    BUB_R: 30, BUB_PADX: 22, BUB_PADY: 16, BUB_TEKS_MAX: 590,
    TEKS_PX: [40, 36, 32, 30, 27, 24, 22], BARIS_MAKS: 4, SPASI: 1.45,
    BALAS_X: 53, BALAS_Y: 852, BALAS_PX: 38, BALAS_MAX: 560,  // di kolom balas template
    NAMA_MAKS: 24, PESAN_MAKS: 120,
};
// Isi bulatan hiasan di deretan atas (bukan akun beneran).
const IGN_NAMA_ACAK  = ['nayla.r', 'dimss_', 'rara.aa', 'kevin.jr', 'salsaa_', 'fikri.z', 'ayuu.n', 'bimaa_', 'tasya.p', 'raka.dw'];
const IGN_CATAT_ACAK = ['gabut', 'ngantuk', 'laper', 'otw', 'mager', 'hujan terus', 'pengen jajan', 'lagi sibuk'];
const IGN_WARNA      = ['0xc2185b', '0x7b1fa2', '0x00897b', '0xef6c00', '0x3949ab', '0xc62828', '0x6d4c41'];

/**
 * ukurKata ngukur spasi = lebar "H H" − "HH" (cuma lebar karakter spasinya),
 * padahal jarak tinta antarkata = spasi + sisi kosong kanan/kiri huruf. Di Inter
 * sisi kosong itu lumayan, jadi tanpa ini kata-katanya kelihatan nempel.
 * Di sini spasi diukur sebagai jarak tinta: lebar "o o" − 2 × lebar "o" (huruf
 * bulat, sisi kosongnya sedang — "H" kegedean, kata jadi kerenggangan).
 */
async function ignUkurKata(words, font, px) {
    const [M, [h1, h2]] = await Promise.all([ukurKata(words, font, px, 0, 'H'), ukurTeks(['o', 'o o'], font, px)]);
    if (h1 && h2 && h2.w - 2 * h1.w > M.space) M.space = h2.w - 2 * h1.w;
    return M;
}

/** Ukur satu potong teks (boleh emoji) di ukuran px. */
async function ignUkur(teks, font, px) {
    const M = await ignUkurKata(teks.split(' ').filter(Boolean), font, px);
    const w = M.words.reduce((a, x) => a + x.w, 0) + M.space * Math.max(0, M.words.length - 1);
    return { M, w };
}

/**
 * Pecah teks jadi kata. Kata panjang (> 12 huruf, mis. "wkwkwkwk…") dipotong tiap
 * 6 huruf biar bisa turun baris di mana aja; potongan lanjutan ditandai sambung
 * (digambar nempel tanpa spasi). Kata biasa gak dipotong (sambungan potongan
 * kelihatan agak renggang). Emoji dihitung satu (emoji gabungan/skin tone gak kebelah).
 * @returns {{teks: string, sambung: boolean}[]}
 */
const ignPecahKata = (teks) => teks.split(' ').filter(Boolean).flatMap(k => {
    const h = pecahEmoji(k).flatMap(sg => sg.type === 'emoji' ? [sg.value] : [...sg.value]);
    if (h.length <= 12) return [{ teks: k, sambung: false }];
    const out = [];
    for (let i = 0; i < h.length; i += 6) out.push({ teks: h.slice(i, i + 6).join(''), sambung: i > 0 });
    return out;
});

/** Potong teks jadi maks n huruf (emoji dihitung satu) + "…" kalau kepotong. */
function ignPotong(teks, n) {
    const h = pecahEmoji(teks).flatMap(sg => sg.type === 'emoji' ? [sg.value] : [...sg.value]);
    return h.length > n ? h.slice(0, n).join('').trimEnd() + '…' : teks;
}
const ignAcak = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);

/**
 * Kanvas ffmpeg: gambar disusun lapis demi lapis, dirender SEKALI jalan
 * (1 proses ffmpeg, filter_complex). Dipakai .ignotes, .igstory, .sleepcall,
 * .tiktokqc, .waiphone. Teks lewat drawtext + file teks (persis apa adanya), emoji
 * ditempel dari Twemoji (emoji yang sama cukup diunduh sekali).
 * Wajib panggil bersih() di finally.
 */
function kanvasFF(W, H, warna = 'white') {
    const args = ['-v', 'error', '-y'], graph = [], files = [], emojiFiles = [];
    const unduhan = new Map();   // emoji → indeks input (null = gagal diunduh)
    let nInput = 0, last = 'bg';
    graph.push(`color=c=${warna}:s=${W}x${H}:d=1,format=rgba[bg]`);
    const kv = {
        /** Tambah file input, balikin indeksnya. */
        input(p) { args.push('-i', p); return nInput++; },
        teksFile(t) { const f = drawTextFile(t); files.push(f); return f; },
        /** Filter: bikin lingkaran (alpha di luar lingkaran d px = 0). */
        bulat: (d) => `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='255*clip(${d / 2}-hypot(X-${d / 2 - 0.5},Y-${d / 2 - 0.5})+0.5,0,1)'`,
        /** Sumber: kotak w×h warna polos dengan sudut tumpul r. */
        tumpul(w, h, r, warnaIsi) {
            return `color=c=${warnaIsi}:s=${w}x${h}:d=1,${kv.sudut(Math.min(r, h / 2))}`;
        },
        /** Filter: sudut tumpul r px (alpha di luar sudut = 0). */
        sudut: (r) => `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':` +
            `a='255*clip(${r}+0.5-hypot(max(0,max(${r}-X,X-(W-1-${r}))),max(0,max(${r}-Y,Y-(H-1-${r})))),0,1)'`,
        /** Sumber: foto bulat d px; tanpa foto → bulatan abu + huruf depan nama. */
        fotoBulat(foto, nama, d, warnaKosong = '0xc5c7d0') {
            if (foto) return `[${kv.input(foto)}:v]scale=${d}:${d}:force_original_aspect_ratio=increase,crop=${d}:${d},setsar=1,${kv.bulat(d)}`;
            const awal = ([...String(nama)].find(c => /[\p{L}\p{N}]/u.test(c)) || '?').toUpperCase();
            return `color=c=${warnaKosong}:s=${d}x${d}:d=1,drawtext=${dtFont(FONT_INTER_B)}${dtText(kv.teksFile(awal))}:` +
                `fontsize=${Math.round(d * 0.46)}:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2,${kv.bulat(d)}`;
        },
        /** Tempel sumber (label "[x]" atau rantai filter yang diakhiri sumber) di (x, y). */
        tempel(src, x, y) { const lbl = `l${graph.length}`; graph.push(`[${last}]${src}overlay=${Math.round(x)}:${Math.round(y)}:format=rgb[${lbl}]`); last = lbl; },
        /** Bikin sumber dari filter lalu tempel di (x, y). */
        lapis(filter, x, y) { const s = `s${graph.length}`; graph.push(`${filter}[${s}]`); kv.tempel(`[${s}]`, x, y); },
        /** Tempel file gambar (mis. template) di (x, y). */
        gambar(p, x = 0, y = 0) { kv.tempel(`[${kv.input(p)}:v]`, x, y); },
        /** Terapin filter ke seluruh kanvas (mis. drawbox gelapin). */
        saring(f) { const lbl = `l${graph.length}`; graph.push(`[${last}]${f}[${lbl}]`); last = lbl; },
        /** Gambar op dari opsBaris: {text,font,size,color,x,y} / {emoji,x,y,size}. */
        async tulis(daftar) {
            const yAlign = await dtYAlign();
            const draw = daftar.filter(o => o.text).map(o =>
                `drawtext=${dtFont(o.font)}${dtText(kv.teksFile(o.text))}:fontsize=${o.size}:fontcolor=${o.color}:x=${o.x}:y=${o.y}${yAlign}`);
            if (draw.length) kv.saring(draw.join(','));
            for (const o of daftar.filter(o => o.emoji)) {
                if (!unduhan.has(o.emoji)) {
                    let p = null;
                    try { p = await ambilEmoji(o.emoji); emojiFiles.push(p); } catch (e) { console.warn('[emoji] gagal ambil', o.emoji, e.message); }
                    unduhan.set(o.emoji, p ? kv.input(p) : null);
                }
                const idx = unduhan.get(o.emoji);
                if (idx !== null) kv.lapis(`[${idx}:v]scale=${o.size}:${o.size}`, o.x, o.y);
            }
        },
        /** Render ke JPG. */
        async simpan(out) {
            await execFileP('ffmpeg', [...args, '-filter_complex', graph.join(';'), '-map', `[${last}]`,
                '-frames:v', '1', '-pix_fmt', 'yuvj444p', '-q:v', '2', out], { timeout: 60000 });
            if (!fs.existsSync(out) || fs.statSync(out).size < 1000) throw new Error('hasil gambarnya kosong');
            return out;
        },
        bersih() { clean(...files, ...emojiFiles); },
    };
    return kv;
}

/**
 * Susun paragraf (boleh emoji): pilih ukuran terbesar dari daftar px yang muat
 * ≤ maksBaris baris selebar maksW. Kata panjang dipotong (ignPecahKata).
 * kaliSpasi: pengali jarak antarkata (bawaan 1).
 */
async function susunParagraf(teks, { font, px: daftarPx, maksW, maksBaris, spasi, errPanjang, kaliSpasi = 1 }) {
    const kata = ignPecahKata(teks);
    const REF = daftarPx[0];
    const M = await ignUkurKata(kata.map(x => x.teks), font, REF);
    M.space *= kaliSpasi;   // kaliSpasi > 1 = jarak antarkata lebih lega (mis. niru font iPhone)
    // jarak(i) = jarak sebelum kata ke-i kalau masih sebaris (potongan sambung: rapet).
    const jarak = (i, k) => (kata[i].sambung ? M.gap : M.space) * k;
    const bungkus = (k) => {
        const lines = [[]];
        let cur = 0;
        M.words.forEach((w, i) => {
            const ww = w.w * k, sp = jarak(i, k);
            if (lines[lines.length - 1].length && cur + sp + ww > maksW) { lines.push([]); cur = 0; }
            cur += (lines[lines.length - 1].length ? sp : 0) + ww;
            lines[lines.length - 1].push(i);
        });
        return lines;
    };
    let px = daftarPx[daftarPx.length - 1], baris = bungkus(px / REF);
    for (const s of daftarPx) { const l = bungkus(s / REF); if (l.length <= maksBaris) { px = s; baris = l; break; } }
    if (baris.length > maksBaris) throw new Error(errPanjang || 'teksnya kepanjangan');
    const k = px / REF, lh = px * spasi;
    const lebar = baris.map(idx => idx.reduce((a, j, n) => a + M.words[j].w * k + (n ? jarak(j, k) : 0), 0));
    return { M, k, px, lh, baris, lebar, jarak, lebarMaks: Math.max(...lebar), tinggi: baris.length * lh, font };
}

/** Taruh paragraf hasil susunParagraf: x = kiri (rata kiri) atau tengah (rata tengah), y = atas baris pertama. */
function opsParagraf(ops, P, x, y, warna, rata = 'kiri') {
    P.baris.forEach((idx, i) => {
        let bx = rata === 'tengah' ? x - P.lebar[i] / 2 : x;
        idx.forEach((j, n) => {
            if (n) bx += P.jarak(j, P.k);
            opsBaris(ops, P.M, [P.M.words[j]], P.k, bx, 0, y + i * P.lh + (P.lh - P.M.refH * P.k) / 2,
                { font: P.font, size: P.px, color: warna });
            bx += P.M.words[j].w * P.k;
        });
    });
}

/** Teks satu baris di tengah x, tengah huruf patokan di y (boleh emoji). Kekecilin kalau > maksW. */
async function opsSebaris(ops, teks, { font, px, x, y, warna, maksW = Infinity, rata = 'tengah' }) {
    const u = await ignUkur(teks, font, px);
    const k = Math.min(1, maksW / Math.max(1, u.w));
    const x0 = rata === 'tengah' ? x - u.w * k / 2 : x;
    opsBaris(ops, u.M, u.M.words, k, x0, u.M.space * k, y - u.M.refH * k / 2, { font, size: Math.round(px * k), color: warna });
    return u.w * k;
}

/**
 * @param {{foto: string|null, nama: string, pesan: string, detik: number, out: string}} o
 *        foto = path gambar foto profil; null → bulatan abu + huruf depan nama.
 */
async function bikinIgNotes({ foto, nama, pesan, detik, out }) {
    if (!fs.existsSync(IGN_TEMPLATE)) throw new Error('file assets/ignotes/template.png belum ada di bot');
    const opsAtas = [], ops = [];

    // Hiasan deretan atas: nama acak, inisial, warna, note pendek (yang terakhir kepotong, tanpa note).
    const lain = ignAcak(IGN_NAMA_ACAK, 3);
    const warna = ignAcak(IGN_WARNA, 3);
    const catatLain = ignAcak(IGN_CATAT_ACAK, 2);
    // Potongan note si pembuat: kata-kata awal sampai ±9 huruf, terus "...".
    const kataAwal = pesan.split(' ');
    let catatPembuat = ignPotong(kataAwal[0], 9).replace(/…$/, '');
    for (let i = 1; i < kataAwal.length && [...`${catatPembuat} ${kataAwal[i]}`].length <= 9; i++) catatPembuat += ' ' + kataAwal[i];
    if (catatPembuat !== pesan) catatPembuat += '...';

    const [kN, kS, kB, P, kL, kC, ukurLain] = await Promise.all([
        ignUkur(nama, FONT_INTER_B, IGN.KEPALA_PX),
        ignUkur(`· ${detik} detik`, FONT_INTER, IGN.KEPALA_PX),
        ignUkur(`Balas ke ${ignPotong(nama.split(' ')[0], 16)}`, FONT_INTER, IGN.BALAS_PX),
        susunParagraf(pesan, { font: FONT_INTER, px: IGN.TEKS_PX, maksW: IGN.BUB_TEKS_MAX, maksBaris: IGN.BARIS_MAKS,
            spasi: IGN.SPASI, errPanjang: 'pesannya kepanjangan buat gelembung note' }),
        ignUkur(ignPotong(nama, IGN.LABEL_MAKS), FONT_INTER, IGN.LABEL_PX),
        ignUkur(catatPembuat, FONT_INTER, IGN.CATAT_PX),
        ukurTeks(catatLain, FONT_INTER, IGN.CATAT_PX),
    ]);

    // ── Deretan atas ──
    const bulatan = [];   // { x, isi: 'foto' | {warna, inisial} }
    const catatan = [];   // gelembung kecil di atas bulatan: { cx, w }
    let iLain = 0;
    IGN.BARIS_X.forEach((cx, i) => {
        const x = cx - IGN.BARIS_D / 2;
        if (i === IGN.BARIS_PEMBUAT) {
            bulatan.push({ x, isi: 'foto' });
            opsBaris(opsAtas, kL.M, kL.M.words, 1, cx - kL.w / 2, kL.M.space, IGN.LABEL_Y - kL.M.refH / 2,
                { font: FONT_INTER, size: IGN.LABEL_PX, color: '0x262626' });
            catatan.push({ cx, w: kC.w });
            opsBaris(opsAtas, kC.M, kC.M.words, 1, cx - kC.w / 2, kC.M.space, IGN.CATAT_Y - kC.M.refH / 2,
                { font: FONT_INTER, size: IGN.CATAT_PX, color: '0x262626' });
            return;
        }
        const label = lain[iLain], c = catatLain[iLain];
        const huruf = label.replace(/[^a-z]/g, '');
        const inisial = (huruf[0] + (label.split(/[._]/)[1]?.[0] || huruf[1] || '')).toUpperCase();
        bulatan.push({ x, isi: { warna: warna[iLain], inisial } });
        // Teks polos tanpa emoji → ditengahin langsung pakai text_w drawtext.
        opsAtas.push({ text: label, font: FONT_INTER, size: IGN.LABEL_PX, color: '0x262626',
            x: `${cx}-text_w/2`, y: Math.round(IGN.LABEL_Y - kL.M.refH / 2 - kL.M.refTop) });
        const uc = ukurLain[iLain];
        if (i < IGN.BARIS_X.length - 1 && c && uc) {
            catatan.push({ cx, w: uc.w });
            opsAtas.push({ text: c, font: FONT_INTER, size: IGN.CATAT_PX, color: '0x262626',
                x: `${cx}-text_w/2`, y: Math.round(IGN.CATAT_Y - kC.M.refH / 2 - kC.M.refTop) });
        }
        iLain++;
    });

    // ── Kepala: nama tebal hitam + "· N detik" abu, di tengah. Kekecilan kalau kepanjangan. ──
    const sela = kN.M.space * 1.8;   // jarak nama ke "·" agak lega kayak aslinya
    const kk = Math.min(1, IGN.KEPALA_MAX / (kN.w + sela + kS.w));
    const lebarKepala = (kN.w + sela + kS.w) * kk;
    const yKepala = IGN.KEPALA_Y - kN.M.refH * kk / 2;
    let x = (IGN.W - lebarKepala) / 2;
    opsBaris(ops, kN.M, kN.M.words, kk, x, kN.M.space * kk, yKepala, { font: FONT_INTER_B, size: Math.round(IGN.KEPALA_PX * kk), color: '0x262626' });
    x += (kN.w + sela) * kk;
    opsBaris(ops, kS.M, kS.M.words, kk, x, kS.M.space * kk, yKepala, { font: FONT_INTER, size: Math.round(IGN.KEPALA_PX * kk), color: '0x9b9ba6' });

    // ── "Balas ke ..." di kolom balas. ──
    const kb = Math.min(1, IGN.BALAS_MAX / kB.w);
    opsBaris(ops, kB.M, kB.M.words, kb, IGN.BALAS_X, kB.M.space * kb, IGN.BALAS_Y - kB.M.refH * kb / 2,
        { font: FONT_INTER, size: Math.round(IGN.BALAS_PX * kb), color: '0xa8a8b3' });

    // ── Isi note (rata kiri) di gelembung ──
    const bw = Math.round(Math.max(P.lebarMaks, 60) + IGN.BUB_PADX * 2);
    const bh = Math.round(P.tinggi + IGN.BUB_PADY * 2);
    const by = Math.round(Math.min(Math.max(IGN.AV_CY + IGN.BUB_GESER - bh / 2, IGN.BUB_ATAS), IGN.BUB_BAWAH - bh));
    opsParagraf(ops, P, IGN.BUB_X + IGN.BUB_PADX, by + IGN.BUB_PADY, '0x262626');

    // ── Rakit gambar ──
    const kv = kanvasFF(IGN.W, IGN.H);
    try {
        const A = IGN.AV, D = IGN.BARIS_D;
        const titik = (cx, cy, d, dalam) => {
            kv.lapis(`color=c=white:s=${d}x${d}:d=1,${kv.bulat(d)}`, cx - d / 2, cy - d / 2);
            kv.lapis(`color=c=0x7386ad:s=${dalam}x${dalam}:d=1,${kv.bulat(dalam)}`, cx - dalam / 2, cy - dalam / 2);
        };
        // Deretan atas: bulatan, gelembung note kecil, teks
        for (const b of bulatan) {
            if (b.isi === 'foto') {
                kv.lapis(kv.fotoBulat(foto, nama, D), b.x, IGN.BARIS_CY - D / 2);
                titik(b.x + D * 0.85, IGN.BARIS_CY + D * 0.35, 42, 32);
            } else kv.lapis(`color=c=${b.isi.warna}:s=${D}x${D}:d=1,drawtext=${dtFont(FONT_INTER_B)}${dtText(kv.teksFile(b.isi.inisial))}:` +
                `fontsize=64:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2,${kv.bulat(D)}`, b.x, IGN.BARIS_CY - D / 2);
        }
        for (const c of catatan) {
            const w = Math.round(c.w + 36);
            kv.lapis(kv.tumpul(w, IGN.CATAT_H, IGN.CATAT_H / 2, '0xefeff2'), Math.min(Math.max(c.cx - w / 2, 8), IGN.W - 8 - w), IGN.CATAT_Y - IGN.CATAT_H / 2);
        }
        await kv.tulis(opsAtas);
        // Gelapin seluruhnya; bagian bawah ketutup lembar putih template.
        kv.saring(`drawbox=x=0:y=0:w=iw:h=ih:color=${IGN.GELAP}:t=fill`);
        kv.gambar(IGN_TEMPLATE);
        // Lembar balasan: cincin abu + foto profil + titik, gelembung note, teks
        const dLuar = A + 2 * (IGN.CELAH + IGN.CINCIN), dPutih = A + 2 * IGN.CELAH;
        kv.lapis(`color=c=${IGN.CINCIN_WARNA}:s=${dLuar}x${dLuar}:d=1,${kv.bulat(dLuar)}`, IGN.AV_X + A / 2 - dLuar / 2, IGN.AV_CY - dLuar / 2);
        kv.lapis(`color=c=white:s=${dPutih}x${dPutih}:d=1,${kv.bulat(dPutih)}`, IGN.AV_X + A / 2 - dPutih / 2, IGN.AV_CY - dPutih / 2);
        kv.lapis(kv.fotoBulat(foto, nama, A), IGN.AV_X, IGN.AV_CY - A / 2);
        titik(IGN.TITIK_X, IGN.TITIK_Y, IGN.TITIK_D, IGN.TITIK_DALAM);
        kv.lapis(kv.tumpul(bw, bh, IGN.BUB_R, '0xeceef9'), IGN.BUB_X, by);
        await kv.tulis(ops);
        return await kv.simpan(out);
    } finally { kv.bersih(); }
}

// ============================================================
//  LAYAR TIRUAN BUAT LUCU-LUCUAN (.igstory, .sleepcall, .tiktokqc, .waiphone)
// ============================================================
// Template statisnya di assets/layar/: igstory & tiktokqc dibikin buat_template.py
// (ikon & pola latar digambar sendiri, tanpa logo aplikasinya); sleepcall.jpg &
// waiphone.jpg dari screenshot kiriman owner (buat_sleepcall.py, buat_waiphone.py).
// Angka posisi di sini harus sama dengan template. Foto profil: foto yang dikirim/di-reply, kalau
// gak ada foto profil WA pengirim, kalau gak ada juga huruf depan nama.
const LAYAR_DIR = path.join(__dirname, 'assets', 'layar');
const LAYAR_FILE = (nama) => {
    const p = path.join(LAYAR_DIR, nama);
    if (!fs.existsSync(p)) throw new Error(`file assets/layar/${nama} belum ada di bot`);
    return p;
};

// .igstory — story IG (layar hitam, foto + nama di atas, teks di tengah)
const IGS = {
    W: 1080, H: 1920,
    AV: 96, AV_X: 28, AV_CY: 118,
    NAMA_X: 142, NAMA_PX: 36, NAMA_MAX: 620,
    TEKS_PX: [64, 56, 50, 44, 38, 34], TEKS_MAX: 920, BARIS_MAKS: 14, SPASI: 1.3, TEKS_CY: 950,
    NAMA_MAKS: 30, TEKS_MAKS: 250,
};
async function bikinIgStory({ foto, nama, teks, jam, out }) {
    const tpl = LAYAR_FILE('igstory.png');
    const ops = [];
    const P = await susunParagraf(teks, { font: FONT_INTER_B, px: IGS.TEKS_PX, maksW: IGS.TEKS_MAX, maksBaris: IGS.BARIS_MAKS, spasi: IGS.SPASI });
    const wNama = await opsSebaris(ops, nama, { font: FONT_INTER_B, px: IGS.NAMA_PX, x: IGS.NAMA_X, y: IGS.AV_CY, warna: 'white', maksW: IGS.NAMA_MAX, rata: 'kiri' });
    await opsSebaris(ops, `${jam} j`, { font: FONT_INTER, px: IGS.NAMA_PX, x: IGS.NAMA_X + wNama + 18, y: IGS.AV_CY, warna: '0xb3b3b3', rata: 'kiri' });
    opsParagraf(ops, P, IGS.W / 2, IGS.TEKS_CY - P.tinggi / 2, 'white', 'tengah');
    const kv = kanvasFF(IGS.W, IGS.H, 'black');
    try {
        kv.gambar(tpl);
        kv.lapis(kv.fotoBulat(foto, nama, IGS.AV, '0x555555'), IGS.AV_X, IGS.AV_CY - IGS.AV / 2);
        await kv.tulis(ops);
        return await kv.simpan(out);
    } finally { kv.bersih(); }
}

// .sleepcall — layar telepon WA yang lagi nyambung. Latarnya screenshot asli
// kiriman owner (sleepcall.jpg, nama/baris e2e/foto lamanya udah dihapus, lihat
// buat_sleepcall.py); bot tinggal nulis nama, durasi, dan foto di posisi aslinya.
const SLC = {
    W: 1080, H: 2340,
    NAMA_Y: 140, NAMA_PX: 30, NAMA_MAX: 760,      // tengah huruf nama (asli: huruf 129–151)
    DUR_Y: 177, DUR_PX: 25,                        // ganti baris "End-to-end encrypted" (164–190)
    AV: 360, AV_X: 360, AV_Y: 839,                 // foto bulat asli: (360,839), d ±359
    JAM_KANAN: 122, JAM_Y: 60, JAM_PX: 26,         // jam status bar rata kanan (asli "7:38": tinta x 69–122, y 50–68)
    NAMA_MAKS: 30,
};
/**
 * Jam status bar HP (12 jam tanpa AM/PM, kayak screenshot aslinya), mis. "11:23".
 * teks kosong = jam sekarang WIB. Terima "23:15", "11.23", "11:23 pm", "10:09".
 * @returns {string|null} null kalau formatnya salah
 */
function jamStatusBar(teks) {
    let j, m;
    if (!teks) {
        const d = new Date(Date.now() + 7 * 3600e3);
        [j, m] = [d.getUTCHours(), d.getUTCMinutes()];
    } else {
        const c = String(teks).trim().match(/^(\d{1,2})[:.](\d{2})\s*([ap])?\.?\s*m?\.?$/i);
        if (!c) return null;
        [j, m] = [Number(c[1]), Number(c[2])];
        if (m > 59 || j > 23 || (c[3] && (j < 1 || j > 12))) return null;
    }
    return `${j % 12 || 12}:${String(m).padStart(2, '0')}`;
}
async function bikinSleepcall({ foto, nama, durasi, jam, out }) {
    const tpl = LAYAR_FILE('sleepcall.jpg');
    // Roboto belum ke-download? pakai Inter biar tetap jadi (cuma sedikit lebih lebar)
    const robot = fs.existsSync(FONT_ROBOTO_M) && fs.existsSync(FONT_ROBOTO);
    const ops = [];
    await Promise.all([
        opsSebaris(ops, nama, { font: robot ? FONT_ROBOTO_M : FONT_INTER_B, px: SLC.NAMA_PX, x: SLC.W / 2, y: SLC.NAMA_Y, warna: 'white', maksW: SLC.NAMA_MAX }),
        opsSebaris(ops, durasi, { font: robot ? FONT_ROBOTO : FONT_INTER, px: SLC.DUR_PX, x: SLC.W / 2, y: SLC.DUR_Y, warna: '0x8f9498' }),
    ]);
    const fJam = FONT_INTER_B;   // jam status bar lebih tebal dari Roboto Medium, Inter SemiBold paling mirip
    const lebarJam = (await ignUkur(jam, fJam, SLC.JAM_PX)).w;
    await opsSebaris(ops, jam, { font: fJam, px: SLC.JAM_PX, x: SLC.JAM_KANAN - lebarJam, y: SLC.JAM_Y, warna: 'white', rata: 'kiri' });
    const kv = kanvasFF(SLC.W, SLC.H, '0x0b141a');
    try {
        kv.gambar(tpl);
        kv.lapis(kv.fotoBulat(foto, nama, SLC.AV, '0x6b7c85'), SLC.AV_X, SLC.AV_Y);
        await kv.tulis(ops);
        return await kv.simpan(out);
    } finally { kv.bersih(); }
}

// .tiktokqc — pesan chat TikTok yang lagi ditekan lama (bar reaksi + menu)
const TQC = {
    W: 1080, H: 1500,
    AV: 84, AV_X: 34, BUB_X: 138, BUB_BAWAH: 836, BUB_PADX: 30, BUB_PADY: 22, BUB_R: 30,
    TEKS_PX: [40, 36, 32, 28, 25, 22], TEKS_MAX: 700, BARIS_MAKS: 7, SPASI: 1.4,
    REAKSI_X: 60, REAKSI_SELA: 18, REAKSI_BAYANG: 20,   // reaksi.png punya pinggiran bayangan 20px
    TEKS_MAKS: 200,
};
async function bikinTiktokQc({ foto, nama, teks, out }) {
    const tpl = LAYAR_FILE('tiktokqc.png'), reaksi = LAYAR_FILE('reaksi.png');
    const ops = [];
    const P = await susunParagraf(teks, { font: FONT_INTER, px: TQC.TEKS_PX, maksW: TQC.TEKS_MAX, maksBaris: TQC.BARIS_MAKS, spasi: TQC.SPASI });
    const bw = Math.round(Math.max(P.lebarMaks, 40) + TQC.BUB_PADX * 2);
    const bh = Math.round(P.tinggi + TQC.BUB_PADY * 2);
    const by = TQC.BUB_BAWAH - bh;
    opsParagraf(ops, P, TQC.BUB_X + TQC.BUB_PADX, by + TQC.BUB_PADY, '0x161823');
    const kv = kanvasFF(TQC.W, TQC.H);
    try {
        kv.gambar(tpl);
        kv.gambar(reaksi, TQC.REAKSI_X - TQC.REAKSI_BAYANG, by - TQC.REAKSI_SELA - 156 + TQC.REAKSI_BAYANG);
        kv.lapis(kv.fotoBulat(foto, nama, TQC.AV), TQC.AV_X, by);
        kv.lapis(kv.tumpul(bw, bh, TQC.BUB_R, '0xefeff1'), TQC.BUB_X, by);
        await kv.tulis(ops);
        return await kv.simpan(out);
    } finally { kv.bersih(); }
}

// .waiphone — pesan WhatsApp iPhone yang lagi ditekan lama (bar emoji di atas,
// menu di bawah). Latar = screenshot asli kiriman owner (buat_waiphone.py):
// bar emoji & gelembungnya dihapus, digambar ulang di sini. Menu tetap di
// tempatnya; pesan panjang bikin gelembung + bar emoji naik ke atas.
const WAI = {
    W: 736, H: 1308,
    BUB_X: 31, BUB_BAWAH: 621, BUB_R: 18, BUB_WARNA: '0x272b2a',
    PAD_KIRI: 20, PAD_KANAN: 21, PAD_Y: 11,
    TEKS_PX: [28, 25, 22], TEKS_MAX: 539, BARIS_MAKS: 10, SPASI: 1.3,
    KALI_SPASI: 1.2,                         // spasi antarkata di screenshot ±12px, Inter 28px cuma ±10
    JAM_PX: 20, JAM_SELA: 25, JAM_DARI_BAWAH: 21, JAM_TURUN: 22, JAM_WARNA: '0x9b9fa0',
    REAKSI_X: 29, REAKSI_ATAS: 129,          // waiphone_reaksi.png: 584x109, atasnya 129px di atas gelembung
    TEKS_MAKS: 300,
    // pesan gambar: gambar selebar GBR_W di dalam gelembung (pinggiran GBR_PAD), caption di bawahnya
    GBR_W: 420, GBR_PAD: 6, GBR_R: 13, GBR_MIN_H: 160, GBR_CAP_ATAS: 2, GBR_BARIS_MAKS: 5,
    BUB_MAX_H: 440,                          // biar bar emoji gak lewat atas layar (atasnya ≥ 50px)
};
/** Jam WIB gaya iPhone 12 jam, mis. "2.01 PM" (tanpa Intl, biar aman di Node tanpa data zona waktu). */
const jamIphone = () => {
    const d = new Date(Date.now() + 7 * 3600e3), j = d.getUTCHours();
    return `${j % 12 || 12}.${String(d.getUTCMinutes()).padStart(2, '0')} ${j < 12 ? 'AM' : 'PM'}`;
};
/** Ukuran gambar [lebar, tinggi] lewat ffprobe. */
async function ukuranGambar(p) {
    const stdout = await execFileP('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height',
        '-of', 'csv=p=0:s=x', p], { timeout: 20000 });
    const [w, h] = String(stdout).trim().split('x').map(Number);
    if (!(w > 0 && h > 0)) throw new Error('ukuran gambarnya gak kebaca');
    return [w, h];
}
/**
 * @param {{teks: string, jam: string, gambar?: string|null, out: string}} o
 *        gambar = path gambar (pesan gambar, teks jadi caption; teks boleh kosong).
 */
async function bikinWaIphone({ teks, jam, gambar = null, out }) {
    const tpl = LAYAR_FILE('waiphone.jpg'), reaksi = LAYAR_FILE('waiphone_reaksi.png');
    const gbw = WAI.GBR_W + WAI.GBR_PAD * 2;                   // lebar gelembung pesan gambar
    const teksMax = gambar ? gbw - WAI.PAD_KIRI - WAI.PAD_KANAN : WAI.TEKS_MAX;
    const [P, J, uk] = await Promise.all([
        teks ? susunParagraf(teks, { font: FONT_INTER, px: WAI.TEKS_PX, maksW: teksMax,
            maksBaris: gambar ? WAI.GBR_BARIS_MAKS : WAI.BARIS_MAKS, spasi: WAI.SPASI, kaliSpasi: WAI.KALI_SPASI,
            errPanjang: gambar ? 'captionnya kepanjangan buat pesan gambar' : undefined }) : null,
        ignUkur(jam, FONT_INTER, WAI.JAM_PX),
        gambar ? ukuranGambar(gambar) : null,
    ]);
    // Jam nempel di kanan baris terakhir kalau muat; kalau gak, turun ke bawah.
    const akhir = P ? P.lebar[P.lebar.length - 1] + WAI.JAM_SELA + J.w : 0;
    const sebaris = akhir <= teksMax;
    const tinggiTeks = P ? Math.round(P.tinggi + (sebaris ? 0 : WAI.JAM_TURUN)) : 0;
    let bw, bh, gh = 0;
    if (gambar) {
        // tinggi gambar ikut rasio aslinya, dipotong (tengah) kalau kepanjangan
        const atasTeks = P ? WAI.GBR_CAP_ATAS + tinggiTeks + WAI.PAD_Y : WAI.GBR_PAD;
        const maksGh = WAI.BUB_MAX_H - WAI.GBR_PAD - atasTeks;
        gh = Math.round(Math.max(WAI.GBR_MIN_H, Math.min(maksGh, WAI.GBR_W * uk[1] / uk[0])));
        bw = gbw;
        bh = WAI.GBR_PAD + gh + atasTeks;
    } else {
        bw = Math.round(Math.max(P.lebarMaks, sebaris ? akhir : J.w) + WAI.PAD_KIRI + WAI.PAD_KANAN);
        bh = tinggiTeks + WAI.PAD_Y * 2;
    }
    const by = WAI.BUB_BAWAH - bh;
    const ops = [];
    if (P) opsParagraf(ops, P, WAI.BUB_X + WAI.PAD_KIRI, gambar ? by + WAI.GBR_PAD + gh + WAI.GBR_CAP_ATAS : by + WAI.PAD_Y, 'white');
    if (gambar && !P) {
        // tanpa caption: jam putih di pojok kanan bawah gambar (pakai bayangan biar kebaca)
        const jx = WAI.BUB_X + bw - WAI.GBR_PAD - 14 - J.w, jy = by + WAI.GBR_PAD + gh - 18;
        for (const [d, warna] of [[1, '0x000000'], [0, 'white']])
            await opsSebaris(ops, jam, { font: FONT_INTER, px: WAI.JAM_PX, x: jx + d, y: jy + d, warna, rata: 'kiri' });
    } else {
        await opsSebaris(ops, jam, { font: FONT_INTER, px: WAI.JAM_PX, x: WAI.BUB_X + bw - WAI.PAD_KANAN - J.w,
            y: WAI.BUB_BAWAH - WAI.JAM_DARI_BAWAH, warna: WAI.JAM_WARNA, rata: 'kiri' });
    }
    const kv = kanvasFF(WAI.W, WAI.H, 'black');
    try {
        kv.gambar(tpl);
        kv.gambar(reaksi, WAI.REAKSI_X, by - WAI.REAKSI_ATAS);
        kv.lapis(kv.tumpul(bw, bh, WAI.BUB_R, WAI.BUB_WARNA), WAI.BUB_X, by);
        if (gambar) kv.lapis(`[${kv.input(gambar)}:v]scale=${WAI.GBR_W}:${gh}:force_original_aspect_ratio=increase,` +
            `crop=${WAI.GBR_W}:${gh},setsar=1,${kv.sudut(WAI.GBR_R)}`, WAI.BUB_X + WAI.GBR_PAD, by + WAI.GBR_PAD);
        await kv.tulis(ops);
        return await kv.simpan(out);
    } finally { kv.bersih(); }
}

// .mlrank — lobby game dengan banner rank (buat lucu-lucuan / bahan video JJ).
// Gambar-gambarnya kiriman owner (screenshot lobby + aset banner, bingkai, plat
// nama, lambang rank) dan SENGAJA gak ikut repo (assets/ml/ ada di .gitignore):
// owner nyalin sendiri ke HP. Bot cuma numpuk foto, nickname, & bintang di atasnya.
const ML_DIR = path.join(__dirname, 'assets', 'ml');
const ML_FILE = (nama) => {
    const p = path.join(ML_DIR, nama);
    if (!fs.existsSync(p)) throw new Error(`gambar assets/ml/${nama} belum dipasang di HP bot`);
    return p;
};
const ML = {
    W: 1671, H: 2212,
    KOL_X: 835,                                    // tengah kolom pemain yang tengah
    BANNER_W: 460, BANNER_Y: 330, BANNER_ASLI: [484, 1264],
    PING_Y: 392, PING_PX: 34, PING_WARNA: '0x4fe05c',
    BINGKAI_W: 330, BINGKAI_Y: 455, BINGKAI_ASLI: 646,
    FOTO: [122, 110, 404, 441],                    // kotak foto = kotak lubang bingkai (ukuran asli, x 124–523 y 112–548) + 2px
    BENDERA: '🇮🇩', BENDERA_PX: 64, BENDERA_X: 22, BENDERA_Y: 40,   // dari pojok kiri atas bingkai
    PLAT_Y: 790, PLAT_H: 70, PLAT_ASLI_H: 79, PLAT_W: [198, 258, 270, 371, 432, 531, 584],   // lebar asli plat1..7 (urut)
    PLAT_FILE: [1, 2, 3, 4, 5, 7, 6],              // nomor file sesuai urutan PLAT_W
    PLAT_TEKS_KIRI: 100, PLAT_TEKS_KANAN: 28, NAMA_PX: 34, PLAT_MAX_W: 470,
    LAMBANG_W: 270, LAMBANG_Y: 875, LAMBANG_ASLI: [621, 742],
    RANK: 'Mythical Immortal', RANK_Y: 1236, RANK_PX: 38, RANK_WARNA: '0xf7d98f',
    BINTANG_Y: 1292, BINTANG_PX: 38,
    BAYANG: '0x2a1606',
    NAMA_MAKS: 20,
};
async function bikinMlRank({ foto, nama, ping, bintang, out }) {
    nama = nama.normalize('NFKC');   // huruf hias (𝓐𝓴𝓪…) → huruf biasa; yang gak ada di font jadi kotak
    const kB = ML.BANNER_W / ML.BANNER_ASLI[0], bh = Math.round(ML.BANNER_ASLI[1] * kB);
    const kF = ML.BINGKAI_W / ML.BINGKAI_ASLI, fx = ML.KOL_X - ML.BINGKAI_W / 2;
    const kL = ML.LAMBANG_W / ML.LAMBANG_ASLI[0], lh = Math.round(ML.LAMBANG_ASLI[1] * kL);
    const kP = ML.PLAT_H / ML.PLAT_ASLI_H;
    const N = await ignUkur(nama, FONT_INTER_B, ML.NAMA_PX);
    // plat terkecil yang muat nickname-nya (gak ada yang muat: plat terpanjang yang masih selebar banner + tulisan dikecilin)
    const muat = ML.PLAT_W.map((w, i) => i).filter(i => ML.PLAT_W[i] * kP <= ML.PLAT_MAX_W);
    const ruang = (i) => (ML.PLAT_W[i] - ML.PLAT_TEKS_KIRI - ML.PLAT_TEKS_KANAN) * kP;
    const ip = muat.find(i => ruang(i) >= N.w) ?? muat[muat.length - 1];
    const pw = Math.round(ML.PLAT_W[ip] * kP), px = ML.KOL_X - pw / 2;
    const ops = [];
    await opsSebaris(ops, nama, { font: FONT_INTER_B, px: ML.NAMA_PX, x: px + ML.PLAT_TEKS_KIRI * kP, y: ML.PLAT_Y + ML.PLAT_H / 2,
        warna: 'white', maksW: ruang(ip), rata: 'kiri' });
    for (const [d, warna] of [[2, '0x0a1f0c'], [0, ML.PING_WARNA]])   // bayangan gelap biar kebaca di atas emas
        await opsSebaris(ops, `${ping}ms`, { font: FONT_INTER_B, px: ML.PING_PX, x: ML.KOL_X + d, y: ML.PING_Y + d, warna });
    for (const [d, warna, warnaB] of [[3, ML.BAYANG, ML.BAYANG], [0, ML.RANK_WARNA, 'white']]) {   // nama rank & bintang di bawah lambang
        await opsSebaris(ops, ML.RANK, { font: FONT_INTER_B, px: ML.RANK_PX, x: ML.KOL_X + d, y: ML.RANK_Y + d, warna, maksW: ML.BANNER_W - 40 });
        await opsSebaris(ops, `★ ${bintang}`, { font: FONT_INTER_B, px: ML.BINTANG_PX, x: ML.KOL_X + d, y: ML.BINTANG_Y + d, warna: warnaB });
    }
    ops.push({ emoji: ML.BENDERA, x: fx + ML.BENDERA_X, y: ML.BINGKAI_Y + ML.BENDERA_Y, size: ML.BENDERA_PX });
    const [fX, fY, fW, fH] = ML.FOTO.map(v => Math.round(v * kF));
    const kv = kanvasFF(ML.W, ML.H, 'black');
    try {
        kv.gambar(ML_FILE('lobby.jpg'));
        kv.lapis(`[${kv.input(ML_FILE('banner.png'))}:v]scale=${ML.BANNER_W}:${bh}`, ML.KOL_X - ML.BANNER_W / 2, ML.BANNER_Y);
        if (foto) kv.lapis(`[${kv.input(foto)}:v]scale=${fW}:${fH}:force_original_aspect_ratio=increase,crop=${fW}:${fH},setsar=1`, fx + fX, ML.BINGKAI_Y + fY);
        else {
            const awal = ([...nama].find(c => /[A-Za-z0-9]/.test(c)) || '?').toUpperCase();
            kv.lapis(`color=c=0x1d2a4a:s=${fW}x${fH}:d=1,drawtext=${dtFont(FONT_INTER_B)}${dtText(kv.teksFile(awal))}:` +
                `fontsize=${Math.round(fH * 0.5)}:fontcolor=white:x=(w-text_w)/2:y=(h-text_h)/2`, fx + fX, ML.BINGKAI_Y + fY);
        }
        kv.lapis(`[${kv.input(ML_FILE('bingkai.png'))}:v]scale=${ML.BINGKAI_W}:-1`, fx, ML.BINGKAI_Y);
        kv.lapis(`[${kv.input(ML_FILE(`plat${ML.PLAT_FILE[ip]}.png`))}:v]scale=${pw}:${ML.PLAT_H}`, px, ML.PLAT_Y);
        kv.lapis(`[${kv.input(ML_FILE('lambang.png'))}:v]scale=${ML.LAMBANG_W}:${lh}`, ML.KOL_X - ML.LAMBANG_W / 2, ML.LAMBANG_Y);
        await kv.tulis(ops);
        return await kv.simpan(out);
    } finally { kv.bersih(); }
}

// ============================================================
//  GAME HTML DI DALAM CHAT (.game)
// ============================================================
// Game HTML dikirim sebagai kartu "AI rich response" yang dirender WhatsApp
// langsung di gelembung chat. Format ini TIDAK resmi/terdokumentasi: diambil dari
// fork Baileys komunitas (GamesWhats & Yudzxml/Baileys) yang membongkar format WA:
//   botForwardedMessage.message.richResponseMessage.unifiedResponse.data
//   = JSON { response_id, sections:[{ view_model:{ primitive:{
//       __typename:'GenAIaeacdsnwHtmlPrimitive', payload:<html>, trusted_sources:[] },
//       __typename:'GenAISingleLayoutViewModel' } }] }  (dikirim base64)
// Menurut fork-fork itu cuma dirender di WhatsApp Android versi baru; WA Web/Desktop
// cuma nampilin teks judulnya. WA bisa ngubah/matiin format ini kapan aja.
const GAME_DIR     = path.join(__dirname, 'assets', 'games');
// Game yang kartunya dikirim apa adanya (gak ada data dari bot).
const GAME_STATIS  = {
    '.akanerun': { file: 'akane-run.html', nama: 'Akane Run',  ket: 'kucing lari di atap, lompat & dash ngumpulin bintang',
                   judul: '🎮 Akane Run · buka di WhatsApp Android buat main' },
    '.zombie':   { file: 'zombie.html',    nama: 'Dead Floor', ket: 'kekunci di gedung gelap, bertahan dari wave zombie',
                   judul: '🧟 Dead Floor · buka di WhatsApp Android buat main' },
    // Kartu tes: ngecek kartu bisa nyambung ke internet (relay ntfy.sh) atau gak. Gak muncul di daftar .game.
    '.tesgame':  { file: 'tes-koneksi.html', nama: 'Tes koneksi', sembunyi: true,
                   judul: '🔌 Tes koneksi kartu game · buka di WhatsApp Android' },
};
const RICH_BOT_JID   = env('RICH_BOT_JID') || '867051314767696@bot';   // nilai bawaan dari GamesWhats (kosong di .env = pakai ini)

// opsi.url      : alamat https yang dijadiin "asal" (origin) halaman di kartu. Tanpa ini
//                 kartu jalan di origin null. Format dari fork Baileys Yudzxml (htmlSection
//                 `url`); katanya bikin WebSocket/fetch jalan — masih dites lewat .tesgame 3/4.
// opsi.embedded : HTML ditaruh di embedded_screens (lembar bawah), bukan langsung di kartu;
//                 opsi.layar = judul lembarnya.
async function kirimGameHtml(sock, jid, html, judul, trustedSources = [], opsi = {}) {
    if (!sock.user?.id) throw new Error('bot belum login');
    const { url, embedded = false, layar = 'Game' } = opsi;
    // __NOMOR_BOT__ di HTML diganti nomor bot (dipakai kartu tes buat link wa.me ke chat bot).
    html = html.replace(/__NOMOR_BOT__/g, String(sock.user.id).split('@')[0].split(':')[0].replace(/\D/g, ''));
    const responseId = `game-${Date.now()}-${randomBytes(4).toString('hex')}`;
    const bagianHtml = {
        ...(url || embedded ? { __typename: 'GenAIUnifiedResponseSection' } : {}),
        view_model: {
            primitive: { __typename: 'GenAIaeacdsnwHtmlPrimitive', payload: html, ...(url ? { url } : {}), trusted_sources: trustedSources },
            __typename: 'GenAISingleLayoutViewModel',
        },
    };
    const isi = embedded
        ? {
            sections: [{ view_model: {
                primitive: { text: judul, __typename: 'GenAIMarkdownTextUXPrimitive' },
                __typename: 'GenAISingleLayoutViewModel',
            } }],
            embedded_screens: [{
                id: randomUUID(),
                title: layar,
                content: [{
                    __typename: 'FOAIDNixelButtonSheets',
                    tabs: [{ id: 'tab_0', tab_header: layar, sections: [bagianHtml], step_entries: [] }],
                    step_entries: [],
                }],
            }],
        }
        : { sections: [bagianHtml] };
    const data = Buffer.from(JSON.stringify({ response_id: responseId, ...isi }), 'utf8').toString('base64');
    const msg = generateWAMessageFromContent(jid, {
        messageContextInfo: {
            deviceListMetadata: {},
            deviceListMetadataVersion: 2,
            messageSecret: randomBytes(32),
            botMetadata: { messageDisclaimerText: '', botResponseId: responseId },
        },
        botForwardedMessage: { message: { richResponseMessage: {
            messageType: 1,
            submessages: [{ messageType: 2, messageText: judul }],
            unifiedResponse: { data },
            contextInfo: {
                forwardingScore: 1, isForwarded: true,
                forwardedAiBotMessageInfo: { botJid: RICH_BOT_JID },
                forwardOrigin: 4,
            },
        } } },
    }, { userJid: sock.user.id });
    await sock.relayMessage(jid, msg.message, { messageId: msg.key.id });
    console.log(`🎮 [game] kartu terkirim ke ${jid} · id ${msg.key.id} · html ${(html.length / 1024).toFixed(1)} KB · botJid ${RICH_BOT_JID}`);
    return msg;
}

// ── KARTU MENU (.menu) ───────────────────────────────────────────────────────
// Kartu HTML di atas carousel menu: gambar gedung dari video (latar diam, daun &
// cahayanya dianimasiin di kartu biar ringan), sapaan, status, mode, total fitur,
// runtime & jam yang jalan, cuaca (opsional), tips gantian. Cuma kebuka di WA Android;
// HP lain lihat teks judulnya doang, carousel tetap dikirim abis ini.
const KARTU_DIR = path.join(__dirname, 'assets', 'kartu');
let _latarMenu = null;
function latarMenu() {
    if (_latarMenu === null) {
        try { _latarMenu = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(KARTU_DIR, 'menu-latar.jpg')).toString('base64'); }
        catch { _latarMenu = ''; }
    }
    return _latarMenu;
}

// Cuaca buat kartu menu. Aktif kalau CUACA_KOTA diisi di .env (mis. Bandung).
// Sumber: open-meteo.com (gratis, tanpa key) — yang dikirim ke sana cuma nama kota
// & koordinatnya, bukan data user. Disimpan 20 menit biar .menu gak nunggu terus.
const KODE_CUACA = [
    [[0], '☀️', 'Cerah'], [[1], '🌤', 'Cerah berawan'], [[2], '⛅', 'Berawan sebagian'], [[3], '☁️', 'Mendung'],
    [[45, 48], '🌫', 'Berkabut'], [[51, 53, 55, 56, 57], '🌦', 'Gerimis'], [[61, 63, 66, 80, 81], '🌧', 'Hujan'],
    [[65, 67, 82], '🌧', 'Hujan deras'], [[71, 73, 75, 77, 85, 86], '🌨', 'Salju'], [[95, 96, 99], '⛈', 'Badai petir'],
];
let _cuacaCache = { t: 0, teks: '' };
let _cuacaLok = null;
let _cuacaJalan = null;
/**
 * Teks cuaca, gak pernah bikin .menu nunggu: yang udah ada langsung dipakai (walau
 * lewat 20 menit), yang baru diambil di belakang. Belum pernah berhasil = '' (kartu
 * tanpa baris cuaca). tunggu=true cuma buat pemanasan pas bot nyala.
 */
async function ambilCuaca(tunggu = false) {
    const kota = env('CUACA_KOTA');
    if (!kota) return '';
    if (Date.now() - _cuacaCache.t >= 20 * 60 * 1000 && !_cuacaJalan) {
        _cuacaJalan = segarinCuaca(kota).finally(() => { _cuacaJalan = null; });
    }
    if (tunggu && _cuacaJalan) await _cuacaJalan;
    return _cuacaLok?.kota === kota ? _cuacaCache.teks : '';
}
async function segarinCuaca(kota) {
    try {
        if (!_cuacaLok || _cuacaLok.kota !== kota) {
            const g = await axios.get('https://geocoding-api.open-meteo.com/v1/search',
                { params: { name: kota, count: 1, language: 'id' }, timeout: 10000 });
            const r = g.data?.results?.[0];
            if (!r) throw new Error(`kota "${kota}" gak ketemu`);
            _cuacaLok = { kota, lat: r.latitude, lon: r.longitude, nama: r.name };
        }
        const w = await axios.get('https://api.open-meteo.com/v1/forecast',
            { params: { latitude: _cuacaLok.lat, longitude: _cuacaLok.lon, current: 'temperature_2m,weather_code', timezone: 'auto' }, timeout: 10000 });
        const c = w.data?.current;
        if (!c) throw new Error('data cuaca kosong');
        const k = KODE_CUACA.find(([kode]) => kode.includes(c.weather_code)) || [[], '🌡', 'Cuaca'];
        _cuacaCache = { t: Date.now(), teks: `📍 ${_cuacaLok.nama} · ${k[2]} ${k[1]} ${Math.round(c.temperature_2m)}°C` };
    } catch (e) {
        console.warn('[menu] cuaca gagal:', e.message);
        _cuacaCache = { t: Date.now() - 15 * 60 * 1000, teks: _cuacaCache.teks }; // coba lagi 5 menit lagi
    }
}

async function kirimKartuMenu(sock, jid, { pushName, isOwner, isAdmin, isGroup }) {
    const tpl = fs.readFileSync(path.join(KARTU_DIR, 'menu.html'), 'utf8');
    const fitur = new Set(MENU_SECTIONS.flatMap(sec => sec.items.map(([cmd]) => cmd.split(' ')[0]))).size;
    const data = {
        nama:   BOT_NAME,
        user:   pushName || '',
        status: isOwner ? '👑 Owner' : isAdmin ? '🛡 Admin grup' : '👤 Member',
        mode:   isGroup ? '👥 Grup' : '💬 Pribadi',
        fitur:  String(fitur),
        mulai:  Date.now() - Math.round(process.uptime() * 1000),
        cuaca:  await ambilCuaca(),
        tips:   MENU_SECTIONS.map(sec => `${sec.icon} ${sec.title}: ${[...new Set(sec.items.map(([cmd]) => cmd.split(' ')[0]))].slice(0, 4).join(' ')}`),
    };
    // JSON aman ditaruh di <script>: "<" di-escape biar nama user gak bisa nutup tag script.
    const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    const html = tpl.replace('/*__DATA__*/{}', () => json).replace('__GAMBAR__', () => latarMenu());
    return kirimGameHtml(sock, jid, html, `${BOT_NAME} · menu`);
}

// ── CATUR (.chess) ───────────────────────────────────────────────────────────
//  - lawan bot  : semua jalan di dalam kartu WA (mesin catur ikut ditanam ke HTML).
//  - lawan orang, hub kartu nyala (HUB_KARTU_PORT + HUB_KARTU_ALAMAT di .env):
//    tiap pemain dapet KARTU papan di chat pribadinya. Kartu WA gak boleh
//    fetch/WebSocket (CSP connect-src 'none'), tapi WebRTC boleh, jadi kartu
//    nyambung ke hub di bot ini (kartu-hub.js) lewat tunnel UDP (playit.gg).
//    Bot yang ngecek tiap langkah & nerusin ke papan lawan + penonton (mode 'kartu').
//  - lawan orang, hub mati: tiap pemain dapet LINK halaman catur online (chess.html
//    yang sama, dibuka di browser), dua halaman kehubung lewat relay ntfy.sh, bot
//    mantau relay buat ngumumin hasil.
// Game disimpen ke data/catur.json biar gak ilang pas bot restart.
// Halaman catur dilayani GitHub Pages repo ini (cabang main, folder catur/ = salinan
// assets/games/chess.html + chess-engine.js). Layanan CDN lain udah dicoba: githack
// nampilin halaman perantara dulu, statically/jsDelivr nyajiin HTML sebagai teks.
// Bisa diganti lewat CATUR_WEB_URL di .env.
const CATUR_WEB     = env('CATUR_WEB_URL') || 'https://fotosintesisv2-sys.github.io/Broken-city/catur/';
const CATUR_RELAY   = (env('CATUR_RELAY') || 'https://ntfy.sh').replace(/\/+$/, '');
const CATUR_FILE    = path.join(__dirname, 'data', 'catur.json');
const CATUR_AJAK_MS = 5 * 60 * 1000;        // ajakan kedaluwarsa
const CATUR_DIAM_MS = 6 * 60 * 60 * 1000;   // game dibuang kalau 6 jam gak ada langkah
// Hub kartu: port UDP lokal yang diterusin tunnel playit, dan alamat tunnel-nya ("host:port").
const HUB_KARTU_PORT   = parseInt(env('HUB_KARTU_PORT') || '0', 10) || 0;
const HUB_KARTU_ALAMAT = env('HUB_KARTU_ALAMAT') || '';
const HUB_KARTU_BIND   = env('HUB_KARTU_BIND') || '127.0.0.1';
let hubKartu = null;
let hubKartuGagal = '';                      // alasan hub gak nyala (ditampilin di .tesgame hub)
let _sockCatur = null;                       // socket WA terakhir (buat ngumumin hasil dari hub)
const hubNyala = () => !!hubKartu?.aktif;
function mulaiHubKartu() {
    if (hubKartu) return;
    if (!HUB_KARTU_PORT || !HUB_KARTU_ALAMAT) { hubKartuGagal = 'HUB_KARTU_PORT / HUB_KARTU_ALAMAT di .env masih kosong'; return; }
    try {
        const { KartuHub } = require('./kartu-hub');
        const h = new KartuHub({ port: HUB_KARTU_PORT, bind: HUB_KARTU_BIND, publik: HUB_KARTU_ALAMAT,
            dir: path.join(__dirname, 'data'), log: (...a) => console.log(...a) });
        h.onPesan(pesanHubCatur);
        h.onTutup(tutupHubCatur);
        h.mulai();
        hubKartu = h; hubKartuGagal = '';
    } catch (e) {
        hubKartuGagal = String(e?.message || e).slice(0, 200);
        console.warn('🛰 [hub] gak bisa nyala, catur lawan orang pakai link dulu:', e?.message,
            /node-datachannel/.test(String(e?.message)) ? '→ jalanin: npm i node-datachannel' : '');
    }
}
let _mesinCatur;                             // undefined = belum dicoba dimuat
function mesinCatur() {
    if (_mesinCatur === undefined) {
        try { _mesinCatur = require(path.join(GAME_DIR, 'chess-engine.js')); }
        catch (e) { console.warn('♟ [catur] chess-engine.js gak bisa dimuat:', e.message); _mesinCatur = null; }
    }
    return _mesinCatur;
}
/** HTML kartu catur + mesin + setelan. Setelan di-escape biar nama pemain gak bisa nutup <script>. */
function htmlCatur(cfg) {
    const html = fs.readFileSync(path.join(GAME_DIR, 'chess.html'), 'utf8');
    const mesin = fs.readFileSync(path.join(GAME_DIR, 'chess-engine.js'), 'utf8');
    const setelan = 'window.CFG=' + JSON.stringify(cfg).replace(/</g, '\\u003c') + ';';
    const rtc = cfg.via === 'rtc' ? fs.readFileSync(path.join(GAME_DIR, 'kartu-rtc.js'), 'utf8') : '';
    // pakai fungsi biar karakter "$" di isi file gak dibaca sebagai pola pengganti
    return html.replace('/*__ENGINE__*/', () => mesin).replace('/*__RTC__*/', () => rtc).replace('/*__CFG__*/', () => setelan);
}

// pemain = { ids:[normNum...], pn:'62..@s.whatsapp.net'|null, lid:'..@lid'|null, jid:<jid buat tag di grup>, nama }
let caturData = { ajak: [], main: [] };
try {
    if (fs.existsSync(CATUR_FILE)) caturData = { ajak: [], main: [], ...JSON.parse(fs.readFileSync(CATUR_FILE, 'utf8')) };
} catch (e) { console.warn('♟ [catur] data/catur.json rusak, mulai dari kosong:', e.message); }
function simpanCatur() {
    try {
        fs.mkdirSync(path.dirname(CATUR_FILE), { recursive: true });
        fs.writeFileSync(CATUR_FILE, JSON.stringify(caturData));
    } catch (e) { console.warn('♟ [catur] gagal simpan:', e.message); }
}
const samaOrang = (a, b) => a.ids.some(x => b.ids.includes(x));
const namaPemain = (p) => (p.nama || (p.pn ? '+' + jidUser(p.pn) : 'Lawan')).slice(0, 30);
const tagPemain  = (p) => '@' + jidUser(p.jid || p.pn || p.lid);
const dmPemain   = (p) => p.pn || p.lid;
function gabungPemain(lama, baru) {
    lama.ids = [...new Set([...lama.ids, ...baru.ids])];
    lama.pn = baru.pn || lama.pn; lama.lid = baru.lid || lama.lid;
    if (baru.nama) lama.nama = baru.nama;
    return lama;
}
function pemainDariJid(jids, extra = {}) {
    const semua = jids.filter(Boolean);
    const pn  = semua.find(j => /@s\.whatsapp\.net$/.test(j));
    const lid = semua.find(j => /@lid$/.test(j));
    return { ids: [...new Set(semua.map(normNum).filter(Boolean))],
             pn: pn ? `${jidUser(pn)}@s.whatsapp.net` : null, lid: lid ? `${jidUser(lid)}@lid` : null, nama: '', ...extra };
}
/** Pemain yang di-tag di grup: lengkapin nomor & LID-nya dari data grup / peta LID Baileys. */
async function pemainDariGrup(sock, gid, jid) {
    const jids = [jid];
    try {
        const meta = await getGroupMeta(sock, gid);
        const p = meta.participants.find(q => idPeserta(q).includes(normNum(jid)));
        if (p) jids.push(p.id, p.jid, p.lid, p.phoneNumber);
    } catch (e) { console.warn('♟ [catur] gagal baca data grup:', e?.message); }
    const hasil = pemainDariJid(jids, { jid });
    if (!hasil.pn && hasil.lid) {
        try {
            const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(hasil.lid);
            if (pn) gabungPemain(hasil, pemainDariJid([pn]));
        } catch { /* gak ketemu: kirim ke LID-nya aja */ }
    }
    return hasil;
}
/** Buang ajakan & game yang kedaluwarsa. Game yang dibuang diumumin ke grupnya. */
function bersihCatur(sock) {
    const now = Date.now();
    const basi = caturData.main.filter(g => now - g.at > CATUR_DIAM_MS);
    const n = caturData.ajak.length + caturData.main.length;
    caturData.ajak = caturData.ajak.filter(a => now - a.at <= CATUR_AJAK_MS);
    caturData.main = caturData.main.filter(g => now - g.at <= CATUR_DIAM_MS);
    if (caturData.ajak.length + caturData.main.length !== n) simpanCatur();
    for (const g of basi) {
        sock.sendMessage(g.gid, { text: `⌛ Game catur ${tagPemain(g.w)} vs ${tagPemain(g.b)} dibubarin, 6 jam gak ada yang jalan.`,
            mentions: [g.w.jid, g.b.jid].filter(Boolean) }).catch(() => {});
    }
}
function caturDari(ids) {
    for (const g of caturData.main) {
        if (g.w.ids.some(x => ids.includes(x))) return { g, warna: 'w' };
        if (g.b.ids.some(x => ids.includes(x))) return { g, warna: 'b' };
    }
    return null;
}
/** Link halaman catur online. warna 'w'/'b' = pemain, null = penonton. */
function linkCatur(g, warna) {
    const q = [`g=${g.topik}`, warna ? `c=${warna}` : null,
        `w=${encodeURIComponent(namaPemain(g.w))}`, `b=${encodeURIComponent(namaPemain(g.b))}`,
        CATUR_RELAY !== 'https://ntfy.sh' ? `r=${encodeURIComponent(CATUR_RELAY)}` : null].filter(Boolean);
    return `${CATUR_WEB}#${q.join('&')}`;
}
/** Kirim link papan ke chat pribadi satu pemain. Return false kalau gagal. */
async function kirimLinkCatur(sock, g, warna, info) {
    const aku = g[warna], lawan = g[warna === 'w' ? 'b' : 'w'];
    try {
        await sock.sendMessage(dmPemain(aku), { text: kartu('♟ CATUR ONLINE', [
            `${warna === 'w' ? '♔ Kamu putih' : '♚ Kamu hitam'} lawan *${namaPemain(lawan)}*`,
            info,
            '',
            `👉 ${linkCatur(g, warna)}`,
        ], 'buka link-nya, papanmu langsung kehubung sama papan lawan\nlink ini khusus buat kamu, jangan dibagiin · nyerah ada tombolnya di halaman') });
        return true;
    } catch (e) { console.warn(`♟ [catur] gagal kirim link ke ${dmPemain(aku)}:`, e?.message); return false; }
}
/** Kirim kartu papan (mode hub) ke satu chat. warna 'w'/'b' = pemain, null = penonton. Return false kalau gagal. */
async function kirimKartuCatur(sock, g, warna, ke) {
    try {
        const cfg = { mode: 'online', via: 'rtc', hub: await hubKartu.infoKartu(), g: g.id, c: warna || '',
                      k: warna ? g.kunci[warna] : '', w: namaPemain(g.w), b: namaPemain(g.b), jam: g.jam ? g.jam.total : 0 };
        const judul = warna
            ? `♟ Catur vs ${namaPemain(g[warna === 'w' ? 'b' : 'w'])} · kamu ${warna === 'w' ? 'putih' : 'hitam'} · buka di WhatsApp Android`
            : `♟ Nonton catur ${namaPemain(g.w)} vs ${namaPemain(g.b)} · buka di WhatsApp Android`;
        await kirimGameHtml(sock, ke, htmlCatur(cfg), judul);
        return true;
    } catch (e) { console.warn(`♟ [catur] gagal kirim kartu ke ${ke}:`, e?.message); return false; }
}
/** Teks hasil kalau posisi game udah selesai (skakmat/remis), null kalau masih jalan. */
function hasilCatur(C, g) {
    const s = C.parse(g.fen);
    return {
        mate: () => `🏆 Skakmat! ${tagPemain(g[s.turn === 'w' ? 'b' : 'w'])} menang`,
        stalemate: () => '🤝 Remis: pat (gak ada langkah sah, tapi gak lagi diskak)',
        draw50: () => '🤝 Remis: 50 langkah tanpa makan bidak / jalanin pion',
        insufficient: () => '🤝 Remis: bidak yang tersisa gak cukup buat skakmat',
    }[C.status(s)]?.() || null;
}

// ── Jam catur (kayak chess.com: 1 / 3 / 5 / 10 menit per pemain, tanpa tambahan per langkah) ──
// g.jam = { total, w, b, at } — w/b = sisa waktu (ms) per warna, at = kapan jam warna
// yang lagi jalan mulai jalan (null = jam diam). Jam baru jalan setelah dua-duanya
// jalan langkah pertama. Server yang ngitung (kartu cuma nampilin), dan jam diam
// selama server kartunya mati, jadi gak ada yang kalah waktu gara-gara bot restart.
const CATUR_MENIT = [1, 3, 5, 10];
const giliranCatur = (g) => (g.n % 2 ? 'b' : 'w');
function sisaJamCatur(g, c, now = Date.now()) {
    if (!g.jam) return 0;
    return Math.max(0, g.jam[c] - (g.jam.at && giliranCatur(g) === c ? now - g.jam.at : 0));
}
function pesanJamCatur(g) {
    const now = Date.now();
    return { t: 'jam', w: sisaJamCatur(g, 'w', now), b: sisaJamCatur(g, 'b', now), j: g.jam.at ? giliranCatur(g) : '' };
}
function hentikanJamCatur(g) {
    if (!g.jam?.at) return;
    const c = giliranCatur(g);
    g.jam[c] = sisaJamCatur(g, c); g.jam.at = null;
}
/** Warna ini masih punya bidak yang cukup buat skakmat? (cuma raja / raja + 1 kuda/gajah = gak cukup) */
function bisaSkakmatCatur(C, s, c) {
    const sisa = s.b.filter(p => p && C.colorOf(p) === c && p.toLowerCase() !== 'k');
    return !(sisa.length === 0 || (sisa.length === 1 && /[nb]/i.test(sisa[0])));
}
/** Waktu warna c habis: kalah, kecuali lawannya udah gak bisa skakmat (remis). */
function waktuHabisCatur(g, c) {
    const C = mesinCatur();
    if (!C || !caturData.main.includes(g)) return;
    const lawan = c === 'w' ? 'b' : 'w';
    const remis = !bisaSkakmatCatur(C, C.parse(g.fen), lawan);
    g.jam[c] = 0; g.jam.at = null;
    g.akhir = { t: 'waktu', c, r: remis ? 1 : 0 };
    siaranCatur(g.id, pesanJamCatur(g));
    siaranCatur(g.id, g.akhir);
    const teks = remis
        ? `⏰ Waktu ${tagPemain(g[c])} habis, tapi ${tagPemain(g[lawan])} udah gak punya bidak buat skakmat. 🤝 Remis`
        : `⏰ Waktu ${tagPemain(g[c])} habis. ${tagPemain(g[lawan])} menang!`;
    akhiriCatur(_sockCatur, g, teks).catch(e => console.warn('♟ [catur] gagal nutup game (waktu):', e?.message));
}
/** Dicek tiap 0,5 detik: jam siapa yang udah habis. Selama hub mati, jamnya ditahan. */
function cekJamCatur() {
    const now = Date.now();
    for (const g of [...caturData.main]) {
        if (g.mode !== 'kartu' || !g.jam?.at) continue;
        if (!hubNyala()) { g.jam.at = now; continue; }
        if (sisaJamCatur(g, giliranCatur(g), now) <= 0) waktuHabisCatur(g, giliranCatur(g));
    }
}
// bot baru nyala: waktu selama bot mati gak dihitung
for (const g of caturData.main) if (g.jam?.at) g.jam.at = Date.now();
setInterval(cekJamCatur, 500).unref?.();

// ── Tawaran seri ──
// g.seri = { c } = warna c lagi nawarin seri. Lawannya yang mutusin (terima/tolak).
// Tawaran gugur kalau lawannya malah jalan (kayak di chess.com). Satu pemain cuma
// boleh nawarin lagi setelah ada 2 langkah sejak tawaran terakhirnya, biar gak nyepam.
const pesanSeriGrup = (g, teks, ...p) => {
    if (!_sockCatur) return;
    _sockCatur.sendMessage(g.gid, { text: teks, mentions: p.map(x => x.jid).filter(Boolean) })
        .catch(e => console.warn('♟ [catur] gagal kirim info seri:', e?.message));
};
/**
 * Pemain warna c pencet "seri" (kartu) / ketik .chess seri.
 * Kalau lawannya udah nawarin duluan = nerima. Return { s: teks buat pemainnya, umum: udah diumumin di grup }.
 */
async function tawarSeriCatur(sock, g, c) {
    if (!caturData.main.includes(g)) return { s: '🤷 Game-nya udah selesai.' };
    const lawan = c === 'w' ? 'b' : 'w';
    if (g.seri?.c === lawan) return jawabSeriCatur(sock, g, c, true);
    if (g.seri?.c === c) return { s: '⏳ Tawaran serimu masih nunggu dijawab lawan.' };
    const terakhir = g.seriN?.[c];
    if (typeof terakhir === 'number' && g.n - terakhir < 2) return { s: '⏳ Tunggu ada langkah lagi sebelum nawarin seri lagi.' };
    g.seri = { c }; g.seriN = { ...(g.seriN || {}), [c]: g.n };
    simpanCatur();
    if (g.mode === 'kartu') siaranCatur(g.id, { t: 'seri', c });
    pesanSeriGrup(g, `🤝 ${tagPemain(g[c])} nawarin seri ke ${tagPemain(g[lawan])}.\n${tagPemain(g[lawan])}: terima → *.chess seri* (atau tombol di kartu) · tolak → *.chess seri tolak*\n> kalau kamu jalan, tawarannya dianggap ditolak`,
        g[c], g[lawan]);
    return { s: '🤝 Tawaran seri dikirim. Nunggu lawan nerima.', umum: true };
}
/** Jawab tawaran seri lawan. terima=true → game selesai remis. */
async function jawabSeriCatur(sock, g, c, terima) {
    const lawan = c === 'w' ? 'b' : 'w';
    if (!caturData.main.includes(g)) return { s: '🤷 Game-nya udah selesai.' };
    if (g.seri?.c !== lawan) return { s: '🤷 Lawanmu lagi gak nawarin seri.' };
    g.seri = null;
    if (!terima) {
        simpanCatur();
        if (g.mode === 'kartu') siaranCatur(g.id, { t: 'seri', c: lawan, x: 'tolak' });
        pesanSeriGrup(g, `🙅 ${tagPemain(g[c])} nolak tawaran seri ${tagPemain(g[lawan])}. Lanjut main!`, g[c], g[lawan]);
        return { s: '🙅 Tawaran serinya ditolak.', umum: true };
    }
    g.akhir = { t: 'remis', c };
    if (g.mode === 'kartu') siaranCatur(g.id, g.akhir);
    else await kirimKeRelayCatur(g, { t: 'remis', c }).catch(e => console.warn('♟ [catur] gagal kirim seri ke relay:', e?.message));
    await akhiriCatur(sock, g, `🤝 Remis: ${tagPemain(g[c])} nerima tawaran seri ${tagPemain(g[lawan])}`);
    return { s: '🤝 Seri diterima, game selesai remis.', umum: true };
}

// ── Catur mode kartu: pesan dari kartu lewat hub ──
// Kartu → bot : {t:'join', g:<id game>, c:'w'|'b'|'' (penonton), k:<kunci pemain>}
//               {t:'mv', n, u:<uci>, c}   {t:'resign', c}   {t:'sync'}
//               {t:'seri', a:'tawar'|'terima'|'tolak'}
// Bot → kartu : {t:'mv', n, u, c, f}  {t:'resign', c}  {t:'hi', c}  {t:'err', why}
//               {t:'jam', w, b, j}  (sisa ms per warna, j = jam yang lagi jalan)
//               {t:'seri', c}  (c nawarin seri)   {t:'seri', c, x:'tolak'|'lewat'}  (tawarannya gugur)
//               {t:'remis', c}  (c nerima seri)   {t:'waktu', c, r}  (waktu c habis, r=1 → remis)
//               {t:'say', s}  (info buat pemain itu doang)
// Tiap kartu nyambung / minta sync, semua langkah dikirim ulang dari awal; kartu
// nyuekin yang udah dia punya. Langkah cuma diterima dari pemain yang gilirannya,
// dengan nomor urut yang pas, dan sah menurut mesin catur.
const ruangCatur   = new Map();   // id game → Set koneksi hub
const caturSelesai = new Map();   // id game → game yang baru selesai (buat kartu yang nyambung telat)
function siaranCatur(id, obj) { for (const k of ruangCatur.get(id) || []) k.kirim(obj); }
function ulangLangkahCatur(k, g) {
    (g.langkah || []).forEach((u, i) => k.kirim({ t: 'mv', n: i, u, c: i % 2 ? 'b' : 'w' }));
    if (g.nyerah) k.kirim({ t: 'resign', c: g.nyerah });
    if (g.akhir) k.kirim(g.akhir);
    if (g.seri && caturData.main.includes(g)) k.kirim({ t: 'seri', c: g.seri.c });
    if (g.jam) k.kirim(pesanJamCatur(g));
    for (const x of ruangCatur.get(g.id) || []) if (x !== k && x.data.c) k.kirim({ t: 'hi', c: x.data.c });
}
function tutupHubCatur(k) {
    const r = ruangCatur.get(k.data.g);
    if (r) { r.delete(k); if (!r.size) ruangCatur.delete(k.data.g); }
}
function pesanHubCatur(k, m) {
    const C = mesinCatur();
    if (!C) return;
    if (m.t === 'join') {
        if (k.data.g) return;
        const id = String(m.g || '');
        const g = caturData.main.find(x => x.id === id && x.mode === 'kartu') || caturSelesai.get(id);
        if (!g) { k.kirim({ t: 'err', why: 'Game catur ini udah gak ada.' }); return; }
        let c = '';
        if (m.c === 'w' || m.c === 'b') {
            if (typeof m.k !== 'string' || m.k !== g.kunci[m.c]) { k.kirim({ t: 'err', why: 'Kartu ini bukan punyamu. Minta kartumu: .chess papan' }); return; }
            c = m.c;
        }
        k.data = { g: g.id, c };
        if (!ruangCatur.has(g.id)) ruangCatur.set(g.id, new Set());
        ruangCatur.get(g.id).add(k);
        ulangLangkahCatur(k, g);
        if (c) { siaranCatur(g.id, { t: 'hi', c }); g.at = Date.now(); }
        console.log(`♟ [catur] kartu ${k.id} nyambung ke game ${g.id} sebagai ${c ? (c === 'w' ? 'putih' : 'hitam') : 'penonton'}`);
        return;
    }
    const g = caturData.main.find(x => x.id === k.data.g) || caturSelesai.get(k.data.g);
    if (!g) return;
    if (m.t === 'sync') { ulangLangkahCatur(k, g); return; }
    const c = k.data.c;
    if (!c || !caturData.main.includes(g)) return;          // penonton, atau game udah selesai
    if (m.t === 'mv') {
        const s0 = C.parse(g.fen);
        const mv = m.c === c && m.n === g.n && s0.turn === c && typeof m.u === 'string' ? C.fromUci(s0, m.u) : null;
        if (!mv) { ulangLangkahCatur(k, g); return; }       // gak sah / ketinggalan: samain papannya
        const now = Date.now();
        if (g.jam?.at) {                                     // potong waktu yang kepakai buat langkah ini
            g.jam[c] -= now - g.jam.at;
            if (g.jam[c] <= 0) { waktuHabisCatur(g, c); return; }
        }
        const u = C.uci(mv);
        g.prevFen = g.fen; g.fen = C.fen(C.play(s0, mv)); g.last = u; g.langkah.push(u); g.n++; g.at = now;
        if (g.jam) g.jam.at = g.n >= 2 ? now : null;         // jam jalan setelah dua-duanya jalan sekali
        const seriGugur = g.seri && g.seri.c !== c ? g.seri.c : null;   // lawan yang ditawarin malah jalan
        if (seriGugur) g.seri = null;
        simpanCatur();
        siaranCatur(g.id, { t: 'mv', n: g.n - 1, u, c, f: g.fen });
        if (g.jam) siaranCatur(g.id, pesanJamCatur(g));
        if (seriGugur) siaranCatur(g.id, { t: 'seri', c: seriGugur, x: 'lewat' });
        const hasil = hasilCatur(C, g);
        if (hasil) akhiriCatur(_sockCatur, g, hasil).catch(e => console.warn('♟ [catur] gagal nutup game:', e?.message));
        return;
    }
    if (m.t === 'resign') { nyerahCatur(_sockCatur, g, c).catch(e => console.warn('♟ [catur] gagal nyerah:', e?.message)); return; }
    if (m.t === 'seri') {
        const jalan = m.a === 'tolak' ? jawabSeriCatur(_sockCatur, g, c, false)
                    : m.a === 'terima' ? jawabSeriCatur(_sockCatur, g, c, true)
                    : tawarSeriCatur(_sockCatur, g, c);
        jalan.then(r => { if (caturData.main.includes(g)) k.kirim({ t: 'say', s: r.s }); })
            .catch(e => console.warn('♟ [catur] gagal proses seri:', e?.message));
    }
}
/** Satu pemain nyerah (dari kartu, halaman, atau .chess nyerah): kabarin papan, umumin ke grup. */
async function nyerahCatur(sock, g, warna) {
    if (g.nyerah || !caturData.main.includes(g)) return;
    g.nyerah = warna;
    if (g.mode === 'kartu') siaranCatur(g.id, { t: 'resign', c: warna });
    else await kirimKeRelayCatur(g, { t: 'resign', c: warna }).catch(e => console.warn('♟ [catur] gagal kirim nyerah ke relay:', e?.message));
    await akhiriCatur(sock, g, `🏳️ ${tagPemain(g[warna])} nyerah. ${tagPemain(g[warna === 'w' ? 'b' : 'w'])} menang!`);
}
/** Kirim pesan ke relay game (dipakai buat nyerah dari chat). */
async function kirimKeRelayCatur(g, obj) {
    const r = await fetch(`${CATUR_RELAY}/${g.topik}`, { method: 'POST', body: JSON.stringify(obj), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`relay HTTP ${r.status}`);
}
/**
 * Baca pesan baru di relay tiap game, cek pakai mesin catur (aturan sama kayak
 * halaman), catat posisinya, umumin ke grup kalau game selesai.
 */
let _pantauCaturJalan = false;
async function pantauCatur(sock) {
    const C = mesinCatur();
    if (!C || _pantauCaturJalan || !caturData.main.length) return;
    _pantauCaturJalan = true;
    try {
        bersihCatur(sock);
        for (const g of [...caturData.main]) {
            if (g.mode === 'kartu') continue;               // langkahnya lewat hub, bukan relay
            let teks;
            try {
                const r = await fetch(`${CATUR_RELAY}/${g.topik}/json?poll=1&since=${g.sejak || 'all'}`, { signal: AbortSignal.timeout(15000) });
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                teks = await r.text();
            } catch (e) { console.warn(`♟ [catur] gagal baca relay ${g.topik}:`, e?.message); continue; }
            let nyerah = null, berubah = false;
            for (const baris of teks.split('\n')) {
                let ev, m;
                try { ev = JSON.parse(baris); m = JSON.parse(ev.message); } catch { continue; }
                if (ev.event && ev.event !== 'message') continue;
                g.sejak = ev.id; berubah = true;
                if (!m || (m.c !== 'w' && m.c !== 'b')) continue;
                g.at = Date.now();                                  // halaman dibuka / ada langkah = masih aktif
                if (m.t === 'resign') { nyerah = nyerah || m.c; continue; }
                if (m.t !== 'mv' || nyerah) continue;
                const s0 = C.parse(g.fen);
                if (m.n !== g.n || s0.turn !== m.c) continue;
                const mv = C.fromUci(s0, m.u);
                if (!mv) continue;
                g.prevFen = g.fen; g.fen = C.fen(C.play(s0, mv)); g.last = C.uci(mv); g.n++;
                if (g.seri && g.seri.c !== m.c) g.seri = null;      // yang ditawarin seri malah jalan
            }
            if (nyerah) {
                const kalah = g[nyerah], menang = g[nyerah === 'w' ? 'b' : 'w'];
                g.nyerah = nyerah;
                await akhiriCatur(sock, g, `🏳️ ${tagPemain(kalah)} nyerah. ${tagPemain(menang)} menang!`);
                continue;
            }
            const akhir = hasilCatur(C, g);
            if (akhir) { await akhiriCatur(sock, g, akhir); continue; }
            if (berubah) simpanCatur();
        }
    } finally { _pantauCaturJalan = false; }
}
let _pantauCaturTimer = null;
function mulaiPantauCatur(sock) {
    _sockCatur = sock;
    mulaiHubKartu();
    clearInterval(_pantauCaturTimer);
    _pantauCaturTimer = setInterval(() => pantauCatur(sock).catch(e => console.warn('♟ [catur] pantau error:', e?.message)), 20000);
}
function stopPantauCatur() { clearInterval(_pantauCaturTimer); _pantauCaturTimer = null; _sockCatur = null; }
/** Selesaiin game: umumin ke grup & chat pribadi, buang dari daftar. */
async function akhiriCatur(sock, g, teks) {
    if (!caturData.main.includes(g)) return;
    caturData.main = caturData.main.filter(x => x !== g);
    g.seri = null;
    if (g.jam?.at) { hentikanJamCatur(g); if (g.mode === 'kartu') siaranCatur(g.id, pesanJamCatur(g)); }
    simpanCatur();
    if (g.mode === 'kartu') {
        // kartu yang nyambung telat masih bisa liat posisi akhirnya selama 1 jam
        caturSelesai.set(g.id, g);
        setTimeout(() => { caturSelesai.delete(g.id); }, 60 * 60 * 1000).unref?.();
    }
    const isi = `♟ *Catur selesai*\n${teks}\n\n${tagPemain(g.w)} (putih) vs ${tagPemain(g.b)} (hitam) · ${Math.ceil(g.n / 2)} langkah`;
    if (!sock) { console.warn('♟ [catur] WA lagi putus, hasil gak diumumin:', teks); return; }
    await sock.sendMessage(g.gid, { text: isi, mentions: [g.w.jid, g.b.jid].filter(Boolean) })
        .catch(e => console.warn('♟ [catur] gagal umumin ke grup:', e?.message));
}

// ── Gaya AkaneBot ────────────────────────────────────────────────────────────
// Satu tempat buat "suara" bot biar konsisten di semua command:
//  - Ikon nandain JENIS pesan dan selalu sama (bukan emoji acak tiap baris,
//    itu yang dulu bikin kerasa template):
//      ⏳ lagi proses / cooldown   🔎 lagi nyari     💡 cara pakai     📎 butuh media
//      ❌ gagal / input salah      🤷 gak ketemu     🔑 butuh API key
//      ⚠️ peringatan, tetap jalan  ⌛ kedaluwarsa / jatah habis
//      🙅 bukan hakmu              ✨ hasil jadi
//  - Info yang isinya data ditaruh di kartu(); sisanya kalimat biasa.
//  - Kalimat yang sering muncul punya beberapa variasi biar gak kaku.
const BOT_NAME = 'AkaneBot✨';
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Kartu: ╭─ *JUDUL* / │ baris / ╰──, plus catatan kecil (quote WA) di bawah. */
function kartu(judul, baris, catatan = '') {
    const isi = baris.filter(b => b !== null && b !== undefined && b !== false)
        .flatMap(b => String(b).split('\n'))
        .map(b => b ? `│ ${b}` : '│');
    const note = catatan ? '\n' + String(catatan).split('\n').map(l => `> ${l}`).join('\n') : '';
    return `╭─ *${judul}* ─────────\n${isi.join('\n')}\n╰──────────────────────${note}`;
}

const tunggu    = (s) => pick([`⏳ Sabar, ${s} detik lagi ya`, `⏳ Pelan-pelan, ${s} detik lagi`, `⏳ Napas dulu, ${s} detik lagi baru bisa`]);
const caraPakai = (usage, contoh = '') => `💡 *Cara pakai:* \`${usage}\`` + (contoh ? `\n${contoh}` : '');
/** Bar persen ▰▰▰▱▱ buat kartu status. */
const meter     = (pct, n = 10) => { const k = Math.max(0, Math.min(n, Math.round(pct / 100 * n))); return '▰'.repeat(k) + '▱'.repeat(n - k) + ` ${Math.round(pct)}%`; };
const ukuranFile = (b) => b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${(b / 1024).toFixed(1)} KB`;
/** Kartu hasil upload (.ul, .tourl, kirim dokumen ke bot). */
const kartuUpload = (res) => kartu('UPLOAD BERES ✨', [
    `📄 ${res.fileName}`,
    `📦 ${ukuranFile(res.size)} · ${res.host}`,
    `🔗 ${res.link}`,
], 'link-nya bisa dibagiin ke siapa aja, lama aktifnya tergantung host-nya');
/** Strip peringatan ▰▰▱ (n dari max). */
const barWarn   = (n, max) => '▰'.repeat(Math.min(n, max)) + '▱'.repeat(Math.max(0, max - n));
const selesai   = (ket = '') => `✨ ${ket || pick(['Nih, udah jadi', 'Jadi deh', 'Done, nih'])}`;

// ── Pesan gagal buat user ────────────────────────────────────────────────────
// Dulu error mentah langsung ditempel ke chat ("⚠️ Gagal: Request failed with
// status code 403", potongan log ffmpeg, dsb). Sekarang diterjemahin ke bahasa
// biasa; detail teknisnya tetap dicatat ke console (pm2 logs) buat debugging.
// Error yang emang dibikin kode ini sendiri (pesan Indonesia) diteruskan apa adanya.
function alasanGagal(e) {
    const st   = e?.response?.status;
    const code = e?.code || '';
    const msg  = String(e?.message || e || '');
    if (st === 401 || st === 403) return 'aksesnya ditolak servernya';
    if (st === 404) return 'gak ketemu, mungkin link-nya salah atau udah dihapus';
    if (st === 429) return 'servernya lagi kebanyakan permintaan, coba lagi beberapa menit';
    if (st >= 500) return 'servernya lagi error, coba lagi nanti';
    if (st) return `servernya nolak (kode ${st})`;
    if (code === 'ECONNABORTED' || code === 'ETIMEDOUT' || /timeout|timed out/i.test(msg)) return 'kelamaan, servernya gak nyaut';
    if (['ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'ECONNREFUSED'].includes(code)) return 'internet bot lagi bermasalah';
    if (code === 'ECONNRESET' || /socket hang up/i.test(msg)) return 'koneksinya keputus di tengah jalan';
    if (e?.cmd || /^Command failed|ffmpeg|Invalid data found|moov atom|Conversion failed/i.test(msg))
        return 'file-nya gak bisa diproses, mungkin formatnya gak didukung atau rusak';
    const first = msg.split('\n').map(l => l.trim()).find(Boolean) || 'gak tau kenapa';
    return (first.length > 200 ? first.slice(0, 200) + '…' : first).replace(/[.!]+$/, '');
}

/** "Gagal <apa>: <alasan>." — dan detail aslinya ke console. */
function gagal(e, apa = '') {
    console.warn(`[gagal${apa ? ' ' + apa : ''}]`, e?.response?.status || e?.code || '', String(e?.message || e).slice(0, 2000));
    return `❌ ${pick(['Yah,', 'Duh,', 'Waduh,'])} ${apa ? 'gagal ' + apa : 'gagal'}: ${alasanGagal(e)}.`;
}

// Normalize nomor: buang @domain, device suffix ':N', dan prefix 62 jika ada
// Bagian user dari JID apa adanya (TANPA buang 62) — buat ditampilkan / dipakai
// di teks mention. normNum() sengaja buang 62 buat perbandingan, jadi gak boleh
// dipakai buat tampilan: "+8123..." itu nomor yang salah, dan "@8123..." gak
// nyambung ke mention 628123...@s.whatsapp.net.
const jidUser = (j) => String(j || '').split('@')[0].split(':')[0];
const fmtJidNum = (j) => String(j || '').endsWith('@lid') ? `${jidUser(j)} (LID)` : `+${jidUser(j)}`;

function normNum(jidOrNum) {
    if (!jidOrNum) return '';
    let n = String(jidOrNum).split('@')[0].split(':')[0];
    if (n.startsWith('62')) n = n.slice(2);
    return n;
}

// ============================================================
//  ANTI-BUG — deteksi pesan bug WA (virtex, teks raksasa, mention ribuan, dll)
// ============================================================
// Pesan bug biasanya isinya ekstrem: puluhan ribu karakter, ribuan karakter
// penumpuk/tak terlihat (combining mark, zero-width, RTL), mention ribuan orang,
// struktur pesan bersarang sangat dalam, atau ukuran protobuf ratusan KB.
// Pesan normal gak pernah nyentuh batas di bawah ini (batas teks WA sendiri
// 65.536 karakter; grup maksimal 1.024 anggota).
const { deteksiBug } = require('./antibug');   // aturan sama dipakai penjaga.js
const StoryEdit = require('./storyedit');      // .storyedit — render video story pakai ffmpeg

// Laporan ke owner dibatasi: 1x per pengirim per 10 menit.
const _bugLapor = new Map();
const BUG_LAPOR_JEDA_MS = 10 * 60 * 1000;

// Validasi ringan: cek argumen kelihatan kayak URL beneran sebelum dilempar
// ke API/yt-dlp — biar typo kasih pesan jelas, bukan error mentah dari API.
function isValidUrl(str) {
    try { const u = new URL(str); return u.protocol === 'http:' || u.protocol === 'https:'; }
    catch { return false; }
}

// Cache metadata grup. Sebelumnya isSenderAdmin() manggil sock.groupMetadata()
// (request ke server WA) di SETIAP pesan grup — boros kuota & bikin respon lambat.
// Cache di-invalidasi otomatis lewat event groups.update / group-participants.update
// (dipasang di startBot), dan juga dipakai Baileys lewat opsi cachedGroupMetadata
// supaya kirim pesan ke grup gak fetch metadata ulang tiap kali.
const GROUP_META_TTL_MS = 5 * 60 * 1000;
const GROUP_META_MAX    = 200;
const groupMetaCache    = new Map(); // jid -> { meta, ts }
function groupMetaCached(jid) {
    const hit = groupMetaCache.get(jid);
    if (!hit) return undefined;
    if (Date.now() - hit.ts > GROUP_META_TTL_MS) { groupMetaCache.delete(jid); return undefined; }
    return hit.meta;
}
async function getGroupMeta(sock, jid) {
    const cached = groupMetaCached(jid);
    if (cached) return cached;
    const meta = await sock.groupMetadata(jid);
    while (groupMetaCache.size >= GROUP_META_MAX) groupMetaCache.delete(groupMetaCache.keys().next().value);
    groupMetaCache.set(jid, { meta, ts: Date.now() });
    return meta;
}

async function isSenderAdmin(sock, groupJid, senderJid) {
    try {
        const meta = await getGroupMeta(sock, groupJid);
        return meta.participants.some(p =>
            (p.id === senderJid || p.jid === senderJid) &&
            (p.admin === 'admin' || p.admin === 'superadmin')
        );
    } catch { return false; }
}

// Download media buffer — coba 2 metode (Baileys versi beda-beda perilakunya)
async function downloadBuffer(msg, mediaMsg, mediaType) {
    try {
        const buf = await downloadMediaMessage(msg, 'buffer', {});
        if (buf && buf.length > 0) return buf;
        throw new Error('empty buffer');
    } catch {
        const stream = await downloadContentFromMessage(mediaMsg, mediaType);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        return Buffer.concat(chunks);
    }
}

// ============================================================
//  GROQ — !ai
// ============================================================

// 401 dari Groq = GROQ_KEY kosong / salah di .env — kasih tau itu, bukan cuma "status code 401".
function groqErr(e) {
    const st = e.response?.status;
    if (st === 401) return CFG.GROQ_KEY ? 'GROQ_KEY ditolak Groq (salah atau udah dihapus). Cek lagi key di .env, terus restart bot'
                                        : 'GROQ_KEY belum diisi di .env (atau ketulis setelah tanda #). Isi dulu, terus restart bot';
    if (st === 429) return 'limit Groq lagi habis, coba lagi sebentar';
    return alasanGagal(e);
}

async function groqChat(messages) {
    const r = await axios.post(
        'https://api.groq.com/openai/v1/chat/completions',
        { model: CFG.GROQ_MODEL, messages, max_tokens: 1024, temperature: 0.7 },
        { headers: { Authorization: `Bearer ${CFG.GROQ_KEY}`, 'Content-Type': 'application/json' }, timeout: 60000 }
    );
    return r.data.choices[0].message.content;
}

// Model "thinking" (Qwen3 dll) suka nyelipin <think>...</think> di jawaban.
const stripThink = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*?<\/think>/i, '').trim();

// Gaya jawaban .ai. Tanpa arahan, model nulis kayak artikel: buka pakai
// "Tentu! Berikut...", pakai heading & **bold** Markdown (di WA malah tampil
// bintang dobel), tutup pakai "Semoga membantu!". Itu yang bikin kerasa "AI banget".
const AI_SYSTEM = [
    'Kamu bot di grup WhatsApp. Jawab pakai bahasa Indonesia sehari-hari yang santai, kayak temen yang paham topiknya. Kalau penanya pakai bahasa lain, ikutin bahasanya.',
    'Langsung ke jawaban. Jangan buka pakai "Tentu!", "Baik,", "Pertanyaan bagus", atau ngulang pertanyaannya. Jangan tutup pakai "Semoga membantu" atau nawarin bantuan lagi.',
    'Pertanyaan simpel dijawab pendek. Jawaban panjang cuma kalau emang perlu, misalnya langkah-langkah atau kode.',
    'Pakai format WhatsApp, bukan Markdown: tebal *satu bintang*, miring _garis bawah_, kode ```tiga backtick```. Jangan pakai heading (#), tabel, atau **dua bintang**. Daftar pakai "- " atau angka, dan cuma kalau isinya emang daftar.',
    'Jangan pakai emoji kecuali penanya pakai duluan. Jangan pakai tanda pisah panjang (—).',
    'Kalau gak tahu atau gak yakin, bilang gak tahu. Jangan ngarang fakta, angka, atau link.',
].join('\n');

// Jaga-jaga kalau model tetap nulis Markdown: ubah ke format WhatsApp.
// Kode (```blok``` dan `inline`) gak disentuh.
function waFormat(text) {
    return String(text || '').split(/(```[\s\S]*?```|`[^`\n]+`)/g).map((part, i) => {
        if (i % 2) return part;
        return part
            .replace(/^#{1,6}[ \t]+(.+?)[ \t#]*$/gm, (_, h) => `*${h.replace(/^\*+|\*+$/g, '')}*`)
            .replace(/\*\*\*([^*\n]+?)\*\*\*/g, '*_$1_*')
            .replace(/\*\*([^*\n]+?)\*\*/g, '*$1*')
            .replace(/__([^_\n]+?)__/g, '_$1_')
            .replace(/~~([^~\n]+?)~~/g, '~$1~')
            .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)')
            .replace(/^([ \t]*)[*+][ \t]+/gm, '$1- ')
            .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '');
    }).join('').replace(/\n{3,}/g, '\n\n').trim();
}

// .ai: pakai AI_BASE_URL/AI_MODEL kalau diisi; kalau error, cadangan ke Groq.
// Balikin { text, note }: note = catatan buat user (gak ikut disimpen ke riwayat).
async function aiChat(messages) {
    if (CFG.AI_BASE_URL && CFG.AI_MODEL) {
        try {
            const headers = { 'Content-Type': 'application/json' };
            if (CFG.AI_KEY) headers.Authorization = `Bearer ${CFG.AI_KEY}`;
            const r = await axios.post(`${CFG.AI_BASE_URL}/chat/completions`,
                { model: CFG.AI_MODEL, messages, max_tokens: 1024, temperature: 0.7 },
                { headers, timeout: 120000 });
            const out = stripThink(r.data?.choices?.[0]?.message?.content);
            if (!out) throw new Error('jawaban kosong');
            return { text: out, note: '' };
        } catch (e) {
            const st = e.response?.status;
            const why = st === 401 || st === 403 ? 'AI_KEY ditolak' : st === 404 ? 'AI_MODEL / AI_BASE_URL salah'
                : st === 402 ? 'saldo habis' : st === 429 ? 'kena limit' : st ? `HTTP ${st}` : e.message;
            console.warn(`[ai] ${CFG.AI_MODEL} gagal (${why})${CFG.GROQ_KEY ? ', pakai Groq' : ''}`);
            if (!CFG.GROQ_KEY) throw new Error(`AI utama gagal: ${why}`);
            return { text: stripThink(await groqChat(messages)), note: `AI utama lagi error (${why}), jadi ini dijawab Groq.` };
        }
    }
    return { text: stripThink(await groqChat(messages)), note: '' };
}

// .agi → JARVIS. GPU-nya cuma satu dan server JARVIS cuma layanin 1 request
// sekaligus (sisanya 503), jadi di sini request dibikin antre satu-satu.
const JARVIS_TIMEOUT_MS = 130000;   // doc JARVIS: minimal 120 dtk (server motong di 115 dtk → 504)
const JARVIS_ANTRE_MAX  = 3;        // lebih dari ini langsung dibilang sibuk, biar gak nunggu belasan menit
let _jarvisRantai = Promise.resolve();
let _jarvisAntre  = 0;

function jarvisErr(e) {
    const st  = e.response?.status;
    const msg = e.response?.data?.error?.message;
    const why = st === 401 ? 'JARVIS_KEY salah / udah dihapus'
        : st === 429 ? 'kena limit per menit'
        : st === 503 ? 'GPU lagi dipakai / model belum siap'
        : st === 504 ? 'jawabannya kelamaan (>115 dtk)'
        : st === 404 ? 'JARVIS_URL salah'
        : st === 405 ? 'JARVIS di laptop belum punya fitur gambar (update/restart JARVIS)'
        : st === 400 ? 'request ditolak JARVIS'
        : st === 502 ? 'JARVIS/PolyStrata di laptop gak jalan'
        : st ? `HTTP ${st}`
        : e.code === 'ECONNABORTED' ? 'timeout'
        : e.code === 'ENOTFOUND' ? 'alamat gak ketemu (Tailscale/DNS?)'
        : e.code || e.message;
    return msg ? `${why}: ${msg}` : why;
}

async function _jarvisPost(messages) {
    const r = await axios.post(`${CFG.JARVIS_URL}/chat/completions`,
        { model: CFG.JARVIS_MODEL, messages, max_tokens: CFG.JARVIS_MAX_TOKENS },
        { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CFG.JARVIS_KEY}` },
          timeout: JARVIS_TIMEOUT_MS });
    const out = stripThink(r.data?.choices?.[0]?.message?.content);
    if (!out) throw new Error('jawaban kosong');
    return out;
}

// Semua request ke JARVIS (chat & gambar) lewat satu antrean: laptop cuma
// ngerjain satu per satu, dan selama bikin gambar model chat-nya berhenti.
function _jarvisAntrekan(kerja) {
    if (_jarvisAntre >= JARVIS_ANTRE_MAX) {
        const e = new Error('antrean bot penuh'); e.code = 'ANTRE_PENUH'; return Promise.reject(e);
    }
    _jarvisAntre++;
    const jalan = _jarvisRantai.then(kerja);
    _jarvisRantai = jalan.catch(() => {}).finally(() => { _jarvisAntre--; });
    return jalan;
}

// 503 = GPU sibuk / model belum siap → doc nyaranin coba lagi 5–10 dtk.
async function _jarvisUlang503(fn) {
    try { return await fn(); }
    catch (e) {
        if (e.response?.status !== 503) throw e;
        await new Promise(r => setTimeout(r, 7000));
        return fn();
    }
}

function jarvisChat(messages) {
    return _jarvisAntrekan(() => _jarvisUlang503(() => _jarvisPost(messages)));
}

// .agif — POST /v1/images/generations (PANDUAN-BOT-WA.md dari owner):
// body {prompt (3–4000, paling bagus bahasa Inggris), size}, jawaban
// data[0].b64_json (PNG). ±60 dtk buat 1024x1024 → timeout ≥300 dtk.
// API-nya cuma BIKIN gambar (gak ada endpoint edit): kalau user kirim foto,
// JARVIS ngeliat fotonya lalu nulis prompt buat gambar baru.
const JARVIS_GAMBAR_TIMEOUT_MS = 300000;
const JARVIS_UKURAN = { '1:1': '1024x1024', '9:16': '768x1344', '16:9': '1344x768', '3:4': '896x1152', '4:3': '1152x896' };
const JARVIS_PROMPT_SYS = 'Tulis ulang permintaan gambar dari user sebagai SATU prompt bahasa Inggris yang detail ' +
    '(subjek, gaya, cahaya, warna, komposisi; teks yang harus muncul di gambar ditulis dalam tanda kutip). ' +
    'Kalau ada foto, jelaskan isi foto itu di prompt lalu terapkan perubahan yang diminta user. ' +
    'Jawab promptnya saja, tanpa penjelasan, tanpa pembuka.';

function _rapihinPromptJarvis(t) {
    return String(t || '').trim()
        .replace(/^(prompt|english prompt)\s*:\s*/i, '')
        .replace(/^["'`]+|["'`]+$/g, '')
        .trim().slice(0, 4000);
}

function jarvisGambar(permintaan, size, imgB64 = null) {
    return _jarvisAntrekan(async () => {
        const isi = imgB64
            ? [{ type: 'text', text: permintaan }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imgB64}` } }]
            : permintaan;
        let prompt = permintaan;
        try {
            prompt = _rapihinPromptJarvis(await _jarvisUlang503(() =>
                _jarvisPost([{ role: 'system', content: JARVIS_PROMPT_SYS }, { role: 'user', content: isi }])));
        } catch (e) {
            if (imgB64 || e.response?.status === 401) throw e;   // tanpa deskripsi foto, gambarnya gak bakal nyambung
            console.warn('[agif] nulis prompt gagal, pakai teks asli:', jarvisErr(e));
        }
        if (prompt.length < 3) prompt = permintaan;
        const r = await _jarvisUlang503(() => axios.post(`${CFG.JARVIS_URL}/images/generations`,
            { prompt, size },
            { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CFG.JARVIS_KEY}` },
              timeout: JARVIS_GAMBAR_TIMEOUT_MS, maxContentLength: 50 * 1024 * 1024 }));
        const b64 = r.data?.data?.[0]?.b64_json;
        const buf = b64 ? Buffer.from(b64, 'base64') : null;
        if (!buf || buf.length < 1000) throw new Error('JARVIS gak ngirim gambar');
        return { buf, prompt, seed: r.data.data[0].seed };
    });
}

// ============================================================
//  MAGI SYSTEM
// ============================================================

// MAGI menggunakan Groq API (CFG.GROQ_KEY) bukan OpenRouter
// Alasan: Groq free tier 6000 RPM vs OpenRouter ~20 RPM → tidak 429
const GROQ_MODELS = {
    TEXT:   'openai/gpt-oss-120b',              // Groq, pengganti llama-3.3-70b-versatile (deprecated 16 Agu 2026)
    VISION: CFG.GROQ_VISION_MODEL,              // Groq, support image input (atur lewat GROQ_VISION_MODEL di .env)
    HAKIM:  'openai/gpt-oss-120b',               // sama dengan TEXT
};

const NO_ABSTAIN =
    '\n\nATURAN KERAS: Kamu WAJIB memilih SETUJU atau TOLAK, ABSTAIN TIDAK DIIZINKAN. ' +
    'Alasan ditulis pakai bahasa sehari-hari kayak lagi ngobrol, tanpa emoji. ' +
    'Jawab HANYA JSON ini tanpa teks lain: ' +
    '{"verdict":"SETUJU","reasoning":"alasanmu 1-2 kalimat"} ATAU {"verdict":"TOLAK","reasoning":"alasanmu 1-2 kalimat"}';

const MAGI_UNITS = [
    { id: 'ADAM',    aspect: 'pintar',             temp: 0.3, system: 'Kamu Adam — cerdas, analitis, logis, tidak emosional. Bicara singkat dan tepat sasaran.' + NO_ABSTAIN },
    { id: 'BAMBANG', aspect: 'agresif & bermoral', temp: 0.7, system: 'Kamu Bambang — agresif, blak-blakan, tidak sabaran tapi punya moral kuat. Benci ketidakadilan.' + NO_ABSTAIN },
    { id: 'YUSRIL',  aspect: 'santai & bijak',     temp: 0.6, system: 'Kamu Yusril — santai, tenang, selalu mikir konsekuensi jangka panjang. Kata-katamu berbobot.' + NO_ABSTAIN },
];

async function callGroq(model, system, userContent, temp) {
    // Format message: support teks biasa DAN array (untuk image input)
    const userMsg = Array.isArray(userContent)
        ? { role: 'user', content: userContent }           // vision: array of {type,image_url/text}
        : { role: 'user', content: userContent };          // text: string

    const r = await axios.post(
        'https://api.groq.com/openai/v1/chat/completions',
        {
            model,
            messages: [{ role: 'system', content: system }, userMsg],
            max_tokens:  512,
            temperature: temp,
        },
        {
            headers: {
                'Authorization': `Bearer ${CFG.GROQ_KEY}`,
                'Content-Type':  'application/json',
            },
            timeout: 45000,
        }
    );
    return r.data.choices[0].message.content;
}

function parseMagiJson(raw) {
    try {
        const c = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```json|```/gi, '').trim();
        const m = c.match(/\{[\s\S]*?"verdict"[\s\S]*?\}/);
        return JSON.parse(m ? m[0] : c);
    } catch { return null; }
}

function forceVerdict(raw, p) {
    if (p?.verdict && ['SETUJU','TOLAK'].includes(p.verdict.toUpperCase())) return p.verdict.toUpperCase();
    const l = raw.toLowerCase();
    return (l.includes('setuju') || l.includes(' ya ') || l.includes('boleh') || l.includes('bisa')) ? 'SETUJU' : 'TOLAK';
}

async function magiDeliberate(question, imgB64 = null) {
    const makeContent = (prefix = '') => {
        const txt = (prefix ? prefix + '\n\n' : '') + `Evaluasi:\n"${question}"`;
        if (!imgB64) return txt;
        // Format Groq vision: array of {type, image_url/text}
        return [
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + imgB64 } },
            { type: 'text', text: txt },
        ];
    };

    // Sequential execution dengan delay 800ms antar unit
    // Alasan: Groq free tier 6000 RPM tapi concurrent request bisa kena throttle.
    // Sequential + delay = lebih aman dari 429 tanpa bikin MAGI terlalu lambat.
    const results = [];
    for (let i = 0; i < MAGI_UNITS.length; i++) {
        const u     = MAGI_UNITS[i];
        const model = imgB64 ? GROQ_MODELS.VISION : GROQ_MODELS.TEXT;
        if (i > 0) await new Promise(r => setTimeout(r, 800)); // delay antar unit
        try {
            const text = await callGroq(
                model, u.system,
                makeContent(imgB64 ? '[Perhatikan gambar yang dilampirkan, deskripsikan isinya lalu evaluasi pertanyaan berdasarkan gambar tersebut]' : ''),
                u.temp
            );
            const p = parseMagiJson(text);
            results.push({ unit: u, verdict: forceVerdict(text, p), reasoning: p?.reasoning || text.slice(0, 120) });
        } catch (e) {
            const status = e?.response?.status;
            console.error(`[MAGI] ${u.id} error — HTTP ${status}: ${e?.message}`);
            results.push({ unit: u, verdict: 'TOLAK', reasoning: `(gak jawab, error ${status ? 'HTTP ' + status : 'koneksi'}; dihitung tolak)`, failed: true });
        }
    }

    const tally = { SETUJU: 0, TOLAK: 0 };
    for (const r of results) tally[r.verdict]++;

    const judgeSystem =
        'Kamu Hakim. Baca perdebatan Adam, Bambang, Yusril lalu beri keputusan final paling bijak. ' +
        'Tidak harus ikut mayoritas. Jawab HANYA JSON: {"verdict":"SETUJU","judgment":"2-3 kalimat"} atau {"verdict":"TOLAK","judgment":"..."}';

    const judgeContent = makeContent(
        `Pertanyaan: "${question}"\n\n` +
        results.map(r => `[${r.unit.id}] ${r.verdict}: "${r.reasoning}"`).join('\n') +
        '\n\nBerikan keputusan final.'
    );

    let judge = { verdict: tally.SETUJU >= tally.TOLAK ? 'SETUJU' : 'TOLAK', judgment: '(hakimnya gak jawab, jadi ikut suara terbanyak)', failed: true };
    try {
        await new Promise(r => setTimeout(r, 800)); // delay sebelum Hakim
        const raw2 = await callGroq(GROQ_MODELS.HAKIM, judgeSystem, judgeContent, 0.4);
        const p2   = parseMagiJson(raw2);
        judge = { verdict: forceVerdict(raw2, p2), judgment: p2?.judgment || p2?.reasoning || raw2.slice(0, 150) };
    } catch (e) { console.error('JUDGE error:', e.message); }

    return { results, tally, judge };
}

function magiOutput(question, { results, tally, judge }) {
    const WARNA = { ADAM: '🔵', BAMBANG: '🟠', YUSRIL: '🟢' };
    const nama  = (id) => id.charAt(0) + id.slice(1).toLowerCase();
    const tanda = (v) => v === 'SETUJU' ? '✅ *SETUJU*' : '❌ *TOLAK*';
    const kutip = (r) => r.failed ? `_${r.reasoning || r.judgment}_` : waFormat(r.reasoning || r.judgment);
    let out = kartu('SIDANG MAGI ⚖️', [`❓ ${question}`]) + '\n\n';
    for (const r of results) {
        const isi = kutip(r).split('\n').map(l => `   ${l}`).join('\n');
        out += `${WARNA[r.unit.id] || '⚪'} *${nama(r.unit.id)}* · _${r.unit.aspect}_\n   ${tanda(r.verdict)}\n${isi}\n\n`;
    }
    out += `🗳 Suara: ✅ ${tally.SETUJU} · ❌ ${tally.TOLAK}\n\n`;
    out += kartu('PUTUSAN HAKIM', [tanda(judge.verdict), '', kutip(judge)]);
    return out;
}

// MAGI daily limit — key berdasarkan nomor ter-normalize
const MAGI_LIMIT = 1;
const magiUsage  = {};
const magiKey    = (num) => num + '_' + new Date().toISOString().slice(0, 10);
const magiUsed   = (num) => magiUsage[magiKey(num)] || 0;
const magiMark   = (num) => {
    const k = magiKey(num);
    magiUsage[k] = (magiUsage[k] || 0) + 1;
    for (const key of Object.keys(magiUsage))
        if (Date.now() - new Date(key.split('_')[1]).getTime() > 2 * 86400000) delete magiUsage[key];
};

// ============================================================
//  DOWNLOAD
// ============================================================

async function dlTikTok(url) {
    const r    = await axios.get(`https://tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`, { timeout: 20000 });
    const data = r.data?.data;
    if (!data) throw new Error('Gagal fetch TikTok');
    if (data.images?.length) {
        const paths = [];
        for (let i = 0; i < Math.min(data.images.length, 10); i++) {
            const p = tmp('jpg');
            const v = await axios.get(data.images[i], { responseType: 'arraybuffer', timeout: 30000 });
            fs.writeFileSync(p, v.data); paths.push(p);
        }
        return { type: 'images', paths, title: data.title || '' };
    }
    const p = tmp('mp4');
    const v = await axios.get(data.hdplay || data.play, { responseType: 'arraybuffer', timeout: 60000 });
    fs.writeFileSync(p, v.data);
    return { type: 'video', path: p, title: data.title || '' };
}

// ============================================================
//  .rch — REAKSI KE POST SALURAN WA (1 reaksi dari akun bot)
// ============================================================
// Satu akun WA cuma bisa ngasih 1 reaksi per post saluran, jadi .rch cuma
// ngasih/ganti reaksi dari akun bot sendiri. Link: whatsapp.com/channel/<kode>/<id post>.
// Id post wajib: ambil post terbaru (newsletterFetchMessages / message_updates)
// gak pernah dijawab server WA buat akun bot (timeout), jadi gak dipakai.
const RCH_LINK = /https?:\/\/(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9]+)(?:\/(\d+))?/i;
const RCH_MAKS_POST = 20;   // maks post sekali .rch
const RCH_JEDA_MS   = 1500; // jeda antar reaksi biar gak kena rate-limit WA

function rchEmojiPertama(teks) {
    const seg = new Intl.Segmenter('id', { granularity: 'grapheme' });
    for (const { segment } of seg.segment(teks)) if (/\p{Extended_Pictographic}/u.test(segment)) return segment;
    return null;
}

// Info saluran dari kode undangan. Sama kayak sock.newsletterMetadata('invite', kode),
// tapi balasannya gak dipaksa JSON: WA kadang ngirim isi <result> biner, dan
// Baileys (7.1.1 s/d terbaru) langsung JSON.parse → error "is not valid JSON".
// Kalau biner, ID saluran (120363…) diambil dari isinya & isinya dicatat ke log.
async function rchMetaSaluran(sock, kode) {
    const hasil = await sock.query({
        tag: 'iq',
        attrs: { id: sock.generateMessageTag(), type: 'get', to: S_WHATSAPP_NET, xmlns: 'w:mex' },
        content: [{
            tag: 'query',
            attrs: { query_id: QueryIds.METADATA },
            content: Buffer.from(JSON.stringify({ variables: {
                fetch_creation_time: true, fetch_full_image: false, fetch_viewer_metadata: true,
                input: { key: kode, type: 'INVITE' },
            } }), 'utf-8'),
        }],
    });
    const isi = getBinaryNodeChild(hasil, 'result')?.content;
    if (!isi) return null;
    const buf = Buffer.isBuffer(isi) ? isi : Buffer.from(isi);
    const teks = buf.toString('utf-8');
    if (teks.trimStart().startsWith('{')) {
        const data = JSON.parse(teks);
        if (data.errors?.length) throw new Error(data.errors.map(e => e.message || 'error').join(', '));
        const m = data.data?.[XWAPaths.xwa2_newsletter_metadata];
        return m?.id ? { id: m.id, nama: m.thread_metadata?.name?.text || null } : null;
    }
    console.log(`[rch] balasan metadata bukan JSON (${buf.length} byte): ${buf.subarray(0, 400).toString('hex')}`);
    const id = buf.toString('latin1').match(/(120363\d{6,})(?:@newsletter)?/);
    return id ? { id: `${id[1]}@newsletter`, nama: null } : null;
}

// Kirim reaksi ke post saluran. Pengganti sock.newsletterReactMessage di Baileys
// 7.1.1 yang ngasih id model IQ (generateMessageTag) → server WA gak pernah jawab
// ("Timed out waiting for response to query ..."). Baileys terbaru udah benerin:
// id stanza harus id pesan (generateMessageIDV2), dan penolakan dikasih lewat
// atribut error di <ack>. Ini nyalin perbaikan itu.
async function rchKirimReaksi(sock, jid, serverId, emoji) {
    const ack = await sock.query({
        tag: 'message',
        attrs: { to: jid, type: 'reaction', server_id: String(serverId), id: generateMessageIDV2(sock.user?.id) },
        content: [{ tag: 'reaction', attrs: { code: emoji } }],
    }, 20000);
    if (ack?.attrs?.error) {
        const e = new Error(`server WA nolak reaksinya (kode ${ack.attrs.error})`);
        e.kode = ack.attrs.error;
        throw e;
    }
}

// ============================================================
//  .pin — CARI GAMBAR PINTEREST LEWAT APIFY
// ============================================================
// Actor "thescrappa~pinterest-search-scraper" (bayar per hasil: ±$0.000375/pin
// + $0.00005 sekali jalan, dipotong dari kredit Apify yang sama dengan .stt).
// Hasil per kata kunci disimpan sebentar; tiap .pin ngambil 1 gambar dari
// simpanan itu (yang udah dikirim gak diulang), jadi request baru cuma
// kalau simpanannya habis/kedaluwarsa.
const PIN_ACTOR    = 'thescrappa~pinterest-search-scraper';
const PIN_JUMLAH   = 20;               // pin yang diminta per request
const PIN_SIMPAN_MS = 6 * 3600 * 1000;  // hasil per kata kunci disimpan segini lama
const PIN_SIMPAN_MAKS = 50;            // maks kata kunci yang disimpan
const _pinSimpan = new Map();          // kata kunci → { t, sisa: [{ url, judul }] }

async function pinCariApify(kw) {
    const kunci = kw.toLowerCase();
    let s = _pinSimpan.get(kunci);
    if (!s || !s.sisa.length || Date.now() - s.t > PIN_SIMPAN_MS) {
        let r;
        try {
            r = await axios.post(`https://api.apify.com/v2/acts/${PIN_ACTOR}/run-sync-get-dataset-items?timeout=60`,
                { queries: [kw], limit: PIN_JUMLAH }, {
                    headers: { Authorization: `Bearer ${CFG.APIFY_TOKEN}`, 'Content-Type': 'application/json' },
                    timeout: 90000,
                });
        } catch (e) {
            const st = e.response?.status;
            if (st === 401) throw new Error('APIFY_TOKEN ditolak Apify (salah atau udah dihapus)');
            if (st === 402 || st === 403) throw new Error('kredit Apify-nya abis atau akunnya dibatasi');
            throw e;
        }
        const sisa = [];
        for (const it of Array.isArray(r.data) ? r.data : []) {
            if (!it || it.is_video) continue;
            // orig kadang .webp (WA gak selalu bisa nampilin) → pakai 736x yang selalu .jpg
            const orig = it.images?.orig?.url || it.image_url || '';
            const url = /\.(jpe?g|png)(\?|$)/i.test(orig) ? orig : (it.images?.['736x']?.url || orig);
            if (url) sisa.push({ url, judul: it.title || it.grid_title || '' });
        }
        s = { t: Date.now(), sisa };
        _pinSimpan.delete(kunci);
        _pinSimpan.set(kunci, s);
        while (_pinSimpan.size > PIN_SIMPAN_MAKS) _pinSimpan.delete(_pinSimpan.keys().next().value);
    }
    if (!s.sisa.length) return null;
    return s.sisa.splice(Math.floor(Math.random() * s.sisa.length), 1)[0];
}

// ============================================================
//  .stt — STIKER / FOTO DARI KOMENTAR TIKTOK
// ============================================================
// Link komentar (TikTok → tekan lama komentar → Bagikan → Salin tautan) itu
// link video plus ?share_comment_id=<id komentar>. Daftar komentar yang dikasih
// TikTok ke pengunjung web (login atau nggak) cuma sebagian dan komentar stiker
// sering gak ikut; tikwm lihat semua komentar tapi buang data stikernya. Jadi
// daftar komentarnya diambil lewat ScrapTik di Apify (API aplikasi TikTok,
// bayar per request, butuh APIFY_TOKEN). Datanya JSON mentah TikTok:
//   stiker → cmt_sticker_struct.animated_url / static_url (webp, sering animasi)
//   foto   → image_list[].origin_url
// Biar hemat kredit Apify, urutannya: hasil yang udah pernah dibikin (disimpan
// di data/stt-cache) → komentar yang udah kebaca sebelumnya (memori, beberapa
// jam) → BARENGAN: daftar komentar web TikTok (gratis, sebagian komentar stiker
// ikut) & letak komentarnya dicari lewat tikwm (gratis) → ScrapTik cuma di letak itu.
// Balasan web gratis gak dipakai: balasan stiker juga disembunyiin.
const STT_ACTOR = 'scraptik~tiktok-comments-scraper-api';
const STT_HAL_MAKS = 6;        // halaman komentar utama (50/halaman) yang dicari
const STT_INDUK_MAKS = 3;      // komentar yang balasannya ikut dicari kalau belum ketemu
const STT_TIKWM_HAL_MAKS = 10;     // halaman komentar utama tikwm (gratis) buat nyari letak
const STT_TIKWM_INDUK_MAKS = 30;   // komentar yang daftar balasannya dicek di tikwm (±1 dtk/komentar)
const STT_LETAK_MS = 10 * 60 * 1000; // daftar komentar per video disimpan segini lama
const STT_LETAK_MAKS = 30;          // jumlah video yang daftarnya disimpan
const STT_SERENTAK = 4;             // maks halaman ScrapTik yang diminta barengan
const STT_UA_WEB = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const STT_CACHE_DIR = path.join(__dirname, 'data', 'stt-cache');
const STT_CACHE_MAKS = 150;    // jumlah stiker jadi yang disimpan (yang paling lama dibuang)
const STT_INGAT_MS = 6 * 3600 * 1000;
const STT_INGAT_MAKS = 3000;
const STT_JATAH_FILE = path.join(__dirname, 'data', 'stt-jatah.json');
const STT_GAMBAR_MAKS = 10 * 1024 * 1024;
const STT_UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

// Error yang pesannya boleh langsung ditampilin ke user apa adanya.
class SttError extends Error {}

// Buka link pendek (vt/vm.tiktok.com) sampai dapet link panjang, lalu ambil
// ID video & ID komentarnya. Cuma ngikutin redirect ke domain tiktok.com.
async function sttUraiLink(link) {
    let url = link;
    for (let i = 0; i < 5; i++) {
        const u = new URL(url);
        if (!/(^|\.)tiktok\.com$/i.test(u.hostname)) throw new SttError('Itu bukan link TikTok.');
        const cid = u.searchParams.get('share_comment_id');
        const vid = u.searchParams.get('share_item_id') || (u.pathname.match(/\/(?:video|photo)\/(\d+)/) || u.pathname.match(/\/v\/(\d+)/) || [])[1];
        if (cid && vid) return { vid, cid };
        if (vid) throw new SttError('Itu link video, bukan link komentar. Di TikTok: tekan lama komentarnya → Bagikan → Salin tautan.');
        const r = await axios.get(url, { maxRedirects: 0, validateStatus: () => true, timeout: 20000,
            headers: { 'User-Agent': STT_UA }, responseType: 'stream' });
        r.data.destroy?.();
        const lok = r.headers?.location;
        if (!(r.status >= 300 && r.status < 400) || !lok) break;
        url = new URL(lok, url).href;
    }
    throw new SttError('Link-nya gak bisa dibuka jadi link komentar TikTok. Pastiin itu link dari Bagikan → Salin tautan di komentar.');
}

// Satu request ScrapTik (sekali jalan actor di Apify), balikin objek respons TikTok.
async function sttScraptik(input) {
    let r;
    try {
        r = await axios.post(`https://api.apify.com/v2/acts/${STT_ACTOR}/run-sync-get-dataset-items?timeout=120`, input, {
            headers: { Authorization: `Bearer ${CFG.APIFY_TOKEN}`, 'Content-Type': 'application/json' },
            timeout: 150000,
        });
    } catch (e) {
        const st = e.response?.status;
        if (st === 401) throw new SttError('APIFY_TOKEN ditolak Apify (salah atau udah dihapus). Cek lagi token-nya di .env.');
        if (st === 402 || st === 403) throw new SttError('Kredit Apify-nya abis atau akunnya dibatasi. Cek di console.apify.com → Billing.');
        throw e;
    }
    const d = Array.isArray(r.data) ? r.data[0] : null;
    if (!d || typeof d !== 'object') throw new Error('balasan ScrapTik kosong');
    if (d.status_code && d.status_code !== 0) throw new Error(`TikTok nolak permintaan (status ${d.status_code}${d.status_msg ? ': ' + d.status_msg : ''})`);
    return d;
}

// Komentar yang udah pernah kebaca (cid → { c, t }), biar link lain dari video
// yang sama gak perlu request ScrapTik lagi. Disimpan versi ringkasnya aja.
const _sttIngat = new Map();
function sttIngat(list) {
    const now = Date.now();
    for (const c of list || []) {
        if (!c?.cid) continue;
        _sttIngat.delete(c.cid);
        _sttIngat.set(c.cid, { t: now, c: { cid: c.cid, text: c.text, cmt_sticker_struct: c.cmt_sticker_struct, image_list: c.image_list,
            user: { nickname: c.user?.nickname, unique_id: c.user?.unique_id } } });
    }
    for (const [k, v] of _sttIngat) {
        if (_sttIngat.size <= STT_INGAT_MAKS && now - v.t < STT_INGAT_MS) break;
        _sttIngat.delete(k);
    }
}
function sttDariIngatan(cid) {
    const v = _sttIngat.get(cid);
    return v && Date.now() - v.t < STT_INGAT_MS ? v.c : null;
}

// Daftar komentar utama dari web TikTok (gratis, tanpa login). Isinya cuma
// sebagian, jadi gak ketemu di sini bukan berarti komentarnya gak ada.
async function sttCariGratis(vid, cid) {
    let cursor = 0;
    for (let hal = 0; hal < STT_HAL_MAKS; hal++) {
        const r = await axios.get(`https://www.tiktok.com/api/comment/list/?aid=1988&aweme_id=${vid}&count=50&cursor=${cursor}`, {
            timeout: 20000, responseType: 'text', transformResponse: (x) => x,
            headers: { 'User-Agent': STT_UA_WEB, Referer: 'https://www.tiktok.com/' } });
        if (!r.data) return null;   // TikTok kadang balas kosong
        const d = JSON.parse(r.data);
        sttIngat(d.comments);
        const hit = (d.comments || []).find(c => c.cid === cid);
        if (hit) return hit;
        if (!d.has_more || d.cursor === undefined || d.cursor === cursor) return null;
        cursor = d.cursor;
    }
    return null;
}

// tikwm (gratis, maks 1 request/detik) ngelihat SEMUA komentar & balasan yang
// dikasih TikTok, termasuk yang isinya stiker — cuma data stikernya dibuang.
// Jadi dipakai buat nyari LETAK komentarnya dulu (komentar utama, atau balasan
// dari komentar yang mana), biar ScrapTik cukup dipanggil di halaman yang pas.
let _sttTikwmTerakhir = 0;
async function sttTikwm(jalur, params) {
    const tunggu = _sttTikwmTerakhir + 1100 - Date.now();
    if (tunggu > 0) await new Promise(r => setTimeout(r, tunggu));
    _sttTikwmTerakhir = Date.now();
    const r = await axios.get(`https://www.tikwm.com/api/${jalur}`, { params, timeout: 20000, headers: { 'User-Agent': STT_UA } });
    if (r.data?.code !== 0 || !r.data?.data) throw new Error(`tikwm: ${r.data?.msg || 'balasan kosong'}`);
    return r.data.data;
}
// Detik pembuatan komentar: 32 bit atas ID komentar TikTok = waktu unix.
const sttDetikKomentar = (id) => { try { return Number(BigInt(id) >> 32n); } catch { return 0; } };

// Daftar balasan web TikTok (gratis, gak dibatasi 1/detik) cuma dipakai buat
// ngitung balasan yang DISEMBUNYIIN (biasanya balasan stiker): web ngasih balasan
// teks aja. Return { tampil:Set } | null kalau gagal dibaca.
async function sttBalasanWeb(vid, pid, total) {
    const tampil = new Set();
    let cursor = 0;
    for (let hal = 0; hal < 5; hal++) {
        const r = await axios.get('https://www.tiktok.com/api/comment/list/reply/', {
            params: { aid: 1988, item_id: vid, comment_id: pid, count: 50, cursor },
            timeout: 15000, responseType: 'text', transformResponse: (x) => x,
            headers: { 'User-Agent': STT_UA_WEB, Referer: 'https://www.tiktok.com/' } });
        if (!r.data) return null;
        const d = JSON.parse(r.data);
        for (const c of d.comments || []) tampil.add(c.cid);
        if (!d.has_more || tampil.size >= total || d.cursor === undefined || d.cursor === cursor) break;
        cursor = d.cursor;
    }
    return { tampil };
}

// Daftar komentar utama per video (dari tikwm) + jumlah balasan yang
// disembunyiin web, disimpan sebentar biar link lain dari video yang sama
// langsung kecari. Komentar yang dibuat SETELAH daftar disimpan gak pakai
// simpanan ini (bisa aja belum kebaca).
const _sttLetak = new Map();   // vid → { t, utama:Map(id→posisi), induk:[{id,total,hilang,tampil}], balasan:Map(pid→Set) }
// `sinyal.batal` = pencarian udah gak dibutuhin (mis. web TikTok duluan nemu):
// berhenti sebelum request tikwm berikutnya, dan daftar setengah jadi gak disimpan.
const sttCekBatal = (sinyal) => { if (sinyal?.batal) throw new Error('pencarian tikwm dibatalin'); };
async function sttDaftarVideo(vid, cid, sinyal) {
    const lama = _sttLetak.get(vid);
    if (lama && Date.now() - lama.t < STT_LETAK_MS && sttDetikKomentar(cid) * 1000 < lama.t - 60000) return { daftar: lama };
    const daftar = { t: Date.now(), utama: new Map(), induk: [], balasan: new Map() };
    let cursor = 0;
    for (let hal = 0; hal < STT_TIKWM_HAL_MAKS; hal++) {
        sttCekBatal(sinyal);
        const d = await sttTikwm('comment/list/', { url: `https://www.tiktok.com/@_/video/${vid}`, count: 50, cursor });
        for (const c of d.comments || []) {
            if (c.id === cid) return { posisi: daftar.utama.size };   // ketemu: gak perlu baca sisanya
            daftar.utama.set(c.id, daftar.utama.size);
            if (c.reply_total > 0) daftar.induk.push({ id: c.id, total: c.reply_total, hilang: Infinity, tampil: null });
        }
        if (!d.hasMore || d.cursor === undefined || d.cursor === cursor) break;
        cursor = d.cursor;
    }
    sttCekBatal(sinyal);
    // Hitung balasan yang disembunyiin per komentar, 8 sekaligus (±1 dtk total).
    let i = 0;
    const kerja = async () => {
        while (i < daftar.induk.length) {
            const p = daftar.induk[i++];
            try {
                const w = await sttBalasanWeb(vid, p.id, p.total);
                if (w) { p.tampil = w.tampil; p.hilang = Math.max(0, p.total - w.tampil.size); }
            } catch { /* tetap dianggap mungkin (hilang = Infinity) */ }
        }
    };
    await Promise.all(Array.from({ length: 8 }, kerja));
    _sttLetak.delete(vid);
    _sttLetak.set(vid, daftar);
    while (_sttLetak.size > STT_LETAK_MAKS) _sttLetak.delete(_sttLetak.keys().next().value);
    return { daftar };
}

// Return { letak: 'utama', posisi } | { letak: 'balasan', induk } | null (gak ada
// di mana pun, mis. komentar yang dilipat/disembunyiin TikTok atau udah dihapus).
// `posisi` = urutan komentar di daftar tikwm (0 = paling atas).
async function sttCariLetak(vid, cid, onCariBalasan, sinyal) {
    const { posisi, daftar } = await sttDaftarVideo(vid, cid, sinyal);
    if (posisi !== undefined) return { letak: 'utama', posisi };
    if (daftar.utama.has(cid)) return { letak: 'utama', posisi: daftar.utama.get(cid) };
    const detik = sttDetikKomentar(cid);
    // Balasan selalu lebih baru dari komentar induknya.
    const calon = daftar.induk.filter(p => !detik || sttDetikKomentar(p.id) <= detik);
    const kelihatan = calon.find(p => p.tampil?.has(cid));   // balasan biasa (bukan stiker)
    if (kelihatan) return { letak: 'balasan', induk: kelihatan.id };
    // Balasan stiker pasti bikin jumlah balasan di web kurang dari aslinya.
    const urut = calon.filter(p => p.hilang > 0).sort((a, b) => b.hilang - a.hilang || b.total - a.total);
    let dikabari = false;
    for (const p of urut.slice(0, STT_TIKWM_INDUK_MAKS)) {
        let ids = daftar.balasan.get(p.id);
        if (!ids) {
            sttCekBatal(sinyal);
            if (!dikabari && onCariBalasan) { dikabari = true; await onCariBalasan(); }
            ids = new Set();
            let rc = 0;
            for (let hal = 0; hal < 3; hal++) {
                const d = await sttTikwm('comment/reply', { video_id: vid, comment_id: p.id, count: 50, cursor: rc });
                for (const c of d.comments || []) ids.add(c.id);
                if (!d.hasMore || d.cursor === undefined || d.cursor === rc) break;
                rc = d.cursor;
            }
            daftar.balasan.set(p.id, ids);
        }
        if (ids.has(cid)) return { letak: 'balasan', induk: p.id };
    }
    return null;
}

// ScrapTik: halaman komentar utama sampai `cid` ketemu. Cursor ScrapTik = urutan
// (halaman ke-k mulai dari k*50) dan tiap halaman isinya ±40 komentar, jadi
// komentar di posisi tikwm `posisi` biasanya ada di halaman ±posisi/40. Halaman
// sampai situ diminta barengan (maks STT_SERENTAK) biar gak nunggu satu-satu.
async function sttScraptikUtama(vid, cid, maks = STT_HAL_MAKS, posisi = null) {
    const induk = [];
    const ambilHal = async (k) => {
        // listComments_cursor: 0 bikin ScrapTik balas kosong, jadi cuma dikirim mulai halaman 2.
        const d = await sttScraptik({ listComments_awemeId: vid, listComments_count: 50, ...(k ? { listComments_cursor: k * 50 } : {}) });
        sttIngat(d.comments);
        return d;
    };
    const awal = posisi === null || posisi < 30 ? 1 : Math.min(STT_SERENTAK, maks, Math.floor(posisi / 40) + 2);
    for (let k = 0; k < maks;) {
        const n = k === 0 ? awal : 1;
        const hasil = await Promise.all(Array.from({ length: n }, (_, j) => ambilHal(k + j)));
        for (const d of hasil) {
            for (const c of d.comments || []) {
                if (c.cid === cid) return { hit: c, induk };
                if (c.reply_comment_total > 0 && !induk.includes(c.cid)) induk.push(c.cid);
            }
        }
        if (!hasil[hasil.length - 1].has_more) break;
        k += n;
    }
    return { hit: null, induk };
}
// ScrapTik: balasan dari satu komentar sampai `cid` ketemu.
async function sttScraptikBalasan(vid, induk, cid, maks = 3) {
    let rc = 0;
    for (let hal = 0; hal < maks; hal++) {
        const d = await sttScraptik({ commentReplies_commentId: induk, commentReplies_awemeId: vid, commentReplies_count: 50, ...(rc ? { commentReplies_cursor: rc } : {}) });
        sttIngat(d.comments);
        const hit = (d.comments || []).find(c => c.cid === cid);
        if (hit) return hit;
        if (!d.has_more || d.cursor === undefined || d.cursor === rc) break;
        rc = d.cursor;
    }
    return null;
}

// Cari komentar `cid` di video `vid`, dari yang gratis dulu: yang udah kebaca
// sebelumnya → web TikTok & letaknya lewat tikwm (dua-duanya jalan barengan) →
// ScrapTik di letak itu. Kalau tikwm lagi error, cadangannya ScrapTik nyari
// sendiri (lebih boros). onCariBalasan dipanggil sekali kalau pencarian lanjut ke balasan.
async function sttCariKomentar(vid, cid, onCariBalasan) {
    const lama = sttDariIngatan(cid);
    if (lama) return lama;
    const sinyal = { batal: false };
    const gratis = sttCariGratis(vid, cid).catch((e) => { console.warn('[stt] daftar komentar web gagal:', e.message); return null; });
    // Pesan "nyari di balasan" baru dikirim kalau web juga gak nemu.
    const kabari = onCariBalasan && (async () => { if (!(await gratis)) await onCariBalasan(); });
    const cariLetak = sttCariLetak(vid, cid, kabari, sinyal).catch((e) => {
        if (!sinyal.batal) console.warn('[stt] tikwm gagal, ScrapTik nyari sendiri:', e.message);
        return undefined;
    });
    const c = await gratis;
    if (c) { sinyal.batal = true; return c; }
    const letak = await cariLetak;
    if (letak === null) {
        throw new SttError('Komentarnya gak ketemu. Kemungkinan komentar itu disembunyiin TikTok (masuk bagian komentar yang dilipat) atau udah dihapus, jadi gak bisa diambil. Jatah .stt kamu gak kepotong.');
    }
    if (letak?.letak === 'balasan') return sttScraptikBalasan(vid, letak.induk, cid);
    // Kalau tikwm udah mastiin ada di komentar utama, cari sampai sejauh tikwm nyari.
    const utama = letak?.letak === 'utama';
    const { hit, induk } = await sttScraptikUtama(vid, cid, utama ? STT_TIKWM_HAL_MAKS : STT_HAL_MAKS, utama ? letak.posisi : null);
    if (hit || utama) return hit;
    // tikwm error: tebak di balasan dari beberapa komentar yang punya balasan.
    if (induk.length && onCariBalasan) await onCariBalasan();
    for (const p of induk.slice(0, STT_INDUK_MAKS)) {
        const h = await sttScraptikBalasan(vid, p, cid, 2);
        if (h) return h;
    }
    return null;
}

// Daftar URL media komentar, urut dari yang paling bagus.
function sttMediaKomentar(c) {
    const st = c.cmt_sticker_struct;
    const daftar = (o) => (o?.url_list || []).filter(Boolean);
    if (st) {
        const urls = [];
        for (const k of ['animated_url', 'static_url'])
            for (const r of ['high_resolution_url', 'mid_resolution_url', 'low_resolution_url'])
                for (const u of daftar(st[k]?.[r])) if (!urls.includes(u)) urls.push(u);
        if (urls.length) return { jenis: 'stiker', urls };
    }
    const img = (c.image_list || [])[0];
    if (img) {
        const urls = [...daftar(img.origin_url), ...daftar(img.crop_url)];
        if (urls.length) return { jenis: 'foto', urls };
    }
    return null;
}

async function sttUnduh(urls) {
    let lastErr;
    for (const u of urls) {
        try {
            const r = await axios.get(u, { responseType: 'arraybuffer', timeout: 30000, maxContentLength: STT_GAMBAR_MAKS,
                headers: { 'User-Agent': STT_UA, Referer: 'https://www.tiktok.com/' } });
            const buf = Buffer.from(r.data);
            if (buf.length > 100) return buf;
            lastErr = new Error('file gambarnya kosong');
        } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('gambarnya gak bisa diunduh');
}

const sttWebpAnimasi = (buf) => buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 16) === 'WEBPVP8X' && (buf[20] & 0x02) !== 0;

// Durasi tiap frame webp animasi (ms), urut sesuai frame.
function webpDurasiFrame(buf) {
    const out = [];
    for (let i = 12; i + 8 <= buf.length;) {
        const n = buf.readUInt32LE(i + 4);
        if (buf.toString('ascii', i, i + 4) === 'ANMF' && n >= 16) out.push(buf.readUIntLE(i + 8 + 12, 3));
        i += 8 + n + (n & 1);
    }
    return out;
}

// webp format sederhana (satu chunk VP8 / VP8L) → format extended (VP8X), biar
// info pack (EXIF) bisa ditempel. libwebp nyimpen gambar yang gak ada bagian
// transparannya dalam format sederhana. Yang udah VP8X dibalikin apa adanya.
function webpJadiVP8X(buf) {
    const jenis = buf.toString('ascii', 12, 16);
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP' || jenis === 'VP8X') return buf;
    let w, h, alpha = false;
    if (jenis === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
        w = buf.readUInt16LE(26) & 0x3fff; h = buf.readUInt16LE(28) & 0x3fff;
    } else if (jenis === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
        const b = buf.readUInt32LE(21);
        w = (b & 0x3fff) + 1; h = ((b >>> 14) & 0x3fff) + 1; alpha = ((b >>> 28) & 1) === 1;
    } else return buf;
    const vp8x = Buffer.alloc(18);
    vp8x.write('VP8X', 0, 'ascii'); vp8x.writeUInt32LE(10, 4);
    vp8x[8] = alpha ? 0x10 : 0;
    vp8x.writeUIntLE(w - 1, 12, 3); vp8x.writeUIntLE(h - 1, 15, 3);
    const out = Buffer.concat([buf.subarray(0, 12), vp8x, buf.subarray(12)]);
    out.writeUInt32LE(out.length - 8, 4);
    return out;
}

// Gambar/stiker TikTok → path webp sticker WA 512x512 (bentuk asli, sisa transparan).
// ffmpeg gak bisa baca webp animasi, jadi frame-nya dipecah ImageMagick dulu
// (sama kayak .tovid), lalu disusun ulang ffmpeg pakai durasi frame aslinya.
// Return { path, animasi }.
async function sttJadiSticker(buf) {
    const pasKotak = (size) => `scale=${size}:${size}:force_original_aspect_ratio=decrease,format=rgba,` +
        `pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1`;
    if (!sttWebpAnimasi(buf)) {
        const inp = tmp('img'), out = tmp('webp');
        fs.writeFileSync(inp, buf);
        try {
            await execFileP('ffmpeg', ['-v', 'error', '-y', '-i', inp, '-frames:v', '1', '-vf', pasKotak(512),
                '-c:v', 'libwebp', '-lossless', '0', '-q:v', '80', '-compression_level', '6', out]);
            return { path: out, animasi: false };
        } catch (e) { clean(out); throw new Error(ffErr(e)); }
        finally { clean(inp); }
    }
    const inp = tmp('webp');
    const dir = path.join(CFG.DL_DIR, `stt_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(inp, buf);
    fs.mkdirSync(dir, { recursive: true });
    try {
        try { await magickRun(`"${inp}" -coalesce "${dir}/f_%04d.png"`); }
        catch (e) {
            // Tanpa ImageMagick: kirim stiker aslinya apa adanya kalau ukurannya masih aman.
            if (buf.length <= STICKER_MAX_BYTES) {
                console.warn('[stt] ImageMagick gagal, stiker dikirim apa adanya:', e.message.slice(0, 200));
                const out = tmp('webp'); fs.writeFileSync(out, buf);
                return { path: out, animasi: true };
            }
            throw new SttError('Stiker animasinya perlu ImageMagick buat diubah. Pasang dulu di Termux: pkg install imagemagick');
        }
        const frames = fs.readdirSync(dir).filter(f => f.endsWith('.png')).sort();
        if (!frames.length) throw new Error('frame stikernya gak bisa diambil');
        const dur = webpDurasiFrame(buf);
        const ms = (i) => { const v = dur[i]; return v > 10 ? v : 100; };   // 0/≤10ms → 100ms (aturan browser)
        // Animasinya dipotong maks 8 detik (sama kayak .vs) biar ukurannya muat.
        const list = []; let total = 0, n = 0;
        for (; n < frames.length && total < 8000; n++) {
            list.push(`file '${path.join(dir, frames[n])}'`, `duration ${(ms(n) / 1000).toFixed(3)}`);
            total += ms(n);
        }
        list.push(list[list.length - 2]);   // concat: frame terakhir ditulis ulang biar durasinya kepakai
        const listPath = path.join(dir, 'list.txt');
        fs.writeFileSync(listPath, list.join('\n') + '\n');
        const fpsAsli = Math.round(1000 * n / total);
        let lastErr;
        for (const a of [{ size: 512, q: 70, fps: 20 }, { size: 512, q: 55, fps: 15 }, { size: 400, q: 50, fps: 12 }, { size: 320, q: 40, fps: 10 }]) {
            const out = tmp('webp');
            try {
                await execFileP('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath,
                    '-vf', `fps=${Math.max(1, Math.min(a.fps, fpsAsli || a.fps))},${pasKotak(a.size)}`,
                    '-c:v', 'libwebp', '-lossless', '0', '-q:v', String(a.q), '-compression_level', '6', '-loop', '0', '-an', out]);
                if (fs.statSync(out).size <= STICKER_MAX_BYTES) return { path: out, animasi: true };
                clean(out); lastErr = new Error('hasilnya masih kegedean');
            } catch (e) { clean(out); lastErr = new Error(ffErr(e)); }
        }
        throw lastErr;
    } finally {
        clean(inp);
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
}

// Stiker jadi per ID komentar, biar link yang sama gak diproses & dibayar ulang.
const sttCachePath = (cid) => path.join(STT_CACHE_DIR, `${String(cid).replace(/\D/g, '')}.webp`);
function sttSimpanCache(cid, file) {
    try {
        fs.mkdirSync(STT_CACHE_DIR, { recursive: true });
        fs.copyFileSync(file, sttCachePath(cid));
        const isi = fs.readdirSync(STT_CACHE_DIR).filter(f => f.endsWith('.webp'))
            .map(f => ({ f, t: fs.statSync(path.join(STT_CACHE_DIR, f)).mtimeMs })).sort((a, b) => a.t - b.t);
        for (const x of isi.slice(0, Math.max(0, isi.length - STT_CACHE_MAKS))) clean(path.join(STT_CACHE_DIR, x.f));
    } catch (e) { console.warn('[stt] gagal simpan cache:', e.message); }
}

// Jatah .stt per orang per hari. Disimpan di file biar gak ke-reset pas bot restart.
let _sttJatah = { hari: '', n: {} };
try { if (fs.existsSync(STT_JATAH_FILE)) _sttJatah = { hari: '', n: {}, ...JSON.parse(fs.readFileSync(STT_JATAH_FILE, 'utf8')) }; }
catch (e) { console.warn('[stt] data/stt-jatah.json rusak, mulai dari kosong:', e.message); }
function sttTerpakai(userId) {
    const hari = new Date().toDateString();
    if (_sttJatah.hari !== hari) _sttJatah = { hari, n: {} };
    return _sttJatah.n[userId] || 0;
}
function sttPakaiJatah(userId) {
    const n = sttTerpakai(userId) + 1;
    _sttJatah.n[userId] = n;
    tulisData(STT_JATAH_FILE, _sttJatah);
    return n;
}

// Link komentar TikTok → { path webp siap kirim, jenis, animasi, nama }.
async function stikerDariKomentarTikTok(link, onCariBalasan) {
    const { vid, cid } = await sttUraiLink(link);
    if (fs.existsSync(sttCachePath(cid))) {
        const out = tmp('webp');
        fs.copyFileSync(sttCachePath(cid), out);
        try { fs.utimesSync(sttCachePath(cid), new Date(), new Date()); } catch {}
        return { path: out, dariCache: true };
    }
    const c = await sttCariKomentar(vid, cid, onCariBalasan);
    if (!c) throw new SttError('Komentarnya gak ketemu. Mungkin udah dihapus, atau balasan yang nyelip terlalu dalam.');
    const media = sttMediaKomentar(c);
    if (!media) throw new SttError('Komentar itu gak ada stiker atau fotonya, cuma tulisan.');
    const buf = await sttUnduh(media.urls);
    const st = await sttJadiSticker(buf);
    const nama = c.user?.nickname || c.user?.unique_id || '';
    try {
        const ex = webpAddExif(webpJadiVP8X(fs.readFileSync(st.path)), {
            'sticker-pack-id': randomUUID(),
            'sticker-pack-name': 'AkaneBot✨',
            'sticker-pack-publisher': nama ? `TikTok · ${nama}` : 'TikTok',
            emojis: ['✨'],
        });
        fs.writeFileSync(st.path, ex);
    } catch (e) { console.warn('[stt] info pack gak ketempel:', e.message); }
    sttSimpanCache(cid, st.path);
    return { ...st, jenis: media.jenis, nama };
}

// Video → mp3: -map 0:a:0 = jalur audio PERTAMA aja (sebagian video TikTok punya
// 2 jalur audio; "-map a" bikin ffmpeg gagal nulis mp3). -ac 2 -ar 44100 = format
// output dipatok: video TikTok ada yang channel layout-nya ganti di tengah file
// (stereo ↔ "unknown"), dan tanpa dipatok ffmpeg gagal "Not yet implemented in
// FFmpeg" pas filter audio-nya mau nyesuain ulang.
async function dlTikTokAudio(url) {
    const r    = await axios.get(`https://tikwm.com/api/?url=${encodeURIComponent(url)}`, { timeout: 20000 });
    const data = r.data?.data;
    if (!data) throw new Error('Gagal fetch TikTok');
    const inp = tmp('mp4'); const out = tmp('mp3');
    // Audio diambil dari video (sama persis yang kedengeran di video).
    // Opsi ffmpeg: lihat komentar di atas fungsi ini.
    try {
        const v = await axios.get(data.play, { responseType: 'arraybuffer', timeout: 60000 });
        fs.writeFileSync(inp, v.data);
        await cmd(`ffmpeg -i "${inp}" -map 0:a:0 -ac 2 -ar 44100 -q:a 0 "${out}" -y`);
        if (fs.statSync(out).size > 1000) return out;
        throw new Error('hasil mp3 kosong');
    } catch (e) {
        clean(out);
        // Cadangan: file sound aslinya dari TikTok (mp3).
        const music = data.music || data.music_info?.play;
        if (!music) throw new Error(ffErr(e));
        console.warn(`[tt-audio] ambil dari video gagal (${ffErr(e)}), pakai sound asli`);
        const m = await axios.get(music, { responseType: 'arraybuffer', timeout: 60000 });
        if (!m.data?.byteLength) throw new Error(ffErr(e));
        fs.writeFileSync(out, m.data);
        return out;
    } finally {
        clean(inp);
    }
}

// Auto-update yt-dlp saat bot start — YouTube sering update anti-bot,
// yt-dlp yang outdated langsung 403. Jalan background, gak ngeblokir start.
async function autoUpdateYtdlp() {
    try {
        await cmd('yt-dlp -U 2>&1');
        console.log('[yt-dlp] update check selesai');
    } catch (e) {
        console.warn('[yt-dlp] update gagal (mungkin gak ada koneksi atau sudah latest):', e.message);
    }
}

// Path cookies YouTube (opsional). File ini TIDAK dibuat/ditulis oleh bot —
// harus disiapkan manual oleh user sendiri di Termux (nano ~/yt_cookies.txt),
// supaya isi cookies (setara kredensial login Google) gak pernah masuk ke source code.
const YT_COOKIES_FILE = require('path').join(require('os').homedir(), 'yt_cookies.txt');

// Base flags yt-dlp — function, bukan string statis, biar cek file cookies selalu fresh
// (gak perlu restart bot kalau cookies baru ditambahin belakangan)
// Paksa IPv4 buat semua yt-dlp. Kebukti di HP owner (Des 2026): IPv6 ke YouTube
// timeout (curl -6 → 20 dtk), IPv4 200 OK dalam 0,6 dtk. Python/yt-dlp nyoba IPv6
// duluan → nyangkut di "Downloading webpage" sampe habis waktu, jadi .play/.yta
// diem bermenit-menit lalu gagal. Dengan -4 format audio langsung kebaca.
// Matiin pakai YTDLP_FORCE_IPV4=0 di .env kalau suatu saat IPv6-nya udah normal.
const YTDLP_IPV4 = env('YTDLP_FORCE_IPV4', '1') !== '0';

function getYtdlpBase(useCookies = true) {
    const flags = [
        ...(YTDLP_IPV4 ? ['--force-ipv4'] : []),
        '--no-check-certificate',
        '--extractor-retries 2',      // cepat fail & fallback
        '--socket-timeout 25',        // 25 detik socket timeout
        '--no-playlist',
        '--no-warnings',
        '--concurrent-fragments 2',   // ⬇️ dari 4→2 biar CPU gak overheat di Termux
        '--buffer-size 16K',          // buffer responsif
        '--http-chunk-size 5M',       // ⬇️ dari 10M→5M lebih ringan di HP
        // --throttled-rate SENGAJA gak dipakai lagi. Dulu dikira "batesin kecepatan",
        // padahal artinya di yt-dlp: kalau kecepatan di bawah angka itu, anggap
        // di-throttle lalu ULANG ekstraksi dari awal (tiap ulang = solve JS challenge
        // lagi). Di 4G HP kecepatan <800K wajar → download bisa muter bermenit-menit.
    ];
    // android_vr TIDAK support cookies — yt-dlp skip total client itu kalau dipaksa,
    // jadi cookies cuma disertain untuk client selain android_vr.
    if (useCookies && fs.existsSync(YT_COOKIES_FILE)) flags.push(`--cookies "${YT_COOKIES_FILE}"`);
    return flags.join(' ');
}

// Player client strategy untuk YouTube:
// - android_vr: gak butuh PO token, format lengkap, paling reliable saat ini
// - ios: fallback, gak butuh PO token
// - android: fallback kedua
// - tv_embedded: fallback ketiga, gak ada restriction
// Urutan client: dari yang paling cepat & gak butuh token
// android_vr & ios gak perlu PO token, langsung dapat format
const YT_CLIENTS = [
    'android_vr',   // ✅ paling cepat, gak butuh PO token
    'ios',          // ✅ fallback cepat
    'android',      // ⚠️  fallback
];

// opts.waCompat (default true):
//   true  → hasil dipaksa H.264 + AAC di kontainer mp4, karena tujuannya dikirim
//           lewat WhatsApp dan WA nolak VP9/AV1/Opus ("something is wrong with the
//           video file"). Ini perilaku lama, dipakai .play / NativeFlow / dll.
//   false → dipakai jalur upload-ke-cloud (.yt). Karena filenya cuma di-host dan
//           gak lewat encoder WA, codec bebas. Ini penting: YouTube TIDAK pernah
//           nyediain AVC di atas 1080p, jadi dengan gate H.264 tombol "2K/4K"
//           diam-diam selalu jatuh ke 1080p/720p AVC. Tanpa gate itu, 1440p/2160p
//           (VP9/AV1) beneran kebawa.
// [AI-generated by Claude] FIX video selalu 360p:
// yt-dlp terbaru butuh JS runtime buat nyelesaiin challenge YouTube (n/sig). Tanpa itu,
// format HD hilang dan yang tersisa tinggal muxed 360p (itag 18) — persis gejala bot ini.
// Secara default cuma 'deno' yang diaktifin; Node (yang udah jalanin bot ini) harus
// dinyalain manual lewat --js-runtimes. Flag dicek dulu lewat `yt-dlp --help` supaya
// yt-dlp versi lama (yang gak kenal flag ini) gak error "no such option".
// --remote-components ejs:github = izinkan yt-dlp ngambil skrip solver resmi dari GitHub
// (gak perlu kalau yt-dlp dipasang via `pip install "yt-dlp[default]"`). Matiin dgn env YT_EJS_REMOTE=0.
let _ytJsFlagsPromise = null;
const getYtJsFlags = () => _ytJsFlagsPromise || (_ytJsFlagsPromise = (async () => {
    try {
        const help = await cmd('yt-dlp --help');
        const flags = [];
        if (help.includes('--js-runtimes')) flags.push(`--js-runtimes "node:${process.execPath}"`);
        if (help.includes('--remote-components') && process.env.YT_EJS_REMOTE !== '0') flags.push('--remote-components ejs:github');
        console.log(`[dlYT] flag JS runtime yt-dlp: ${flags.join(' ') || '(tidak didukung versi yt-dlp ini — update yt-dlp)'}`);
        return flags.join(' ');
    } catch (e) {
        console.warn(`[dlYT] gagal cek yt-dlp --help: ${(e.message || '').split('\n')[0]}`);
        return '';
    }
})());

async function dlYT(url, quality = 'high', opts = {}) {
    const waCompat = opts.waCompat !== false;
    const out = tmp('mp4');

    // Format per kualitas. Tiap entri: { f: selector yt-dlp, mp4: apakah hasil
    // merge-nya dijamin muat di kontainer mp4 }.
    // mp4=false artinya yt-dlp boleh jatuh ke .mkv — dan buat kasus itu flag
    // "-movflags +faststart" TIDAK boleh dikirim, karena movflags itu opsi privat
    // muxer mov/mp4; kalau muxernya matroska, ffmpeg langsung error "Option
    // movflags not found" dan seluruh attempt gagal.
    //
    // high: prioritas bestvideo+bestaudio (DASH, bitrate tinggi, beneran 1080p) → butuh ffmpeg merge
    //       fallback ke muxed/pre-merged mp4 kalau merge gagal — TAPI muxed YouTube
    //       mentok di ~720p bitrate rendah (itag 22), makanya ini cuma fallback terakhir.
    // best: sama tapi tanpa batas resolusi (bestvideo+bestaudio bebas)
    const formatMap = {
        best: waCompat
            ? [
                { f: 'bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]/bestvideo[ext=mp4]+bestaudio[ext=m4a]', mp4: true },
                { f: 'best[ext=mp4]', mp4: true },
                { f: 'best',          mp4: true },
            ]
            : [
                // [AI-generated by Claude] Urutan DITUKAR. YouTube biasanya nyediain 1440p/2160p
                // sebagai VP9 (.webm), sedangkan filter [ext=mp4] cuma ngelolosin AVC (maks 1080p)
                // atau AV1 (gak selalu ada). Dengan mp4 di urutan pertama, tombol "2K/4K"
                // sering "sukses" di 1080p AVC dan gak pernah nyentuh VP9 1440p/2160p.
                // 1) bebas codec (VP9/AV1/Opus dsb) → resolusi tertinggi apa pun, boleh jadi .mkv
                { f: 'bestvideo+bestaudio',                   mp4: false },
                // 2) fallback mp4 (AVC/AV1 + AAC) kalau jalur bebas-codec gagal
                { f: 'bestvideo[ext=mp4]+bestaudio[ext=m4a]', mp4: true },
                { f: 'best',                                  mp4: true  },
            ],
        // avc1 (H.264) duluan: [ext=mp4] di YouTube juga bisa AV1, yang gak bisa
        // dibuka CapCut & banyak editor/HP. H.264 tersedia sampai 1080p.
        high: [
            { f: 'bestvideo[height<=1080][vcodec^=avc1]+bestaudio[acodec^=mp4a]',  mp4: true },
            { f: 'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]',            mp4: true },
            { f: 'best[height<=1080][ext=mp4]',                                    mp4: true },
            { f: 'best[ext=mp4]',                                                  mp4: true },
            { f: 'best',                                                           mp4: true },
        ],
    };

    const formats = formatMap[quality] || formatMap.high;
    const needsMerge = quality === 'best' || quality === 'high';
    let lastErr;

    // Validasi integritas: cek durasi ke ffprobe + pastikan ada stream video & audio.
    // Kalau waCompat, codec dicek eksplisit H.264/AAC (lihat catatan di atas).
    const isPlayable = async (file) => {
        try {
            const probe = await cmd(`ffprobe -v error -show_entries "format=duration:stream=codec_name,codec_type" -of csv=p=0 "${file}" 2>&1`);
            const lines = probe.trim().split('\n').map(l => l.trim()).filter(Boolean);
            let dur = NaN, hasVideo = false, hasAudio = false, okVideo = false, okAudio = false;
            for (const line of lines) {
                if (line.includes(',')) {
                    const [codec, type] = line.split(',').map(s => s.trim().toLowerCase());
                    if (type === 'video') { hasVideo = true; if (codec === 'h264') okVideo = true; }
                    if (type === 'audio') { hasAudio = true; if (codec === 'aac')  okAudio = true; }
                } else if (!Number.isNaN(parseFloat(line))) {
                    dur = parseFloat(line);
                }
            }
            if (!Number.isFinite(dur) || dur <= 0) return false;
            return waCompat ? (okVideo && okAudio) : (hasVideo && hasAudio);
        } catch { return false; }
    };

    // Bersihin sisa attempt yang gagal, termasuk kalau yt-dlp nulis ke ekstensi lain.
    const wipeAttempt = () => { const f = resolveDownloaded(out); if (f) clean(f); };

    // [AI-generated by Claude] Tinggi video hasil download (px), null kalau gagal dibaca.
    const probeHeight = async (file) => {
        try {
            const o = await cmd(`ffprobe -v error -select_streams v:0 -show_entries stream=height -of csv=p=0 "${file}" 2>&1`);
            const h = parseInt(o.trim().split('\n')[0], 10);
            return Number.isFinite(h) && h > 0 ? h : null;
        } catch { return null; }
    };

    // [AI-generated by Claude] FIX video burik/blur:
    // Dulu loop-nya client-di-luar, format-di-dalam. Begitu client pertama (android_vr)
    // cuma ngasih format muxed 360p (itag 18), selector fallback 'best[ext=mp4]'/'best'
    // langsung "sukses" dan lolos isPlayable() — jadi user dapat 360p walau minta
    // 1080p/4K, tanpa dicoba client lain. Sekarang tier adaptif (video+audio terpisah,
    // resolusi tinggi) dicoba di SEMUA client dulu; selector muxed (kualitas rendah)
    // baru dipakai kalau semua jalur adaptif gagal.
    const isAdaptive = (x) => x.f.includes('+');
    const tiers = [formats.filter(isAdaptive), formats.filter(x => !isAdaptive(x))];

    // 'default' = biarin yt-dlp milih client sendiri (android_vr sudah dicabut dari default
    // di yt-dlp 2026.08.19). Khusus video; dlYTAudio tetap pakai YT_CLIENTS apa adanya.
    const videoClients = ['default', ...YT_CLIENTS];

    const jsFlags = await getYtJsFlags();
    for (const tierFormats of tiers) {
    for (const client of videoClients) {
        const YT_EXTRA = `--extractor-args "youtube:player_client=${client}" --fragment-retries 3 ${jsFlags}`;
        for (const { f: fmt, mp4 } of tierFormats) {
            // -movflags +faststart: taruh moov atom di depan file hasil merge.
            // Tanpa ini, sebagian file WA suka nolak dengan "something is wrong with the video file"
            // walau filenya valid di player lain. Juga bikin streaming di browser langsung jalan.
            const mergeFlag = needsMerge
                ? `--merge-output-format mp4${mp4 ? ' --postprocessor-args "Merger:-movflags +faststart"' : ''}`
                : '';
            try {
                // --print title cetak judul video ke stdout setelah extract,
                // gak nambah request terpisah karena numpang di proses download yang sama.
                // PENTING: --print implies --simulate kecuali dipasangi --no-simulate,
                // jadi --no-simulate wajib ada supaya videonya beneran ke-download.
                const stdout = await cmd(`yt-dlp ${getYtdlpBase(client !== 'android_vr')} ${YT_EXTRA} ${mergeFlag} --no-simulate --print "title:%(title)s" -f "${fmt}" -o "${out}" ${shQ(url)}`);
                const got = resolveDownloaded(out);
                // Jalur WA tetap wajib .mp4 — file .mkv walau H.264/AAC tetap ditolak WA.
                const extOk = !waCompat || (got && path.extname(got).toLowerCase() === '.mp4');
                if (got && extOk && fs.statSync(got).size > 100000 && await isPlayable(got)) {
                    const titleLine = stdout.split('\n').find(l => l.startsWith('title:'));
                    const title = titleLine ? titleLine.slice(6).trim() : 'Video YouTube';
                    return { path: got, title, height: await probeHeight(got) };
                }
                console.warn(`[dlYT] client=${client} fmt="${fmt}": file gak lolos cek (ext/size/playable)`);
            } catch (e) {
                lastErr = e;
                // Biar penyebab asli keliatan (sebelumnya error tiap attempt ketimbun senyap).
                console.warn(`[dlYT] client=${client} fmt="${fmt}" GAGAL: ${(e.message || '').split('\n').filter(Boolean).slice(-2).join(' | ')}`);
            }
            wipeAttempt();
        }
    }
    }
    throw lastErr || new Error('Gagal download YouTube. Coba beberapa saat lagi.');
}

/**
 * Pastiin video H.264 + AAC di .mp4 — format yang bisa dibuka CapCut & editor HP
 * pada umumnya (VP9/AV1/Opus/.mkv sering ditolak). Kalau udah cocok, file
 * dibalikin apa adanya. Kalau belum, cuma bagian yang beda yang di-encode ulang
 * (yang udah cocok di-copy). onEncodeVideo dipanggil sebelum encode video (lama).
 * @returns {Promise<string>} path file hasil (file lama dihapus kalau diganti)
 */
async function pastiinH264(file, onEncodeVideo) {
    const probe = await cmd(`ffprobe -v error -show_entries stream=codec_name,codec_type -of csv=p=0 "${file}" 2>&1`);
    let v = null, a = null;
    for (const line of probe.split('\n')) {
        const [codec, type] = line.split(',').map(x => (x || '').trim().toLowerCase());
        if (type === 'video' && !v) v = codec;
        if (type === 'audio' && !a) a = codec;
    }
    if (!v) throw new Error('file hasil download gak punya video');
    if (v === 'h264' && (!a || a === 'aac') && path.extname(file).toLowerCase() === '.mp4') return file;
    if (v !== 'h264' && onEncodeVideo) await onEncodeVideo(v);
    const out = tmp('mp4');
    const vArgs = v === 'h264' ? '-c:v copy' : '-c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p';
    const aArgs = !a ? '' : a === 'aac' ? '-map 0:a:0 -c:a copy' : '-map 0:a:0 -c:a aac -b:a 192k';
    try {
        await cmd(`ffmpeg -y -i "${file}" -map 0:v:0 ${vArgs} ${aArgs} -movflags +faststart "${out}"`);
    } catch (e) { clean(out); throw new Error(`gagal ubah ke H.264: ${ffErr(e)}`); }
    clean(file);
    return out;
}

async function dlYTAudio(url) {
    const out = tmp('mp3');
    let lastErr;
    // null = client bawaan yt-dlp (pakai JS runtime Deno/Node buat challenge YouTube).
    // Dicoba PALING DULU: di HP owner (Des 2026) android_vr/ios/android semua
    // "Requested format is not available", sedangkan `yt-dlp -4 -F` bawaan dapet
    // 7 format audio. Tanpa ini .play selalu jatuh ke jalur download video (lama).
    for (const client of [null, ...YT_CLIENTS]) {
        const YT_EXTRA = `${client ? `--extractor-args "youtube:player_client=${client}" ` : ''}--fragment-retries 3`;
        try {
            await cmd(`yt-dlp ${getYtdlpBase(client !== 'android_vr')} ${YT_EXTRA} -f bestaudio --extract-audio --audio-format mp3 -o "${out}" ${shQ(url)}`);
            if (fs.existsSync(out) && fs.statSync(out).size > 1000) return out;
            // Command sukses tapi file gak ada/kekecilan — kasus ini sebelumnya
            // lolos senyap tanpa jejak, padahal artinya download gagal juga.
            console.warn(`[dlYTAudio] client=${client || 'bawaan'}: command sukses tapi file kosong/kekecilan`);
        } catch (e) {
            lastErr = e;
            // PENTING buat debugging: tanpa log ini, error tiap client ketimbun
            // sama error fallback video di bawah, jadi penyebab asli gak keliatan.
            console.warn(`[dlYTAudio] client=${client || 'bawaan'} GAGAL: ${(e.message || '').split('\n').filter(Boolean).slice(-2).join(' | ')}`);
        }
        try { if (fs.existsSync(out)) fs.unlinkSync(out); } catch {}
    }
    // Fallback terakhir: download video → extract audio lokal pakai ffmpeg
    const vidTmp = tmp('mp4');
    try {
        await cmd(`yt-dlp ${getYtdlpBase(false)} --extractor-args "youtube:player_client=android_vr" -f "best[ext=mp4]/best" -o "${vidTmp}" ${shQ(url)}`);
        await cmd(`ffmpeg -i "${vidTmp}" -map 0:a:0 -ac 2 -ar 44100 -q:a 0 "${out}" -y`);
        if (fs.existsSync(out) && fs.statSync(out).size > 1000) { clean(vidTmp); return out; }
    } catch (e2) {
        lastErr = e2;
        console.warn(`[dlYTAudio] fallback video GAGAL: ${(e2.message || '').split('\n').filter(Boolean).slice(-2).join(' | ')}`);
    }
    finally { try { clean(vidTmp); } catch {} }
    throw lastErr || new Error('Gagal download audio YouTube.');
}


// Ekstrak shortcode dari URL Instagram (post/reel/reels/tv).
// instagram-scraper-stable-api butuh media_code (shortcode), BUKAN full URL.
function extractIGShortcode(url) {
    const m = url.match(/instagram\.com\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
    return m ? m[1] : null;
}

// Tier 1: RapidAPI instagram-scraper-stable-api (get_media_data_v2.php)
// Endpoint terverifikasi dari playground RapidAPI, param media_code, response
// punya field is_video / video_url / display_url di top-level.
async function dlIG_rapidapi(url) {
    const code = extractIGShortcode(url);
    if (!code) throw new Error('URL Instagram tidak valid/tidak dikenali');

    const r = await axios.get(
        'https://instagram-scraper-stable-api.p.rapidapi.com/get_media_data_v2.php',
        {
            params: { media_code: code },
            headers: {
                'Content-Type':    'application/json',
                'x-rapidapi-host': 'instagram-scraper-stable-api.p.rapidapi.com',
                'x-rapidapi-key':  CFG.RAPIDAPI_KEY,
            },
            timeout: 30000,
        }
    );

    const data = r.data;
    if (!data || typeof data !== 'object') throw new Error('Response RapidAPI tidak valid');

    const isVideo  = !!data.is_video;
    const mediaUrl = isVideo ? data.video_url : data.display_url;
    if (!mediaUrl) throw new Error('RapidAPI tidak mengembalikan URL media (mungkin private/dihapus)');

    const ext = isVideo ? 'mp4' : 'jpg';
    const out = tmp(ext);

    const dlRes = await axios.get(mediaUrl, {
        responseType: 'arraybuffer',
        timeout:      120000,
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        maxRedirects: 10,
    });

    const buf = Buffer.from(dlRes.data);
    if (buf.length < 1000) throw new Error('File dari RapidAPI terlalu kecil atau kosong');

    fs.writeFileSync(out, buf);
    return out;
}

// Tier 2 (fallback): SocialKit (api.socialkit.dev/instagram/download)
// Dipakai kalau RapidAPI kena limit/gagal. Docs: POST JSON {access_key, url}.
async function dlIG_socialkit(url) {
    const r = await axios.post(
        'https://api.socialkit.dev/instagram/download',
        { url, format: 'mp4', quality: '720p' },
        {
            headers: {
                'Content-Type': 'application/json',
                'x-access-key':  CFG.SOCIALKIT_KEY,
            },
            timeout: 30000,
        }
    );

    const data  = r.data;
    const dlUrl = data?.data?.downloadUrl;
    if (!data?.success || !dlUrl) throw new Error(data?.error || data?.message || 'SocialKit gagal mengambil media');

    const isVideo = data?.data?.format ? data.data.format !== 'jpg' && data.data.format !== 'png' : true;
    const ext     = isVideo ? (data?.data?.format || 'mp4') : 'jpg';
    const out     = tmp(ext);

    const dlRes = await axios.get(dlUrl, {
        responseType: 'arraybuffer',
        timeout:      120000,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        maxRedirects: 10,
    });

    const buf = Buffer.from(dlRes.data);
    if (buf.length < 1000) throw new Error('File dari SocialKit terlalu kecil atau kosong');

    fs.writeFileSync(out, buf);
    return out;
}

async function dlIG(url) {
    // Tier 1: RapidAPI instagram-scraper-stable-api
    let errPrimary;
    try {
        return await dlIG_rapidapi(url);
    } catch (e) {
        errPrimary = e;
    }

    // Tier 2: fallback SocialKit kalau tier 1 gagal/limit
    try {
        return await dlIG_socialkit(url);
    } catch (e2) {
        console.warn(`[ig] RapidAPI: ${errPrimary.message} | SocialKit: ${e2.message}`);
        throw new Error('dua layanan download Instagram-nya gagal, mungkin postingannya privat atau udah dihapus');
    }
}

async function dlFB(url) {
    // yt-dlp support Facebook natively — videos, Reels, Watch, semua jalan.
    // Jauh lebih reliable daripada RapidAPI yang sering 404.
    const out = tmp('mp4');
    try {
        await cmd(`yt-dlp ${getYtdlpBase()} -f "bestvideo[height<=720]+bestaudio/best[height<=720]/best" --merge-output-format mp4 -o "${out}" ${shQ(url)}`);
        if (fs.existsSync(out) && fs.statSync(out).size > 0) return out;
        throw new Error('File kosong');
    } catch (e) {
        // Fallback: coba via API publik fdown.net kalau yt-dlp gagal
        // (berguna buat video yang butuh login / semi-private)
        try {
            const r = await axios.post('https://fdown.net/download.php',
                new URLSearchParams({ URLz: url }).toString(),
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                        'Referer': 'https://fdown.net/',
                    },
                    timeout: 20000,
                }
            );
            const html  = r.data || '';
            const hdUrl = html.match(/href="(https:\/\/[^"]+\.mp4[^"]*)"[^>]*>HD/i)?.[1];
            const sdUrl = html.match(/href="(https:\/\/[^"]+\.mp4[^"]*)"[^>]*>SD/i)?.[1];
            const dlUrl = hdUrl || sdUrl;
            if (!dlUrl) throw new Error('link videonya gak ketemu (fdown.net), mungkin videonya privat');

            const v = await axios.get(dlUrl, { responseType: 'arraybuffer', timeout: 90000,
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' } });
            fs.writeFileSync(out, v.data);
            if (fs.statSync(out).size > 0) return out;
            throw new Error('File kosong dari fdown.net');
        } catch (e2) {
            clean(out);
            console.warn(`[fb] yt-dlp: ${e.message} | fdown.net: ${e2.message}`);
            throw new Error('dua cara download Facebook-nya gagal, mungkin videonya privat atau udah dihapus');
        }
    }
}

async function searchTikTok(keyword) {
    const r = await axios.get(`https://tikwm.com/api/feed/search?keywords=${encodeURIComponent(keyword)}&count=20&cursor=0&web=1`, { timeout: 20000 });
    return r.data?.data?.videos || [];
}

// ============================================================
//  SPOTIFY DOWNLOAD
// ============================================================
//
//  Spotify TIDAK pernah menyediakan file audio yang bisa didownload —
//  audio streaming-nya di-DRM. Yang kita lakukan (sama seperti spotdl /
//  SpotifyScraper dan sejenisnya):
//    1. Ambil metadata (judul, artis, durasi, cover) langsung dari halaman
//       EMBED PUBLIK Spotify (open.spotify.com/embed/...). Halaman ini
//       dipakai buat nampilin preview player di luar Spotify, jadi terbuka
//       tanpa login/API key/akun developer/Premium sama sekali.
//    2. Cari audio yang cocok di YouTube (yt-search), dicocokkan
//       berdasarkan durasi supaya nggak ketuker lagu/cover/remix.
//    3. Download audio itu pakai yt-dlp (sama seperti !yta).
//
//  Track, Album, DAN Playlist semua jalan lewat jalur ini (beda sama Web
//  API resmi yang sekarang minta akun Premium + ngeblokir akses isi
//  playlist orang lain). Catatan: ini scraping halaman publik, jadi kalau
//  Spotify ubah struktur halamannya sewaktu-waktu, parsing-nya bisa perlu
//  disesuaikan lagi — tapi nggak butuh setup/akun apapun dari user.

async function fetchSpotifyEmbedResource(type, id) {
    let r;
    try {
        r = await axios.get(`https://open.spotify.com/embed/${type}/${id}`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                'Referer': 'https://open.spotify.com/',
            },
            timeout: 20000,
            validateStatus: () => true, // biar body-nya tetep kebaca walau status bukan 200 (perlu buat diagnosa)
        });
    } catch (e) {
        throw new Error(`Gagal hubungi Spotify (${e.code || e.message})`);
    }

    if (r.status !== 200) {
        console.error(`[SPOTIFY] embed HTTP ${r.status} buat ${type}/${id}:`, String(r.data).slice(0, 300));
        throw new Error(`Spotify nolak permintaan (HTTP ${r.status}), kemungkinan IP server kena anti-bot Spotify`);
    }

    const html   = r.data;
    const marker = '"resource":"';
    const start  = html.indexOf(marker);
    if (start === -1) {
        console.error(`[SPOTIFY] marker "resource" gak ketemu buat ${type}/${id}. Snippet:`, String(html).slice(0, 300));
        throw new Error('Struktur halaman Spotify berubah / responnya beda dari biasanya');
    }

    // Value-nya adalah JSON yang di-URI-encode lalu dijadiin string literal —
    // cari tanda kutip penutup yang BUKAN hasil escape (\")
    let i = start + marker.length;
    while (i < html.length && !(html[i] === '"' && html[i - 1] !== '\\')) i++;
    const encoded = html.slice(start + marker.length, i);

    try { return JSON.parse(decodeURIComponent(encoded)); }
    catch {
        try { return JSON.parse(encoded.replace(/\\"/g, '"').replace(/\\\\/g, '\\')); }
        catch { throw new Error('Gagal parse data Spotify (format halaman berubah)'); }
    }
}

// Fallback resmi kalau scraping di atas diblokir: endpoint oEmbed Spotify
// (didokumentasikan resmi, dipakai buat link-preview). Cuma kasih judul +
// thumbnail (gak ada artis/durasi), jadi pencarian YouTube-nya kurang
// presisi — tapi tetep lebih baik daripada gagal total.
async function fetchSpotifyOEmbed(spotifyUrl) {
    const r = await axios.get('https://open.spotify.com/oembed', {
        params: { url: spotifyUrl },
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        timeout: 15000,
    });
    if (!r.data?.title) throw new Error('oEmbed juga gagal');
    return { title: r.data.title, thumbnail: r.data.thumbnail_url || null };
}

function parseSpotifyUrl(url) {
    const m = url.match(/spotify\.com\/(?:intl-\w+\/)?(track|album|playlist)\/([a-zA-Z0-9]+)/);
    if (m) return { type: m[1], id: m[2] };
    // dukung juga format URI: spotify:track:xxxx
    const m2 = url.match(/spotify:(track|album|playlist):([a-zA-Z0-9]+)/);
    return m2 ? { type: m2[1], id: m2[2] } : null;
}

// Defensif terhadap beberapa kemungkinan bentuk objek (field bisa beda
// dikit antara track/album/playlist, atau berubah seiring waktu).
function spArtistNames(artists) {
    if (!artists) return null;
    const arr = Array.isArray(artists) ? artists : (artists.items || []);
    const names = arr.map(a => a?.name || a?.profile?.name).filter(Boolean);
    return names.length ? names.join(', ') : null;
}
function spImage(obj) {
    return obj?.images?.[0]?.url || obj?.coverArt?.sources?.[0]?.url || obj?.album?.images?.[0]?.url || null;
}
function mapSpotifyTrack(t, fallbackThumb = null) {
    if (!t) return null;
    const title = t.name || t.title;
    if (!title) return null;
    return {
        title,
        artist:     spArtistNames(t.artists) || t.subtitle || '-',
        durationMs: t.duration_ms || t.duration || 0,
        thumbnail:  spImage(t) || fallbackThumb,
        spotifyUrl: t.external_urls?.spotify || null,
    };
}

async function getSpotifyTrack(id, originalUrl) {
    try {
        const t = await fetchSpotifyEmbedResource('track', id);
        const mapped = mapSpotifyTrack(t);
        if (mapped) return mapped;
    } catch (e) {
        console.error('[SPOTIFY] embed scrape gagal, coba oEmbed sbg fallback:', e.message);
    }
    // Fallback: oEmbed — cuma judul + thumbnail, tanpa artis/durasi
    const oe = await fetchSpotifyOEmbed(originalUrl);
    return { title: oe.title, artist: '-', durationMs: 0, thumbnail: oe.thumbnail, spotifyUrl: originalUrl };
}

async function getSpotifyAlbumTracks(id) {
    const album = await fetchSpotifyEmbedResource('album', id);
    const cover = spImage(album);
    const items = album.tracks?.items || album.trackList || [];
    return items.map(it => mapSpotifyTrack(it.track || it, cover)).filter(Boolean);
}

async function getSpotifyPlaylist(id) {
    const pl    = await fetchSpotifyEmbedResource('playlist', id);
    const cover = spImage(pl);
    const items = pl.tracks?.items || pl.trackList || [];
    const tracks = items
        .map(it => mapSpotifyTrack(it.track || it.itemV2?.data || it, cover))
        .filter(Boolean);
    return {
        name:  pl.name || 'Playlist',
        owner: pl.owner?.display_name || pl.owner?.name || '-',
        tracks,
    };
}

// Cari & scoring kandidat video YouTube dari query bebas, return SEMUA kandidat
// terurut dari yang paling cocok (bukan cuma 1) — biar pemanggil bisa nyoba
// kandidat berikutnya kalau kandidat #1 ternyata diblokir YouTube (403 dll),
// tanpa perlu search ulang. Dipisah dari bestYouTubeMatch supaya .play/.playfull
// (query teks bebas, tanpa target durasi dari Spotify) bisa pinjem logic scoring
// yang sama tanpa duplikasi kode.
// Huruf kecil, buang tanda baca/aksen → buat nyocokin kata query ke judul.
const _normCari = (s) => String(s || '').toLowerCase().normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Seberapa banyak kata di query yang ada di judul + nama channel (0..1).
// Dicocokin per kata utuh, jadi "faded" gak dianggap sama dengan "fade".
// Nama yang ditulis nyambung ("yungkai") tetap kena lewat versi tanpa spasi.
function _cocokQuery(q, v) {
    const kata = [...new Set(_normCari(q).split(' ').filter(Boolean))];
    if (!kata.length) return 0;
    const hay  = ` ${_normCari(`${v.title} ${v.author?.name || ''}`)} `;
    const rapat = hay.replace(/ /g, '');
    const kena = kata.filter(k => hay.includes(` ${k} `) || (k.length >= 4 && rapat.includes(k)));
    return kena.length / kata.length;
}

const PLAY_MAX_DETIK = 15 * 60;   // .play/.playfull: lewatin mix/kompilasi berjam-jam

async function findBestYtMatches(q, targetSeconds = null, limit = 3) {
    let h       = await yts(q);
    // yts kadang balikin daftar kosong sesaat (kejadian: ".play indonesia raya"
    // dibilang gak ketemu, padahal sebelumnya ketemu 3 kandidat) → coba sekali lagi.
    if (!(h.videos || []).some(v => v.seconds > 0)) { await new Promise(r => setTimeout(r, 1500)); h = await yts(q); }
    let cands   = (h.videos || []).filter(v => v.seconds > 0).slice(0, 15);
    if (!cands.length) return [];

    // Jalur Spotify (ada target durasi): perilaku lama, gak diubah.
    if (targetSeconds) {
        const scored = cands.map(v => {
            let score = 0;
            const diff = Math.abs(v.seconds - targetSeconds);
            score -= diff;
            if (diff <= 3)  score += 30;
            else if (diff <= 8) score += 12;
            if (/topic$/i.test(v.author?.name || ''))            score += 15; // upload audio resmi otomatis
            if (/official\s*(audio|video|music video)/i.test(v.title)) score += 8;
            if (/lyrics?|cover|remix|live|reaction|sped\s*up|slowed|nightcore|8d\s*audio/i.test(v.title)) score -= 12;
            return { v, score };
        });
        scored.sort((a, b) => b.score - a.score);
        return scored.slice(0, limit).map(s => s.v);
    }

    // Search bebas (.play/.playfull). Dulu cuma views + "official" yang dihitung,
    // urutan YouTube & kecocokan judul diabaikan → "faded alan walker" malah
    // dapet "Fade", dan mix 80 menit bisa kepilih. Sekarang yang paling nentuin:
    // kata query ada di judul, terus urutan relevansi dari YouTube.
    const pendek = cands.filter(v => v.seconds <= PLAY_MAX_DETIK);
    if (pendek.length) cands = pendek;
    const qNorm = ` ${_normCari(q)} `;
    const minta = (re) => re.test(qNorm);   // user sendiri yang nulis "remix"/"live"/dll → jangan dihukum
    const scored = cands.map((v, rank) => {
        const t = ` ${_normCari(v.title)} `;
        let score = _cocokQuery(q, v) * 40;
        score += (15 - rank) * 1.5;
        score += Math.log10((v.views || 1) + 1) * 0.8;
        if (/ topic$/i.test(` ${v.author?.name || ''}`)) score += 4;
        if (/ official (audio|video|music video|lyric video|mv) /.test(t)) score += 4;
        for (const [re, pen] of [
            [/ (cover|karaoke|reaction|nightcore|instrumental) /, 15],
            [/ (sped up|slowed|reverb|8d audio|8d) /, 15],
            [/ (remix|live|mashup) /, 10],
            [/ (lyrics?|lirik) /, 3],
        ]) if (re.test(t) && !minta(re)) score -= pen;
        return { v, score };
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map(s => s.v);
}

// Versi 1-hasil dari findBestYtMatches — dipakai bestYouTubeMatch (jalur Spotify,
// perilaku gak berubah).
async function findBestYtMatch(q, targetSeconds = null) {
    const list = await findBestYtMatches(q, targetSeconds, 1);
    return list[0] || null;
}

// Cari video YouTube yang paling cocok untuk satu track Spotify, dicocokkan
// berdasarkan kedekatan durasi (supaya nggak ketuker remix/cover/sped-up)
// dan preferensi ke upload "Artist - Topic" (auto-generated official audio).
// Kalau artist gak kebaca (fallback oEmbed), cari pakai judul doang.
async function bestYouTubeMatch(track) {
    const q       = (track.artist && track.artist !== '-') ? `${track.artist} - ${track.title}` : track.title;
    const targetS = track.durationMs ? track.durationMs / 1000 : null;
    return findBestYtMatch(q, targetS);
}

// Download audio MP3 dari 1 URL YouTube — dipisah dari downloadTrackAudio
// supaya .play/.playfull (yang udah punya match dari findBestYtMatch) bisa
// langsung download tanpa lewat jalur khusus Spotify.
// Dulu cuma android_vr — sekarang client itu "Requested format is not available",
// jadi .spotify ikut lewat dlYTAudio (client bawaan dulu, baru cadangan).
async function downloadAudioFromUrl(url) {
    return dlYTAudio(url);
}

async function downloadTrackAudio(track) {
    const match = await bestYouTubeMatch(track);
    if (!match) throw new Error(`Audio untuk "${track.title}" tidak ketemu di YouTube`);
    return downloadAudioFromUrl(match.url);
}

// ============================================================
//  HELPER .play / .playfull (durasi, jam, URL/thumbnail YouTube)
// ============================================================
function secsToClock(s) {
    s = Math.max(0, Math.round(s || 0));
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${String(sec).padStart(2, '0')}`;
}

async function getAudioDuration(audioPath) {
    const out = await cmd(`ffprobe -v quiet -show_entries format=duration -of csv=p=0 "${audioPath}"`);
    return parseFloat(out.trim()) || 0;
}

// Ekstrak videoId dari objek hasil yts(). Dipisah supaya URL & thumbnail
// sama-sama dibangun dari sumber yang sama.
function ytVideoId(match) {
    return match.videoId || match.url.split('v=')[1]?.split('&')[0] || match.url.split('/').pop();
}

// Ambil URL thumbnail YouTube dari objek hasil yts() — pola yang sama kayak
// dipakai .cl (reconstruct dari videoId, bukan trust field .thumbnail yang
// gak selalu konsisten antar versi package yt-search).
function ytThumbUrl(match) {
    return `https://img.youtube.com/vi/${ytVideoId(match)}/hqdefault.jpg`;
}

// Foto lagu buat .play/.playfull: thumbnail HD (maxresdefault, 1280x720, tanpa
// bingkai hitam) kalau ada; gak semua video punya → turun ke hqdefault.
// Return Buffer atau null kalau dua-duanya gagal.
async function ambilFotoLagu(match) {
    for (const ukuran of ['maxresdefault', 'hqdefault']) {
        try {
            const r = await axios.get(`https://img.youtube.com/vi/${ytVideoId(match)}/${ukuran}.jpg`,
                { responseType: 'arraybuffer', timeout: 15000 });
            const buf = Buffer.from(r.data);
            if (buf.length > 2000) return buf;
        } catch (e) {
            if (e.response?.status !== 404) console.warn(`[play] thumbnail ${ukuran} gagal: ${e.message}`);
        }
    }
    return null;
}

// Bangun ulang URL kanonik dari videoId, JANGAN pakai match.url mentah dari
// yts(). Alasannya: .yta/.yt terbukti jalan pakai URL yang ditempel manual user
// (bentuk www.youtube.com/watch?v=ID), sedangkan yts() bisa ngasih bentuk lain
// (tanpa www, /shorts/, atau bawa query tambahan) yang bikin yt-dlp milih jalur
// ekstraksi berbeda. Menyeragamkan URL menghilangkan variabel itu.
function ytCanonicalUrl(match) {
    return `https://www.youtube.com/watch?v=${ytVideoId(match)}`;
}

// Download audio dengan DUA jalur berbeda:
//   1. dlYTAudio()  — jalur audio langsung (dipakai .yta)
//   2. dlYT() + ffmpeg — jalur video (dipakai .yt), matriks formatnya jauh
//      lebih luas (5 format × 3 client) jadi sering lolos saat jalur audio buntu.
// Keduanya fungsi yang udah terbukti jalan di bot ini, bukan implementasi baru.
async function dlAudioAnyMethod(url) {
    try {
        return await dlYTAudio(url);
    } catch (e1) {
        console.warn(`[play] Jalur dlYTAudio buntu, coba jalur video (dlYT): ${e1.message?.split('\n').filter(Boolean).slice(-1)[0] || e1.message}`);
    }

    // Jalur 2: download video dulu (persis kayak .yt), baru extract audionya lokal.
    const { path: vidPath } = await dlYT(url, 'high');
    const out = tmp('mp3');
    try {
        await cmd(`ffmpeg -i "${vidPath}" -map 0:a:0 -ac 2 -ar 44100 -q:a 0 "${out}" -y`);
        if (!fs.existsSync(out) || fs.statSync(out).size < 1000) {
            throw new Error('Extract audio dari video gagal (file kosong).');
        }
        console.log('[play] Berhasil lewat jalur video (dlYT) + extract ffmpeg');
        return out;
    } catch (e2) {
        clean(out);
        throw e2;
    } finally {
        clean(vidPath);
    }
}

// ── .play cepat ─────────────────────────────────────────────────────────────
// Diukur di HP owner (Des 2026): `yt-dlp -4 -f bestaudio` polos = 9 dtk, ubah ke
// MP3 = 6 dtk. Jadi jalur cepat: ambil audio m4a (AAC) langsung — WA muter m4a
// sama kayak mp3, gak perlu konversi — tanpa cookies & tanpa client paksaan
// (persis kayak tes yang 9 dtk itu). Lagu yang udah pernah diambil disimpen di
// data/lagu biar permintaan berikutnya gak download ulang.
async function dlAudioCepat(url) {
    const base = tmp('x').slice(0, -2);
    try {
        await cmd(`yt-dlp ${getYtdlpBase(false)} --fragment-retries 3 -f "bestaudio[ext=m4a]/bestaudio" -o "${base}.%(ext)s" ${shQ(url)}`);
        const dir = path.dirname(base), awal = path.basename(base) + '.';
        const file = fs.readdirSync(dir).filter(f => f.startsWith(awal) && !/\.part$|\.ytdl$/.test(f)).map(f => path.join(dir, f))[0];
        if (!file || fs.statSync(file).size < 1000) throw new Error('file audio kosong');
        if (/\.(m4a|mp4|mp3)$/i.test(file)) return file;
        // Jarang: gak ada m4a (cuma webm/opus) → ubah ke mp3 biar aman diputer di WA.
        const mp3 = `${base}.mp3`;
        try { await cmd(`ffmpeg -y -loglevel error -i "${file}" -vn -c:a libmp3lame -q:a 5 "${mp3}"`); } finally { clean(file); }
        return mp3;
    } catch (e) {
        const dir = path.dirname(base), awal = path.basename(base) + '.';
        try { for (const f of fs.readdirSync(dir)) if (f.startsWith(awal)) clean(path.join(dir, f)); } catch {}
        throw e;
    }
}

const LAGU_CACHE_DIR = path.join(__dirname, 'data', 'lagu');
const LAGU_CACHE_MAX = 300 * 1024 * 1024;   // ±60–80 lagu utuh; yang paling lama gak diputer dibuang duluan

// Return salinan di tmp (pemanggil boleh hapus) atau null kalau belum ada.
function ambilLaguCache(id) {
    for (const ext of ['m4a', 'mp3']) {
        const src = path.join(LAGU_CACHE_DIR, `${id}.${ext}`);
        try {
            if (!fs.existsSync(src)) continue;
            const out = tmp(ext);
            fs.copyFileSync(src, out);
            const now = new Date(); fs.utimesSync(src, now, now);   // tandain baru dipake (LRU)
            return out;
        } catch (e) { console.warn('[play] cache lagu gagal dibaca:', e.message); }
    }
    return null;
}

function simpanLaguCache(id, file) {
    try {
        fs.mkdirSync(LAGU_CACHE_DIR, { recursive: true });
        const ext = path.extname(file).slice(1).toLowerCase();
        if (!['m4a', 'mp3'].includes(ext) || !/^[\w-]{6,20}$/.test(id)) return;
        const dst = path.join(LAGU_CACHE_DIR, `${id}.${ext}`);
        fs.copyFileSync(file, dst + '.tmp');
        fs.renameSync(dst + '.tmp', dst);
        const isi = fs.readdirSync(LAGU_CACHE_DIR).map(f => {
            const fp = path.join(LAGU_CACHE_DIR, f); const st = fs.statSync(fp);
            return { fp, size: st.size, t: st.mtimeMs };
        }).sort((a, b) => a.t - b.t);
        let total = isi.reduce((n, x) => n + x.size, 0);
        for (const x of isi) { if (total <= LAGU_CACHE_MAX) break; clean(x.fp); total -= x.size; }
    } catch (e) { console.warn('[play] cache lagu gagal disimpen:', e.message); }
}

// Hasil search disimpen 6 jam (judul yang sama sering diminta berulang di grup).
const _cariLaguCache = new Map();
async function cariLagu(q) {
    const k = q.toLowerCase().replace(/\s+/g, ' ').trim();
    const c = _cariLaguCache.get(k);
    if (c && Date.now() - c.t < 6 * 3600 * 1000) return c.list;
    const list = await findBestYtMatches(q);
    if (list.length) {
        _cariLaguCache.set(k, { list, t: Date.now() });
        if (_cariLaguCache.size > 300) _cariLaguCache.delete(_cariLaguCache.keys().next().value);
    }
    return list;
}

// Cari kandidat (findBestYtMatches) lalu coba download tiap kandidat berurutan
// sampe ada yang berhasil — dipakai .play/.playfull biar kalau kandidat skor
// tertinggi ternyata diblokir YouTube (403 dll), otomatis lanjut ke kandidat
// berikutnya tanpa gagal total / search ulang.
async function downloadFirstWorkingMatch(q, candidates = null) {
    if (!candidates) candidates = await findBestYtMatches(q);
    if (!candidates.length) return null;

    console.log(`[play] "${q}" → ${candidates.length} kandidat: ${candidates.map(c => `${c.title} (${c.url})`).join(' || ')}`);

    let lastErr;
    const mulai = Date.now();
    for (const [i, match] of candidates.entries()) {
        // Tiap kandidat bisa makan beberapa menit kalau YouTube lagi nolak (semua
        // jalur cadangan dicoba). Lewat 2,5 menit gak usah lanjut ke kandidat
        // berikutnya — biar user langsung dapet kabar gagal, bukan nunggu tanpa ujung.
        if (i > 0 && Date.now() - mulai > 150000) {
            console.warn(`[play] Udah ${Math.round((Date.now() - mulai) / 1000)} dtk, kandidat sisanya dilewatin`);
            break;
        }
        const url = ytCanonicalUrl(match);
        const id  = ytVideoId(match);
        const hit = ambilLaguCache(id);
        if (hit) { console.log(`[play] Kandidat #${i + 1} dari cache (${id})`); return { match, audioPath: hit }; }
        console.log(`[play] Coba kandidat #${i + 1}: ${url} (asli dari yts: ${match.url})`);
        const t0 = Date.now();
        try {
            let audioPath;
            try { audioPath = await dlAudioCepat(url); }
            catch (e) {
                console.warn(`[play] jalur cepat gagal (${(e.message || '').split('\n').filter(Boolean).slice(-1)[0]}), pakai jalur cadangan`);
                audioPath = await dlAudioAnyMethod(url);
            }
            console.log(`[play] Kandidat #${i + 1} BERHASIL dalam ${((Date.now() - t0) / 1000).toFixed(1)} dtk`);
            simpanLaguCache(id, audioPath);
            return { match, audioPath };
        } catch (e) {
            lastErr = e;
            console.warn(`[play] Kandidat #${i + 1} gagal di semua jalur, lanjut ke berikutnya`);
        }
    }
    throw lastErr || new Error('Semua kandidat gagal didownload.');
}

const sleep = (ms) => new Promise(res => setTimeout(res, ms));

async function downloadTrackList(all, type) {
    const limited = all.slice(0, CFG.SPOTIFY_LIST_LIMIT);
    const results = [];
    for (let i = 0; i < limited.length; i++) {
        if (i > 0) await sleep(1200); // jeda kecil, sopan ke YouTube & ngurangin resiko rate-limit
        const t = limited[i];
        try { results.push({ ...t, path: await downloadTrackAudio(t) }); }
        catch (e) { console.error(`[SPOTIFY] Gagal "${t.title}":`, e.message); }
    }
    if (!results.length) throw new Error(`Semua lagu di ${type} gagal diunduh.`);
    return { type, tracks: results, skipped: limited.length - results.length, total: all.length };
}

async function dlSpotify(url) {
    const parsed = parseSpotifyUrl(url);
    if (!parsed) throw new Error('Link Spotify tidak valid. Pakai link track, album, atau playlist.');

    if (parsed.type === 'track') {
        const track = await getSpotifyTrack(parsed.id, url);
        if (!track) throw new Error('lagunya gak ketemu di Spotify, atau datanya gak kebaca');
        const path = await downloadTrackAudio(track);
        return { type: 'track', tracks: [{ ...track, path }] };
    }

    if (parsed.type === 'album') {
        const all = await getSpotifyAlbumTracks(parsed.id);
        if (!all.length) throw new Error('albumnya kosong atau gak ketemu');
        return downloadTrackList(all, 'album');
    }

    // playlist
    const pl = await getSpotifyPlaylist(parsed.id);
    if (!pl.tracks.length) throw new Error('playlist-nya kosong, privat, atau gak ketemu');
    const result = await downloadTrackList(pl.tracks, 'playlist');
    result.playlistName  = pl.name;
    result.playlistOwner = pl.owner;
    return result;
}

// ============================================================
//  PINTEREST DOWNLOAD
// ============================================================

// ============================================================
//  WEBSITE SCREENSHOT
// ============================================================

// ============================================================
//  AKSI MEMBER GRUP (add / remove / promote / demote)
// ============================================================
// sock.groupParticipantsUpdate GAK throw kalau WA nolak per-orang — hasilnya cuma
// status per participant ({ status: '200' | kode error }, lihat lib/Socket/groups.js
// Baileys). Dulu status itu diabaikan, jadi .add/.kick/.promote dll bilang "berhasil"
// padahal ditolak WA. Helper ini throw kalau ada yang gagal.
const GROUP_ACT_HINT = {
    '403': 'kemungkinan privasi orangnya, atau bot belum admin',
    '408': 'kemungkinan baru keluar dari grup',
    '409': 'kemungkinan sudah ada di grup',
};
async function groupAct(sock, gid, jids, action) {
    const res  = await sock.groupParticipantsUpdate(gid, jids, action);
    const fail = (res || []).filter(r => String(r.status) !== '200');
    if (fail.length) {
        const det = fail.map(f => `${String(f.jid || '').split('@')[0]} (kode ${f.status}${GROUP_ACT_HINT[f.status] ? ', ' + GROUP_ACT_HINT[f.status] : ''})`).join('; ');
        throw new Error(`ditolak WhatsApp: ${det}`);
    }
    return res;
}

// ============================================================
//  MUTE MEMBER (.mute @user) — semua pesan orangnya langsung dihapus bot
// ============================================================
// Disimpen ke data/mute.json biar mute-nya gak lepas pas bot restart.
// Tiap orang dicatat pakai semua ID-nya (nomor & LID) dari data grup, karena
// WA kadang ngirim pengirim sebagai LID padahal yang di-tag nomor (atau kebalik).
const MUTE_FILE = path.join(__dirname, 'data', 'mute.json');
let muteData = {};   // { [grupJid]: { [jidTarget]: { ids: [normNum...], until: ms (0 = sampai di-unmute), by } } }
try {
    if (fs.existsSync(MUTE_FILE)) muteData = JSON.parse(fs.readFileSync(MUTE_FILE, 'utf8')) || {};
} catch (e) { console.warn('[mute] data/mute.json rusak, mulai dari kosong:', e.message); muteData = {}; }

function simpanMute() {
    try {
        fs.mkdirSync(path.dirname(MUTE_FILE), { recursive: true });
        fs.writeFileSync(MUTE_FILE, JSON.stringify(muteData));
    } catch (e) { console.warn('[mute] gagal simpan:', e.message); }
}

/** Buang mute yang udah lewat waktunya. Return daftar mute aktif grup itu. */
function muteAktif(gid) {
    const g = muteData[gid];
    if (!g) return {};
    let berubah = false;
    for (const [k, v] of Object.entries(g)) if (v.until && Date.now() > v.until) { delete g[k]; berubah = true; }
    if (!Object.keys(g).length) delete muteData[gid];
    if (berubah) simpanMute();
    return muteData[gid] || {};
}

const cariMute = (gid, num) => Object.values(muteAktif(gid)).find(v => v.ids.includes(num)) || null;

// Semua ID seorang peserta grup (yang ada aja), dinormalisasi.
const idPeserta = (p) => [p?.id, p?.jid, p?.lid, p?.phoneNumber].filter(Boolean).map(normNum);

/** "10m", "2j", "1d", "30 menit" → detik. Angka doang = menit. Maks 30 hari. */
function parseDurasi(s) {
    const m = String(s || '').trim().toLowerCase().match(/^(\d+)\s*(detik|menit|jam|hari|s|m|j|d)?$/);
    if (!m) return null;
    const unit = { detik: 1, s: 1, menit: 60, m: 60, jam: 3600, j: 3600, hari: 86400, d: 86400 }[m[2] || 'm'];
    const det = parseInt(m[1], 10) * unit;
    return det > 0 && det <= 30 * 86400 ? det : null;
}

function lamaMute(det) {
    const out = [];
    for (const [s, n] of [[86400, 'hari'], [3600, 'jam'], [60, 'menit'], [1, 'detik']]) {
        if (det >= s) { out.push(`${Math.floor(det / s)} ${n}`); det %= s; }
        if (out.length === 2) break;
    }
    return out.join(' ') || '0 detik';
}

/** Bot admin di grup ini? null = gak bisa dipastiin. */
// ============================================================
//  ANTI RANJAU (.antiranjau) — stiker bersuara gak senonoh / bikin budek
// ============================================================
// Mode per grup (disimpen di data/antiaudio.json, gak ilang pas restart):
//   'on'    → stiker bersuara dicek: suaranya kencang + dominan frekuensi tinggi
//             (khas audio "earrape"), atau stikernya udah ditandai admin
//   'semua' → semua stiker bersuara dihapus
// Yang kena: pesannya dihapus (bot harus admin), video peringatan dikirim,
// pengirim di-mute 5 detik; kirim lagi (selama di-mute, atau ≤30 menit
// setelahnya) → mute 1 menit. Admin grup & owner juga ikut dicek.
// Mode 'on' juga: stiker bersuara yang belum pernah dinilai dikirim ke chat
// pribadi admin grup (+ owner). Admin reply stiker itu: .s = blokir (pesan di
// grup dihapus + pengirimnya ditindak, ke depannya otomatis kena), .b = biarin.
// Tiap stiker (sidik sama) cukup dinilai sekali.
// CATATAN JUJUR: bot gak bisa "ngerti" isi suara (misal desahan). Yang bisa:
// ngukur kencang/frekuensi tinggi, cocokin stiker yang udah dinilai admin
// (stiker yang diteruskan isinya sama persis), atau larang semua stiker bersuara.
const ANTIAUDIO_FILE = path.join(__dirname, 'data', 'antiaudio.json');
// grup: { [gid]: 'on'|'semua' } · blok / izin: { [sidik]: { t, by } }
// tinjau: { [sidik]: { gid, t, pesan: [{ key, jid, num, alt }], ukur } } — nunggu dinilai admin
// dmIdx: { [id pesan bot di chat admin]: sidik } — buat ngenalin reply .s / .b
let antiAudio = { grup: {}, blok: {}, izin: {}, tinjau: {}, dmIdx: {} };
try {
    if (fs.existsSync(ANTIAUDIO_FILE)) {
        const d = JSON.parse(fs.readFileSync(ANTIAUDIO_FILE, 'utf8')) || {};
        antiAudio = { grup: d.grup || {}, blok: d.blok || {}, izin: d.izin || {}, tinjau: d.tinjau || {}, dmIdx: d.dmIdx || {} };
    }
} catch (e) { console.warn('[antiaudio] data/antiaudio.json rusak, mulai dari kosong:', e.message); }
function simpanAntiAudio() {
    try {
        fs.mkdirSync(path.dirname(ANTIAUDIO_FILE), { recursive: true });
        fs.writeFileSync(ANTIAUDIO_FILE, JSON.stringify(antiAudio));
    } catch (e) { console.warn('[antiaudio] gagal simpan:', e.message); }
}
const AA_MUTE_AWAL   = 5;                // detik
const AA_MUTE_LANJUT = 60;               // detik
const AA_RESET_MS    = 30 * 60 * 1000;   // pelanggaran lebih lama dari ini dianggap baru lagi
const AA_VIDEO       = path.join(__dirname, 'assets', 'media', 'flag.mp4');
// Batas "kencang frekuensi tinggi" (volumedetect, dB). Dari tes: audio normal
// (musik, suara orang, video TikTok) bagian >3 kHz-nya -19..-29 dB dan 10–15 dB
// di bawah total; audio earrape/derau -6..-8 dB, cuma 3–5 dB di bawah total.
const AA_HF_MIN = -12, AA_HF_REL_MIN = -6;
const _aaPelanggaran = new Map();        // `${gid}|${num}` → { n, t }
const _aaVideo = new Map();              // `${gid}|${num}` → waktu video peringatan terakhir
const AA_VIDEO_JEDA_MS = 20 * 1000;      // stiker beruntun: video 1x, sisanya teks

/** Stiker bersuara dari isi pesan → { sticker, audio } atau null. */
function audioStikerDari(m) {
    const st = normalizeMessageContent(m)?.audioStickerMessage?.message?.stickerMessage;
    return st?.audioMessage ? { sticker: st, audio: st.audioMessage } : null;
}
/** Sidik stiker bersuara: hash file audionya (sama persis kalau stikernya diteruskan). */
function sidikAudioStiker(as) {
    const h = as?.audio?.fileSha256 || as?.sticker?.fileSha256;
    return h && h.length ? Buffer.from(h).toString('base64') : null;
}
/** Ukur suara: total & bagian >3 kHz. Return { mean, max, hf, rel, kena }. */
async function ukurAudioKencang(file) {
    const vd = async (af) => {
        const o = await cmd(`ffmpeg -hide_banner -nostats -t 15 -i "${file}" -af "${af}volumedetect" -f null - 2>&1`);
        const g = (k) => { const m = o.match(new RegExp(`${k}_volume: (-?[\\d.]+|-inf) dB`)); return m ? (m[1] === '-inf' ? -99 : parseFloat(m[1])) : NaN; };
        return { mean: g('mean'), max: g('max') };
    };
    const [all, hfP] = await Promise.all([vd('aformat=channel_layouts=mono,'), vd('aformat=channel_layouts=mono,highpass=f=3000,highpass=f=3000,')]);
    if (!Number.isFinite(all.mean) || !Number.isFinite(hfP.mean)) throw new Error('suaranya gak kebaca');
    const rel = hfP.mean - all.mean;
    return { mean: all.mean, max: all.max, hf: hfP.mean, rel, kena: hfP.mean >= AA_HF_MIN && rel >= AA_HF_REL_MIN };
}

/**
 * Tindak stiker yang kena anti-audio: hapus, mute (5 dtk, atau 1 menit kalau
 * ngulang), kirim video peringatan + tag pengirimnya.
 */
async function hukumAntiAudio(sock, { msg, gid, jid, num, altNum, alasan }) {
    const now = Date.now();
    const k = `${gid}|${num}`;
    const lalu = _aaPelanggaran.get(k);
    const ke = lalu && now - lalu.t < AA_RESET_MS ? lalu.n + 1 : 1;
    _aaPelanggaran.set(k, { n: ke, t: now });
    if (_aaPelanggaran.size > 2000) _aaPelanggaran.delete(_aaPelanggaran.keys().next().value);
    const detik = ke >= 2 ? AA_MUTE_LANJUT : AA_MUTE_AWAL;

    const botAdmin = await botAdminDi(sock, gid);
    if (botAdmin) await sock.sendMessage(gid, { delete: msg.key }).catch(e => console.warn('[antiaudio] gagal hapus:', e?.message));
    const ids = [...new Set([num, altNum].filter(Boolean))];
    (muteData[gid] ||= {})[jid] = { ids, until: now + detik * 1000, by: 'antiaudio' };
    simpanMute();
    console.log(`[antiaudio] ${fmtJidNum(jid)} di ${gid}: ${alasan} · pelanggaran ke-${ke} · mute ${detik} dtk`);

    const caption = [
        '🚨 *ANTI RANJAU*',
        `@${jidUser(jid)} ${alasan}.`,
        botAdmin ? '🗑 Stikernya udah aku hapus.' : '⚠️ Stikernya gak bisa aku hapus, aku belum admin di grup ini.',
        `🔇 Di-mute *${lamaMute(detik)}*${ke === 1 ? `. Kalau masih ngirim, mute ${lamaMute(AA_MUTE_LANJUT)}.` : '.'}`,
    ].join('\n');
    const vTerakhir = _aaVideo.get(k) || 0;
    try {
        if (now - vTerakhir < AA_VIDEO_JEDA_MS) {
            await sock.sendMessage(gid, { text: caption, mentions: [jid] });
            return;
        }
        _aaVideo.set(k, now);
        if (_aaVideo.size > 2000) _aaVideo.delete(_aaVideo.keys().next().value);
        // gifPlayback: langsung muter & ngulang tanpa suara (sama kayak .chess).
        await sock.sendMessage(gid, { video: fs.readFileSync(AA_VIDEO), gifPlayback: true, caption, mentions: [jid] });
    } catch (e) {
        console.warn('[antiaudio] video gagal, kirim teks:', e?.message);
        await sock.sendMessage(gid, { text: caption, mentions: [jid] }).catch(() => {});
    }
}

const AA_TINJAU_MS    = 24 * 3600 * 1000;   // penilaian yang gak dijawab sehari dianggap batal
const AA_TINJAU_PESAN = 20;                  // maks pesan grup yang dicatat per stiker
const AA_DMIDX_MAKS   = 1500;
const AA_INGAT_MS     = 60 * 1000;           // stiker yang belum dinilai dikirim lagi → admin diingetin, paling sering 1x/menit

/** Penilaian yang masih nunggu buat stiker ini (yang kedaluwarsa dibuang). */
function tinjauanAktif(sidik) {
    const t = antiAudio.tinjau[sidik];
    if (t && Date.now() - t.t > AA_TINJAU_MS) { delete antiAudio.tinjau[sidik]; simpanAntiAudio(); return null; }
    return t || null;
}

/**
 * Stiker bersuara yang belum pernah dinilai → kirim ke chat pribadi admin grup
 * (+ owner): stikernya, suaranya, dan kartu cara jawab. Kalau stiker yang sama
 * lagi nunggu dinilai, pesannya dicatat (biar ikut kehapus kalau diblokir) dan
 * admin diingetin lagi (stiker + kartu), paling sering 1x/menit per stiker.
 * audioBuf/ukur kosong = suaranya gak bisa diambil bot (tetap dikirim ke admin).
 */
async function kirimTinjauan(sock, { gid, sidik, as, msg, jid, num, alt, audioBuf, ukur }) {
    const occ = { key: { remoteJid: msg.key.remoteJid, id: msg.key.id, participant: msg.key.participant, fromMe: false }, jid, num, alt };
    // Dicatat dulu (tanpa await di antaranya) biar stiker sama yang dateng barengan gak dobel dikirim.
    const ada = tinjauanAktif(sidik);
    if (ada) {
        if (ada.pesan.length < AA_TINJAU_PESAN) ada.pesan.push(occ);
        ada.n = (ada.n || 1) + 1;
        const ingetin = Date.now() - (ada.ingat || ada.t) >= AA_INGAT_MS;
        if (ingetin) ada.ingat = Date.now();
        simpanAntiAudio();
        if (!ingetin) { console.log(`[antiaudio] stiker yang lagi dinilai dikirim lagi sama ${fmtJidNum(jid)} (${ada.n}x), dicatat`); return; }
        ukur = ukur || ada.ukur;
    } else {
        antiAudio.tinjau[sidik] = { gid, t: Date.now(), pesan: [occ], ukur, n: 1 };
        simpanAntiAudio();
    }

    let meta = null;
    try { meta = await getGroupMeta(sock, gid); } catch {}
    const self = [sock.user?.id, sock.user?.lid, CFG.BOT_NUMBER, CFG.BOT_LID].filter(Boolean).map(normNum);
    const tujuan = new Map();   // nomor → jid chat pribadi
    for (const p of meta?.participants || []) {
        if (!p.admin || idPeserta(p).some(i => self.includes(i))) continue;
        const j = p.phoneNumber || p.jid || p.id;
        if (j) tujuan.set(normNum(j), j);
    }
    const ownerNum = normNum(CFG.OWNER_NUMBER);
    if (ownerNum && !tujuan.has(ownerNum)) tujuan.set(ownerNum, `62${ownerNum}@s.whatsapp.net`);
    if (!tujuan.size) { console.warn('[antiaudio] gak ada admin buat nilai stiker di', gid); return; }

    let stikerBuf = null;
    try { stikerBuf = await downloadBuffer({ message: { stickerMessage: as.sticker }, key: msg.key }, as.sticker, 'sticker'); }
    catch (e) { console.warn('[antiaudio] gagal ambil gambar stiker:', e?.message); }
    const kartuNilai = kartu(ada ? '📢 STIKER BELUM DINILAI' : '🔎 STIKER BERSUARA BARU', [
        `👥 Grup  ${meta?.subject || gid}`,
        `👤 Pengirim  @${jidUser(jid)}`,
        ada ? `🔁 Udah dikirim ${ada.n}x, belum ada admin yang jawab` : null,
        ukur ? `🔊 Suara  ${ukur.mean} dB · >3 kHz ${ukur.hf} dB` : null,
        !ada && !audioBuf ? '🔇 Suaranya gak bisa diambil bot, dengerin langsung di grup' : null,
        '',
        'Reply stiker / suara / pesan ini:',
        '`.s`  blokir (dihapus + pengirimnya di-mute)',
        '`.b`  biarin',
    ].filter(x => x !== null), 'cukup 1 admin yang jawab · batal sendiri kalau gak dijawab 24 jam');

    for (const [, ke] of tujuan) {
        try {
            const ids = [];
            if (stikerBuf) ids.push((await sock.sendMessage(ke, { sticker: stikerBuf }))?.key?.id);
            if (audioBuf) ids.push((await sock.sendMessage(ke, { audio: audioBuf, mimetype: 'audio/ogg; codecs=opus', ptt: false }))?.key?.id);
            ids.push((await sock.sendMessage(ke, { text: kartuNilai, mentions: [jid] }))?.key?.id);
            for (const id of ids.filter(Boolean)) antiAudio.dmIdx[id] = sidik;
        } catch (e) { console.warn('[antiaudio] gagal kirim penilaian ke', ke, e?.message); }
    }
    const keys = Object.keys(antiAudio.dmIdx);
    for (const k of keys.slice(0, Math.max(0, keys.length - AA_DMIDX_MAKS))) delete antiAudio.dmIdx[k];
    simpanAntiAudio();
    console.log(`[antiaudio] ${ada ? `stiker belum dinilai (${ada.n}x) diingetin lagi` : 'stiker baru'} dari ${fmtJidNum(jid)} → ${tujuan.size} admin`);
}

/** Jawaban admin. blokir: semua pesan yang dicatat dihapus + pengirimnya ditindak. Return jumlah pengirim. */
async function putusTinjauan(sock, { sidik, blokir, oleh }) {
    const t = antiAudio.tinjau[sidik];
    delete antiAudio.tinjau[sidik];
    (blokir ? antiAudio.blok : antiAudio.izin)[sidik] = { t: Date.now(), by: oleh };
    delete (blokir ? antiAudio.izin : antiAudio.blok)[sidik];
    simpanAntiAudio();
    if (!blokir || !t) return 0;
    // Per pengirim: pesan lainnya dihapus, yang terakhir lewat hukumAntiAudio (hapus + video + mute).
    const perOrang = new Map();
    for (const o of t.pesan) { if (!perOrang.has(o.num)) perOrang.set(o.num, []); perOrang.get(o.num).push(o); }
    const botAdmin = await botAdminDi(sock, t.gid);
    for (const daftar of perOrang.values()) {
        const akhir = daftar[daftar.length - 1];
        if (botAdmin) for (const o of daftar.slice(0, -1)) await sock.sendMessage(t.gid, { delete: o.key }).catch(() => {});
        await hukumAntiAudio(sock, { msg: { key: akhir.key }, gid: t.gid, jid: akhir.jid, num: akhir.num, altNum: akhir.alt,
            alasan: 'ngirim stiker bersuara yang diblokir admin' });
    }
    return perOrang.size;
}

/**
 * Boleh ngeblokir / ngelepas stiker? Owner selalu boleh. Ada gid: harus (masih)
 * admin grup itu. Tanpa gid (daftar blokir/biarin berlaku di semua grup): admin
 * di salah satu grup yang anti ranjaunya nyala.
 */
async function bolehNilaiStiker(sock, { isOwner, ids, gid }) {
    if (isOwner) return true;
    for (const g of gid ? [gid] : Object.keys(antiAudio.grup)) {
        try {
            if ((await getGroupMeta(sock, g)).participants.some(p => p.admin && idPeserta(p).some(i => ids.includes(i)))) return true;
        } catch { /* grupnya gak bisa dibaca, lanjut */ }
    }
    return false;
}

// Stiker bersuara terakhir yang dikirim orang ke chat pribadi bot → buat
// ".s"/".b" yang diketik habis itu tanpa nge-reply. nomor → { sidik, t }
const _aaStikerDM = new Map();
const AA_STIKER_DM_MS = 10 * 60 * 1000;

async function botAdminDi(sock, gid) {
    try {
        const self = [sock.user?.id, sock.user?.lid, CFG.BOT_NUMBER, CFG.BOT_LID].filter(Boolean).map(normNum);
        const meta = await getGroupMeta(sock, gid);
        const me = meta.participants.find(p => idPeserta(p).some(x => self.includes(x)));
        return me ? !!me.admin : null;
    } catch { return null; }
}

// ============================================================
//  HISTORI GRUP (.histori) — siapa ganti nama/foto/deskripsi/setelan grup dll
// ============================================================
// WA ngirim tiap perubahan grup ke bot sebagai pesan sistem (messageStubType)
// yang bawa pelakunya (key.participant), waktunya, dan nilai barunya. Bot
// nyatet itu ke data/histori-grup.json. WA gak nyediain cara ngambil histori
// grup yang lama, jadi yang kecatat cuma perubahan SETELAH fitur ini jalan
// (plus yang ikut sinkron riwayat kalau bot ditautkan ulang).
// Buat ".histori" sambil reply: reply WA gak bawa waktu pesan aslinya, jadi
// waktu kirim pesan grup juga dicatat (ID → detik) di data/histori-idx.json.
const HISTORI_FILE = path.join(__dirname, 'data', 'histori-grup.json');
const HISTORI_IDX_FILE = path.join(__dirname, 'data', 'histori-idx.json');
const HISTORI_MAX = 500;    // perubahan per grup yang disimpen
const HISTORI_IDX = 3000;   // waktu pesan per grup yang diinget

const ST = proto.WebMessageInfo.StubType;
const EPHEMERAL_SETTING = proto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING;
// Jenis perubahan → kategori buat filter ".histori <kategori>"
const HISTORI_KAT = {
    [ST.GROUP_CREATE]: 'nama', [ST.GROUP_CHANGE_SUBJECT]: 'nama',
    [ST.GROUP_CHANGE_ICON]: 'foto', [ST.GROUP_CHANGE_DESCRIPTION]: 'deskripsi',
    [ST.GROUP_CHANGE_ANNOUNCE]: 'setelan', [ST.GROUP_CHANGE_RESTRICT]: 'setelan',
    [ST.GROUP_CHANGE_INVITE_LINK]: 'setelan', [ST.GROUP_MEMBER_ADD_MODE]: 'setelan',
    [ST.GROUP_MEMBERSHIP_JOIN_APPROVAL_MODE]: 'setelan', ephemeral: 'setelan',
    [ST.GROUP_PARTICIPANT_ADD]: 'member', [ST.GROUP_PARTICIPANT_REMOVE]: 'member',
    [ST.GROUP_PARTICIPANT_LEAVE]: 'member', [ST.GROUP_PARTICIPANT_CHANGE_NUMBER]: 'member',
    [ST.GROUP_PARTICIPANT_PROMOTE]: 'admin', [ST.GROUP_PARTICIPANT_DEMOTE]: 'admin',
};
const HISTORI_FILTER = { nama: 'nama', foto: 'foto', pp: 'foto', deskripsi: 'deskripsi', desk: 'deskripsi', desc: 'deskripsi',
    setelan: 'setelan', setting: 'setelan', member: 'member', anggota: 'member', admin: 'admin' };

let historiData = {};   // { [grupJid]: [{ id, t, tipe, aktor, p: [...] }] } urut waktu
try {
    if (fs.existsSync(HISTORI_FILE)) historiData = JSON.parse(fs.readFileSync(HISTORI_FILE, 'utf8')) || {};
} catch (e) { console.warn('[histori] data/histori-grup.json rusak, mulai dari kosong:', e.message); historiData = {}; }
const historiIdx = new Map();      // grupJid → Map(idPesan → detik)
// Pesan tertua yang diketahui per grup = patokan buat minta riwayat lama (.histori ambil).
const historiJangkar = new Map();  // grupJid → { id, fromMe, t }
try {
    if (fs.existsSync(HISTORI_IDX_FILE)) {
        const d = JSON.parse(fs.readFileSync(HISTORI_IDX_FILE, 'utf8')) || {};
        const idx = d.v === 2 ? d.idx || {} : d;   // format lama: langsung { grup: [[id, t]] }
        for (const [g, arr] of Object.entries(idx)) historiIdx.set(g, new Map(arr));
        if (d.v === 2) for (const [g, j] of Object.entries(d.jangkar || {})) historiJangkar.set(g, j);
    }
} catch (e) { console.warn('[histori] data/histori-idx.json rusak, mulai dari kosong:', e.message); }

function tulisData(file, obj) {
    try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file + '.tmp', JSON.stringify(obj));
        fs.renameSync(file + '.tmp', file);   // atomic: file gak setengah jadi kalau HP mati pas nulis
    } catch (e) { console.warn('[histori] gagal simpan', path.basename(file), e.message); }
}
// Index waktu pesan sering berubah → disimpen paling sering 1x/menit.
let _idxKotor = false;
setInterval(() => {
    if (!_idxKotor) return;
    _idxKotor = false;
    tulisData(HISTORI_IDX_FILE, {
        v: 2,
        idx: Object.fromEntries([...historiIdx].map(([g, m]) => [g, [...m]])),
        jangkar: Object.fromEntries(historiJangkar),
    });
}, 60 * 1000).unref();

const detikPesan = (m) => {
    const t = m?.messageTimestamp;
    const n = typeof t === 'number' ? t : (t && typeof t.toNumber === 'function') ? t.toNumber() : Number(t);
    return Number.isFinite(n) && n > 0 ? n : Math.floor(Date.now() / 1000);
};

/**
 * Dipanggil buat tiap pesan dari messages.upsert (notify & append) dan
 * messaging-history.set. dariRiwayat = cuma catat perubahan grup, gak index pesan.
 * Return true kalau ada perubahan grup baru yang kecatat.
 */
function historiCatat(m, dariRiwayat = false) {
    try {
        const gid = m?.key?.remoteJid;
        if (!gid || !gid.endsWith('@g.us') || !m.key.id) return false;
        const stub = m.messageStubType;
        const eph = m.message?.protocolMessage?.type === EPHEMERAL_SETTING;
        if (m.message && !m.message.protocolMessage) {   // chat biasa → calon patokan riwayat
            const t = detikPesan(m), j = historiJangkar.get(gid);
            if (!j || t < j.t) { historiJangkar.set(gid, { id: m.key.id, fromMe: !!m.key.fromMe, t }); _idxKotor = true; }
        }
        if ((stub && HISTORI_KAT[stub]) || eph) {
            const list = historiData[gid] ||= [];
            if (list.some(e => e.id === m.key.id)) return false;   // dobel (notify + append / riwayat)
            list.push({
                id: m.key.id,
                t: detikPesan(m),
                tipe: eph ? 'ephemeral' : stub,
                // Pelaku: key.participant (biasanya LID); foto grup kadang cuma di m.participant.
                aktor: m.key.participant || m.participant || '',
                aktorAlt: m.key.participantAlt || '',
                p: eph ? [String(m.message.protocolMessage.ephemeralExpiration || 0)] : (m.messageStubParameters || []).map(String),
            });
            list.sort((a, b) => a.t - b.t);
            if (list.length > HISTORI_MAX) list.splice(0, list.length - HISTORI_MAX);
            tulisData(HISTORI_FILE, historiData);
            return true;
        }
        if (dariRiwayat || !m.message || m.message.protocolMessage || m.message.reactionMessage) return false;
        let idx = historiIdx.get(gid);
        if (!idx) historiIdx.set(gid, idx = new Map());
        idx.set(m.key.id, detikPesan(m));
        if (idx.size > HISTORI_IDX) idx.delete(idx.keys().next().value);
        _idxKotor = true;
    } catch (e) { console.warn('[histori] gagal catat:', e.message); }
    return false;
}

/**
 * Info grup dari server WA nyimpen siapa yang TERAKHIR ganti nama & deskripsi
 * (plus waktunya) dan siapa yang bikin grup — ini bisa diambil walau kejadiannya
 * sebelum bot nyatet. Dimasukin ke histori kalau belum ada yang sama.
 */
function historiDariMeta(gid, meta) {
    if (!meta) return;
    const list = historiData[gid] ||= [];
    const ada = (tipe, t) => list.some(e => e.tipe === tipe && Math.abs(e.t - t) <= 60);
    const tambah = [];
    if (meta.creation && !list.some(e => e.tipe === ST.GROUP_CREATE))
        tambah.push({ id: `meta-buat-${meta.creation}`, t: meta.creation, tipe: ST.GROUP_CREATE, aktor: meta.owner || '', aktorAlt: meta.ownerPn || '', p: [] });
    if (meta.subjectTime && meta.subjectOwner && !ada(ST.GROUP_CHANGE_SUBJECT, meta.subjectTime) && !(meta.subjectTime === meta.creation))
        tambah.push({ id: `meta-nama-${meta.subjectTime}`, t: meta.subjectTime, tipe: ST.GROUP_CHANGE_SUBJECT, aktor: meta.subjectOwner, aktorAlt: meta.subjectOwnerPn || '', p: [meta.subject || ''] });
    if (meta.descTime && meta.descOwner && !ada(ST.GROUP_CHANGE_DESCRIPTION, meta.descTime))
        tambah.push({ id: `meta-desk-${meta.descId || meta.descTime}`, t: meta.descTime, tipe: ST.GROUP_CHANGE_DESCRIPTION, aktor: meta.descOwner, aktorAlt: meta.descOwnerPn || '', p: meta.desc ? [meta.desc] : [] });
    if (!tambah.length) return;
    list.push(...tambah);
    list.sort((a, b) => a.t - b.t);
    if (list.length > HISTORI_MAX) list.splice(0, list.length - HISTORI_MAX);
    tulisData(HISTORI_FILE, historiData);
}

// ── .histori ambil: minta HP utama nomor bot ngirim chat lama grup ──
// Pakai sinkron riwayat sesuai permintaan (sock.fetchMessageHistory, sama kayak
// WA Web pas di-scroll ke atas). Jawabannya datang lewat 'messaging-history.set'
// (syncType ON_DEMAND) dan pesan sistem perubahan grup di dalamnya ikut dicatat.
const ON_DEMAND = proto.HistorySync.HistorySyncType.ON_DEMAND;
const _tungguRiwayat = new Map();   // grupJid → resolve({ pesan, baru })

/** Dipanggil dari listener messaging-history.set. */
function historiDariRiwayat({ messages, syncType }) {
    const perGrup = new Map();
    for (const m of messages || []) {
        const baru = historiCatat(m, true);
        const gid = m?.key?.remoteJid;
        if (!gid?.endsWith('@g.us')) continue;
        const r = perGrup.get(gid) || { pesan: 0, baru: 0 };
        r.pesan++; if (baru) r.baru++;
        perGrup.set(gid, r);
    }
    if (syncType !== ON_DEMAND) return;
    // Permintaan cuma jalan satu-satu (.histori ambil dikunci), jadi jawaban ON_DEMAND
    // ini punya grup yang lagi ditunggu — walau isinya kosong (riwayatnya udah mentok).
    for (const [gid, done] of _tungguRiwayat) {
        _tungguRiwayat.delete(gid);
        done(perGrup.get(gid) || { pesan: 0, baru: 0 });
    }
}

/** Minta riwayat lama grup, maks `putaran` x 50 pesan. */
async function ambilHistoriLama(sock, gid, putaran) {
    const hasil = { pesan: 0, baru: 0, putaran: 0, timeout: false };
    for (let i = 0; i < putaran; i++) {
        const j = historiJangkar.get(gid);
        if (!j) break;
        const tunggu = new Promise((res) => {
            _tungguRiwayat.set(gid, res);
            setTimeout(() => { if (_tungguRiwayat.get(gid) === res) { _tungguRiwayat.delete(gid); res(null); } }, 45000);
        });
        await sock.fetchMessageHistory(50, { remoteJid: gid, id: j.id, fromMe: j.fromMe }, j.t * 1000);
        const r = await tunggu;
        if (!r) { hasil.timeout = true; break; }
        hasil.putaran++; hasil.pesan += r.pesan; hasil.baru += r.baru;
        if (!r.pesan || historiJangkar.get(gid)?.id === j.id) break;   // gak ada pesan yang lebih lama lagi
    }
    return hasil;
}

const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const fmtWaktu = (t) => {
    const d = new Date(t * 1000);
    return `${String(d.getDate()).padStart(2, '0')} ${BULAN[d.getMonth()]} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const potong = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

// Peserta di parameter add/remove/promote/... : JSON {id, phoneNumber, lid} (Baileys 7),
// versi lama cuma string JID.
const pesertaHistori = (p) => p.map(x => { try { const o = JSON.parse(x); return o?.id || x; } catch { return x; } }).filter(Boolean);

/** Satu perubahan → { teks, mentions }. Pelaku & orang yang kena di-tag. */
function teksHistori(e) {
    const mentions = [];
    const tag = (j) => { if (!j) return 'seseorang'; mentions.push(j); return '@' + jidUser(j); };
    const siapa = tag(e.aktor);
    const p0 = e.p[0] || '';
    const orang = () => pesertaHistori(e.p).map(tag).join(', ') || 'seseorang';
    let apa;
    switch (e.tipe) {
        case ST.GROUP_CREATE:            apa = p0 ? `bikin grup *"${potong(p0, 60)}"*` : 'bikin grup ini'; break;
        case ST.GROUP_CHANGE_SUBJECT:    apa = `ganti nama grup jadi *"${potong(p0, 80)}"*`; break;
        case ST.GROUP_CHANGE_ICON:       apa = p0 ? 'ganti foto profil grup' : 'hapus foto profil grup'; break;
        case ST.GROUP_CHANGE_DESCRIPTION: apa = p0 ? `ganti deskripsi grup: _"${potong(p0.replace(/\s+/g, ' '), 120)}"_` : 'hapus deskripsi grup'; break;
        case ST.GROUP_CHANGE_ANNOUNCE:   apa = p0 === 'on' ? 'ngatur: cuma admin yang bisa kirim pesan' : 'ngatur: semua member bisa kirim pesan'; break;
        case ST.GROUP_CHANGE_RESTRICT:   apa = p0 === 'on' ? 'ngatur: cuma admin yang bisa edit info grup' : 'ngatur: semua member bisa edit info grup'; break;
        case ST.GROUP_CHANGE_INVITE_LINK: apa = 'reset link undangan grup'; break;
        case ST.GROUP_MEMBER_ADD_MODE:   apa = p0 === 'all_member_add' ? 'ngatur: semua member bisa nambahin orang' : 'ngatur: cuma admin yang bisa nambahin orang'; break;
        case ST.GROUP_MEMBERSHIP_JOIN_APPROVAL_MODE: apa = p0 === 'on' ? 'nyalain persetujuan admin buat gabung' : 'matiin persetujuan admin buat gabung'; break;
        case 'ephemeral': {
            const s = +p0;
            apa = s ? `nyalain pesan sementara (${s >= 86400 ? Math.round(s / 86400) + ' hari' : Math.round(s / 3600) + ' jam'})` : 'matiin pesan sementara';
            break;
        }
        case ST.GROUP_PARTICIPANT_ADD: {
            const t = pesertaHistori(e.p);
            apa = t.length === 1 && e.aktor && normNum(t[0]) === normNum(e.aktor) ? 'gabung ke grup' : `nambahin ${orang()}`;
            break;
        }
        case ST.GROUP_PARTICIPANT_REMOVE:  apa = `ngeluarin ${orang()}`; break;
        case ST.GROUP_PARTICIPANT_LEAVE:   apa = 'keluar dari grup'; break;
        case ST.GROUP_PARTICIPANT_PROMOTE: apa = `jadiin ${orang()} admin`; break;
        case ST.GROUP_PARTICIPANT_DEMOTE:  apa = `nyabut admin ${orang()}`; break;
        case ST.GROUP_PARTICIPANT_CHANGE_NUMBER: apa = 'ganti nomor WA'; break;
        default: apa = 'ngubah sesuatu di grup';
    }
    return { teks: `${siapa} ${apa}`, mentions };
}

/** "5 menit", "2 jam" — selisih waktu buat mode reply. */
function selisihWaktu(det) {
    det = Math.abs(det);
    if (det < 60) return `${det} detik`;
    if (det < 3600) return `${Math.round(det / 60)} menit`;
    if (det < 86400) return `${Math.round(det / 3600)} jam`;
    return `${Math.round(det / 86400)} hari`;
}

// ============================================================
//  GIPHY (.pinvid, .stickerly) — butuh API key sendiri (gratis)
// ============================================================
const GIPHY_KEY_MSG =
    '🔑 Fitur ini butuh GIPHY_KEY di .env, dan sekarang belum diisi.\n\n' +
    'Cara dapetinnya (gratis):\n' +
    '1. Daftar di developers.giphy.com\n' +
    '2. Bikin app tipe API, salin API key-nya\n' +
    '3. Isi GIPHY_KEY=... di .env, terus restart bot';

async function giphySearch(kind, q) {   // kind: 'gifs' | 'stickers'
    const r = await axios.get(`https://api.giphy.com/v1/${kind}/search`, {
        params: { api_key: CFG.GIPHY_KEY, q, limit: 10, rating: 'g' },
        timeout: 15000,
    });
    return r.data?.data || [];
}

function giphyErr(e) {
    const st = e.response?.status;
    if (st === 401 || st === 403) return 'GIPHY_KEY ditolak Giphy (salah / di-banned). Cek lagi key-nya.';
    if (st === 429) return 'Limit Giphy habis, coba lagi nanti.';
    return ffErr(e);
}

// ============================================================
//  QWEN-IMAGE (.gen) — Alibaba Model Studio, region Singapore
// ============================================================
// API resmi: satu endpoint sinkron buat bikin gambar (cuma teks) dan edit
// foto (foto + teks), model yang sama. Filter konten Alibaba tetap jalan;
// kalau ditolak, user dikasih tau terus terang (gak dicoba ngakalin).
// Dokumen: alibabacloud.com/help/en/model-studio/qwen-image-api
//          alibabacloud.com/help/en/model-studio/qwen-image-edit-api
const DASHSCOPE_KEY_MSG =
    '🔑 Fitur ini butuh DASHSCOPE_KEY di .env, dan sekarang belum diisi.\n\n' +
    'Cara dapetinnya:\n' +
    '1. Daftar Alibaba Cloud, buka Model Studio region *Singapore*\n' +
    '2. Bikin API key (key region Beijing gak bisa dipakai)\n' +
    '3. Isi DASHSCOPE_KEY=... di .env, terus restart bot';

// Rasio yang bisa ditulis di depan prompt. Total piksel harus 512²–2048².
const GEN_SIZE = {
    '1:1': '1536*1536', '16:9': '2048*1152', '9:16': '1152*2048',
    '4:3': '1728*1296', '3:4': '1296*1728',
};

// Model Qwen-Image cuma ngerti Inggris & Mandarin, jadi prompt (sering bahasa
// gaul) diterjemahin + diperjelas dulu. Artinya dijaga persis, gak ditambah.
const GEN_PROMPT_SYSTEM = [
    'You rewrite a user\'s image request (often casual Indonesian) into one clear English prompt for an image model.',
    'Keep the user\'s meaning exactly. Do not add subjects, objects, or details the user did not ask for, and do not drop any.',
    'Resolve slang and ambiguity into plain descriptive English (subject, action, setting, style).',
    'If the user is editing a photo, write it as an edit instruction about "the photo", and say to keep everything else unchanged (faces, pose, background) unless the user asked to change it.',
    'Output only the prompt text, no quotes or explanations, at most 120 words.',
].join('\n');

async function rapihinPromptGen(prompt, isEdit) {
    if (!CFG.GROQ_KEY) return prompt;
    try {
        const out = stripThink(await groqChat([
            { role: 'system', content: GEN_PROMPT_SYSTEM },
            { role: 'user', content: `${isEdit ? 'Edit request for the attached photo' : 'Generate a new image'}: ${prompt}` },
        ])).replace(/^["'`]+|["'`]+$/g, '').trim();
        return out || prompt;
    } catch (e) {
        console.warn('[gen] gagal rapihin prompt, pakai prompt asli:', e?.message);
        return prompt;
    }
}

/**
 * Bikin gambar (imgPath kosong) atau edit foto (imgPath = jpg). Return Buffer PNG.
 * Error API dilempar dengan e.dashCode biar bisa dijelasin ke user.
 */
async function qwenImage(prompt, { imgPath = null, size = null } = {}) {
    const content = [];
    if (imgPath) content.push({ image: `data:image/jpeg;base64,${fs.readFileSync(imgPath).toString('base64')}` });
    content.push({ text: prompt });
    const parameters = { n: 1, prompt_extend: true, watermark: false };
    if (size) parameters.size = size;   // edit tanpa size = ikut rasio foto aslinya
    let r;
    try {
        r = await axios.post(
            `${CFG.DASHSCOPE_BASE_URL}/api/v1/services/aigc/multimodal-generation/generation`,
            { model: CFG.DASHSCOPE_IMAGE_MODEL, input: { messages: [{ role: 'user', content }] }, parameters },
            { headers: { Authorization: `Bearer ${CFG.DASHSCOPE_KEY}`, 'Content-Type': 'application/json' },
              timeout: 180000, maxBodyLength: 30 * 1024 * 1024 }
        );
    } catch (e) {
        const d = e.response?.data;
        if (d?.code) { e.dashCode = d.code; e.dashMsg = d.message || ''; }
        throw e;
    }
    if (r.data?.code) {   // jaga-jaga: error dikirim dengan HTTP 200
        throw Object.assign(new Error(r.data.message || r.data.code), { dashCode: r.data.code, dashMsg: r.data.message || '' });
    }
    const url = (r.data?.output?.choices?.[0]?.message?.content || []).find(c => c.image)?.image;
    if (!url) throw new Error('respon Qwen-Image gak ada gambarnya');
    // Link hasil cuma berlaku 24 jam → langsung download.
    const img = await axios.get(url, { responseType: 'arraybuffer', timeout: 120000 });
    return Buffer.from(img.data);
}

/** Error .gen → kalimat buat user. moderasi = true kalau ditolak filter konten. */
function genErr(e) {
    const code = e?.dashCode || '';
    const st = e?.response?.status;
    if (code === 'DataInspectionFailed')
        return { moderasi: true, teks: '🙅 Ditolak filter Alibaba: prompt atau fotonya dianggap gak pantas.' };
    if (code === 'IPInfringementSuspect')
        return { moderasi: true, teks: '🙅 Ditolak Alibaba: dianggap ngelanggar hak cipta (karakter atau merek terkenal).' };
    if (code === 'InvalidParameter.DataInspection')
        return { teks: '❌ Alibaba gagal ngecek fotonya (kelamaan). Coba lagi sebentar.' };
    if (code === 'InvalidApiKey' || st === 401)
        return { teks: '🔑 DASHSCOPE_KEY ditolak. Pastikan key-nya dari region *Singapore* dan gak salah ketik, terus restart bot.' };
    if (/^InvalidImage|InvalidImageFormat|InvalidImageResolution/.test(code))
        return { teks: '❌ Fotonya gak diterima (kekecilan, kepanjangan, atau formatnya aneh). Coba crop dulu pakai `.imgcrop 1:1`.' };
    if (code === 'ModelNotFound' || st === 404)
        return { teks: `❌ Model \`${CFG.DASHSCOPE_IMAGE_MODEL}\` gak ada di akun/region ini. Cek nama model di console Model Studio, isi DASHSCOPE_IMAGE_MODEL di .env.` };
    if (/quota/i.test(code))
        return { teks: '⌛ Kuota atau saldo Model Studio habis.' };
    if (/^Throttling/i.test(code) || st === 429)
        return { teks: '⏳ Server Qwen lagi kebanyakan permintaan, coba lagi sebentar.' };
    if (code) return { teks: `❌ Gagal bikin gambar: ${code}${e.dashMsg ? ` (${e.dashMsg.slice(0, 150)})` : ''}.` };
    return { teks: gagal(e, 'bikin gambar') };
}

// Jatah .gen per user per hari (in-memory, reset kalau bot restart).
const _genJatah = new Map();
function genTerpakai(userId) {
    const hari = new Date().toDateString();
    for (const k of _genJatah.keys()) if (!k.startsWith(hari + '|')) _genJatah.delete(k);
    return { key: `${hari}|${userId}`, n: _genJatah.get(`${hari}|${userId}`) || 0 };
}

async function screenshotWeb(rawUrl) {
    const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : 'https://' + rawUrl;

    const methods = [
        // Method 1: screenshotapi.net — dengan API key, paling reliable, support JS
        async () => {
            if (!CFG.SS_API_KEY) throw new Error('SS_API_KEY kosong');
            const r = await axios.get(
                `https://shot.screenshotapi.net/screenshot?token=${CFG.SS_API_KEY}&url=${encodeURIComponent(url)}&width=1280&height=900&output=image&file_type=jpg&wait_for_event=load`,
                {
                    responseType: 'arraybuffer',
                    timeout: 60000,
                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                    maxRedirects: 5,
                }
            );
            if (!r.data || r.data.length < 5000) throw new Error('Screenshot terlalu kecil');
            return r.data;
        },
        // Method 2: thum.io — cepat buat site statis, no key.
        // URL target ditempel APA ADANYA di path (cuma spasi/unicode yang di-encode):
        // versi encodeURIComponent dulu selalu ditolak thum.io dengan HTTP 400.
        async () => {
            const r = await axios.get(
                `https://image.thum.io/get/width/1280/crop/900/noanimate/allowJPG/${encodeURI(url)}`,
                {
                    responseType: 'arraybuffer',
                    timeout: 45000,
                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                    maxRedirects: 5,
                }
            );
            if (!r.data || r.data.length < 5000) throw new Error('Screenshot terlalu kecil');
            return r.data;
        },
        // (screenshotmachine.com dihapus: tanpa API key dia balikin gambar
        //  "Missing key" berstatus 200, yang dulu malah dikirim ke user.)
        // Method 4: WordPress mshots — last resort
        async () => {
            const r = await axios.get(
                `https://s0.wordpress.com/mshots/v1/${encodeURIComponent(url)}?w=1280&h=900`,
                {
                    responseType: 'arraybuffer',
                    timeout: 60000,
                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                    maxRedirects: 5,
                }
            );
            if (!r.data || r.data.length < 10000) throw new Error('WordPress mshots balik placeholder');
            return r.data;
        },
    ];

    for (const [i, method] of methods.entries()) {
        try {
            const buf = await method();
            const p   = tmp('jpg');
            fs.writeFileSync(p, buf);
            return p;
        } catch (e) {
            console.error(`[SS] Method ${i + 1} gagal:`, e.message);
        }
    }
    throw new Error('Semua metode screenshot gagal. Website mungkin tidak tersedia atau block bot.');
}

// ============================================================
//  UPLOAD CENTER — gofile.io + catbox.moe + 0x0.st
// ============================================================

// Timeout upload dihitung dari ukuran file, bukan konstanta.
// Alasan: axios `timeout` itu batas sampai RESPONSE datang, dan response baru
// datang setelah seluruh body ke-upload. Konstanta 120 detik bikin file gede
// (video full-quality bisa ratusan MB) selalu abort di tengah jalan.
// Asumsi throughput worst-case 100 KB/s, minimal 2 menit, maksimal 45 menit.
function uploadTimeoutFor(size) {
    const est = Math.ceil((Number(size) || 0) / (100 * 1024)) * 1000;
    return Math.min(45 * 60 * 1000, Math.max(120000, est));
}

/**
 * Inti upload multi-host.
 * @param {{ body: () => (Buffer|import('stream').Readable), size: number }} src
 *        body() dipanggil ulang tiap method — stream cuma bisa dibaca sekali,
 *        jadi tiap fallback butuh stream baru.
 */
async function uploadSourceToCloud(src, fileName, mimeType = 'application/octet-stream') {
    const UPLOAD_TIMEOUT = uploadTimeoutFor(src.size);
    const MAX_BODY       = Infinity;
    const errors         = [];
    let   body           = null;

    // Content-Length harus dihitung manual: FormData itu Readable stream, dan
    // axios gak ngisi Content-Length buat stream (jadi chunked transfer) —
    // beberapa host nolak upload chunked. getLengthSync() cuma bisa jalan kalau
    // semua part punya panjang diketahui, makanya knownLength selalu diisi.
    const formHeaders = (form) => {
        const h = { ...form.getHeaders() };
        try { h['Content-Length'] = form.getLengthSync(); } catch {}
        return h;
    };
    const dropBody = () => { try { body?.destroy?.(); } catch {} body = null; };

    // Method 1: gofile.io — permanen, gratis, tanpa batas ukuran
    // (API v2 — endpoint getServer sudah deprecated, sekarang pakai upload langsung)
    try {
        body = src.body();
        const form = new FormData();
        form.append('file', body, { filename: fileName, contentType: mimeType, knownLength: src.size });

        const upRes = await axios.post('https://upload.gofile.io/uploadfile', form, {
            headers: formHeaders(form),
            timeout: UPLOAD_TIMEOUT,
            maxContentLength: MAX_BODY,
            maxBodyLength:    MAX_BODY,
        });

        const d = upRes.data;
        if (d?.status !== 'ok' || !d?.data) throw new Error(d?.status || 'Response tidak valid');
        return {
            link:     d.data.downloadPage || `https://gofile.io/d/${d.data.code}`,
            host:     'GoFile.io',
            fileName: d.data.fileName || fileName,
            size:     src.size,
        };
    } catch (e) {
        dropBody();
        const msg = `GoFile: ${e.response?.status ? `HTTP ${e.response.status}` : e.message}`;
        errors.push(msg);
        console.error('[UPLOAD]', msg);
    }

    // Method 2: catbox.moe — permanen, 200MB max
    try {
        body = src.body();
        const form = new FormData();
        form.append('reqtype', 'fileupload');
        form.append('userhash', '');
        form.append('fileToUpload', body, { filename: fileName, contentType: mimeType, knownLength: src.size });

        const r = await axios.post('https://catbox.moe/user/api.php', form, {
            headers: formHeaders(form),
            timeout: UPLOAD_TIMEOUT,
            maxContentLength: MAX_BODY,
            maxBodyLength:    MAX_BODY,
        });

        const link = (typeof r.data === 'string' ? r.data : r.data?.url || '').trim();
        if (!link.startsWith('https://')) throw new Error(`Response tidak valid: ${String(r.data).slice(0, 80)}`);
        return { link, host: 'Catbox.moe', fileName, size: src.size };
    } catch (e) {
        dropBody();
        const msg = `Catbox: ${e.response?.status ? `HTTP ${e.response.status}` : e.message}`;
        errors.push(msg);
        console.error('[UPLOAD]', msg);
    }

    // Method 3: 0x0.st
    try {
        body = src.body();
        const form = new FormData();
        form.append('file', body, { filename: fileName, contentType: mimeType, knownLength: src.size });

        const r = await axios.post('https://0x0.st', form, {
            headers: formHeaders(form),
            timeout: UPLOAD_TIMEOUT,
            maxContentLength: MAX_BODY,
            maxBodyLength:    MAX_BODY,
        });

        const link = (typeof r.data === 'string' ? r.data : '').trim();
        if (!link.startsWith('https://')) throw new Error(`Response tidak valid: ${String(r.data).slice(0, 80)}`);
        return { link, host: '0x0.st', fileName, size: src.size };
    } catch (e) {
        dropBody();
        const msg = `0x0.st: ${e.response?.status ? `HTTP ${e.response.status}` : e.message}`;
        errors.push(msg);
        console.error('[UPLOAD]', msg);
    }

    // Method 4: transfer.sh — link expire 14 hari, max 10GB
    try {
        const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        body = src.body();
        const r = await axios.put(`https://transfer.sh/${encodeURIComponent(safeName)}`, body, {
            headers: {
                'Content-Type':   mimeType,
                'Content-Length': String(src.size), // wajib manual buat body stream
                'Max-Days': '14',
            },
            timeout: UPLOAD_TIMEOUT,
            maxContentLength: MAX_BODY,
            maxBodyLength:    MAX_BODY,
        });

        const link = (typeof r.data === 'string' ? r.data : '').trim();
        if (!link.startsWith('https://')) throw new Error(`Response tidak valid: ${String(r.data).slice(0, 80)}`);
        return { link, host: 'Transfer.sh (14 hari)', fileName, size: src.size };
    } catch (e) {
        dropBody();
        const msg = `Transfer.sh: ${e.response?.status ? `HTTP ${e.response.status}` : e.message}`;
        errors.push(msg);
        console.error('[UPLOAD]', msg);
    }

    // Method 5: filebin.net — mudah, tanpa registrasi
    try {
        const bin  = `botwa-${Date.now()}`;
        const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
        body = src.body();
        const r    = await axios.post(`https://filebin.net/${bin}/${encodeURIComponent(safe)}`, body, {
            headers: {
                'Content-Type':   mimeType,
                'Content-Length': String(src.size), // wajib manual buat body stream
            },
            timeout: UPLOAD_TIMEOUT,
            maxContentLength: MAX_BODY,
            maxBodyLength:    MAX_BODY,
        });

        if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
        const link = `https://filebin.net/${bin}/${encodeURIComponent(safe)}`;
        return { link, host: 'Filebin.net', fileName, size: src.size };
    } catch (e) {
        dropBody();
        const msg = `Filebin: ${e.response?.status ? `HTTP ${e.response.status}` : e.message}`;
        errors.push(msg);
        console.error('[UPLOAD]', msg);
    }

    throw new Error(`Semua layanan upload gagal:\n${errors.join('\n')}`);
}

// Upload dari Buffer (perilaku lama — dipakai .upload, .toimg, dll).
async function uploadToCloud(buffer, fileName, mimeType = 'application/octet-stream') {
    return uploadSourceToCloud({ body: () => buffer, size: buffer.length }, fileName, mimeType);
}

// Upload langsung dari file di disk TANPA baca semuanya ke RAM.
// Penting di Termux: video full-quality (apalagi 2K/4K) gampang ratusan MB,
// dan readFileSync + copy ke FormData = 2x ukuran file di memori → OOM.
async function uploadFileToCloud(filePath, fileName, mimeType = 'application/octet-stream') {
    if (!filePath || !fs.existsSync(filePath)) throw new Error('File yang mau diupload gak ketemu');
    const size = fs.statSync(filePath).size;
    if (!size) throw new Error('File kosong, gak ada yang bisa diupload');
    return uploadSourceToCloud({ body: () => fs.createReadStream(filePath), size }, fileName, mimeType);
}


// ============================================================
//  FFPROBE
// ============================================================

async function probeVideo(p) {
    const o = await cmd(`ffprobe -v quiet -print_format json -show_streams -show_format "${p}"`);
    return JSON.parse(o);
}
function parseFPS(s) {
    if (!s) return null;
    const [n, d] = s.split('/').map(Number);
    return (!d || d === 0) ? null : (n / d).toFixed(2);
}

// ============================================================
//  STICKER HELPERS
// ============================================================
//
//  Video/GIF -> sticker ANIMASI. Sebelumnya cuma pakai "-loop 0" tanpa
//  codec/filter yang bener, jadi banyak kasus hasilnya cuma sticker diam
//  (frame pertama doang). Sekarang eksplisit pakai libwebp + alpha channel
//  (biar background non-kotak transparan, bukan item/distorsi) + audio
//  dibuang + durasi dibatasi, dan kalau hasilnya masih kegedean buat WA,
//  otomatis dicoba ulang dengan kualitas lebih rendah (mirip pola
//  multi-attempt yang sudah dipakai di !wa & uploadToCloud).
const STICKER_MAX_BYTES = 950 * 1024; // WhatsApp nolak/nge-lag sticker animasi yang kegedean

// Inti konversi: file video di disk -> webp animasi. Return { path, seconds }
// dengan seconds = durasi animasi yang beneran kepakai.
const STICKER_VIDEO_ATTEMPTS = [
    { t: 8, fps: 15, size: 512 },
    { t: 7, fps: 12, size: 460 },
    { t: 6, fps: 10, size: 400 },
    { t: 5, fps: 8,  size: 320 },
];
// Filter ffmpeg video -> frame sticker. square=false: video utuh, sisa ruang
// transparan. square=true: dipotong tengah biar penuh kotak (.svkotak).
// fps start_time=0: frame pertama diulang dari detik 0 kalau stream video-nya
// mulai sedikit telat — biar sejajar dengan audio (lihat extractStickerAudio).
function stickerVideoFilter(fps, size, square, alignStart = false) {
    return `fps=${fps}${alignStart ? ':start_time=0' : ''},` + (square
        ? `scale=${size}:${size}:force_original_aspect_ratio=increase,crop=${size}:${size},setsar=1`
        : `scale=${size}:${size}:force_original_aspect_ratio=decrease,` +
          `format=rgba,pad=${size}:${size}:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1`);
}

async function stickerFromVideoFile(inp, attempts = STICKER_VIDEO_ATTEMPTS) {

    let srcDur = 0;
    try { srcDur = await getAudioDuration(inp); } catch {}   // ffprobe format=duration, aman buat video juga

    let lastErr;
    for (const a of attempts) {
        const out = tmp('webp');
        try {
            await cmd(
                // Tanpa -vsync: opsi lama itu udah deprecated & ditolak ffmpeg baru di Termux
                // ("Error splitting the argument list: Option not found"). Frame rate
                // sudah diatur filter fps di bawah, jadi -vsync gak dibutuhkan.
                `ffmpeg -i "${inp}" -t ${a.t} -an -vcodec libwebp ` +
                `-filter:v "${stickerVideoFilter(a.fps, a.size, false)}" ` +
                `-loop 0 -preset default -compression_level 6 -q:v 60 "${out}" -y`
            );
            if (fs.statSync(out).size <= STICKER_MAX_BYTES) {
                return { path: out, seconds: srcDur > 0 ? Math.min(a.t, srcDur) : a.t };
            }
            clean(out);
            lastErr = new Error('Hasil masih kegedean, coba kualitas lebih rendah');
        } catch (e) { clean(out); lastErr = new Error(ffErr(e)); }
    }
    throw new Error(lastErr?.message || 'Gagal bikin sticker animasi (video kemungkinan terlalu kompleks/panjang)');
}

// Total durasi animasi webp (jumlah durasi tiap frame ANMF), dalam ms.
function webpAnimDurationMs(buf) {
    return webpDurasiFrame(buf).reduce((a, b) => a + b, 0);
}

// Sticker bersuara: animasi SEPANJANG suaranya (maks 30 dtk), biar gambar & suara
// sinkron — bukan animasi pendek yang nge-loop. Supaya tetap muat di batas ukuran
// sticker, kualitas diturunin bertahap (fps -> resolusi -> q). Tangga dimulai dari
// format sticker bersuara asli WA (512px, 10 fps). Ukuran percobaan sebelumnya
// dipakai buat nebak & lompatin anak tangga yang pasti masih kegedean (encode
// di HP lambat). Kalau tangga terbawah pun kegedean, durasinya dipendekin.
// Return { path, seconds (durasi animasi persis), shortened, cfg }.
// Paling atas = paling halus. Ukuran file naik lurus sama fps (diukur: 30fps
// ≈ 3x, 60fps ≈ 6x dari 10fps), jadi fps tinggi cuma muat buat video pendek —
// tangga yang perkiraannya kegedean otomatis dilewati. fps di atas fps asli
// video juga dilewati (cuma frame dobel, file bengkak tanpa lebih halus).
const SOUND_STICKER_LADDER = [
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
async function soundStickerFromVideo(inp, targetSec, { square = false } = {}) {
    let srcDur = 0;
    try { srcDur = await getAudioDuration(inp); } catch {}
    const wanted = Math.max(1, srcDur > 0 ? Math.min(targetSec, srcDur) : targetSec);
    let t = wanted;
    const encode = (a, sec, out) => cmd(
        `ffmpeg -y -i "${inp}" -t ${sec.toFixed(2)} -an -vcodec libwebp ` +
        `-filter:v "${stickerVideoFilter(a.fps, a.size, square, true)}" ` +
        `-loop 0 -preset default -compression_level 6 -q:v ${a.q} "${out}"`
    );
    let last = null; // { a, t, bytes } — ukuran hasil encode terakhir (patokan tebakan)
    // Tebakan ukuran: sebanding fps, luas frame, durasi; tiap turun 1 poin q
    // ukuran ~x0.94 (diukur: q60->q50 ≈ setengahnya).
    const predict = (a) => last ? last.bytes * (a.fps / last.a.fps) * (a.size / last.a.size) ** 2 * (t / last.t) * 0.94 ** (last.a.q - a.q) : 0;
    // Video panjang: encode sampel 3 detik dulu buat nebak, daripada langsung
    // encode penuh di kualitas tertinggi yang ujungnya kegedean (lambat di HP).
    // fps asli video (r_frame_rate, mis. "30/1" / "30000/1001").
    let srcFps = 0;
    try {
        const r = (await cmd(`ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate -of csv=p=0 "${inp}"`)).trim();
        const [nu, de] = r.split('/').map(Number);
        srcFps = de > 0 ? nu / de : nu || 0;
    } catch {}
    const ladder = SOUND_STICKER_LADDER.filter((a, i) => i === SOUND_STICKER_LADDER.length - 1 || !(srcFps > 0) || a.fps <= srcFps + 1);
    // Sampel pakai 10fps (murah di HP) lalu ditebak ke fps lain; selalu jalan
    // biar tangga fps tinggi yang gak bakal muat gak di-encode sia-sia.
    {
        const base = ladder.find(a => a.fps === 10) || ladder[0], probe = tmp('webp');
        const ps = Math.min(3, t);
        try {
            await encode(base, ps, probe);
            last = { a: base, t: ps, bytes: fs.statSync(probe).size };
            console.log(`[SV] sumber ${srcFps ? srcFps.toFixed(0) + 'fps' : 'fps ?'}, sampel ${ps.toFixed(1)}s → ${Math.round(last.bytes / 1024)}KB, perkiraan ${t.toFixed(0)}s@10fps: ${Math.round(predict(base) / 1024)}KB`);
        } catch {} finally { clean(probe); }
    }
    let lastErr = null;
    for (let round = 0; round < 4; round++) {
        for (const a of ladder) {
            if (last && predict(a) > STICKER_MAX_BYTES * 1.1) continue;
            const out = tmp('webp');
            try {
                await encode(a, t, out);
                const buf = fs.readFileSync(out);
                console.log(`[SV] encode ${t.toFixed(1)}s ${a.fps}fps ${a.size}px q${a.q} → ${Math.round(buf.length / 1024)}KB`);
                if (buf.length <= STICKER_MAX_BYTES) {
                    const ms = webpAnimDurationMs(buf);
                    return { path: out, seconds: ms > 0 ? ms / 1000 : t, shortened: t < wanted - 0.05, cfg: a };
                }
                last = { a, t, bytes: buf.length };
            } catch (e) { lastErr = new Error(ffErr(e)); }
            clean(out);
        }
        if (!last) break; // gak ada satupun yang berhasil di-encode → error ffmpeg
        // Tangga terbawah pun kegedean → pendekin durasi sesuai perkiraan ukurannya.
        const smallest = SOUND_STICKER_LADDER[SOUND_STICKER_LADDER.length - 1];
        const est = predict(smallest);
        const nt = Math.floor(t * (STICKER_MAX_BYTES / est) * 0.9 * 10) / 10;
        if (!(nt >= 1) || nt >= t) break;
        t = nt;
    }
    throw new Error(lastErr?.message || 'Video terlalu berat buat dijadiin sticker (coba durasi lebih pendek, mis. .sv 5)');
}

async function videoToAnimatedSticker(buf) {
    const inp = tmp('mp4');
    fs.writeFileSync(inp, buf);
    try {
        return (await stickerFromVideoFile(inp)).path;
    } finally {
        clean(inp);
    }
}

// Cek apakah file punya stream audio (ffprobe). Dipakai .mp3.
async function hasAudioStream(file) {
    try {
        const o = await cmd(`ffprobe -v error -select_streams a -show_entries stream=index -of csv=p=0 "${file}"`);
        return o.trim().length > 0;
    } catch { return false; }
}

// Tempel chunk EXIF metadata sticker WhatsApp ke webp (format persis sama dengan
// sticker bersuara asli: TIFF big-endian, 1 tag 0x5741 "WA" berisi JSON).
// Butuh webp extended (VP8X) — output animasi ffmpeg selalu VP8X.
function webpAddExif(buf, meta) {
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP' || buf.toString('ascii', 12, 16) !== 'VP8X') {
        throw new Error('webp bukan format VP8X, EXIF gak bisa ditempel');
    }
    const json = Buffer.from(JSON.stringify(meta), 'utf8');
    const head = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x57, 0x41, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0x1a, 0, 0, 0, 0]);
    head.writeUInt32BE(json.length, 14);
    const exif = Buffer.concat([head, json]);
    // Buang chunk EXIF lama kalau ada, lalu tempel yang baru di akhir.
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

// Promise dengan batas waktu: kalau lewat, reject dengan pesan yang nyebut
// langkahnya — biar .sv gak pernah diam tanpa kabar.
function withTimeout(promise, ms, label) {
    let t;
    return Promise.race([
        promise,
        new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${label} macet (lebih dari ${Math.round(ms / 1000)} detik)`)), ms); }),
    ]).finally(() => clearTimeout(t));
}

// Tunggu ack server WA buat pesan `id`. relayMessage() balik duluan tanpa
// nunggu ack, jadi kalau server nolak pesannya, tanpa ini kita gak tahu sama
// sekali. Resolve: { ok:true } | { ok:false, error } | { ok:null } (gak ada ack).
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

// Ambil audio dari video buat sticker bersuara: OGG/Opus mono 48 kHz, dipotong
// sepanjang `seconds` (= panjang animasi sticker). Opus dipakai karena itu codec
// audio bawaan WhatsApp (voice note); ffmpeg Termux sudah ada libopus.
const SOUND_STICKER_MAX_MS = 30000; // batas WA (abprop sound_sticker_max_sound_duration_ms)
async function extractStickerAudio(inp, seconds) {
    const sec = Math.min(Math.max(0.5, Number(seconds) || 8), SOUND_STICKER_MAX_MS / 1000);
    const out = tmp('ogg');
    try {
        // aresample async+first_pts=0: kalau stream audio mulai lebih telat dari
        // video (umum di MP4 hasil edit/TikTok), awalnya diisi hening, bukan
        // dimajuin — jadi tetap sejajar dengan animasi (fps start_time=0).
        // -t = durasi animasi persis (dari webp), biar panjangnya sama.
        await cmd(`ffmpeg -y -i "${inp}" -map 0:a:0 -vn -af "aresample=async=1:first_pts=0" -t ${sec.toFixed(3)} -ac 1 -ar 48000 -c:a libopus -b:a 64k -vbr on "${out}"`);
    } catch (e) { clean(out); throw new Error(`Gagal ambil audio (butuh ffmpeg dengan libopus): ${ffErr(e)}`); }
    if (!fs.existsSync(out) || fs.statSync(out).size < 200) { clean(out); throw new Error('Gagal ambil audio dari video'); }
    return out;
}

// ImageMagick di beberapa sistem cuma punya binary "convert" (IM6), bukan
// "magick" (IM7). Coba dua-duanya biar fitur sticker<->gambar/video tetap
// jalan di lebih banyak environment.
async function magickRun(args) {
    try { return await cmd(`magick ${args}`); }
    catch (e1) {
        try { return await cmd(`convert ${args}`); }
        catch (e2) { throw new Error(`ImageMagick gagal (sudah dicoba magick & convert): ${e2.message}`); }
    }
}

// ============================================================
//  STATE
// ============================================================

const chatHistory = {};
const jarvisHistory = {};   // .agi — 10 pesan terakhir per chat
const botMsgLog   = {};

// ============================================================
//  COOLDOWN SYSTEM
// ============================================================

const _cdMap = new Map();

// ============================================================
//  PENDING BUTTON MENU (.yt) — token sekali-pakai
// ============================================================
// Nyimpen {type, url, senderNum, jidChat, ts} per token singkat.
// Token dibuat pas kirim menu tombol, dikonsumsi (delete) pas tombol ditekan.

// ============================================================================
//  NATIVE FLOW / INTERACTIVE MESSAGE  (disisipkan sebagai blok terisolasi)
// ----------------------------------------------------------------------------
//  Semua isinya dibungkus IIFE karena bot.js sudah punya ffEsc / ffClamp /
//  secsToClock di scope global — kalau ditempel mentah jadi redeclaration.
//  Yang keluar dari blok ini cuma konstanta `NativeFlow`.
//
//  Baileys inti (7.0.0-rc*) TIDAK bisa mengirim interactive button: protobufnya
//  ada, tapi relayMessage() tidak menyisipkan binary node biz/interactive/
//  native_flow yang diminta WhatsApp. Yang menambal itu malvin-btns, yang sudah
//  terpasang di bot ini.
//
//  Batasan WhatsApp: header hanya IMAGE (bukan video), hanya 3 tombol dirender
//  di thread, teks tombol 20 char, body 1024, footer 60, list maks 10 baris.
// ============================================================================

const NativeFlow = (function () {

const { execFile } = require('child_process');
const { promisify } = require('util');
const crypto = require('crypto');
const path = require('path');
const os = require('os');
const fs = require('fs');
const fsp = require('fs/promises');
const axios = require('axios');
const yts = require('yt-search');

const execFileAsync = promisify(execFile);

// ============================================================
//  BAGIAN 1 — SESSION STORE
// ============================================================
//
// ID tombol Native Flow adalah string pendek yang dikirim balik mentah-mentah
// oleh WhatsApp. URL/metadata TIDAK boleh ditaruh di dalam ID (batas ~256 char
// dan isinya kelihatan user). Jadi ID cuma membawa token, datanya di sini.
//
// Desain untuk HP (RAM terbatas):
//   - Map dibatasi maxEntries, eviction FIFO.
//   - Sweeper interval di-unref() supaya tidak menahan proses Node hidup.

class SessionStore {
    /**
     * @param {object} opts
     * @param {number} opts.ttlMs      umur token (default 5 menit)
     * @param {number} opts.maxEntries batas token aktif (default 300)
     * @param {number} opts.sweepMs    interval pembersihan (default 60 detik)
     */
    constructor({ ttlMs = 5 * 60 * 1000, maxEntries = 300, sweepMs = 60 * 1000 } = {}) {
        this.ttlMs = ttlMs;
        this.maxEntries = maxEntries;
        this.map = new Map();          // token -> { data, ts }
        this.lastByChat = new Map();   // jid   -> token (fallback balasan angka)

        this.timer = setInterval(() => this.sweep(), sweepMs);
        if (typeof this.timer.unref === 'function') this.timer.unref();
    }

    static newToken() {
        return crypto.randomBytes(4).toString('hex'); // 8 karakter hex
    }

    /**
     * Simpan data, kembalikan token.
     * @param {object} data payload bebas
     * @param {string} [jid] kalau diisi, token ini jadi "menu terakhir" di chat itu
     */
    create(data, jid) {
        // Eviction sebelum insert supaya map tidak pernah melewati batas.
        while (this.map.size >= this.maxEntries) {
            const oldest = this.map.keys().next();
            if (oldest.done) break;
            this.map.delete(oldest.value);
        }

        const token = SessionStore.newToken();
        this.map.set(token, { data, ts: Date.now() });

        if (jid) {
            this.lastByChat.set(jid, token);
            while (this.lastByChat.size > this.maxEntries) {
                const o = this.lastByChat.keys().next();
                if (o.done) break;
                this.lastByChat.delete(o.value);
            }
        }
        return token;
    }

    /** Ambil data tanpa menghapus. Null kalau tidak ada / kadaluarsa. */
    get(token) {
        if (!token) return null;
        const entry = this.map.get(token);
        if (!entry) return null;
        if (Date.now() - entry.ts > this.ttlMs) {
            this.map.delete(token);
            return null;
        }
        return entry.data;
    }

    /** Ambil sekali pakai (langsung dihapus). */
    consume(token) {
        const data = this.get(token);
        if (data) this.map.delete(token);
        return data;
    }

    /** Perpanjang umur token (menu boleh ditekan berkali-kali). */
    touch(token) {
        const entry = this.map.get(token);
        if (entry) entry.ts = Date.now();
    }

    delete(token) {
        this.map.delete(token);
    }

    /** Token menu terakhir di sebuah chat — dipakai fallback balasan angka. */
    lastToken(jid) {
        const token = this.lastByChat.get(jid);
        if (!token) return null;
        if (!this.get(token)) {           // sudah kadaluarsa
            this.lastByChat.delete(jid);
            return null;
        }
        return token;
    }

    sweep() {
        const now = Date.now();
        for (const [token, entry] of this.map) {
            if (now - entry.ts > this.ttlMs) this.map.delete(token);
        }
        for (const [jid, token] of this.lastByChat) {
            if (!this.map.has(token)) this.lastByChat.delete(jid);
        }
    }

    /** Panggil saat shutdown supaya interval bersih. */
    destroy() {
        clearInterval(this.timer);
        this.map.clear();
        this.lastByChat.clear();
    }

    get size() { return this.map.size; }
}

// ============================================================
//  BAGIAN 2 — BUILDER & PENGIRIM NATIVE FLOW
// ============================================================

// Batas resmi WhatsApp (klien dan Cloud API memakai angka yang sama).
const LIMITS = {
    INLINE_BUTTONS: 3,
    BUTTON_TEXT: 20,
    BODY: 1024,
    FOOTER: 60,
    SELECT_ROWS: 10,
    ROW_TITLE: 24,
    ROW_DESC: 72,
};

const IMAGE_MAX_BYTES = 5 * 1024 * 1024; // jaga RAM di HP
const IMAGE_TIMEOUT_MS = 20000;

class InteractiveError extends Error {
    constructor(message, cause) {
        super(message);
        this.name = 'InteractiveError';
        this.cause = cause;
    }
}

/** Potong berdasarkan code point, bukan .length, supaya emoji tidak terbelah. */
function truncate(str, max) {
    const s = String(str == null ? '' : str);
    const chars = Array.from(s);
    if (chars.length <= max) return s;
    if (max <= 1) return chars.slice(0, max).join('');
    return chars.slice(0, max - 1).join('').trimEnd() + '…';
}

function b64url(str) {
    return Buffer.from(String(str), 'utf8').toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(str) {
    const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(s, 'base64').toString('utf8');
}

// ID khusus untuk baris list yang isinya sebenarnya sebuah URL (lihat foldOverflow).
const URL_ROW_PREFIX = '__url:';
function encodeUrlRowId(url) { return URL_ROW_PREFIX + b64url(url); }
function decodeUrlRowId(id) {
    if (typeof id !== 'string' || !id.startsWith(URL_ROW_PREFIX)) return null;
    try { return unb64url(id.slice(URL_ROW_PREFIX.length)); } catch { return null; }
}

/**
 * Spec tombol sederhana yang dipakai di seluruh bot:
 *   { type: 'reply',  id, text }
 *   { type: 'url',    text, url }
 *   { type: 'copy',   text, code }
 *   { type: 'call',   text, phone }
 *   { type: 'select', text, title?, rows: [{ id, title, description? }] }
 */
function compileOne(spec) {
    if (!spec || typeof spec !== 'object') {
        throw new InteractiveError('Spec tombol harus berupa object.');
    }
    const label = truncate(spec.text, LIMITS.BUTTON_TEXT);
    if (!label) throw new InteractiveError('Tombol wajib punya `text`.');

    switch (spec.type) {
        case 'reply':
            if (!spec.id) throw new InteractiveError(`Tombol reply "${label}" wajib punya \`id\`.`);
            return {
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({ display_text: label, id: String(spec.id) }),
            };

        case 'url':
            if (!spec.url) throw new InteractiveError(`Tombol url "${label}" wajib punya \`url\`.`);
            return {
                name: 'cta_url',
                buttonParamsJson: JSON.stringify({ display_text: label, url: String(spec.url) }),
            };

        case 'copy':
            if (!spec.code) throw new InteractiveError(`Tombol copy "${label}" wajib punya \`code\`.`);
            return {
                name: 'cta_copy',
                buttonParamsJson: JSON.stringify({ display_text: label, copy_code: String(spec.code) }),
            };

        case 'call':
            if (!spec.phone) throw new InteractiveError(`Tombol call "${label}" wajib punya \`phone\`.`);
            return {
                name: 'cta_call',
                buttonParamsJson: JSON.stringify({ display_text: label, phone_number: String(spec.phone) }),
            };

        case 'select': {
            const rows = Array.isArray(spec.rows) ? spec.rows : [];
            if (!rows.length) throw new InteractiveError(`Tombol select "${label}" wajib punya \`rows\`.`);
            if (rows.length > LIMITS.SELECT_ROWS) {
                console.warn(`[interactive] select "${label}" punya ${rows.length} baris, dipotong ke ${LIMITS.SELECT_ROWS}.`);
            }
            const compiledRows = rows.slice(0, LIMITS.SELECT_ROWS).map((r, i) => {
                if (!r || !r.id) throw new InteractiveError(`Baris #${i + 1} di select "${label}" wajib punya \`id\`.`);
                const row = {
                    id: String(r.id),
                    title: truncate(r.title || r.id, LIMITS.ROW_TITLE),
                };
                if (r.description) row.description = truncate(r.description, LIMITS.ROW_DESC);
                return row;
            });
            return {
                name: 'single_select',
                buttonParamsJson: JSON.stringify({
                    title: label,
                    sections: [{
                        title: truncate(spec.title || label, LIMITS.ROW_TITLE),
                        rows: compiledRows,
                    }],
                }),
            };
        }

        default:
            throw new InteractiveError(`Tipe tombol tidak dikenal: "${spec.type}".`);
    }
}

// NATIVE FLOW — PART 2 dari 5

/**
 * WhatsApp hanya merender 3 tombol di dalam thread. Kalau spec lebih dari 3,
 * 2 tombol pertama dipertahankan lalu sisanya dilipat ke satu single_select.
 *
 * Tombol `url` yang ikut terlipat tidak bisa jadi baris list (baris list hanya
 * mengirim balik id), jadi URL-nya di-encode ke dalam id dan router membalasnya
 * sebagai teks link — perilaku terdefinisi, bukan tombol yang diam-diam mati.
 *
 * @returns {{ buttons: Array, folded: boolean }}
 */
function foldOverflow(specs, overflowLabel = 'Lainnya') {
    if (specs.length <= LIMITS.INLINE_BUTTONS) return { buttons: specs, folded: false };

    const keep = specs.slice(0, LIMITS.INLINE_BUTTONS - 1);
    const rest = specs.slice(LIMITS.INLINE_BUTTONS - 1);

    const rows = [];
    for (const s of rest) {
        if (s.type === 'select') {
            for (const r of (s.rows || [])) rows.push(r);   // baris-barisnya digabung datar
        } else if (s.type === 'url') {
            rows.push({ id: encodeUrlRowId(s.url), title: s.text, description: 'Buka tautan' });
        } else if (s.type === 'reply') {
            rows.push({ id: s.id, title: s.text, description: s.description });
        } else {
            // copy / call tidak punya padanan di baris list
            console.warn(`[interactive] tombol "${s.text}" (${s.type}) tidak bisa dilipat ke list, dilewati.`);
        }
    }

    if (!rows.length) return { buttons: specs.slice(0, LIMITS.INLINE_BUTTONS), folded: false };

    keep.push({ type: 'select', text: overflowLabel, title: 'Pilih aksi', rows });
    return { buttons: keep, folded: true };
}

// ── Loader malvin-btns (lazy, tidak bikin bot gagal boot) ───────────────────

let _malvin;
let _malvinErr;
function loadMalvin() {
    if (_malvin || _malvinErr) return _malvin;
    try {
        _malvin = require('malvin-btns');
        if (typeof _malvin.sendInteractiveMessage !== 'function') {
            throw new Error('sendInteractiveMessage tidak ditemukan di malvin-btns');
        }
    } catch (e) {
        _malvinErr = e;
        console.warn('[interactive] malvin-btns tidak tersedia, semua menu pakai mode fallback teks:', e.message);
        _malvin = null;
    }
    return _malvin;
}

/**
 * malvin-btns menerima { url } / { path } / { buffer }. Untuk URL http kita
 * ambil sendiri supaya bisa memasang timeout dan batas ukuran — kalau tidak,
 * thumbnail besar bisa menghabiskan RAM di HP.
 */
async function normalizeImage(image) {
    if (!image) return null;

    if (Buffer.isBuffer(image)) return { buffer: image };

    if (typeof image === 'string') {
        return /^https?:\/\//i.test(image)
            ? normalizeImage({ url: image })
            : normalizeImage({ path: image });
    }

    if (image.buffer) return { buffer: image.buffer };

    if (image.path) {
        if (!fs.existsSync(image.path)) {
            console.warn('[interactive] file gambar tidak ada:', image.path);
            return null;
        }
        return { buffer: fs.readFileSync(image.path) };
    }

    if (image.url) {
        if (!/^https?:\/\//i.test(image.url)) return normalizeImage({ path: image.url });
        const res = await axios.get(image.url, {
            responseType: 'arraybuffer',
            timeout: IMAGE_TIMEOUT_MS,
            maxContentLength: IMAGE_MAX_BYTES,
            maxBodyLength: IMAGE_MAX_BYTES,
        });
        const buf = Buffer.from(res.data);
        if (buf.length < 512) throw new InteractiveError('Gambar header terlalu kecil / bukan gambar valid.');
        return { buffer: buf };
    }

    return null;
}

/**
 * Fallback: gambar + caption berisi daftar opsi bernomor.
 * User bisa balas angka (1/2/3) — router menerjemahkannya lewat lastToken().
 */
async function sendFallback(sock, jid, { body, footer, image, flatOptions }, options = {}) {
    const lines = flatOptions.map((o, i) => `${i + 1}. ${o.label}`).join('\n');
    const caption =
        `${body}\n\n${lines}\n\n> Tombolnya gak muncul? Balas pakai angka aja.` +
        (footer ? `\n_${footer}_` : '');

    try {
        const msg = image
            ? await sock.sendMessage(jid, { image: image.buffer, caption }, options)
            : await sock.sendMessage(jid, { text: caption }, options);
        return { ok: true, mode: 'fallback', msg, options: flatOptions };
    } catch (e) {
        console.error('[interactive] fallback teks juga gagal:', e.message);
        return { ok: false, mode: 'fallback', error: e, options: flatOptions };
    }
}

/**
 * Kirim satu Native Flow interactive message.
 *
 * @param {object} sock  socket Baileys
 * @param {string} jid   tujuan
 * @param {object} content
 * @param {string} content.text      body (wajib)
 * @param {string} [content.footer]
 * @param {*}      [content.image]   Buffer | string | {url|path|buffer}
 * @param {Array}  content.buttons   array spec tombol
 * @param {string} [content.overflowLabel]
 * @param {object} [options]
 * @param {object} [options.quoted]  pesan yang di-reply
 *
 * @returns {Promise<{ok:boolean, mode:'native'|'fallback', error?:Error, msg?:object, options:Array, folded?:boolean}>}
 *          Tidak pernah throw karena kegagalan pengiriman. Kalau Native Flow
 *          gagal, otomatis turun ke pesan teks biasa supaya bot tidak mati.
 */
async function sendInteractive(sock, jid, content, options = {}) {
    const body = truncate(content.text, LIMITS.BODY);
    const footer = content.footer ? truncate(content.footer, LIMITS.FOOTER) : undefined;
    const specs = Array.isArray(content.buttons) ? content.buttons.filter(Boolean) : [];

    if (!body) throw new InteractiveError('`text` wajib diisi.');
    if (!specs.length) throw new InteractiveError('Minimal satu tombol.');

    const { buttons: finalSpecs, folded } = foldOverflow(specs, content.overflowLabel);

    // Daftar opsi datar — dipakai untuk fallback teks & balasan angka.
    const flatOptions = [];
    for (const s of finalSpecs) {
        if (s.type === 'select') {
            for (const r of s.rows) flatOptions.push({ id: r.id, label: r.title });
        } else if (s.type === 'reply') {
            flatOptions.push({ id: s.id, label: s.text });
        } else if (s.type === 'url') {
            flatOptions.push({ id: encodeUrlRowId(s.url), label: `${s.text}: ${s.url}` });
        }
    }

    let image = null;
    try {
        image = await normalizeImage(content.image);
    } catch (e) {
        console.warn('[interactive] gambar header gagal disiapkan, lanjut tanpa gambar:', e.message);
    }

    const malvin = loadMalvin();

    if (malvin) {
        try {
            const interactiveButtons = finalSpecs.map(compileOne);
            const payload = { text: body, interactiveButtons };
            if (footer) payload.footer = footer;
            if (image) payload.image = image;

            const msg = await malvin.sendInteractiveMessage(sock, jid, payload, options);
            return { ok: true, mode: 'native', msg, options: flatOptions, folded };
        } catch (e) {
            console.warn('[interactive] Native Flow gagal, turun ke fallback teks:', e.message);
            const fb = await sendFallback(sock, jid, { body, footer, image, flatOptions }, options);
            return { ...fb, error: e, folded };
        }
    }

    const fb = await sendFallback(sock, jid, { body, footer, image, flatOptions }, options);
    return { ...fb, folded };
}

// ============================================================
//  BAGIAN 3 — KARTU "NOW PLAYING" STATIS
// ============================================================
//
// Layout, warna dan posisi sengaja dibuat identik dengan kartu video .play lama
// yang sudah ada di bot.js (720x900, bg 0x121212, card 0x201d24, art 460x460 di
// (130,150), tombol pause oranye 0xF57C1F), supaya tampilannya sama dengan
// screenshot referensi.
//
// Bedanya dengan versi video:
//   - tidak butuh file audio -> kartu bisa dikirim SEBELUM download apa pun,
//     jadi balasan bot terasa instan.
//   - output 1 frame JPG     -> bisa dipakai sebagai header interactiveMessage
//     (header Native Flow hanya menerima image, tidak menerima video).
//   - progress bar & waktu berjalan digambar statis di posisi awal.
//
// Semua ikon digambar dari geometri (geq/drawbox), bukan karakter font, supaya
// tidak bergantung font apa yang kebetulan ada di Termux.
//
// CATATAN ESCAPING: ffmpeg dipanggil lewat execFile (TANPA shell). Jadi
// escaping yang dibutuhkan hanya level *filter ffmpeg* (satu backslash), bukan
// level shell. Ini sekaligus menutup celah command injection dari judul lagu.

const CARD_W = 720;
const CARD_H = 900;
const BAR_X = 140;
const BAR_W = 440;
const PROGRESS_W = 6;          // sliver kecil di awal, meniru posisi ~0:04
const FFMPEG_TIMEOUT_MS = 60000;
const THUMB_TIMEOUT_MS = 20000;
const THUMB_MAX_BYTES = 5 * 1024 * 1024;

function tmpFile(ext, dir) {
    const base = `np_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.${ext}`;
    return path.join(dir || os.tmpdir(), base);
}

function safeUnlink(p) {
    if (!p) return;
    try { fs.unlinkSync(p); } catch { /* sudah hilang, tidak apa-apa */ }
}

function secsToClock(s) {
    const n = Math.max(0, Math.round(Number(s) || 0));
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

/**
 * Escape teks untuk value drawtext ffmpeg (dibungkus single-quote di filter).
 * Karakter % DIBUANG, bukan di-escape: drawtext bisa gagal render TANPA error
 * kalau ketemu %, hasilnya gambar rusak yang susah didiagnosis.
 */
function ffEsc(s) {
    return String(s == null ? '' : s)
        .replace(/'/g, '\u2019')   // apostrof lurus -> tipografis
        .replace(/\\/g, '')        // buang backslash mentah
        .replace(/%/g, '')
        .replace(/:/g, '\\:')
        .replace(/,/g, '\\,');
}

function ffClamp(s, max) {
    const str = String(s == null ? '' : s);
    return str.length > max ? str.slice(0, max - 1).trimEnd() + '\u2026' : str;
}

async function fetchThumb(url, outPath) {
    const res = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: THUMB_TIMEOUT_MS,
        maxContentLength: THUMB_MAX_BYTES,
        maxBodyLength: THUMB_MAX_BYTES,
    });
    const buf = Buffer.from(res.data);
    if (buf.length < 1024) throw new Error('thumbnail terlalu kecil / tidak valid');
    fs.writeFileSync(outPath, buf);
    return outPath;
}

// NATIVE FLOW — PART 3 dari 5

/**
 * Render kartu Now Playing.
 *
 * @param {object} o
 * @param {string} o.thumbUrl      URL cover (img.youtube.com/vi/<id>/hqdefault.jpg)
 * @param {string} o.title         judul lagu
 * @param {string} o.artist        nama artis / channel
 * @param {string} [o.query]       teks kecil di bawah "PLAYING FROM SEARCH"
 * @param {number} [o.durationSec] durasi total (detik)
 * @param {string} [o.workDir]     folder kerja (default os.tmpdir())
 * @returns {Promise<string>} path file JPG. Pemanggil WAJIB menghapusnya.
 */
async function buildNowPlayingImage(o) {
    const workDir = o.workDir || os.tmpdir();
    const artPath = tmpFile('jpg', workDir);
    const outPath = tmpFile('jpg', workDir);

    await fetchThumb(o.thumbUrl, artPath);

    const t = ffEsc(ffClamp(o.title || 'Unknown', 28));
    const a = ffEsc(ffClamp(o.artist || '-', 34));
    const q = ffEsc(ffClamp(o.query || 'search', 30));
    const tot = ffEsc(secsToClock(o.durationSec));

    // Mask alpha untuk ikon. Koma di dalam ekspresi geq di-escape dengan SATU
    // backslash (level filter), karena tidak lewat shell.
    const lavfi = [
        ['-f', 'lavfi', '-i', "color=c=black:s=80x80,format=rgba,geq=r=255:g=255:b=255:a='if(lte(hypot(X-40\\,Y-40)\\,38)\\,255\\,0)'"],
        ['-f', 'lavfi', '-i', "color=c=black:s=36x40,format=rgba,geq=r=255:g=255:b=255:a='if(lte(abs(Y-20)*36/20\\,X)*lte(X\\,36)\\,255\\,0)'"],
        ['-f', 'lavfi', '-i', "color=c=black:s=36x40,format=rgba,geq=r=255:g=255:b=255:a='if(lte(abs(Y-20)*36/20\\,36-X)\\,255\\,0)'"],
        ['-f', 'lavfi', '-i', "color=c=black:s=20x20,format=rgba,geq=r=255:g=255:b=255:a='if(lte(hypot(X-10\\,Y-10)\\,9)\\,255\\,0)'"],
    ].flat();

    // Indeks input: 0=cover, 1=lingkaran, 2=prev, 3=next, 4=knob
    const fc = [
        `color=c=0x121212:s=${CARD_W}x${CARD_H}[bg]`,
        `[bg]drawbox=x=40:y=40:w=640:h=820:color=0x201d24:t=fill[card]`,
        `[card]drawtext=text='PLAYING FROM SEARCH':fontsize=20:fontcolor=0x9a95a3:x=(w-text_w)/2:y=72[h1]`,
        `[h1]drawtext=text='${q}':fontsize=30:fontcolor=white:x=(w-text_w)/2:y=100[h2]`,
        `[0:v]scale=460:460:force_original_aspect_ratio=increase,crop=460:460[art]`,
        `[h2][art]overlay=130:150[c1]`,
        `[c1]drawtext=text='${t}':fontsize=32:fontcolor=white:x=140:y=636[t1]`,
        `[t1]drawtext=text='${a}':fontsize=24:fontcolor=0x9a95a3:x=140:y=682[t2]`,
        `[t2]drawbox=x=${BAR_X}:y=734:w=${BAR_W}:h=5:color=0x4a4650:t=fill[s1]`,
        `[s1]drawbox=x=${BAR_X}:y=734:w=${PROGRESS_W}:h=5:color=white:t=fill[s2]`,
        `[s2][4:v]overlay=x=${BAR_X - 10 + PROGRESS_W}:y=727[s3]`,
        `[s3]drawtext=text='0\\:00':fontsize=20:fontcolor=0xc9c5d0:x=140:y=756[s4]`,
        `[s4]drawtext=text='${tot}':fontsize=20:fontcolor=0xc9c5d0:x=580-text_w:y=756[s5]`,
        `[s5][1:v]overlay=320:790[c2]`,
        `[c2][2:v]overlay=205:810[c3]`,
        `[c3][3:v]overlay=480:810[c4]`,
        `[c4]drawbox=x=345:y=806:w=9:h=48:color=0xF57C1F:t=fill,drawbox=x=366:y=806:w=9:h=48:color=0xF57C1F:t=fill[out]`,
    ].join(';');

    const args = [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', artPath,
        ...lavfi,
        '-filter_complex', fc,
        '-map', '[out]',
        '-frames:v', '1',
        '-q:v', '3',
        outPath,
    ];

    try {
        await execFileAsync('ffmpeg', args, { timeout: FFMPEG_TIMEOUT_MS, maxBuffer: 1024 * 1024 });
    } finally {
        safeUnlink(artPath);
    }

    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 1024) {
        safeUnlink(outPath);
        throw new Error('ffmpeg tidak menghasilkan kartu yang valid');
    }
    return outPath;
}

/**
 * Versi aman: kalau render gagal (ffmpeg tanpa libfreetype, font hilang, dll)
 * kembalikan thumbnail mentah supaya menu tetap punya gambar.
 *
 * @returns {Promise<{ buffer: Buffer, rendered: boolean }|null>}
 */
async function buildNowPlayingImageSafe(o) {
    let cardPath;
    try {
        cardPath = await buildNowPlayingImage(o);
        const buffer = fs.readFileSync(cardPath);
        return { buffer, rendered: true };
    } catch (e) {
        console.warn('[nowplaying] render kartu gagal, pakai thumbnail polos:', e.message);
        try {
            const res = await axios.get(o.thumbUrl, {
                responseType: 'arraybuffer',
                timeout: THUMB_TIMEOUT_MS,
                maxContentLength: THUMB_MAX_BYTES,
            });
            return { buffer: Buffer.from(res.data), rendered: false };
        } catch (e2) {
            console.warn('[nowplaying] thumbnail juga gagal diambil:', e2.message);
            return null;
        }
    } finally {
        safeUnlink(cardPath);
    }
}

// ============================================================
//  BAGIAN 4 — DOWNLOADER DEFAULT (yt-search + yt-dlp)
// ============================================================
//
// Ini implementasi DEFAULT yang berdiri sendiri, supaya file ini bisa dites
// tanpa menyentuh bot.js. Kalau diintegrasikan ke Mas Adam, LEBIH BAIK
// suntikkan fungsi punyamu sendiri (dlAudioAnyMethod / dlYT) lewat parameter
// `media` — punyamu sudah punya rantai fallback multi-client (android_vr -> ios
// -> android -> ekstrak dari video) plus sistem cookies, yang jauh lebih tahan
// banting terhadap blokir YouTube.
//
// Semua pemanggilan memakai execFile (tanpa shell): argumen tidak pernah
// diinterpolasi ke string perintah, jadi judul/URL aneh tidak bisa jadi
// command injection.

const DL_TIMEOUT_MS = 8 * 60 * 1000;
const DL_MAX_BUFFER = 8 * 1024 * 1024;

/** Path file cookies YouTube — dari environment, tidak di-hardcode. */
function cookieArgs() {
    const p = process.env.YT_COOKIES_FILE;
    if (p && fs.existsSync(p)) return ['--cookies', p];
    return [];
}

function ytdlpBaseArgs() {
    return [
        ...(YTDLP_IPV4 ? ['--force-ipv4'] : []),   // lihat catatan YTDLP_IPV4
        '--no-playlist',
        '--no-warnings',
        '--no-progress',
        '--retries', '3',
        '--socket-timeout', '30',
        ...cookieArgs(),
    ];
}

function videoIdOf(match) {
    if (!match) return null;
    if (match.videoId) return match.videoId;
    const u = String(match.url || '');
    return u.split('v=')[1]?.split('&')[0] || u.split('/').pop() || null;
}

function canonicalUrl(match) {
    const id = videoIdOf(match);
    return id ? `https://www.youtube.com/watch?v=${id}` : String(match.url || '');
}

function thumbUrl(match) {
    const id = videoIdOf(match);
    return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : null;
}

/**
 * Cari lagu di YouTube.
 * @returns {Promise<object|null>} objek hasil yt-search, atau null
 */
async function ytSearch(query, { maxDurationSec = 3600 } = {}) {
    const res = await yts(query);
    const videos = Array.isArray(res?.videos) ? res.videos : [];
    // Buang live stream & video kepanjangan (menghabiskan kuota/RAM di HP).
    const candidate = videos.find(v => v && v.seconds > 0 && v.seconds <= maxDurationSec);
    return candidate || videos[0] || null;
}

/** Folder kerja sekali pakai. */
async function makeWorkDir(prefix = 'wadl') {
    const dir = path.join(os.tmpdir(), `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
    await fsp.mkdir(dir, { recursive: true });
    return dir;
}

/** Hapus folder kerja beserta isinya. Tidak pernah throw. */
async function cleanupDir(dir) {
    if (!dir) return;
    try { await fsp.rm(dir, { recursive: true, force: true }); } catch { /* abaikan */ }
}

/** Cari file hasil terbesar di folder kerja. */
async function findOutput(dir) {
    const files = await fsp.readdir(dir);
    const real = files.filter(f => !f.endsWith('.part') && !f.endsWith('.ytdl'));
    if (!real.length) throw new Error('yt-dlp tidak menghasilkan file');
    let best = null, bestSize = -1;
    for (const f of real) {
        const p = path.join(dir, f);
        const st = await fsp.stat(p);
        if (st.isFile() && st.size > bestSize) { best = p; bestSize = st.size; }
    }
    if (!best) throw new Error('yt-dlp tidak menghasilkan file');
    return best;
}

/** Ringkas stderr yt-dlp jadi pesan yang bisa dibaca user. */
function shortErr(e) {
    const raw = String(e?.stderr || e?.message || e);
    if (/Sign in to confirm|not a bot/i.test(raw)) return 'YouTube minta verifikasi bot (set YT_COOKIES_FILE)';
    if (/File is larger than max-filesize/i.test(raw)) return 'file melebihi batas ukuran';
    if (/Video unavailable|Private video/i.test(raw)) return 'video tidak tersedia';
    if (/timed out|ETIMEDOUT/i.test(raw)) return 'timeout koneksi';
    const line = raw.split('\n').map(s => s.trim()).filter(Boolean).pop() || 'error tidak diketahui';
    return line.slice(0, 160);
}

/**
 * Download audio -> mp3.
 * @returns {Promise<{ path: string, dir: string }>} panggil cleanupDir(dir) setelah dipakai.
 */
async function downloadAudio(url, { maxFileSize = '25M' } = {}) {
    const dir = await makeWorkDir('wa_aud');
    try {
        await execFileAsync('yt-dlp', [
            ...ytdlpBaseArgs(),
            '--max-filesize', maxFileSize,
            '-f', 'bestaudio[ext=m4a]/bestaudio/best',
            '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '5',
            '-o', path.join(dir, 'audio.%(ext)s'),
            url,
        ], { timeout: DL_TIMEOUT_MS, maxBuffer: DL_MAX_BUFFER });

        return { path: await findOutput(dir), dir };
    } catch (e) {
        await cleanupDir(dir);
        throw new Error(`download audio gagal: ${shortErr(e)}`);
    }
}

/**
 * Download video -> mp4.
 * @param {string} quality '360' | '480' | '720' | '1080'
 */
async function downloadVideo(url, { quality = '720', maxFileSize = '60M' } = {}) {
    const h = String(parseInt(quality, 10) || 720);
    const dir = await makeWorkDir('wa_vid');
    try {
        await execFileAsync('yt-dlp', [
            ...ytdlpBaseArgs(),
            '--max-filesize', maxFileSize,
            '-f', `bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${h}][ext=mp4]/best[height<=${h}]/best`,
            '--merge-output-format', 'mp4',
            '-o', path.join(dir, 'video.%(ext)s'),
            url,
        ], { timeout: DL_TIMEOUT_MS, maxBuffer: DL_MAX_BUFFER });

        return { path: await findOutput(dir), dir };
    } catch (e) {
        await cleanupDir(dir);
        throw new Error(`download video gagal: ${shortErr(e)}`);
    }
}

const defaultMedia = {
    search: ytSearch,
    downloadAudio,
    downloadVideo,
    cleanupDir,
    canonicalUrl,
    thumbUrl,
    videoIdOf,
};

// NATIVE FLOW — PART 4 dari 5

// ============================================================
//  BAGIAN 5 — PEMBACA TAP TOMBOL & ROUTER
// ============================================================
//
// KENAPA ADA 5 SUMBER ID: balasan tombol datang dengan bentuk berbeda-beda
// tergantung tipe tombol dan versi klien WhatsApp.
//
//   templateButtonReplyMessage.selectedId
//       -> PALING SERING muncul untuk quick_reply lewat malvin-btns.
//          Ini yang sudah kamu verifikasi sendiri dari log device asli.
//   interactiveResponseMessage.nativeFlowResponseMessage.paramsJson
//       -> bentuk "resmi" Native Flow; isinya JSON, id-nya di field `id`.
//   listResponseMessage.singleSelectReply.selectedRowId
//       -> hasil tap baris dari single_select.
//   buttonsResponseMessage.selectedButtonId
//       -> buttonsMessage lama (legacy), tetap dicek untuk aman.
//   conversation / extendedTextMessage.text
//       -> beberapa klien mengirim id sebagai teks biasa, sekaligus jalur
//          fallback saat menu terkirim sebagai teks bernomor.
//
// Semua dicek berurutan. Jangan hapus yang satu "karena yang lain sudah jalan"
// — device lain bisa memakai jalur berbeda.

/** Buka bungkus viewOnce / ephemeral / documentWithCaption. */
function unwrapMessage(message) {
    let m = message;
    for (let i = 0; i < 5 && m; i++) {
        const inner =
            m.viewOnceMessage?.message ||
            m.viewOnceMessageV2?.message ||
            m.viewOnceMessageV2Extension?.message ||
            m.ephemeralMessage?.message ||
            m.documentWithCaptionMessage?.message;
        if (!inner) break;
        m = inner;
    }
    return m || {};
}

/**
 * Ambil ID tombol dari sebuah pesan masuk.
 * @returns {{ id: string, source: string } | null}
 */
function extractInteractiveId(msg) {
    const raw = msg?.message;
    if (!raw) return null;
    const m = unwrapMessage(raw);

    // 1. Native Flow resmi
    const paramsJson = m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
    if (paramsJson) {
        try {
            const parsed = JSON.parse(paramsJson);
            const id = parsed?.id || parsed?.selectedId || parsed?.button_id;
            if (id) return { id: String(id), source: 'nativeFlowResponse' };
        } catch (e) {
            console.warn('[interactive] paramsJson tidak bisa di-parse:', e.message);
        }
    }

    // 2. Template button reply (jalur paling umum lewat malvin-btns)
    const tpl = m.templateButtonReplyMessage?.selectedId;
    if (tpl) return { id: String(tpl), source: 'templateButtonReply' };

    // 3. Baris single_select
    const row = m.listResponseMessage?.singleSelectReply?.selectedRowId;
    if (row) return { id: String(row), source: 'listResponse' };

    // 4. buttonsMessage legacy
    const legacy = m.buttonsResponseMessage?.selectedButtonId;
    if (legacy) return { id: String(legacy), source: 'buttonsResponse' };

    return null;
}

/** Ambil teks biasa dari pesan (deteksi id-sebagai-teks & balasan angka). */
function extractPlainText(msg) {
    const m = unwrapMessage(msg?.message || {});
    return (m.conversation || m.extendedTextMessage?.text || '').trim();
}

/**
 * Router aksi.
 *
 * Format ID: `namespace:action:token` — contoh "play:audio:9f3a1c7d".
 * Namespace mencegah tabrakan dengan handler tombol lamamu (ytdl_*, ttdl_*).
 */
class InteractiveRouter {
    /**
     * @param {object} opts
     * @param {SessionStore} opts.sessions
     * @param {boolean} [opts.debug]
     */
    constructor({ sessions, debug = false }) {
        if (!sessions) throw new Error('InteractiveRouter butuh `sessions`.');
        this.sessions = sessions;
        this.debug = debug;
        this.namespaces = new Map(); // ns -> { actions, oneShot }
    }

    /**
     * @param {string} ns
     * @param {object} spec
     * @param {Record<string, Function>} spec.actions  action -> async (ctx) => void
     * @param {boolean} [spec.oneShot=false] hapus token setelah dipakai sekali
     */
    register(ns, spec) {
        if (!ns || !spec?.actions) throw new Error('register() butuh namespace dan actions.');
        this.namespaces.set(ns, { actions: spec.actions, oneShot: !!spec.oneShot });
    }

    /** Ubah balasan angka ("2") menjadi ID, memakai menu terakhir di chat itu. */
    _resolveNumeric(jid, text) {
        if (!/^[1-9][0-9]?$/.test(text)) return null;
        const token = this.sessions.lastToken(jid);
        if (!token) return null;
        const data = this.sessions.get(token);
        const opts = data?._options;
        if (!Array.isArray(opts)) return null;
        const idx = parseInt(text, 10) - 1;
        return opts[idx]?.id || null;
    }

    /**
     * Proses satu pesan masuk.
     *
     * @param {object} ctx
     * @param {object} ctx.sock
     * @param {object} ctx.msg      pesan mentah dari messages.upsert
     * @param {string} ctx.jid
     * @param {string} ctx.senderId identitas pengirim (nomor/LID ternormalisasi)
     * @param {Function} ctx.reply  async (teks) => void
     * @returns {Promise<boolean>} true kalau pesan SUDAH ditangani — pemanggil
     *          harus `return` dan tidak melanjutkan ke command lain.
     */
    async handle(ctx) {
        const { msg, jid, senderId, reply } = ctx;

        const found = extractInteractiveId(msg);
        let id = found?.id || null;
        let source = found?.source || 'none';

        if (!id) {
            const text = extractPlainText(msg);
            if (!text) return false;

            if (text.includes(':') || text.startsWith('__url:')) {
                id = text;                       // id dikirim sebagai teks biasa
                source = 'plainText';
            } else {
                const resolved = this._resolveNumeric(jid, text);
                if (!resolved) return false;
                id = resolved;
                source = 'numericFallback';
            }
        }

        if (this.debug) console.log(`[interactive] id="${id}" via ${source}`);

        // Baris list yang isinya URL (hasil pelipatan tombol ke-4 dst)
        const url = decodeUrlRowId(id);
        if (url) {
            await reply(url);
            return true;
        }

        const parts = id.split(':');
        if (parts.length < 3) return false;

        const [ns, action, ...rest] = parts;
        const token = rest.join(':');

        const entry = this.namespaces.get(ns);
        if (!entry) return false;

        const fn = entry.actions[action];
        if (typeof fn !== 'function') {
            await reply('🤷 Tombol ini belum ada fungsinya.');
            return true;
        }

        const session = this.sessions.get(token);
        if (!session) {
            await reply('⌛ Menunya udah kedaluwarsa. Kirim ulang perintahnya ya');
            return true;
        }

        // Menu milik orang lain tidak boleh dipakai — mencegah orang lain
        // memicu download atas nama pengirim asli di grup.
        if (session.owner && senderId && session.owner !== senderId) {
            await reply('🙅 Menu ini punya orang lain. Kirim perintahnya sendiri ya');
            return true;
        }

        try {
            if (entry.oneShot) this.sessions.delete(token);
            else this.sessions.touch(token);

            await fn({ ...ctx, id, ns, action, token, session });
        } catch (e) {
            console.error(`[interactive] aksi ${ns}:${action} gagal:`, e);
            try { await reply(gagal(e)); } catch {}
        }
        return true;
    }
}

// ============================================================
//  BAGIAN 6 — COMMAND .play
// ============================================================
//
// Alur:
//   1. User kirim  ".play Alan Walker Faded"
//   2. Bot cari lagu (yt-search)          -> judul, artis, durasi, views, URL
//   3. Bot render kartu Now Playing (JPG) -> dipakai sebagai header
//   4. Bot kirim SATU interactive message: kartu + info + tombol
//   5. User tap tombol                    -> WA kirim balik "play:audio:<token>"
//   6. Router memanggil aksi audio        -> download -> kirim -> hapus temp
//
// LAYOUT TOMBOL: WhatsApp hanya merender 3 tombol di dalam thread, dan TIDAK
// ada cara membuat area gambar bisa ditekan (tidak ada image-map di protokol
// WhatsApp). Ikon ⏮ ⏸ ⏭ yang digambar di kartu murni hiasan. Supaya benar-benar
// interaktif, ikon itu diganti tombol asli lewat config.layout:
//
//   'player' (default) — kartu jadi player sungguhan:
//        [ ⏭️ GANTI LAGU ] [ ⏹️ STOP ] [ ▶️ PUTAR ▾ ]
//        GANTI LAGU pindah ke hasil pencarian berikutnya: kartu lama dihapus,
//        kartu baru dikirim, jadi terasa seperti satu player yang ter-update.
//        STOP menghapus kartu dan membuang sesinya.
//        isi "PUTAR": Audio, Video 1080p, Kualitas terbaik, Kirim link,
//        dan "Lagu sebelumnya" (⏮ tidak kebagian slot in-thread).
//        Kalau hasil pencarian cuma 1, GANTI LAGU diganti AUDIO.
//
//   'select' — layout lama, tanpa navigasi:
//        [ 🎧 AUDIO ] [ 🎬 VIDEO ] [ 📥 LAINNYA ▾ ]
//
//   'link' — tombol link asli yang membuka browser:
//        [ 🎧 AUDIO ] [ 🎬 VIDEO ] [ 🔗 BUKA LINK ]
//        (opsi kualitas hilang; link jadi tombol cta_url asli)
//
// Tipe tombol yang benar-benar stabil di WhatsApp cuma lima: quick_reply,
// single_select, cta_url, cta_copy, cta_call. Nama khusus lain (mpm,
// review_and_pay, payment_info) diabaikan diam-diam di akun non-bisnis, dan
// WhatsApp Flows butuh flow_id dari Meta Business terdaftar.

const PLAY_NS = 'play';
const DEFAULT_MAX_DURATION_SEC = 15 * 60;

function formatViews(n) {
    const v = Number(n) || 0;
    if (v >= 1e9) return `${(v / 1e9).toFixed(1)}`.replace('.0', '') + 'M';
    if (v >= 1e6) return `${(v / 1e6).toFixed(1)}`.replace('.0', '') + 'jt';
    if (v >= 1e3) return `${Math.round(v / 1e3)}rb`;
    return String(v);
}

// NATIVE FLOW — PART 5 dari 5

/**
 * @param {object} o
 * @param {InteractiveRouter} o.router
 * @param {SessionStore} o.sessions
 * @param {object} [o.media] adapter media. Kalau tidak diisi, pakai default.
 *   {
 *     search(query, opts)      -> match|null
 *     canonicalUrl(match)      -> string
 *     thumbUrl(match)          -> string
 *     downloadAudio(url, opts) -> { path, dir }
 *     downloadVideo(url, opts) -> { path, dir }
 *     cleanupDir(dir)          -> void
 *   }
 * @param {object} [o.config]
 * @param {'select'|'link'} [o.config.layout='select']
 * @param {number} [o.config.maxDurationSec]
 */
function registerPlay({ router, sessions, media, config = {} }) {
    if (!router || !sessions) throw new Error('registerPlay butuh router & sessions.');

    const m = { ...defaultMedia, ...(media || {}) };
    const layout = ['player', 'link', 'select'].includes(config.layout) ? config.layout : 'player';
    const maxResults = Math.max(1, Math.min(10, config.maxResults || 5));
    // Hapus kartu lama saat pindah lagu, supaya terasa seperti satu player yang
    // ter-update dan bukan spam kartu. Matikan kalau mau riwayat tetap utuh.
    const replaceCard = config.replaceCard !== false;

    // ── Pembuat kartu ──────────────────────────────────────────────────────

    /**
     * Render + kirim kartu untuk trek yang sedang aktif di sesi.
     * Dipakai oleh command .play2 maupun aksi ⏮ / ⏭, supaya tampilannya
     * dijamin sama dan tidak ada logika yang terduplikasi.
     */
    async function sendCard(ctx, session, token) {
        const { sock, jid, msg } = ctx;
        const list = session.results;
        const i = session.index;
        const track = list[i];
        const total = list.length;

        const url = m.canonicalUrl(track);
        const title = track.title || 'Unknown';
        const artist = track.author?.name || '-';
        const seconds = Number(track.seconds) || 0;

        // Data yang dibaca aksi tombol selalu menunjuk trek aktif.
        session.url = url;
        session.title = title;
        session.artist = artist;
        session.seconds = seconds;

        let image = null;
        const thumb = m.thumbUrl(track);
        if (thumb) {
            const card = await buildNowPlayingImageSafe({
                thumbUrl: thumb,
                title,
                artist,
                // Indikator posisi ikut digambar di kartu supaya ⏮ / ⏭ terasa nyambung.
                query: total > 1 ? `${session.query} · ${i + 1}/${total}` : session.query,
                durationSec: seconds,
            });
            if (card) image = { buffer: card.buffer };
        }

        const body =
            `🎵 *${title}*\n` +
            `👤 ${artist} · ⏱ ${secsToClock(seconds)}` +
            (track.views ? ` · 👁 ${formatViews(track.views)}` : '') +
            (total > 1 ? `\n> lagu ${i + 1} dari ${total}` : '');

        const formatRows = [
            { id: `${PLAY_NS}:audio:${token}`, title: '🎵 Audio (MP3)', description: 'Lagunya doang' },
            { id: `${PLAY_NS}:video:${token}`, title: '🎬 Video 1080p', description: 'Sama video klipnya' },
            { id: `${PLAY_NS}:best:${token}`, title: '💎 Kualitas terbaik', description: 'Resolusi paling tinggi yang ada' },
            { id: `${PLAY_NS}:link:${token}`, title: '🔗 Kirim link', description: 'Link YouTube-nya aja' },
        ];

        // ⏮ tidak kebagian slot in-thread (maks 3), jadi ditaruh di dalam list.
        const playerRows = total > 1
            ? [...formatRows, { id: `${PLAY_NS}:prev:${token}`, title: '⏮ Lagu sebelumnya', description: `Balik ke lagu ${i === 0 ? total : i}` }]
            : formatRows;

        let buttons;
        if (layout === 'link') {
            buttons = [
                { type: 'reply', id: `${PLAY_NS}:audio:${token}`, text: '🎵 Audio' },
                { type: 'reply', id: `${PLAY_NS}:video:${token}`, text: '🎬 Video' },
                { type: 'url', text: '▶️ Buka di YouTube', url },
            ];
        } else if (layout === 'player' && total > 1) {
            // Pengganti ikon ⏮ ⏸ ⏭ yang di kartu cuma gambar (WhatsApp tidak
            // punya image-map, area gambar tidak bisa ditekan).
            buttons = [
                { type: 'reply', id: `${PLAY_NS}:next:${token}`, text: '⏭ Lagu lain' },
                { type: 'reply', id: `${PLAY_NS}:stop:${token}`, text: '⏹ Stop' },
                { type: 'select', text: '▶️ Putar', title: 'Mau dalam bentuk apa?', rows: playerRows },
            ];
        } else if (layout === 'player') {
            // Cuma satu hasil: tidak ada yang bisa diganti, jadi AUDIO langsung.
            buttons = [
                { type: 'reply', id: `${PLAY_NS}:audio:${token}`, text: '🎵 Audio' },
                { type: 'reply', id: `${PLAY_NS}:stop:${token}`, text: '⏹ Stop' },
                { type: 'select', text: '▶️ Putar', title: 'Mau dalam bentuk apa?', rows: playerRows.slice(1) },
            ];
        } else {
            buttons = [
                { type: 'reply', id: `${PLAY_NS}:audio:${token}`, text: '🎵 Audio' },
                { type: 'reply', id: `${PLAY_NS}:video:${token}`, text: '🎬 Video' },
                { type: 'select', text: '➕ Lainnya', title: 'Pilihan lain', rows: formatRows.slice(2) },
            ];
        }

        const res = await sendInteractive(sock, jid, {
            text: body,
            footer: `${BOT_NAME} · tombol aktif 5 menit`,
            image,
            buttons,
        }, { quoted: msg });

        // Daftar opsi datar dipakai fallback "balas angka".
        session._options = res.options;
        // Key kartu disimpan supaya kartu lama bisa dihapus saat pindah trek.
        session.cardKey = res.msg?.key || null;
        return res;
    }

    // ── Aksi-aksi tombol ───────────────────────────────────────────────────

    async function actionAudio(ctx) {
        const { session, reply, sendAudio } = ctx;
        await reply(`⏳ Lagi ambil audio *${session.title}*...`);

        let job;
        try {
            job = await m.downloadAudio(session.url);
            await sendAudio(job.path, {
                title: session.title,
                artist: session.artist,
                fileName: `${session.title}.mp3`.replace(/[\\/:*?"<>|]/g, '_'),
            });
        } finally {
            if (job?.dir) await m.cleanupDir(job.dir);   // bersih walau gagal kirim
        }
    }

    function makeVideoAction(quality, label) {
        return async function actionVideo(ctx) {
            const { session, reply, sendVideo } = ctx;
            await reply(`⏳ Lagi ambil video ${label} *${session.title}*...`);

            let job;
            try {
                job = await m.downloadVideo(session.url, { quality });
                await sendVideo(job.path, `🎬 *${session.title}*\n👤 ${session.artist} · ${label}`);
            } finally {
                if (job?.dir) await m.cleanupDir(job.dir);
            }
        };
    }

    async function actionLink(ctx) {
        await ctx.reply(`🎵 *${ctx.session.title}*\n🔗 ${ctx.session.url}`);
    }

    /** ⏹️ — tutup player: hapus kartu dan buang sesinya. */
    async function actionStop(ctx) {
        const { session, token, sock, jid, reply } = ctx;
        if (session.cardKey) {
            try { await sock.sendMessage(jid, { delete: session.cardKey }); }
            catch (e) { console.warn('[play] kartu tidak bisa dihapus saat stop:', e.message); }
        }
        // Token dibuang supaya tombol sisa di kartu lama (kalau gagal dihapus)
        // tidak bisa dipakai lagi.
        sessions.delete(token);
        await reply(pick(['⏹ Player ditutup. Dadah 👋', '⏹ Oke, musiknya udahan']));
    }

    /** ⏮ / ⏭ — geser indeks lalu render ulang kartu. */
    function makeSeekAction(delta) {
        return async function actionSeek(ctx) {
            const { session, token, sock, jid } = ctx;
            const total = session.results.length;
            if (total < 2) { await ctx.reply('🤷 Pencarian ini cuma dapet satu lagu.'); return; }

            session.index = (session.index + delta + total) % total;

            // Hapus kartu lama dulu supaya terasa seperti satu player yang
            // berpindah trek, bukan tumpukan kartu baru. Kalau gagal (pesan
            // sudah terlalu lama / tidak punya izin), diabaikan saja.
            if (replaceCard && session.cardKey) {
                try { await sock.sendMessage(jid, { delete: session.cardKey }); }
                catch (e) { console.warn('[play] kartu lama tidak bisa dihapus:', e.message); }
            }

            await sendCard(ctx, session, token);
        };
    }

    router.register(PLAY_NS, {
        oneShot: false,     // kartu boleh ditekan berkali-kali selama belum kadaluarsa
        actions: {
            audio: actionAudio,
            video: makeVideoAction('high', '1080p'),
            best: makeVideoAction('best', 'kualitas terbaik'),
            link: actionLink,
            prev: makeSeekAction(-1),
            next: makeSeekAction(1),
            stop: actionStop,
        },
    });

    // ── Command .play ──────────────────────────────────────────────────────

    /**
     * @param {object} ctx
     * @param {object} ctx.sock
     * @param {object} ctx.msg
     * @param {string} ctx.jid
     * @param {string} ctx.senderId
     * @param {string} ctx.query      teks setelah ".play "
     * @param {Function} ctx.reply
     * @returns {Promise<boolean>}
     */
    async function handlePlayCommand(ctx) {
        const { jid, senderId, query, reply } = ctx;

        if (!query) {
            await reply(caraPakai('.play2 <judul lagu>', '> contoh: .play2 blue yungkai'));
            return true;
        }

        await reply(`🔎 Nyariin *${query}*...`);

        let results;
        try {
            if (typeof m.searchMany === 'function') {
                results = await m.searchMany(query, maxResults);
            } else {
                const one = await m.search(query, {});
                results = one ? [one] : [];
            }
        } catch (e) {
            await reply(gagal(e, 'nyari lagu'));
            return true;
        }

        results = (results || []).filter(Boolean).slice(0, maxResults);
        if (!results.length) {
            await reply('🤷 Lagunya gak ketemu di YouTube. Coba judul lain atau tambahin nama penyanyinya.');
            return true;
        }

        // ID tombol hanya membawa token; daftar hasil disimpan di sesi.
        const sessionData = {
            owner: senderId,
            jid,
            query,
            results,
            index: 0,
            cardKey: null,
            ts: Date.now(),
        };
        const token = sessions.create(sessionData, jid);

        const res = await sendCard(ctx, sessionData, token);
        if (!res.ok) {
            await reply('❌ Menunya gagal kekirim. Coba lagi bentar ya');
            sessions.delete(token);
        }
        return true;
    }

    /**
     * Cek apakah teks adalah command .play, sekaligus ambil query-nya.
     * @returns {string|null} query, atau null kalau bukan .play
     */
    function matchPlayCommand(text, prefix = '.play') {
        const t = String(text || '').trim();
        const low = t.toLowerCase();
        if (low === prefix) return '';
        if (!low.startsWith(prefix + ' ')) return null;
        return t.slice(prefix.length + 1).trim();
    }

    return { handlePlayCommand, matchPlayCommand, NS: PLAY_NS };
}


/** Bikin gambar polos via ffmpeg — tanpa jaringan, tanpa dependency baru. */
async function probeImage(color) {
    const out = tmpFile('jpg');
    await execFileAsync('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', `color=c=${color}:s=400x400`,
        '-frames:v', '1', out,
    ], { timeout: 30000 });
    const buf = fs.readFileSync(out);
    safeUnlink(out);
    return buf;
}


// ============================================================
//  MENU CAROUSEL
// ============================================================
//
// Struktur pengiriman di bawah ini BUKAN tebakan: dari 4 varian yang diuji
// lewat .ctest di device sungguhan, yang dirender WhatsApp adalah
// "viewOnce + binary node native_flow[name=quick_reply]". Varian itulah yang
// dipakai persis di sini. Jangan diubah tanpa uji ulang.
//
// Tiap kartu = InteractiveMessage mini: header gambar + body + 3 quick_reply.
// Tombolnya mengirim id "menu_<sub>", dan <sub> itu sama persis dengan
// argumen ".menu <sub>" yang sudah ada, jadi isinya dipakai ulang.

const MENU_IMAGE_DIR = process.env.MENU_IMAGE_DIR || './menu';
const MENU_MEDIA_TTL_MS = 30 * 60 * 1000;
const menuMediaCache = new Map(); // path -> { media, ts }

/**
 * Siapkan gambar kartu. Hasil upload di-cache 30 menit karena tiap .menu
 * meng-upload 3 gambar, dan itu berat kalau bot jalan di HP.
 * Kalau file tidak ada, dipakai gambar polos supaya menu tetap muncul.
 */
async function uploadMenuMedia(sock, file, fallbackColor) {
    let buffer;
    try {
        buffer = fs.readFileSync(file);
    } catch {
        console.warn('[menu] gambar kartu tidak ada:', file, '- pakai warna polos');
        buffer = await probeImage(fallbackColor);
    }
    const prepared = await prepareWAMessageMedia({ image: buffer }, { upload: sock.waUploadToServer });
    return prepared.imageMessage;
}
// Setelah 20 menit, gambar di-upload ulang di belakang layar (yang lama masih dipakai
// sampai yang baru jadi), jadi .menu cuma nunggu upload kalau 30 menit gak dipakai.
const MENU_MEDIA_SEGAR_MS = 20 * 60 * 1000;
function menuCardMedia(sock, file, fallbackColor) {
    const now = Date.now();
    const c = menuMediaCache.get(file);
    if (c && now - c.ts < MENU_MEDIA_TTL_MS) {
        if (now - c.ts > MENU_MEDIA_SEGAR_MS && !c.segerin) {
            c.segerin = true;
            uploadMenuMedia(sock, file, fallbackColor)
                .then(m => { menuMediaCache.set(file, { media: Promise.resolve(m), ts: Date.now() }); })
                .catch(e => { c.segerin = false; console.warn('[menu] upload ulang gambar gagal:', e.message); });
        }
        return c.media;
    }
    // Belum ada / kedaluwarsa: upload sekarang. Promise-nya langsung disimpen biar
    // .menu yang barengan gak upload gambar yang sama dua kali.
    const entry = { media: uploadMenuMedia(sock, file, fallbackColor), ts: now };
    menuMediaCache.set(file, entry);
    entry.media.catch(() => { if (menuMediaCache.get(file) === entry) menuMediaCache.delete(file); });
    return entry.media;
}

/** Buang cache gambar — dipanggil kalau pengiriman gagal (URL media kadaluarsa). */
function clearMenuMediaCache() { menuMediaCache.clear(); }

// Tombol kartu: id "menu_<sub>" dibaca handler .menu, id ".ping" langsung
// dieksekusi sebagai command (id tombol diperlakukan sama seperti teks).
const MENU_CARDS = [
    {
        file: '1.jpg', color: '0xC62828',
        title: '🎬 Media',
        body: 'Lempar link YT, TikTok, IG, FB, Spotify, langsung aku ambilin. Plus sticker (yang bisa ngomong juga) sama edit video.',
        footer: 'geser 👉',
        buttons: [
            { text: '🎬 Download', id: 'menu_dl' },
            { text: '🖼 Sticker', id: 'menu_sticker' },
            { text: '✂️ Edit video', id: 'menu_vid' },
        ],
    },
    {
        file: '2.jpg', color: '0x1565C0',
        title: '🛠 Alat',
        body: 'Hapus background, bikin HD, meme, ngobrol sama AI, sampai ngurus member grup.',
        footer: 'geser lagi 👉',
        buttons: [
            { text: '🎨 Edit foto', id: 'menu_img' },
            { text: '🤖 AI', id: 'menu_ai' },
            { text: '👥 Grup', id: 'menu_grup' },
        ],
    },
    {
        file: '3.jpg', color: '0x2E7D32',
        title: '🧰 Lainnya',
        body: 'Upload file jadi link, intip foto sekali-lihat, cek status bot, atau liat semua perintah sekaligus.',
        footer: 'satu lagi 👉',
        buttons: [
            { text: '🧰 Lainnya', id: 'menu_lainnya' },
            { text: '📜 Semua perintah', id: 'menu_all' },
            { text: '🏓 Ping', id: '.ping' },
        ],
    },
    {
        // Gambar: menu/4.jpg kalau ada, kalau gak ada pakai cuplikan game dari repo.
        file: '4.jpg', cadangan: path.join(__dirname, 'assets', 'menu-game.jpg'), color: '0x6A1B9A',
        title: '🎮 Game',
        body: 'Main langsung di chat: kucing lari di atap, bertahan dari zombie, atau catur lawan bot / temen (papannya langsung kehubung).',
        footer: BOT_NAME,
        buttons: [
            { text: '🐱 Akane Run', id: '.akanerun' },
            { text: '🧟 Dead Floor', id: '.zombie' },
            { text: '♟ Catur', id: '.chess' },
        ],
    },
];

async function buildMenuCards(sock) {
    // gambar 4 kartu di-upload barengan, bukan satu-satu
    const gambarKartu = await Promise.all(MENU_CARDS.map(c => {
        const fileMenu = MENU_IMAGE_DIR + '/' + c.file;
        const gambar = !fs.existsSync(fileMenu) && c.cadangan && fs.existsSync(c.cadangan) ? c.cadangan : fileMenu;
        return menuCardMedia(sock, gambar, c.color);
    }));
    const cards = [];
    for (const [i, c] of MENU_CARDS.entries()) {
        const imageMessage = gambarKartu[i];
        cards.push({
            header: { title: c.title, hasMediaAttachment: true, imageMessage },
            body: { text: c.body },
            footer: { text: c.footer },
            nativeFlowMessage: {
                buttons: c.buttons.map(b => ({
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id }),
                })),
            },
        });
    }
    return cards;
}

/**
 * Kirim menu carousel.
 * @throws kalau gagal — pemanggil harus menyiapkan fallback ke menu teks.
 */
async function sendMenuCarousel(sock, jid, quoted, bodyText) {
    const isPrivate = !jid.endsWith('@g.us');

    const send = async () => {
        const cards = await buildMenuCards(sock);
        const inner = {
            messageContextInfo: { deviceListMetadataVersion: 2, deviceListMetadata: {} },
            interactiveMessage: {
                body: { text: bodyText || `*${BOT_NAME}*\n👉 Geser kartunya, terus pencet kategorinya` },
                footer: { text: `${BOT_NAME} · versi teks: .menu all` },
                header: { hasMediaAttachment: false },
                carouselMessage: { cards, messageVersion: 1 },
            },
        };
        const waMsg = generateWAMessageFromContent(jid, { viewOnceMessage: { message: inner } }, {
            userJid: sock.user?.id,
            quoted,
        });

        // Node persis seperti VARIAN 2 yang terbukti render.
        const nodes = [{
            tag: 'biz', attrs: {},
            content: [{
                tag: 'interactive', attrs: { type: 'native_flow', v: '1' },
                content: [{ tag: 'native_flow', attrs: { name: 'quick_reply' } }],
            }],
        }];
        if (isPrivate) nodes.unshift({ tag: 'bot', attrs: { biz_bot: '1' } });

        await sock.relayMessage(jid, waMsg.message, {
            messageId: waMsg.key.id,
            additionalNodes: nodes,
        });
    };

    try {
        await send();
    } catch (e) {
        // URL media hasil cache bisa kadaluarsa. Buang cache lalu coba sekali lagi
        // sebelum menyerah ke menu teks.
        console.warn('[menu] carousel gagal, upload ulang gambar lalu coba lagi:', e.message);
        clearMenuMediaCache();
        await send();
    }
}

// ============================================================
//  BAGIAN 7 — FACTORY & EXPORTS
// ============================================================

/**
 * Bikin semuanya sekaligus. Ini cara terpendek memakai file ini dari bot.js.
 *
 *     const nf = NativeFlow.createNativeFlow({ media: { ... }, config: { layout: 'select' } });
 *
 *
 * @returns {{ sessions, router, handle, handlePlayCommand, matchPlayCommand, destroy }}
 */
function createNativeFlow({ media, config = {}, session = {}, debug = false } = {}) {
    const sessions = new SessionStore({
        ttlMs: session.ttlMs || 5 * 60 * 1000,
        maxEntries: session.maxEntries || 300,
    });
    const router = new InteractiveRouter({ sessions, debug });
    const play = registerPlay({ router, sessions, media, config });

    return {
        sessions,
        router,
        handle: (ctx) => router.handle(ctx),
        handlePlayCommand: play.handlePlayCommand,
        matchPlayCommand: play.matchPlayCommand,
        register: (ns, spec) => router.register(ns, spec),
        destroy: () => sessions.destroy(),
    };
}

return {
    // factory
    createNativeFlow,
    // kelas & builder
    SessionStore,
    InteractiveRouter,
    InteractiveError,
    LIMITS,
    sendInteractive,
    compileOne,
    foldOverflow,
    truncate,
    encodeUrlRowId,
    decodeUrlRowId,
    // parser
    extractInteractiveId,
    extractPlainText,
    unwrapMessage,
    // kartu
    buildNowPlayingImage,
    buildNowPlayingImageSafe,
    secsToClock,
    // media default
    defaultMedia,
    registerPlay,
    sendMenuCarousel,
    clearMenuMediaCache,
    /** Upload gambar carousel duluan (pas bot nyala / barengan kirim kartu info). */
    siapinMenu: (sock) => buildMenuCards(sock).then(() => {}),
};
})();

// Downloader bot ini disuntikkan ke NativeFlow. dlAudioAnyMethod dan dlYT sudah
// punya rantai fallback multi-client + cookies, jauh lebih tahan blokir YouTube
// daripada implementasi default di dalam blok di atas.
//
// cleanupDir sengaja no-op: kirimAudio()/kirimVideo() sudah memanggil clean(p)
// di blok finally masing-masing, jadi menghapus lagi di sini = penghapusan ganda.
const nf = NativeFlow.createNativeFlow({
    debug: false,
    config: { layout: 'player', maxResults: 5, replaceCard: true },
    session: { ttlMs: 5 * 60 * 1000, maxEntries: 200 },
    media: {
        search: async (q) => {
            const hasil = await yts(q);
            return hasil.videos?.[0] || null;
        },
        // Dipakai mode player: ambil beberapa kandidat sekaligus supaya ⏮/⏭
        // punya sesuatu untuk dinavigasi. Live stream dibuang (seconds = 0).
        searchMany: async (q, n) => {
            const hasil = await yts(q);
            return (hasil.videos || []).filter(v => v && v.seconds > 0).slice(0, n);
        },
        canonicalUrl: ytCanonicalUrl,
        thumbUrl: ytThumbUrl,
        downloadAudio: async (url) => ({ path: await dlAudioAnyMethod(url), dir: null }),
        downloadVideo: async (url, { quality }) => {
            const r = await dlYT(url, quality);
            return { path: r.path, dir: null };
        },
        cleanupDir: async () => {},
    },
});

const pendingDownloads = new Map();
const PENDING_TTL_MS   = 5 * 60 * 1000; // menu basi setelah 5 menit
function genToken() { return Math.random().toString(36).slice(2, 8); }

// ── Penyedia .rb (hapus background), dicoba berurutan ───────────────────────
// 1. poof.bg  — gratis 100 gambar/bulan, resolusi penuh (header x-api-key)
// 2. bgclear  — gratis tanpa batas bulanan, ukuran preview (sisi terpanjang
//               maks 800px), maks 10 request/menit (header Bearer)
// 3. remove.bg — key lama (layanannya pindah ke Canva per 1 Des 2026)
function rbImageForm(field, buf, extra = {}) {
    const form = new FormData();
    form.append(field, buf, { filename: 'image.jpg', contentType: 'image/jpeg' });
    for (const [k, v] of Object.entries(extra)) form.append(k, v);
    return form;
}
const RB_PROVIDERS = [
    { name: 'poof.bg', url: 'https://api.poof.bg/v1/remove',
      keys: () => [CFG.POOF_KEY],
      form: (buf) => rbImageForm('file', buf),
      headers: (key) => ({ 'x-api-key': key }) },
    { name: 'bgclear', url: 'https://www.bgclear.ai/api/v1/remove',
      keys: () => [CFG.BGCLEAR_KEY],
      form: (buf) => rbImageForm('image_file', buf, { size: 'preview' }),
      headers: (key) => ({ Authorization: `Bearer ${key}` }) },
    { name: 'remove.bg', url: 'https://api.remove.bg/v1.0/removebg',
      keys: () => [CFG.REMOVEBG_KEY, CFG.REMOVEBG_KEY_2],
      form: (buf) => rbImageForm('image_file', buf, { size: 'auto' }),
      headers: (key) => ({ 'X-Api-Key': key }) },
];

// ── Menu tombol (banner + kredit) ────────────────────────────────────────────
// Banner dipasang sebagai gambar header di atas tombol. Catatan: kalau header
// berisi gambar, WhatsApp/malvin-btns tidak menampilkan `title`, jadi judul
// ditaruh tebal di baris pertama teks. Kalau file banner tidak ada / gagal
// dikirim, menu tetap dikirim tanpa gambar (pakai `title` biasa).
const MENU_BANNER_FILE = path.join(__dirname, 'assets', 'banner.jpg');
const MENU_CREDIT      = 'dibuat oleh tt:@Unity_Enjoyer';
let _menuBanner; // undefined = belum dicek, null = tidak ada
function menuBanner() {
    if (_menuBanner !== undefined) return _menuBanner;
    try {
        _menuBanner = fs.readFileSync(MENU_BANNER_FILE);
    } catch {
        console.warn(`[menu] banner tidak ditemukan (${MENU_BANNER_FILE}), menu dikirim tanpa gambar.`);
        _menuBanner = null;
    }
    return _menuBanner;
}

async function sendMenu(sock, jid, { title, text, buttons }, opts) {
    const footer = `${MENU_CREDIT} · tombol berlaku 5 menit`;
    const banner = menuBanner();
    if (banner) {
        try {
            await sendButtons(sock, jid, { image: { buffer: banner }, text: `*${title}*\n\n${text}`, footer, buttons }, opts);
            return;
        } catch (e) {
            console.warn('[menu] kirim dengan banner gagal, coba tanpa gambar:', e.message);
        }
    }
    await sendButtons(sock, jid, { title, text, footer, buttons }, opts);
}

function cooldown(userId, cmd, secs) {
    const key = `${userId}|${cmd}`;
    const now  = Date.now();
    const last = _cdMap.get(key) || 0;
    const sisa = Math.ceil((last + secs * 1000 - now) / 1000);
    if (sisa > 0) return sisa;   // masih cooldown → return sisa detik
    _cdMap.set(key, now);
    return 0;                    // boleh jalan
}
// Durasi cooldown per command (detik)
const CD = {
    sv:          15,  // sticker bersuara — encode webp + opus + 2x upload
    cl:          15,
    tcl:         15,
    yt:          10,
    yt4k:        20,  // lebih berat (2K/4K) — cooldown lebih panjang dari .yt
    yta:         10,  // audio YouTube — terpisah dari cooldown video
    tt:          10,
    tta:         10,  // audio TikTok — terpisah dari cooldown video
    stt:         15,  // .stt — bisa makan request ScrapTik berbayar (Apify)
    game:        15,  // kirim kartu game HTML
    play:        10,  // preview 60 detik — lebih ringan
    playfull:    15,  // download full + render card video — lebih berat
    magi:        30,
    ai:           5,
    ss:          20,
    stickerly:   10,
    hd:          15,
    rb:          15,
    toanime:     20,
    gen:         30,  // .gen — tiap gambar makan kuota Model Studio
    agi:          5,
    agif:        60,  // .agif — tiap gambar ±1 menit GPU laptop
    storyedit:   45,  // .storyedit — render video ±10–30 dtk di HP
    react:       10,  // .react — sampai 20 pesan stiker sekali jalan
    rch:         10,  // .rch — 1 reaksi akun bot per post saluran (maks 20 post)
    ignotes:     10,  // .ignotes — 1 render ffmpeg ±1 dtk
    layar:       10,  // .igstory / .sleepcall / .tiktokqc / .waiphone / .mlrank — 1 render ffmpeg (cooldown per command)
};

// ============================================================
//  REAKSI STIKER (.addrstik / .react / .delrstik)
// ============================================================
// Fitur WA baru: stiker ditempel ke pesan sebagai reaksi (maks 20 per pesan).
// Formatnya stickerMessage biasa + messageContextInfo.messageAssociation
// { associationType: 11 (STICKER_ANNOTATION), parentMessageKey: pesan yang
// direaksi }, satu pesan per stiker. Sumber: @synacwave/baileys 0.4.4
// (sendStickerReaction); cocok sama enum di skema WA. WA yang belum punya
// fiturnya bisa nampilin beda (belum dicek).
// Stikernya disimpen sebagai file webp, di-upload ulang ke WA tiap 24 jam.
const RSTIK_DIR         = path.join(__dirname, 'data', 'rstik');
const RSTIK_FILE        = path.join(RSTIK_DIR, 'daftar.json');
const RSTIK_MAKS        = 50;
const RSTIK_REAKSI_MAKS = 20;
const RSTIK_UPLOAD_MS   = 24 * 3600 * 1000;
let rstik = {};   // nama → { by, t, animasi }
try { rstik = JSON.parse(fs.readFileSync(RSTIK_FILE, 'utf8')) || {}; } catch { /* belum ada */ }
function simpanRstik() {
    try {
        fs.mkdirSync(RSTIK_DIR, { recursive: true });
        fs.writeFileSync(RSTIK_FILE, JSON.stringify(rstik));
    } catch (e) { console.warn('[rstik] gagal simpan:', e.message); }
}
const _rstikUpload = new Map();   // nama → { sm: stickerMessage hasil upload, t }
// ffmpeg tanpa shell (execFileAsync yang lain ada di dalam NativeFlow, gak kejangkau dari sini).
const execFileP = (bin, args, opt = {}) => new Promise((res, rej) =>
    _execFile(bin, args, { maxBuffer: 1e7, ...opt }, (e, out, err) => e ? rej(new Error(String(err || e.message).slice(-500))) : res(out)));
async function rstikPesan(sock, nama) {
    const c = _rstikUpload.get(nama);
    if (c && Date.now() - c.t < RSTIK_UPLOAD_MS) return c.sm;
    const buf = fs.readFileSync(path.join(RSTIK_DIR, `${nama}.webp`));
    const { stickerMessage } = await prepareWAMessageMedia({ sticker: buf },
        { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 60000 });
    const sm = { ...stickerMessage, isAnimated: !!rstik[nama]?.animasi };
    _rstikUpload.set(nama, { sm, t: Date.now() });
    return sm;
}

// Gambar kecil (frame pertama) tiap stiker buat .reactlibrary. ffmpeg gak bisa
// baca webp animasi, jadi cadangannya ImageMagick (sama kayak .toimg).
async function rstikThumb(nama) {
    const png = path.join(RSTIK_DIR, `${nama}.png`);
    if (fs.existsSync(png)) return png;
    const webp = path.join(RSTIK_DIR, `${nama}.webp`);
    try { await execFileP('ffmpeg', ['-v', 'error', '-y', '-i', webp, '-frames:v', '1', png]); }
    catch { clean(png); await magickRun(`"${webp}[0]" "${png}"`); }
    if (!fs.existsSync(png)) throw new Error('gambar stikernya gak bisa diambil');
    return png;
}
function rstikBuang(nama) {
    for (const ext of ['webp', 'png']) { try { fs.unlinkSync(path.join(RSTIK_DIR, `${nama}.${ext}`)); } catch { /* gak ada */ } }
    _rstikUpload.delete(nama);
}

// Galeri semua stiker reaksi (grid + nama), di-cache sampai daftarnya berubah.
let _rstikGaleriKunci = '';
async function rstikGaleri() {
    const nama = Object.keys(rstik).sort();
    const kunci = nama.map(n => `${n}:${rstik[n].t}`).join('|');
    const out = path.join(RSTIK_DIR, '_galeri.png');
    if (kunci === _rstikGaleriKunci && fs.existsSync(out)) return { out, gagal: [] };
    const isi = [], gagal = [];
    for (const n of nama) {
        try { isi.push([n, await rstikThumb(n)]); }
        catch (e) { gagal.push(n); console.warn(`[rstik] thumbnail ${n} gagal:`, e?.message); }
    }
    if (!isi.length) throw new Error('gambar stikernya gak bisa diambil');
    const KOL = Math.min(5, isi.length), SEL = 200, TINGGI = 236, PAD = 24, ATAS = 96, GBR = 168;
    const W = Math.max(PAD * 2 + KOL * SEL, 560), H = ATAS + Math.ceil(isi.length / KOL) * TINGGI + PAD;
    const ya = await dtYAlign();   // biar posisi tulisan gak naik-turun ngikutin bentuk hurufnya
    const fJudul = path.join(__dirname, 'assets', 'fonts', 'Anton-Regular.ttf');
    const fNama  = path.join(__dirname, 'assets', 'fonts', 'Arimo.ttf');
    const args = ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x111827:s=${W}x${H}:d=1`];
    for (const [, png] of isi) args.push('-i', png);
    const f = [`[0]drawtext=fontfile='${fJudul}':text='REACT LIBRARY':fontsize=44:fontcolor=white:x=${PAD}:y=26${ya},` +
               `drawtext=fontfile='${fNama}':text='${isi.length}/${RSTIK_MAKS}':fontsize=26:fontcolor=0x9ca3af:x=w-tw-${PAD}:y=40${ya}`];
    isi.forEach(([n], i) => {
        const x = PAD + (i % KOL) * SEL, y = ATAS + Math.floor(i / KOL) * TINGGI;
        f[0] += `,drawbox=x=${x + 6}:y=${y}:w=${SEL - 12}:h=${TINGGI - 12}:color=0x1f2937:t=fill` +
                // Nama panjang (maks 20 huruf) dikecilin biar muat di kotaknya.
                `,drawtext=fontfile='${fNama}':text='${n}':fontsize=${Math.min(22, Math.floor(170 / (n.length * 0.56)))}` +
                `:fontcolor=white:x=${x}+(${SEL}-tw)/2:y=${y + GBR + 22}${ya}`;
    });
    f[0] += '[b0]';
    isi.forEach((_, i) => {
        const x = PAD + (i % KOL) * SEL, y = ATAS + Math.floor(i / KOL) * TINGGI;
        f.push(`[${i + 1}]scale=${GBR}:${GBR}:force_original_aspect_ratio=decrease,format=rgba[t${i}]`);
        f.push(`[b${i}][t${i}]overlay=x=${x}+(${SEL}-w)/2:y=${y + 12}+(${GBR}-h)/2[b${i + 1}]`);
    });
    args.push('-filter_complex', f.join(';'), '-map', `[b${isi.length}]`, '-frames:v', '1', out);
    await execFileP('ffmpeg', args);
    _rstikGaleriKunci = kunci;
    return { out, gagal };
}

// ============================================================
//  STORY EDIT (.storyedit) — antrian render
// ============================================================
// Render video makan CPU HP lumayan, jadi dikerjain satu-satu. Lebih dari
// STORY_ANTRI_MAKS yang nunggu → ditolak dulu biar HP gak kewalahan.
const STORY_ANTRI_MAKS = 3;
const STORY_FOTO_MAKS  = 6;
const STORY_VIDEO_MAKS = 60 * 1024 * 1024;
let _storyRantai = Promise.resolve();
let _storyNunggu = 0;
function antriStory(kerja) {
    _storyNunggu++;
    const jalan = _storyRantai.then(kerja).finally(() => { _storyNunggu--; });
    _storyRantai = jalan.catch(() => {});
    return jalan;
}
const STORY_BANTUAN = [
    '🎬 *Story Edit* — bikin video story 9:16 dari foto/video kamu',
    '',
    '*Cara pakai* (pilih salah satu):',
    '• Kirim foto/video (atau album) pakai caption `.storyedit ...`',
    '• Reply foto, video, atau album, terus ketik `.storyedit ...`',
    '',
    '*Format:*',
    '`.storyedit <judul> | <tag1>, <tag2>, <tag3>`',
    'Baris tambahan (opsional):',
    '`by: <nama>` · `search: <teks kolom cari>`',
    '`audio: <judul lagu>` · `mulai: 0:45` (lagu mulai dari detik ke-)',
    '`durasi: 3-15` (detik) · `atas: The` (tulisan kecil di atas judul, `-` buat ngilangin)',
    '',
    '*Contoh:*',
    '.storyedit the waterfall vibes | Healing, Nature, Escape',
    'by: Akane',
    'audio: Message In A Bottle Taylor Swift',
    'durasi: 8',
    '',
    `> maks ${STORY_FOTO_MAKS} foto + 1 video. Tanpa audio: pakai suara asli videonya.`,
    '> audio: judul lagunya dicari di YouTube.',
].join('\n');

// ============================================================
//  MENU TEKS
// ============================================================
// Satu sumber data buat semua tampilan menu (per kategori, .menu all, dan
// fallback kalau carousel gagal). Cuma berisi command yang BENERAN ada di kode
// — menu lama nyebut puluhan command yang gak pernah diimplementasi.
// Format pakai markdown WA (bold, italic, `inline code`) tanpa kotak ASCII
// lebar, biar rapi di layar HP sempit.
const MENU_SECTIONS = [
    { key: 'dl', alias: ['download'], icon: '🎬', title: 'Download', blurb: 'lempar link YT/TT/IG/FB/Spotify', items: [
        ['.yt <link>',       'YouTube, pilih 1080p, 2K/4K, atau MP3 (video bisa dibuka CapCut)'],
        ['.tt <link>',       'TikTok, langsung video (atau slide foto)'],
        ['.tta <link>',      'TikTok, audionya aja (MP3)'],
        ['.ig <link>',       'Instagram, foto & reels'],
        ['.fb <link>',       'Facebook, video & reels'],
        ['.spotify <link>',  'Spotify, lagu/album/playlist'],
        ['.play <judul>',    'Cari lagu, kirim cuplikan 60 detik'],
        ['.playfull <judul>','Cari lagu, kirim utuh + cover'],
        ['.play2 <judul>',   'Player lagu pakai tombol'],
        ['.pin <kata>',      'Foto acak dari Pinterest'],
        ['.pinvid <kata>',   'Cari GIF/video pendek'],
        ['.img <kata>',      'Cari gambar'],
        ['.cl <kata>',       'Cari video YouTube'],
        ['.tcl <kata>',      'Cari video TikTok'],
    ]},
    { key: 'sticker', alias: ['stiker', 's'], icon: '🖼', title: 'Sticker', blurb: 'termasuk yang bisa ngomong', items: [
        ['.s',               'Foto jadi sticker kotak (ditarik, gak dipotong)'],
        ['.s gepeng',        'Sama kayak .s: foto ditarik jadi kotak'],
        ['.s crop',          'Foto dipotong tengahnya jadi kotak (gak gepeng)'],
        ['.s full',          'Foto jadi sticker sesuai bentuk aslinya'],
        ['.vs',              'Video/GIF jadi sticker gerak'],
        ['.sv [detik]',      'Video jadi sticker *bersuara* (maks 30 detik)'],
        ['.svkotak [detik]', 'Kayak .sv, tapi kotak penuh (video dipotong tengahnya)'],
        ['.toimg',           'Sticker jadi foto'],
        ['.tovid',           'Sticker gerak jadi video'],
        ['.brat <teks>',     'Sticker teks gaya "brat"'],
        ['.smeme <atas>|<bawah>', 'Sticker meme dari foto/sticker (emoji bisa)'],
        ['.stickerly <kata>','Cari sticker online'],
        ['.stt <link>',      'Stiker/foto dari komentar TikTok jadi sticker (link komentar, 7x/hari)'],
        ['.addrstik <nama>', 'Simpen sticker buat reaksi (reply sticker-nya)'],
        ['.react <nama> [n]','Tempel sticker jadi reaksi di pesan (reply pesannya, maks 20)'],
        ['.reactlibrary',    'Liat semua sticker reaksi yang kesimpen'],
    ]},
    { key: 'img', alias: ['gambar', 'image'], icon: '🎨', title: 'Edit Foto', blurb: 'hapus bg, HD, meme, filter', items: [
        ['.rb',              'Hapus background'],
        ['.hd',              'Bikin foto lebih tajam (HD)'],
        ['.ocr',             'Ambil tulisan dari foto'],
        ['.imginfo',         'Resolusi & format foto'],
        ['.blur [1-50]',     'Blur'],
        ['.flip [h/v/hv]',   'Cerminin foto'],
        ['.rotate [90/180/270]', 'Putar foto'],
        ['.graysc',          'Hitam putih'],
        ['.enhance [mode]',  'bright, contrast, sharp, vivid'],
        ['.imgfilter <f>',   'sepia, sketch, invert, pixelate, dll'],
        ['.imgcrop <rasio>', '1:1, 16:9, 9:16, 4:3'],
        ['.meme <teks>',     'Bikin meme (ada juga .memetop & .meme2)'],
        ['.teks <teks>',     'Tempel tulisan di foto/video'],
        ['.ignotes <nama>|<pesan>', 'Gambar balasan notes ala IG (foto = foto profilnya)'],
        ['.igstory <nama>|<teks>', 'Gambar story IG (foto = foto profilnya)'],
        ['.sleepcall <nama>|<durasi>|<jam>', 'Gambar layar telepon WA lagi nyambung'],
        ['.tiktokqc <teks>', 'Gambar chat TikTok yang lagi ditekan lama'],
        ['.waiphone <teks>', 'Gambar chat WA iPhone yang lagi ditekan lama'],
        ['.mlrank <nick>|<bintang>', 'Gambar lobby ML pakai banner rank Immortal'],
        ['.toanime',         'Efek kartun'],
        ['.getpp @user',     'Ambil foto profil orang'],
        ['.qr <teks>',       'Bikin QR code'],
        ['.ss <link>',       'Screenshot website'],
    ]},
    { key: 'vid', alias: ['video'], icon: '✂️', title: 'Edit Video', blurb: 'MP3, GIF, volume, filter', items: [
        ['.storyedit <judul>', 'Video story 9:16 dari foto/video/album (ketik .storyedit buat format lengkap)'],
        ['.mp3',             'Ambil suara video jadi MP3 (video biasa atau file video)'],
        ['.gif',             'Video jadi GIF'],
        ['.togif',           'Video jadi GIF (10 detik, ringan)'],
        ['.4k',              'Naikin resolusi ke 1080p'],
        ['.vol <0-50>',      'Atur volume'],
        ['.bw <filter>',     'bw, warm, cold, vintage, vibrant'],
        ['.reverse',         'Puter mundur'],
        ['.noaudio',         'Hapus suara'],
        ['.fps',             'Durasi, resolusi, fps'],
    ]},
    { key: 'ai', alias: [], icon: '🤖', title: 'AI', blurb: 'tanya apa aja, asal jangan PR', items: [
        ['.ai <pesan>',      'Ngobrol sama AI (dia inget obrolannya)'],
        ['.rs',              'Hapus ingatan .ai'],
        ['.magi <tanya>',    '3 AI voting + 1 hakim (bisa pakai foto)'],
        ['.gen <prompt>',    'Bikin gambar, atau edit foto yang direply'],
        ['.agi <pesan>',     'Ngobrol sama JARVIS (AI lokal, bisa pakai foto)'],
        ['.agi reset',       'Hapus ingatan .agi'],
        ['.agif <prompt>',   'JARVIS bikin gambar (bisa pakai foto, ±1 menit)'],
    ]},
    { key: 'grup', alias: ['group'], icon: '👥', title: 'Grup', note: 'admin/owner', blurb: 'buat admin yang capek ngurus member', items: [
        ['.kick @user',      'Keluarin member'],
        ['.mute @user [durasi]', 'Chat orangnya langsung dihapus (cth 10m, 2j, 1d)'],
        ['.unmute @user',    'Cabut mute'],
        ['.mutelist',        'Siapa aja yang lagi di-mute'],
        ['.histori [semua] [jenis]', 'Siapa ganti nama/foto/deskripsi grup (reply chat = yang deket chat itu)'],
        ['.histori ambil',   'Tarik riwayat grup yang lama dari HP utama bot (admin)'],
        ['.add <nomor>',     'Masukin member'],
        ['.promote @user',   'Jadiin admin (owner)'],
        ['.demote @user',    'Copot admin (owner)'],
        ['.tagall',          'Tag semua member'],
        ['.listmember',      'Daftar member'],
        ['.groupinfo',       'Info grup'],
        ['.setname <teks>',  'Ganti nama grup'],
        ['.setdesc <teks>',  'Ganti deskripsi'],
        ['.antilink on/off', 'Kick otomatis yang kirim link'],
        ['.antibug on/off',  'Hapus pesan bug & keluarin pengirimnya'],
        ['.antiranjau on/off', 'Hapus stiker bersuara kencang/gak senonoh + mute pengirimnya (.antiranjau buat opsi lain)'],
        ['.gen on/off',      'Nyalain/matiin .gen di grup'],
        ['.antispam on/off', 'Warn otomatis yang spam'],
        ['.warn @user',      'Kasih warn'],
        ['.resetwarn @user', 'Hapus warn'],
        ['.warnlist',        'Daftar warn'],
        ['.setwarn <n>',     'Berapa warn sebelum di-kick'],
        ['.groupset',        'Lihat setelan grup'],
    ]},
    { key: 'game', alias: ['games'], icon: '🎮', title: 'Game', blurb: 'main langsung di chat (WA Android)', items: [
        ['.game',            'Daftar game + tombolnya'],
        ['.akanerun',        'Akane Run: kucing lari di atap, lompat & dash'],
        ['.zombie',          'Dead Floor: bertahan dari wave zombie di gedung gelap'],
        ['.chess bot',       'Catur lawan bot, main di chat ini'],
        ['.chess @user [1|3|5|10]', 'Ajak orang main catur (grup), pakai timer, papannya langsung kehubung'],
        ['.chess seri',      'Tawarin / terima seri (lawan harus nerima)'],
        ['.chess terima / .chess tolak', 'Jawab ajakan catur'],
        ['.chess papan',     'Minta link papan caturmu lagi'],
        ['.chess nyerah',    'Ngaku kalah'],
    ]},
    { key: 'lainnya', alias: ['other', 'util', 'owner'], icon: '🧰', title: 'Lainnya', blurb: 'upload, view-once, info bot', items: [
        ['.vv',              'Buka foto/video sekali lihat'],
        ['.ul',              'Upload file, dapet link download'],
        ['.tourl',           'Upload foto/video, dapet link'],
        ['.update',          'Catatan update / fitur baru bot (.update semua)'],
        ['.rch <emoji> <link post...>', 'Bot ngasih 1 reaksi ke tiap post saluran WA (maks 20 post)'],
        ['.ping',            'Cek bot nyaut secepet apa'],
        ['.st',              'Status server (RAM, CPU, disk)'],
        ['.rt',              'Udah berapa lama bot nyala'],
        ['.del',             'Hapus pesan bot terakhir'],
        ['.whoiam',          'Info nomor/LID kamu'],
        ['.whoisthis @user', 'Info nomor/LID orang'],
        ['.mute / .unmute',  'Tanpa tag: matiin bot di chat ini (owner)'],
        ['.grouponly on/off','Bot cuma jalan di grup (owner)'],
        ['.clear [n]',       'Hapus n pesan bot (admin)'],
        ['.fixsession <no>', 'Benerin sesi yang rusak (owner)'],
    ]},
];

const fmtUptime = (sec) => {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h ? `${h}j ${m}m` : `${m}m`;
};

// Peta "kata command" → cara pakai, diambil dari MENU_SECTIONS. Dipakai sebagai
// balasan terakhir kalau command dikenal tapi gak ada handler yang jalan (argumen
// kurang, media gak dikirim, bukan admin, dll) — dulu bot diem aja di kasus itu.
const MENU_USAGE = new Map();
for (const sec of MENU_SECTIONS) {
    for (const [usage, desc] of sec.items) {
        for (const part of usage.split(' / ')) {
            const word = part.trim().split(/\s+/)[0].toLowerCase();
            if (word.startsWith('.') && !MENU_USAGE.has(word)) MENU_USAGE.set(word, { usage, desc, sec: sec.key });
        }
    }
}

function findMenuSection(sub) {
    const k = String(sub || '').toLowerCase();
    return MENU_SECTIONS.find(sec => sec.key === k || sec.alias.includes(k)) || null;
}

// Satu kategori: judul + ikon, lalu tiap command "▸ `cmd`  keterangan".
function renderMenuSection(sec) {
    const lines = sec.items.map(([c, d]) => `  ▸ \`${c}\`  ${d}`);
    return `${sec.icon} *${sec.title.toUpperCase()}*${sec.note ? ` _(${sec.note})_` : ''}\n${lines.join('\n')}`;
}

function menuHeader(pushName, sapa = '') {
    const halo = sapa || pick(['mau ngapain?', 'butuh apa hari ini?', 'ada yang bisa dibantu?']);
    return kartu(BOT_NAME.toUpperCase(), [
        pushName ? `Yo ${pushName}, ${halo}` : `Yo, ${halo}`,
        `_nyala ${fmtUptime(process.uptime())}_`,
    ]);
}

function renderMainMenu(pushName) {
    const rows = MENU_SECTIONS.map(sec => `${sec.icon} *${sec.title}*  \`.menu ${sec.key}\`\n     ${sec.blurb}`);
    return menuHeader(pushName) + '\n\n' + rows.join('\n') + '\n\n' +
        '> `.menu all` buat daftar lengkap\n> foto/video: kirim pakai caption perintahnya, atau reply medianya';
}

function renderAllMenu(pushName) {
    return menuHeader(pushName, 'ini semua yang aku bisa:') + '\n\n' + MENU_SECTIONS.map(renderMenuSection).join('\n\n') +
        '\n\n> <...> wajib diisi, [...] boleh dikosongin';
}

// ============================================================

//  BOT START
// ============================================================

let reconnecting     = false; // guard biar reconnect gak numpuk/loop tanpa jeda
let wakeLockDone     = false; // guard biar termux-wake-lock cuma dipanggil sekali (bukan tiap reconnect)
let cacheClearedBoot = false; // guard biar clearCache(startup) cuma sekali pas proses pertama nyala, bukan tiap reconnect

// Cache referensi pesan view-once yang MASUK (in-memory, bukan file). WA ngebuang
// data download (url/directPath/mediaKey) dari salinan media di reply (quotedMessage),
// jadi .vv gak bisa download dari quote — harus dari pesan aslinya pas baru masuk.
// key = id pesan asli (== contextInfo.stanzaId pas di-reply). Maks 50 entri, TTL 1 jam.
// Salinan pesan mentah terakhir (buat .inspect — owner bisa lihat struktur pesan
// format baru WA, mis. sticker bersuara, langsung dari pesan aslinya).
const rawMsgCache = new Map();
const RAW_MSG_MAX = 500; // juga sumber getMessage() buat retry — pesan bot sendiri ikut masuk

// Store counter retry decrypt (interface CacheStore Baileys: get/set/del/flushAll).
// Dibikin sekali di level modul, BUKAN di dalam startBot(), supaya hitungannya
// gak ke-reset tiap reconnect. Entri kedaluwarsa setelah 1 jam (sama dengan
// default Baileys).
const MSG_RETRY_TTL_MS = 60 * 60 * 1000;
// Pesan real-time yang telatnya lebih dari ini gak dibales (command basi).
const STALE_MSG_MS = 10 * 60 * 1000;
const msgRetryCounterCache = (() => {
    const m = new Map();
    const live = (k) => { const e = m.get(k); if (!e) return undefined; if (e.exp < Date.now()) { m.delete(k); return undefined; } return e; };
    return {
        get:      (k) => live(k)?.v,
        set:      (k, v) => { m.set(k, { v, exp: Date.now() + MSG_RETRY_TTL_MS }); if (m.size > 2000) m.delete(m.keys().next().value); },
        del:      (k) => { m.delete(k); },
        flushAll: () => { m.clear(); },
    };
})();
// Pesan "anak" yang nempel ke pesan lain (messageContextInfo.messageAssociation),
// di-index per id pesan induk — WA pakai ini buat album, motion photo, dll., dan
// kemungkinan juga buat suara sticker bersuara.
const rawChildIndex = new Map();
function rawMsgPut(msg) {
    if (!msg?.key?.id) return;
    rawMsgCache.set(msg.key.id, msg);
    if (rawMsgCache.size > RAW_MSG_MAX) rawMsgCache.delete(rawMsgCache.keys().next().value);
    const m = msg.message || {};
    const assoc = m.messageContextInfo?.messageAssociation
               || Object.values(m).find(v => v && typeof v === 'object' && v.messageContextInfo?.messageAssociation)?.messageContextInfo?.messageAssociation;
    const parentId = assoc?.parentMessageKey?.id;
    if (parentId || m.associatedChildMessage) {
        console.log(`[ASSOC] pesan ${msg.key.id} → induk ${parentId || '-'} | tipe ${assoc?.associationType ?? '-'} | isi: ${Object.keys(m).join(', ')}`);
    }
    // Sementara, buat nyari format reaksi stiker WA: catat lengkap reaksi, kaitan
    // pesan selain album, dan pesan yang isinya gak kebaca (field baru yang belum
    // dikenal skema Baileys). Cari di log: [RAWLOG]
    const jenis = Object.keys(m).filter(k => k !== 'messageContextInfo' && k !== 'senderKeyDistributionMessage');
    if (jenis.some(k => /reaction|annotation/i.test(k)) || (assoc && assoc.associationType !== 1) || !jenis.length) {
        const sa = stanzaAttrCache.get(msg.key.id);
        console.log(`[RAWLOG] ${msg.key.id} dari ${msg.key.participant || msg.key.remoteJid} | stanza ${sa ? `${sa.type}/${sa.mediatype}` : '-'} | isi: ${Object.keys(m).join(', ') || '(kosong)'}\n${dumpMsgJson(m).slice(0, 4000)}`);
    }
    if (parentId) {
        if (!rawChildIndex.has(parentId)) rawChildIndex.set(parentId, []);
        rawChildIndex.get(parentId).push(msg);
        if (rawChildIndex.size > RAW_MSG_MAX) rawChildIndex.delete(rawChildIndex.keys().next().value);
    }
}
// Atribut stanza mentah per id pesan (type + mediatype di <enc>). Isinya gak
// kelihatan di objek pesan hasil decode, padahal ini yang dibaca server WA.
// Dipakai .inspect buat nyocokin format sticker bersuara asli vs buatan bot.
const stanzaAttrCache = new Map();
function stanzaAttrPut(node) {
    const id = node?.attrs?.id;
    if (!id) return;
    const encs = Array.isArray(node.content) ? node.content.filter(c => c?.tag === 'enc') : [];
    stanzaAttrCache.set(id, {
        type: node.attrs.type,
        mediatype: [...new Set(encs.map(e => e.attrs?.mediatype).filter(Boolean))].join(',') || '-',
    });
    if (stanzaAttrCache.size > RAW_MSG_MAX) stanzaAttrCache.delete(stanzaAttrCache.keys().next().value);
    // View-once yang isinya ditahan server WA: stanza cuma bawa <unavailable type="view_once…">
    // tanpa <enc>, jadi Baileys gak ngasih isi pesan sama sekali (lihat .vv).
    const un = Array.isArray(node.content) ? node.content.find(c => c?.tag === 'unavailable') : null;
    if (un && String(un.attrs?.type || '').includes('view_once')) {
        voDitahanPut(id);
        console.log(`🙈 [vv] View-once ${id} di ${node.attrs.from || '?'}: WA cuma ngirim tanda (unavailable type=${un.attrs.type}), isinya gak dikirim ke bot.`);
    }
}

// JSON pesan: field biner dipendekin, Long jadi string.
function dumpMsgJson(obj) {
    return JSON.stringify(obj, (k, v) => {
        if (v && typeof v === 'object' && (v instanceof Uint8Array || v.type === 'Buffer' && Array.isArray(v.data)))
            return `<bytes ${v.length ?? v.data.length}>`;
        if (v && typeof v === 'object' && typeof v.low === 'number' && typeof v.high === 'number' && typeof v.toString === 'function')
            return v.toString();
        return v;
    }, 1);
}

// Bedah isi file media (buat .inspect): daftar chunk RIFF (webp) + cari tanda
// data audio yang nyelip di dalamnya.
function analyzeMediaBuffer(buf) {
    const lines = [`Ukuran: ${buf.length} byte`, `Magic: ${buf.subarray(0, 4).toString('latin1').replace(/[^\x20-\x7e]/g, '.')} ${buf.subarray(8, 12).toString('latin1').replace(/[^\x20-\x7e]/g, '.')}`];
    if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
        const counts = new Map(); const order = [];
        const riffEnd = Math.min(buf.readUInt32LE(4) + 8, buf.length);
        let off = 12;
        while (off + 8 <= riffEnd) {
            const id = buf.toString('latin1', off, off + 4);
            const size = buf.readUInt32LE(off + 4);
            if (!counts.has(id)) { counts.set(id, { n: 0, bytes: 0, first: off }); order.push(id); }
            const c = counts.get(id); c.n++; c.bytes += size;
            off += 8 + size + (size & 1);
        }
        lines.push('Chunk RIFF:');
        for (const id of order) { const c = counts.get(id); lines.push(`  ${JSON.stringify(id)} x${c.n}, ${c.bytes} byte, mulai @${c.first}`); }
        lines.push(`Akhir chunk @${off} dari ${buf.length}${off < buf.length ? ` → ada ${buf.length - off} byte DI LUAR RIFF` : ''}`);
        const riffSize = buf.readUInt32LE(4) + 8;
        if (riffSize !== buf.length) lines.push(`Ukuran RIFF di header: ${riffSize} (beda dengan file: ${buf.length})`);
    }
    const sigs = { OggS: 'Ogg', OpusHead: 'Opus', ID3: 'MP3 ID3', ftyp: 'MP4/M4A', fLaC: 'FLAC', WAVE: 'WAV', AAC: 'AAC?' };
    for (const [sig, name] of Object.entries(sigs)) {
        const at = []; let i = -1;
        while ((i = buf.indexOf(sig, i + 1, 'latin1')) !== -1 && at.length < 5) at.push(i);
        if (at.length) lines.push(`Tanda ${name} ("${sig}") di offset: ${at.join(', ')}`);
    }
    return lines.join('\n');
}

const vvCache = new Map();
const VV_CACHE_MAX    = 50;
const VV_CACHE_TTL_MS = 60 * 60 * 1000;
// Id view-once yang isinya ditahan WA (cuma tanda "unavailable" yang nyampe ke bot).
// Dipakai .vv biar bisa bilang alasan yang pasti. Maks 200 id, yang paling lama dibuang.
const voDitahan = new Set();
function voDitahanPut(id) {
    voDitahan.add(id);
    if (voDitahan.size > 200) voDitahan.delete(voDitahan.values().next().value);
}
function vvCachePut(id, entry) {
    const now = Date.now();
    for (const [k, v] of vvCache) { if (now - v.ts > VV_CACHE_TTL_MS) vvCache.delete(k); }
    while (vvCache.size >= VV_CACHE_MAX) vvCache.delete(vvCache.keys().next().value);
    vvCache.set(id, { ...entry, ts: now });
}

async function startBot() {
    // Bersihin cache SEKALI pas proses ini bener-bener baru nyala (bukan tiap
    // reconnect — kalau ikut dibersihin tiap reconnect, file yang lagi diproses
    // command lain pas koneksi putus-nyambung bisa ke-delete).
    if (!cacheClearedBoot) {
        cacheClearedBoot = true;
        clearCache({ isStartup: true });
    }

    // Logger buat Baileys internal (dipassing ke makeWASocket & makeCacheableSignalKeyStore).
    // level 'silent' biar gak spam console tiap event/session — kalau butuh debug
    // koneksi Baileys sendiri (bukan bug di kode bot), ganti ke 'debug' sementara.
    const baileysLogger = pino({ level: 'silent' });

    // Pegang CPU wake lock via Termux:API biar proses gak di-throttle Android
    // pas Termux di-minimize (butuh app Termux:API + `pkg install termux-api`).
    // Best-effort — kalau gagal (termux-api belum ada), bot tetap jalan normal.
    // Cuma dijalanin di Termux (di VPS/PC perintah ini gak ada).
    const isTermux = !!process.env.TERMUX_VERSION || String(process.env.PREFIX || '').includes('com.termux');
    if (!wakeLockDone && isTermux) {
        wakeLockDone = true;
        exec('termux-wake-lock', (err) => {
            if (err) console.log('⚠️ termux-wake-lock gagal (cek: app Termux:API kepasang & `pkg install termux-api`):', err.message);
            else console.log('🔒 termux-wake-lock aktif.');
        });
    }

    const { state, saveCreds } = await useMultiFileAuthState('auth');

    // Fetch versi WA Web terkini dari server WA.
    // Baileys punya versi hardcoded bawaan yang bisa kadaluarsa dan ditolak
    // server WA (nyebabin "Connection Failure" pas decodeFrame). Fetch versi
    // terbaru di sini biar selalu pake versi yang masih diterima server.
    let waVersion;
    try {
        const { version } = await fetchLatestWaWebVersion();
        waVersion = version;
        console.log(`📌 Pakai versi WA: ${waVersion.join('.')}`);
    } catch (e) {
        console.log('⚠️ Gagal fetch versi WA terbaru, pakai default bawaan Baileys:', e.message);
    }

    const sock = makeWASocket({
        auth: {
            creds: state.creds,
            // makeCacheableSignalKeyStore: cache in-memory di depan file-based key
            // store (useMultiFileAuthState nyimpen tiap key sebagai file terpisah
            // di disk — tiap decrypt/encrypt pesan = baca/tulis file). Caching ini
            // ngurangin I/O disk berulang per pesan, yang menurut dokumentasi resmi
            // Baileys mempercepat kirim/terima pesan.
            keys: makeCacheableSignalKeyStore(state.keys, baileysLogger),
        },
        logger:             baileysLogger, // silent -> Baileys gak spam console tiap event
        version:            waVersion, // undefined jika fetch gagal -> Baileys fallback ke default-nya sendiri
        printQRInTerminal:  false,
        // Dipanggil Baileys pas penerima minta kirim ulang (retry receipt) — mis.
        // pesan bot muncul "Menunggu pesan ini" di HP orang. Ambil isi aslinya dari
        // cache; undefined = Baileys skip retry. Dulu selalu balikin pesan kosong,
        // jadi yang terkirim ulang malah pesan kosong. (Pola dari example.ts Baileys.)
        getMessage:         async (key) => rawMsgCache.get(key?.id)?.message || undefined,
        // Counter retry di luar socket biar gak ke-reset tiap reconnect → gak
        // loop decrypt/retry terus (README Baileys: "Improve Retry System").
        msgRetryCounterCache,
        // Status/broadcast gak pernah dipakai bot — skip di level Baileys biar
        // gak di-decrypt sama sekali (hemat CPU/RAM di HP).
        shouldIgnoreJid:    (jid) => isJidBroadcast(jid),
        // Timeout lebih pendek = cepat fail & retry daripada nunggu lama
        connectTimeoutMs:        20000,   // 20 detik koneksi
        defaultQueryTimeoutMs:   20000,   // 20 detik query
        keepAliveIntervalMs:     15000,   // ping tiap 15 detik biar koneksi tetap hidup
        // Kompresi media upload
        generateHighQualityLinkPreview: false,  // skip link preview = lebih cepat
        // Jangan sync history lama = startup lebih cepat
        syncFullHistory: false,
        // Browser string ringkas
        // Companion bergaya Android: sejak update WA Nov 2026, view-once gak dikirim ke
        // perangkat tertaut tipe web (Baileys issue #2930); Browsers.android('13') = workaround
        // yang dilaporkan jalan, butuh pair ulang. Gak jalan di akun WhatsApp Business.
        browser: Browsers.android('13'),
        // Pakai cache metadata grup kita sendiri (lihat getGroupMeta) supaya Baileys
        // gak request metadata ke server WA tiap kali kirim pesan ke grup.
        cachedGroupMetadata: async (jid) => groupMetaCached(jid),
    });

    sock.ev.on('creds.update', saveCreds);

    // Metadata grup berubah (member masuk/keluar, admin berubah, nama/desc diganti)
    // → buang cache biar status admin & daftar member selalu akurat.
    sock.ev.on('groups.update', (updates) => { for (const u of updates || []) if (u?.id) groupMetaCache.delete(u.id); });
    // Sinkron riwayat (pas bot baru ditautkan) bisa bawa perubahan grup lama → ikut dicatat.
    sock.ev.on('messaging-history.set', historiDariRiwayat);
    sock.ev.on('group-participants.update', (u) => { if (u?.id) groupMetaCache.delete(u.id); });

    // ── WATCHDOG: deteksi "zombie connection" ──────────────────────
    // Kasus: WA Linked Devices masih hijau, proses Node gak crash, TAPI
    // messages.upsert gak pernah nembak berjam-jam. Ini artinya WebSocket
    // kelihatan hidup di sisi Baileys (connection.update gak pernah kirim
    // 'close', jadi reconnect logic kita gak pernah kepanggil), padahal
    // koneksinya diem-diem mati (network stall yang gak kedeteksi TCP).
    // Baileys sendiri gak nyediain reconnect otomatis buat kasus ini —
    // harus dicek manual. Dokumentasi resmi Baileys makein sock.ws.readyState
    // buat ngecek status koneksi asli.
    let lastActivityTs = Date.now();
    let watchdogTimer   = null;
    const WATCHDOG_CHECK_MS         = 3  * 60 * 1000; // cek tiap 3 menit
    const WATCHDOG_SILENCE_MS       = 15 * 60 * 1000; // curiga zombie kalau 15 menit gak ada aktivitas SAMA SEKALI
    const WATCHDOG_PROBE_TIMEOUT_MS = 15 * 1000;      // kasih 15 detik buat probe dijawab

    const stopWatchdog = () => {
        if (watchdogTimer) { clearInterval(watchdogTimer); watchdogTimer = null; }
    };
    const startWatchdog = () => {
        stopWatchdog();
        watchdogTimer = setInterval(async () => {
            const idleMs = Date.now() - lastActivityTs;
            if (idleMs < WATCHDOG_SILENCE_MS) return; // masih wajar, chat lagi sepi doang
            console.log(`🐕‍🦺 [WATCHDOG] Gak ada aktivitas socket ${(idleMs / 60000).toFixed(1)} menit. Ngetes koneksi via sendPresenceUpdate...`);
            try {
                await Promise.race([
                    sock.sendPresenceUpdate('available'),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('probe timeout')), WATCHDOG_PROBE_TIMEOUT_MS)),
                ]);
                console.log('🐕‍🦺 [WATCHDOG] Probe sukses, koneksi masih hidup. Reset timer.');
                lastActivityTs = Date.now();
            } catch (e) {
                console.log('🐕‍🦺 [WATCHDOG] Probe gagal/timeout — kemungkinan zombie connection. Paksa putus & reconnect...', e.message);
                stopWatchdog();
                try { sock.end(new Error('watchdog forced reconnect: no activity + probe failed')); } catch {}
            }
        }, WATCHDOG_CHECK_MS);
    };

    // ── CACHE CLEANER TERJADWAL: tiap 2 jam ────────────────────────
    let cacheClearTimer = null;
    const CACHE_CLEAR_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 jam
    const stopCacheClearSchedule = () => {
        if (cacheClearTimer) { clearInterval(cacheClearTimer); cacheClearTimer = null; }
    };
    const startCacheClearSchedule = () => {
        stopCacheClearSchedule();
        cacheClearTimer = setInterval(() => clearCache({ isStartup: false }), CACHE_CLEAR_INTERVAL_MS);
    };

    // Login pakai pairing code (tanpa scan QR) kalau PAIRING_NUMBER diisi di .env.
    // Berguna di VPS: QR di terminal SSH susah di-scan pakai HP yang sama.
    const pairingNumber = env('PAIRING_NUMBER').replace(/\D/g, '').replace(/^0/, '62'); // 08xx → 628xx
    let pairingRequested = false;

    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
        if (qr) {
            if (pairingNumber && !sock.authState.creds.registered) {
                if (!pairingRequested) {
                    pairingRequested = true;
                    sock.requestPairingCode(pairingNumber)
                        .then(code => console.log(`🔑 Pairing code: ${code?.match(/.{1,4}/g)?.join('-') || code}\n   WA > Perangkat tertaut > Tautkan perangkat > Tautkan dengan nomor telepon`))
                        .catch(e => { pairingRequested = false; console.log('⚠️ Gagal minta pairing code:', e.message); });
                }
            } else {
                qrcode.generate(qr, { small: true }); console.log('📱 Scan QR!');
            }
        }
        if (connection === 'close') {
            stopWatchdog();
            stopCacheClearSchedule();
            stopPantauCatur();
            const code = new Boom(lastDisconnect?.error)?.output?.statusCode;
            const reason = Object.keys(DisconnectReason).find(k => DisconnectReason[k] === code) || 'unknown';
            console.log(`🔌 Koneksi putus. Code: ${code} (${reason})`);
            if (code !== DisconnectReason.loggedOut) {
                // Guard biar gak reconnect numpuk kalau 'close' nembak berkali-kali
                // sebelum reconnect sebelumnya selesai (nyebabin flood/loop tanpa jeda,
                // yang bikin bot gak pernah stabil buat bales pesan).
                if (reconnecting) return;
                reconnecting = true;
                setTimeout(() => { reconnecting = false; startBot(); }, 5000);
            } else {
                console.log('❌ Logout. Hapus folder auth & restart.');
            }
        }
        if (connection === 'open') {
            console.log('✅ Bot aktif!');
            lastActivityTs = Date.now();
            startWatchdog();
            startCacheClearSchedule();
            mulaiPantauCatur(sock);
            // .menu pertama gak perlu nunggu upload gambar & ambil cuaca
            NativeFlow.siapinMenu(sock).catch(e => console.warn('[menu] siapin gambar gagal:', e.message));
            ambilCuaca().catch(() => {});
            autoUpdateYtdlp(); // background update, gak ngeblokir
        }
    });

    // ============================================================
    //  MESSAGE HANDLER
    // ============================================================

    // Satu pesan masuk. Dipanggil per pesan dari listener messages.upsert di bawah.
    const handleIncoming = async (msg) => {
        try {
            // Diagnostik delay: bandingin waktu pesan "dikirim" (messageTimestamp dari WA,
            // dalam detik) vs waktu event ini kepanggil di sini (Date.now(), ms).
            // Gap gede di sini = pesan telat sampai ke Baileys (WA server/network),
            // BUKAN kode bot yang lambat. messageTimestamp bisa berupa Long object
            // (dari protobufjs), jadi konversinya defensif.
            const rawTs = msg?.messageTimestamp;
            const tsSec = typeof rawTs === 'number' ? rawTs
                        : (rawTs && typeof rawTs.toNumber === 'function') ? rawTs.toNumber()
                        : Number(rawTs);
            const deliveryDelayMs = Number.isFinite(tsSec) ? (Date.now() - tsSec * 1000) : null;
            lastActivityTs = Date.now(); // ada aktivitas nyata dari socket -> reset watchdog
            dbg('🐛 [DEBUG] messages.upsert nembak. fromMe:', msg?.key?.fromMe, '| jidChat:', msg?.key?.remoteJid, '| ada message:', !!msg?.message, '| deliveryDelayMs:', deliveryDelayMs);
            if (deliveryDelayMs !== null && deliveryDelayMs > 3000) {
                console.log(`🐌 [LAG] Pesan telat ${(deliveryDelayMs/1000).toFixed(1)}s sampai ke Baileys — kemungkinan WA server/jaringan, bukan kode bot.`);
            }
            if (!msg?.message) return;
            // Pesan "notify" yang udah basi (mis. ketahan lama di server) — jangan
            // bales command lama yang orangnya udah lupa.
            if (deliveryDelayMs !== null && deliveryDelayMs > STALE_MSG_MS) {
                console.log(`⏭️  Skip pesan lama (${Math.round(deliveryDelayMs/60000)} menit) dari ${msg.key?.remoteJid}`);
                return;
            }

            const mc = msg.message;

            // Unwrap viewOnce dulu sebelum filter fromMe
            const viewOnceInner =
                mc.viewOnceMessage?.message ||
                mc.viewOnceMessageV2?.message ||
                mc.viewOnceMessageV2Extension?.message || null;
            const isViewOnce = !!viewOnceInner;
            const mcEffective = viewOnceInner || mc;

            // Simpan view-once yang masuk (sebelum filter apa pun) buat dipakai .vv.
            // Di grup/chat yang pesan sementaranya nyala, view-once bisa kebungkus
            // ephemeralMessage dulu — dibuka juga di sini.
            {
                const _voBase  = mc.ephemeralMessage?.message || mc;
                const _voInner = _voBase.viewOnceMessage?.message ||
                                 _voBase.viewOnceMessageV2?.message ||
                                 _voBase.viewOnceMessageV2Extension?.message || null;
                const _voMsg   = _voInner || _voBase;
                const _voMedia = _voMsg.imageMessage || _voMsg.videoMessage;
                if (_voMedia && (_voInner || _voMedia.viewOnce) && msg.key?.id) {
                    vvCachePut(msg.key.id, {
                        msg:  { key: msg.key, message: _voMsg },
                        type: _voMsg.imageMessage ? 'image' : 'video',
                    });
                }
            }

            const jidChat = msg.key.remoteJid;

            // Skip pesan dari bot sendiri biar gak loop,
            // KECUALI bot dan owner adalah orang yang sama (nomor bot = nomor HP owner)
            // — biar owner bisa ketik .menu dari HP sendiri dan bot merespons
            if (msg.key.fromMe) {
                if (jidChat === 'status@broadcast') return; // skip status broadcast
                const botNum     = normNum(sock.user?.id || '');
                const botSelfNum = normNum(CFG.BOT_NUMBER);
                const botSelfLid = normNum(CFG.BOT_LID);
                dbg('🐛 [DEBUG] fromMe check. sock.user.id:', sock.user?.id, '| botNum:', botNum, '| botSelfNum:', botSelfNum, '| botSelfLid:', botSelfLid);
                // Proses pesan dari bot sendiri hanya kalau nomor bot = BOT_NUMBER/BOT_LID
                if (botNum !== botSelfNum && botNum !== botSelfLid) { dbg('🐛 [DEBUG] STOP di fromMe check — nomor gak cocok, pesan diabaikan'); return; }
            }
            const isGroup = jidChat?.endsWith('@g.us');

            // Balasan tap tombol interaktif (malvin-btns). Terverifikasi dari log real device:
            // WA ngirim via templateButtonReplyMessage.selectedId (BUKAN interactiveResponseMessage
            // seperti dugaan awal). Tetap dicek interactiveResponseMessage juga sebagai fallback,
            // kalau-kalau ada versi WA/device lain yang pakai format itu.
            let buttonReplyId = mc.templateButtonReplyMessage?.selectedId || '';
            if (!buttonReplyId) {
                try {
                    const paramsJson = mc.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson;
                    if (paramsJson) buttonReplyId = JSON.parse(paramsJson)?.id || '';
                } catch (e) { console.log('⚠️ [BTN] Gagal parse paramsJson tombol:', e.message); }
            }

            const capRaw  = (mcEffective.imageMessage?.caption || mcEffective.videoMessage?.caption || mc.imageMessage?.caption || mc.videoMessage?.caption || mc.documentMessage?.caption || '').trim();
            const capLow  = capRaw.toLowerCase().trim();
            // Caption foto/video ikut dihitung sebagai teks command, biar semua command
            // media bisa dipakai 2 cara: kirim media + caption, ATAU reply media + ketik.
            // (Dulu cuma sebagian command yang ngecek caption — sisanya diem aja.)
            const text    = buttonReplyId || mc.conversation || mc.extendedTextMessage?.text || capRaw || '';
            const lower   = text.toLowerCase().trim();

            const isImage    = !!mcEffective.imageMessage;
            const isVideo    = !!mcEffective.videoMessage;
            const isGif      = isVideo && !!mcEffective.videoMessage?.gifPlayback;
            const isSticker  = !!mc.stickerMessage;
            const isDocument = !!mc.documentMessage;

            const quoted     = mc.extendedTextMessage?.contextInfo?.quotedMessage;
            const isQVideo   = !!quoted?.videoMessage;
            const isQImage   = !!quoted?.imageMessage;
            const isQGif     = isQVideo && !!quoted?.videoMessage?.gifPlayback;
            const isQSticker = !!quoted?.stickerMessage;

            // ---- Sender identification (robust terhadap LID & multi-device) ----
            // msg.key.participant bisa berupa JID biasa (62xxx@s.whatsapp.net)
            // ATAU LID (xxxxxxx@lid) di WhatsApp Business / fitur privasi grup baru.
            // PENTING: contextInfo.participant itu PENULIS PESAN YANG DI-REPLY, bukan
            // pengirim — jangan pernah dipakai di sini. Dulu dipakai sebagai fallback,
            // akibatnya di DM orang asing yang nge-reply pesan bot dianggap "bot/owner".
            // Pesan fromMe di DM gak punya participant → pengirimnya akun bot sendiri.
            const rawSenderJid = msg.key.fromMe
                ? (msg.key.participant || sock.user?.id || jidChat)
                : (msg.key.participant || jidChat);

            const senderNum = normNum(rawSenderJid);
            const ownerNum  = normNum(CFG.OWNER_NUMBER);
            const ownerLidNum = CFG.OWNER_LID ? normNum(CFG.OWNER_LID) : '';
            const isOwner   = !!ownerNum && senderNum === ownerNum || !!ownerLidNum && senderNum === ownerLidNum;
            // ── ANTI-BUG ─────────────────────────────────────────────────
            // Paling awal (sebelum cek admin, command, dll) biar pesan bug gak
            // sempat diproses. DM: pengirim diblokir. Grup (kalau .antibug on,
            // default nyala): pesan dihapus & pengirim dikeluarin kalau bot admin.
            // Owner & pesan bot sendiri gak dicek.
            if (!msg.key.fromMe && !isOwner) {
                const alasanBug = deteksiBug(mc);
                if (alasanBug) {
                    const grupAktif = !isGroup || global.groupSettings?.[jidChat]?.antiBug !== false;
                    console.warn(`🛡 [antibug] ${fmtJidNum(rawSenderJid)} di ${jidChat}: ${alasanBug}${grupAktif ? '' : ' (antibug grup mati)'}`);
                    if (!grupAktif) return;   // tetap gak diproses, cuma gak ditindak
                    const tindakan = [];
                    if (isGroup) {
                        const pengirimAdmin = await isSenderAdmin(sock, jidChat, rawSenderJid).catch(() => false);
                        if (await botAdminDi(sock, jidChat)) {
                            await sock.sendMessage(jidChat, { delete: msg.key })
                                .then(() => tindakan.push('pesan dihapus'))
                                .catch(e => console.warn('[antibug] gagal hapus', e?.message));
                            if (!pengirimAdmin) {
                                await groupAct(sock, jidChat, [rawSenderJid], 'remove')
                                    .then(() => tindakan.push('pengirim dikeluarin'))
                                    .catch(e => console.warn('[antibug] gagal kick', e?.message));
                            }
                        } else tindakan.push('bot bukan admin, gak bisa hapus');
                    } else {
                        await sock.updateBlockStatus(rawSenderJid, 'block')
                            .then(() => tindakan.push('pengirim diblokir'))
                            .catch(e => console.warn('[antibug] gagal blokir', e?.message));
                    }
                    const kunciLapor = `${jidChat}|${senderNum}`;
                    const terakhir = _bugLapor.get(kunciLapor) || 0;
                    if (ownerNum && Date.now() - terakhir > BUG_LAPOR_JEDA_MS) {
                        _bugLapor.set(kunciLapor, Date.now());
                        if (_bugLapor.size > 500) _bugLapor.delete(_bugLapor.keys().next().value);
                        sock.sendMessage(`62${ownerNum}@s.whatsapp.net`, { text: kartu('🛡 ANTI-BUG', [
                            `👤 Pengirim  ${fmtJidNum(rawSenderJid)}`,
                            `💬 Di  ${isGroup ? 'grup ' + jidChat : 'chat pribadi'}`,
                            `⚠️ Ciri  ${alasanBug}`,
                            `✅ Tindakan  ${tindakan.join(', ') || '-'}`,
                        ]) }).catch(e => console.warn('[antibug] gagal lapor owner', e?.message));
                    }
                    return;
                }
            }
            // ── MUTE MEMBER: hapus pesan orang yang di-.mute ──────────
            // Sengaja sebelum await apa pun (cek admin dll) biar pesannya cepet ilang.
            // Command dari orang yang di-mute juga gak dijalanin.
            // key.participantAlt (Baileys 7) = ID lain pengirim (LID ↔ nomor), ikut dicek.
            // Owner cuma bisa kena mute dari anti ranjau, dan perintahnya (.xxx) tetap
            // jalan biar gak kekunci (mis. masih bisa .antiranjau off).
            let muteKena = isGroup && !msg.key.fromMe &&
                (cariMute(jidChat, senderNum) || (msg.key.participantAlt && cariMute(jidChat, normNum(msg.key.participantAlt))));
            if (muteKena && isOwner && (muteKena.by !== 'antiaudio' || lower.startsWith('.'))) muteKena = null;
            if (muteKena) {
                // Lagi di-mute 5 detik dari anti-audio tapi masih ngirim stiker bersuara
                // → langsung naik jadi mute 1 menit (+ video peringatan lagi).
                if (muteKena.by === 'antiaudio' && antiAudio.grup[jidChat] && audioStikerDari(mc) &&
                    muteKena.until - Date.now() < AA_MUTE_LANJUT * 1000 / 2) {
                    await hukumAntiAudio(sock, { msg, gid: jidChat, jid: rawSenderJid, num: senderNum,
                        altNum: msg.key.participantAlt ? normNum(msg.key.participantAlt) : '',
                        alasan: 'masih ngirim stiker bersuara pas lagi di-mute' });
                    return;
                }
                const jenis = Object.keys(mc).filter(k => k !== 'messageContextInfo' && k !== 'senderKeyDistributionMessage');
                // protocolMessage (hapus/edit/setelan) & reaksi bukan pesan yang bisa dihapus.
                if (jenis.some(k => k !== 'protocolMessage' && k !== 'reactionMessage')) {
                    sock.sendMessage(jidChat, { delete: msg.key })
                        .catch(e => console.warn('[mute] gagal hapus pesan', fmtJidNum(rawSenderJid), e?.message));
                }
                return;
            }
            const isAdmin   = isGroup ? await isSenderAdmin(sock, jidChat, rawSenderJid) : false;

            // ── ANTI AUDIO: cek stiker bersuara (lihat hukumAntiAudio) ──────
            // Admin & owner juga ikut dicek; cuma pesan bot sendiri yang dilewatin.
            const aaMode = isGroup && !msg.key.fromMe ? antiAudio.grup[jidChat] : null;
            const aaStiker = aaMode ? audioStikerDari(mc) : null;
            if (aaStiker) {
                let alasan = null;
                const sidik = sidikAudioStiker(aaStiker);
                if (aaMode === 'semua') alasan = 'stiker bersuara lagi dilarang di grup ini';
                else if (sidik && antiAudio.blok[sidik]) alasan = 'ngirim stiker bersuara yang udah ditandai admin';
                else if (sidik && antiAudio.izin[sidik]) { /* udah dibiarin admin */ }
                else if (sidik && tinjauanAktif(sidik)) {
                    // Lagi nunggu dinilai admin → cukup dicatat.
                    await kirimTinjauan(sock, { gid: jidChat, sidik, as: aaStiker, msg, jid: rawSenderJid, num: senderNum,
                        alt: msg.key.participantAlt ? normNum(msg.key.participantAlt) : '' });
                } else {
                    const f = tmp('ogg');
                    try {
                        const abuf = await downloadBuffer({ message: { audioMessage: aaStiker.audio }, key: msg.key }, aaStiker.audio, 'audio');
                        fs.writeFileSync(f, abuf);
                        const u = await ukurAudioKencang(f);
                        if (u.kena) alasan = 'ngirim stiker bersuara kencang frekuensi tinggi';
                        console.log(`[antiaudio] cek ${fmtJidNum(rawSenderJid)}: total ${u.mean} dB, >3kHz ${u.hf} dB (${u.rel.toFixed(1)}) → ${u.kena ? 'KENA' : 'aman'}`);
                        // Gak kencang tapi belum pernah dinilai → admin yang nentuin.
                        if (!u.kena && sidik) {
                            await kirimTinjauan(sock, { gid: jidChat, sidik, as: aaStiker, msg, jid: rawSenderJid, num: senderNum,
                                alt: msg.key.participantAlt ? normNum(msg.key.participantAlt) : '', audioBuf: abuf, ukur: { mean: u.mean, hf: u.hf } });
                        }
                    } catch (e) {
                        // Suaranya gak bisa diambil (mis. media stiker lama udah kedaluwarsa
                        // di server WA) → tetap minta admin nilai, biar gak lolos diam-diam.
                        console.warn('[antiaudio] gagal ngecek audio stiker:', e?.message);
                        if (sidik && !tinjauanAktif(sidik)) {
                            await kirimTinjauan(sock, { gid: jidChat, sidik, as: aaStiker, msg, jid: rawSenderJid, num: senderNum,
                                alt: msg.key.participantAlt ? normNum(msg.key.participantAlt) : '' }).catch(e2 => console.warn('[antiaudio] gagal kirim penilaian:', e2?.message));
                        }
                    } finally { clean(f); }
                }
                if (alasan) {
                    await hukumAntiAudio(sock, { msg, gid: jidChat, jid: rawSenderJid, num: senderNum,
                        altNum: msg.key.participantAlt ? normNum(msg.key.participantAlt) : '', alasan });
                    return;
                }
            }

            // ── ANTI RANJAU: admin blokir / lepas stiker di chat pribadi (.s / .b) ──
            // Sebelum GROUP_ONLY guard (admin biasa juga harus bisa jawab di DM).
            // Stikernya diambil dari: reply pesan penilaian dari bot, reply stiker
            // bersuaranya langsung, atau stiker bersuara yang barusan (≤10 menit)
            // dikirim orang ini ke bot. Selain itu .s tetap perintah sticker biasa.
            if (!isGroup) {
                const kirimDM = (t) => sock.sendMessage(jidChat, { text: t }, { quoted: msg }).catch(() => {});
                const idku = [senderNum, msg.key.remoteJidAlt ? normNum(msg.key.remoteJidAlt) : ''].filter(Boolean);
                const stDM = audioStikerDari(mc);
                const sidikDM = stDM ? sidikAudioStiker(stDM) : null;
                if (sidikDM) {
                    // Cuma yang berhak nilai yang dikasih tau statusnya; orang lain dibiarin kayak biasa.
                    if (await bolehNilaiStiker(sock, { isOwner, ids: idku })) {
                        _aaStikerDM.set(senderNum, { sidik: sidikDM, t: Date.now() });
                        if (_aaStikerDM.size > 200) _aaStikerDM.delete(_aaStikerDM.keys().next().value);
                        const st = antiAudio.blok[sidikDM] ? '🚫 diblokir' : antiAudio.izin[sidikDM] ? '✅ dibiarin'
                            : tinjauanAktif(sidikDM) ? '⏳ lagi nunggu dinilai' : '⚪ belum pernah dinilai';
                        await kirimDM(`💣 Stiker ini: *${st}*\n> reply stikernya (atau langsung ketik) .s = blokir, .b = biarin / lepas blokir`);
                        return;
                    }
                } else if (lower === '.s' || lower === '.b') {
                    const ci = mc.extendedTextMessage?.contextInfo;
                    let sidik = null;
                    if (ci?.stanzaId) {
                        sidik = antiAudio.dmIdx[ci.stanzaId] ||
                            sidikAudioStiker(audioStikerDari(rawMsgCache.get(ci.stanzaId)?.message) || audioStikerDari(ci.quotedMessage));
                    } else if (!isImage && !isVideo) {
                        const ingat = _aaStikerDM.get(senderNum);
                        if (ingat && Date.now() - ingat.t <= AA_STIKER_DM_MS) sidik = ingat.sidik;
                    }
                    if (sidik) {
                        const t = tinjauanAktif(sidik);
                        if (!(await bolehNilaiStiker(sock, { isOwner, ids: idku, gid: t?.gid }))) {
                            await kirimDM(t ? '🙅 Kamu bukan admin di grup asal stiker ini.' : '🙅 Cuma admin grup yang anti ranjaunya nyala yang bisa ngatur stiker.');
                            return;
                        }
                        _aaStikerDM.delete(senderNum);
                        const blokir = lower === '.s';
                        if (!t && (blokir ? antiAudio.blok[sidik] : antiAudio.izin[sidik])) {
                            await kirimDM(blokir ? 'ℹ️ Stiker ini udah diblokir.' : 'ℹ️ Stiker ini udah dibiarin.');
                            return;
                        }
                        const lepas = !blokir && !!antiAudio.blok[sidik];
                        const n = await putusTinjauan(sock, { sidik, blokir, oleh: senderNum });
                        console.log(`[antiaudio] ${fmtJidNum(rawSenderJid)} ${blokir ? 'BLOKIR' : lepas ? 'LEPAS blokir' : 'biarin'} stiker (${n} pengirim ditindak)`);
                        await kirimDM(blokir
                            ? `🚫 Stiker diblokir.${n ? ` ${n} pengirim di grup udah ditindak (stiker dihapus + di-mute).` : ''}\n> ke depannya siapa pun yang ngirim stiker ini langsung kena`
                            : lepas ? '✅ Blokirnya dicabut. Stiker ini sekarang dibiarin di semua grup.\n> yang udah kena mute gak otomatis dilepas, pakai .unmute kalau perlu'
                            : '✅ Oke, stiker ini dibiarin. Gak bakal ditanyain lagi.');
                        return;
                    }
                }
            }

            if (!chatHistory[jidChat]) chatHistory[jidChat] = [];

            dbg('🐛 [DEBUG] Lolos fromMe filter. text:', JSON.stringify(text), '| isGroup:', isGroup, '| isOwner:', isOwner, '| senderNum:', senderNum, '| ownerNum:', ownerNum);

            // ── GROUP ONLY GUARD ──────────────────────────────────────────
            // Kalau CFG.GROUP_ONLY=true, bot hanya merespons di grup.
            // Owner tetap bisa pakai di DM.
            // Pengecualian: pemain catur multiplayer — papannya dikirim ke chat pribadi,
            // jadi .cm / .chess dari situ harus tetap jalan (perintah lain tetap ditolak).
            const pemainCaturDiDM = !isGroup && /^\.(cm|chess|catur)(\s|$)/.test(lower) &&
                !!caturDari(pemainDariJid([rawSenderJid, msg.key.fromMe ? null : msg.key.remoteJidAlt]).ids);
            if (CFG.GROUP_ONLY && !isGroup && !isOwner && !pemainCaturDiDM) {
                dbg('🐛 [DEBUG] STOP di GROUP_ONLY guard — bukan grup & bukan owner');
                // Balas kalau ada teks command (awalan .) — pakai text atau capRaw
                const rawText = (text || capRaw || '').trim();
                if (rawText.startsWith('.')) {
                    await sock.sendMessage(jidChat, { text: CFG.GROUP_ONLY_MSG }, { quoted: msg });
                }
                return;
            }

            // ---- Helpers ----
            const logBot = (sent) => {
                if (!sent?.key?.id) return;
                if (!botMsgLog[jidChat]) botMsgLog[jidChat] = [];
                botMsgLog[jidChat].push({ key: { ...sent.key, fromMe: true } });
                if (botMsgLog[jidChat].length > 200) botMsgLog[jidChat] = botMsgLog[jidChat].slice(-200);
            };

            const balas      = async (teks) => { const s = await sock.sendMessage(jidChat, { text: teks }, { quoted: msg }); logBot(s); };

            // Target command grup: @mention dulu, kalau gak ada → penulis pesan yang di-reply.
            // (mentionedJid hasil decode protobuf selalu array — kosong pun tetap [] yang
            // truthy — jadi pola `mentionedJid || [participant]` gak pernah jatuh ke reply.)
            const targetsFromMsg = () => {
                const ci = mc.extendedTextMessage?.contextInfo;
                const m  = (ci?.mentionedJid || []).filter(Boolean);
                return m.length ? m : (ci?.participant ? [ci.participant] : []);
            };

            // ── MUTE GUARD — harus sebelum semua command ──────────────
            if (!global.mutedChats) global.mutedChats = new Set();
            // .mute / .unmute — owner only
            if ((lower === '.mute' || lower === '.unmute') && isOwner) {
                if (lower === '.mute') {
                    global.mutedChats.add(jidChat);
                    await balas('🔇 Oke, aku diem dulu di chat ini. Ketik .unmute kalau kangen');
                } else {
                    global.mutedChats.delete(jidChat);
                    await balas('🔊 Aku balik lagi di chat ini!');
                }
                return;
            }
            // Blokir semua command kalau mute aktif (kecuali owner biar bisa unmute)
            if (global.mutedChats.has(jidChat) && !isOwner) return;

            // .mute @user [durasi] / .unmute @user / .mutelist — admin grup.
            // (.mute & .unmute TANPA tag tetap fitur lama di atas: bot diem di chat ini, owner.)
            if (/^\.(mute|unmute)(\s|$)/.test(lower) || lower === '.mutelist') {
                if (!isGroup) { await balas('👥 Ini cuma bisa di grup.'); return; }
                if (!(isOwner || isAdmin)) { await balas('🙅 Ini khusus admin grup'); return; }
                const kirimTag = async (teks, mentions) => { const s = await sock.sendMessage(jidChat, { text: teks, mentions }, { quoted: msg }); logBot(s); };

                if (lower === '.mutelist') {
                    const list = Object.entries(muteAktif(jidChat));
                    if (!list.length) { await balas('🔊 Gak ada yang lagi di-mute di grup ini.'); return; }
                    await kirimTag(kartu('LAGI DI-MUTE 🔇', list.map(([j, v]) =>
                        `▸ @${jidUser(j)}  ${v.until ? `sisa ${lamaMute(Math.ceil((v.until - Date.now()) / 1000))}` : 'sampai di-unmute'}`
                    ), 'cabut pakai .unmute @orangnya'), list.map(([j]) => j));
                    return;
                }

                const unmute = lower.startsWith('.unmute');
                let meta = null;
                try { meta = await getGroupMeta(sock, jidChat); } catch {}
                // Bot sendiri gak ikut di-mute kalau ke-tag (dicocokin ke semua ID-nya di data grup).
                const selfIds = [sock.user?.id, sock.user?.lid, CFG.BOT_NUMBER, CFG.BOT_LID].filter(Boolean).map(normNum);
                const selfP = meta?.participants.find(x => idPeserta(x).some(i => selfIds.includes(i)));
                const self = [...selfIds, ...idPeserta(selfP)];
                const targets = [...new Set((mc.extendedTextMessage?.contextInfo?.mentionedJid || []).filter(Boolean))]
                    .filter(j => !self.includes(normNum(j)));
                if (!targets.length) {
                    await balas(unmute
                        ? caraPakai('.unmute @orangnya')
                        : caraPakai('.mute @orangnya [durasi]', 'Contoh: .mute @budi 10m · durasi: 30s, 10m, 2j, 1d · tanpa durasi = sampai di-unmute'));
                    return;
                }

                if (unmute) {
                    const g = muteAktif(jidChat);
                    const lepas = [];
                    for (const t of targets) {
                        const n = normNum(t);
                        for (const [k, v] of Object.entries(g)) if (k === t || v.ids.includes(n)) { delete g[k]; lepas.push(t); }
                    }
                    if (!Object.keys(g).length) delete muteData[jidChat];
                    if (!lepas.length) { await balas('🤷 Orangnya emang gak lagi di-mute.'); return; }
                    simpanMute();
                    const uniq = [...new Set(lepas)];
                    await kirimTag(`🔊 ${uniq.map(j => '@' + jidUser(j)).join(' ')} udah bisa ngomong lagi.`, uniq);
                    return;
                }

                const sisa = text.replace(/^\.mute/i, '').replace(/@\S+/g, '').trim();
                const detik = sisa ? parseDurasi(sisa) : 0;
                if (detik === null) { await balas(caraPakai('.mute @orangnya [durasi]', 'Durasi: 30s, 10m, 2j, 1d (maks 30 hari) · tanpa durasi = sampai di-unmute')); return; }
                const kena = [], lewat = [];
                for (const t of targets) {
                    const p = meta?.participants.find(x => idPeserta(x).includes(normNum(t)));
                    const ids = [...new Set([normNum(t), ...idPeserta(p)])];
                    const ownerT = (ownerNum && ids.includes(ownerNum)) || (ownerLidNum && ids.includes(ownerLidNum));
                    // Owner gak bisa di-mute; admin grup cuma bisa di-mute sama owner.
                    if (ownerT || (p?.admin && !isOwner)) { lewat.push(t); continue; }
                    (muteData[jidChat] ||= {})[t] = { ids, until: detik ? Date.now() + detik * 1000 : 0, by: senderNum };
                    kena.push(t);
                }
                if (kena.length) simpanMute();
                const botAdmin = kena.length ? await botAdminDi(sock, jidChat) : null;
                const tag = (arr) => arr.map(j => '@' + jidUser(j)).join(' ');
                await kirimTag([
                    kena.length && `🔇 ${tag(kena)} di-mute ${detik ? `selama *${lamaMute(detik)}*` : '*sampai di-unmute*'}. Semua chatnya bakal langsung aku hapus.`,
                    lewat.length && `🙅 ${tag(lewat)} gak bisa di-mute${isOwner ? ' (owner bot)' : ' (admin atau owner)'}.`,
                    botAdmin === false && '⚠️ Tapi aku belum admin di grup ini, jadi chatnya belum bisa kehapus. Jadiin aku admin dulu ya.',
                ].filter(Boolean).join('\n'), [...kena, ...lewat]);
                return;
            }

            // Limit ukuran yang WhatsApp toleransi lewat Baileys.
            // Video: ~64MB hard limit dari WA CDN. Audio: ~16MB. Gambar: ~5MB.
            // kirimVideo otomatis compress kalau kegedean, biar gak kena BAD_FILE_SIZE.
            const WA_VIDEO_LIMIT = 60 * 1024 * 1024; // 60MB safety margin (limit WA ~64MB)
            const WA_AUDIO_LIMIT = 15 * 1024 * 1024; // 15MB
            const WA_IMAGE_LIMIT =  4 * 1024 * 1024; // 4MB

            // Tutorial disesuaikan tipe link — GoFile kasih halaman landing (perlu 1 klik lagi),
            // host lain (Catbox/0x0.st/Transfer.sh/Filebin) link langsung ke file (bisa streaming langsung)
            const cloudTutorial = (host) => host === 'GoFile.io'
                ? 'Buka link-nya, terus pencet tombol *Download* yang ijo.'
                : 'Buka link-nya, videonya bisa langsung ditonton. Mau disimpen? Pencet titik tiga (⋮) atau tahan videonya, pilih *Download*.';

            // Kirim video lewat cloud, BUKAN lewat WhatsApp.
            // Sengaja gak ada langkah compress/re-encode sama sekali: file yang
            // di-upload persis file hasil yt-dlp, jadi kualitasnya sama kayak sumber.
            // Upload-nya streaming dari disk (uploadFileToCloud), jadi file gede
            // gak dibaca penuh ke RAM.
            const kirimVideoCloud = async (p, meta = {}) => {
                const size = p && fs.existsSync(p) ? fs.statSync(p).size : 0;
                if (!size) { await balas('❌ File hasil download-nya kosong. Coba lagi ya.'); clean(p); return; }

                await balas(
                    `⏳ Lagi upload videonya (${sizeMB(size)} MB, kualitas asli)...\n` +
                    `> makin gede makin lama, gak usah kirim ulang perintahnya ya`
                );
                try {
                    const ext  = (path.extname(p) || '.mp4').toLowerCase();
                    const base = String(meta.title || 'video').replace(/[^\w\s-]/g, '').trim().slice(0, 60) || 'video';
                    const fileName = `${base.replace(/\s+/g, '_')}_${Date.now()}${ext}`;
                    const result   = await uploadFileToCloud(p, fileName, videoMime(p));

                    await balas(kartu('VIDEO SIAP ✨', [
                        meta.title && `🎬 ${meta.title}`,
                        `📐 ${[meta.quality, `${sizeMB(size)} MB`, ext.slice(1).toUpperCase()].filter(Boolean).join(' · ')}`,
                        `🔗 ${result.link}`,
                    ], `${cloudTutorial(result.host)}\nDitaruh di ${result.host} biar kualitasnya gak turun`));
                } catch (e) {
                    await balas(gagal(e, 'upload videonya'));
                } finally {
                    clean(p);
                }
            };

            const kirimVideo  = async (p, cap = '') => {
                let filePath = p;
                const origSize = fs.existsSync(p) ? fs.statSync(p).size : 0;

                if (origSize > WA_VIDEO_LIMIT) {
                    await balas(`📦 Videonya ${sizeMB(origSize)} MB, kegedean buat WhatsApp (maks ~60 MB). Aku kirim lewat link aja ya, kualitasnya tetap asli...`);
                    try {
                        const buf = fs.readFileSync(p);
                        // Nama file dari baris pertama caption (biasanya nama sumbernya), dibersihin dari emoji/markdown
                        const rawName  = (cap.split('\n')[0] || 'video').replace(/[^\w\s-]/g, '').trim().slice(0, 40) || 'video';
                        const fileName = `${rawName.replace(/\s+/g, '_')}_${Date.now()}.mp4`;
                        const result   = await uploadToCloud(buf, fileName, 'video/mp4');
                        clean(p);

                        await balas(kartu('VIDEO SIAP ✨', [
                            `📐 ${sizeMB(origSize)} MB · MP4`,
                            `🔗 ${result.link}`,
                        ], `${cloudTutorial(result.host)}\nDitaruh di ${result.host}`));
                    } catch (e) {
                        await balas(gagal(e, 'upload videonya'));
                        clean(p);
                    }
                    return;
                }

                // Pre-compress cuma buat file yang beneran mepet limit WA (60MB) —
                // file yang udah wajar (di bawah ini) dikirim langsung tanpa re-encode lagi,
                // biar gak buang waktu compress yang gak perlu (dan berpotensi gagal).
                const UPLOAD_TARGET = 55 * 1024 * 1024; // 55MB — cuma dipicu kalau udah deket limit 60MB
                let uploadPath = filePath;
                const uploadSize = fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;

                if (uploadSize > UPLOAD_TARGET) {
                    await balas(`⏳ Videonya ${sizeMB(uploadSize)} MB, aku kecilin dulu biar muat di WhatsApp...`);
                    const preComp = tmp('mp4');
                    try {
                        // Hitung bitrate target berdasarkan durasi
                        const durOut  = await cmd(`ffprobe -v quiet -show_entries format=duration -of csv=p=0 "${filePath}" 2>/dev/null`);
                        const durSec  = parseFloat(durOut.trim()) || 60;
                        // Target bitrate = UPLOAD_TARGET bytes*8 bits / durasi
                        const targetBr = Math.floor((UPLOAD_TARGET * 8) / durSec / 1000); // kbps
                        // audioBr tetap 96kbps (minimum acceptable untuk AAC),
                        // videoBr menyesuaikan sisa budget
                        const audioBr  = 96;                                  // constant 96kbps
                        const videoBr  = Math.max(150, targetBr - audioBr);   // min 150kbps video
                        await cmd(
                            `ffmpeg -i "${filePath}" ` +
                            `-vcodec libx264 -b:v ${videoBr}k -preset ultrafast ` +
                            `-vf "scale='min(854,iw)':'min(480,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2" ` +
                            `-acodec aac -b:a ${audioBr}k -ar 44100 ` +
                            `-movflags +faststart "${preComp}" -y`
                        );
                        if (fs.existsSync(preComp) && fs.statSync(preComp).size > 10000) {
                            if (filePath !== p) clean(filePath);
                            uploadPath = preComp;
                            cap += `\n> dikecilin ${sizeMB(uploadSize)} → ${sizeMB(fs.statSync(preComp).size)} MB`;
                        } else {
                            clean(preComp);
                            await balas(`⚠️ Gagal ngecilin videonya, jadi dikirim ukuran aslinya (${sizeMB(uploadSize)} MB). Bisa agak lama.`);
                        }
                    } catch (e) {
                        try { clean(preComp); } catch {}
                        console.warn('[kirimVideo] compress gagal:', (e.message || '').trim().slice(-300)); // ffmpeg nulis error di akhir stderr
                        await balas(`⚠️ Gagal ngecilin videonya, jadi dikirim ukuran aslinya (${sizeMB(uploadSize)} MB). Bisa agak lama.`);
                    }
                }

                try {
                    const s = await sock.sendMessage(jidChat, { video: fs.readFileSync(uploadPath), caption: cap }, { quoted: msg });
                    logBot(s);
                } catch (e) {
                    // Retry sekali kalau timeout
                    if (/timeout/i.test(e.message)) {
                        try {
                            await balas('⏳ Upload-nya kelamaan, aku coba sekali lagi...');
                            const s2 = await sock.sendMessage(jidChat, { video: fs.readFileSync(uploadPath), caption: cap }, { quoted: msg });
                            logBot(s2);
                        } catch (e2) {
                            await balas(`${gagal(e2, `kirim video ${sizeMB(fs.statSync(uploadPath).size)} MB`)}\n> coba video yang lebih pendek`);
                        }
                    } else {
                        await balas(gagal(e, 'kirim video'));
                    }
                } finally {
                    clean(uploadPath);
                    if (uploadPath !== p) clean(p);
                }
            };
            // mimetype harus sesuai isi file: hampir semua audio bot ini MP3 (yt-dlp
            // --audio-format mp3, .mp3, TikTok audio), dulu dilabeli audio/mp4.
            const kirimAudio  = async (p) => {
                const ext  = path.extname(p).toLowerCase();
                const mime = ext === '.mp3' ? 'audio/mpeg' : (ext === '.ogg' || ext === '.opus') ? 'audio/ogg; codecs=opus' : 'audio/mp4';
                try { const s = await sock.sendMessage(jidChat, { audio: fs.readFileSync(p), mimetype: mime, fileName: 'audio' + (ext || '.m4a') }, { quoted: msg }); logBot(s); } finally { clean(p); }
            };
            const kirimGambar = async (p, cap = '') => { try { const s = await sock.sendMessage(jidChat, { image: fs.readFileSync(p), caption: cap }, { quoted: msg }); logBot(s); } finally { clean(p); } };
            const kirimSticker = async (p) => { try { const s = await sock.sendMessage(jidChat, { sticker: fs.readFileSync(p) }, { quoted: msg }); logBot(s); } finally { clean(p); } };

            // quality: 'full' (1080p) | '4k' (2K/4K) | 'audio' (MP3)
            // Dipakai dari handler tombol .yt (menu satu-satunya jalur ke fitur ini sekarang)
            const doYtDownload = async (quality, url) => {
                const isAud = quality === 'audio';
                const is4K  = quality === '4k';
                const qualLabel = isAud ? 'Audio MP3' : is4K ? '2K/4K' : '1080p';
                await balas(pick([`⏳ Otw ambil dari YouTube (${qualLabel})...`, `⏳ Bentar, lagi download YouTube (${qualLabel})...`]));
                try {
                    if (isAud) {
                        const p = await dlYTAudio(url);
                        await kirimAudio(p);
                    } else {
                        // waCompat:false — file ini gak lewat WhatsApp, jadi gak perlu
                        // dipaksa H.264/AAC. Efeknya tombol 2K/4K beneran dapet
                        // 1440p/2160p (VP9/AV1), bukan diam-diam turun ke 1080p AVC.
                        const { path: mentah, title, height } = await dlYT(url, is4K ? 'best' : 'high', { waCompat: false });
                        // Hasil akhir selalu H.264 + AAC .mp4 biar bisa di-import ke CapCut.
                        // 1080p biasanya udah H.264 (gak di-encode); 2K/4K dari YouTube cuma
                        // ada VP9/AV1, jadi di-encode ulang di HP — ini yang lama.
                        let p = mentah;
                        try {
                            p = await pastiinH264(mentah, (codec) => balas(
                                `⏳ Videonya ${codec.toUpperCase()}, lagi diubah ke H.264 biar bisa dibuka CapCut...\n` +
                                '> resolusi tinggi bisa makan beberapa menit, gak usah kirim ulang ya'));
                        } catch (e) { clean(mentah); throw e; }
                        // Tampilkan resolusi ASLI hasil download, bukan cuma label tombol.
                        await kirimVideoCloud(p, { title, quality: height ? `${qualLabel} (hasil asli: ${height}p)` : qualLabel });
                    }
                } catch (e) {
                    const emsg = e.message || '';
                    let why = '';
                    if (/sign in to confirm|cookies/i.test(emsg)) {
                        why = 'YouTube minta login. Cookies-nya kemungkinan belum kebaca atau udah kedaluwarsa.';
                    } else if (/age.?restrict/i.test(emsg)) {
                        why = 'videonya dibatasi umur, butuh login (cookies).';
                    } else if (/\b429\b|too many requests/i.test(emsg)) {
                        why = 'YouTube lagi ngebatesin bot ini. Coba lagi beberapa menit.';
                    } else if (/video unavailable|this video is (not|no longer) available|has been removed/i.test(emsg)) {
                        why = 'videonya udah dihapus, diprivat, atau gak bisa diakses dari sini.';
                    }
                    if (why) {
                        console.warn('[yt] gagal:', emsg.trim().slice(-300));
                        await balas(`❌ Gagal download: ${why}`);
                    } else {
                        await balas(gagal(e, 'download'));
                    }
                }
            };

            // kind: 'video' (mp4) | 'audio' (MP3)
            const doTtDownload = async (kind, url) => {
                const isAud = kind === 'audio';
                await balas(pick(['⏳ Otw ambil dari TikTok...', '⏳ Bentar, lagi download TikTok...']));
                try {
                    if (isAud) { const p = await dlTikTokAudio(url); await kirimAudio(p); }
                    else {
                        const r = await dlTikTok(url);
                        if (r.type === 'images') {
                            await balas(`📸 Slide TikTok, ${r.paths.length} foto. Aku kirim satu-satu ya`);
                            for (const p of r.paths) await kirimGambar(p);
                        } else { await kirimVideo(r.path, r.title ? `🎵 ${r.title}\n> dari TikTok` : '✨ dari TikTok'); }
                    }
                } catch (e) { await balas(gagal(e)); }
            };

            const getVideoBuffer   = async () => {
                if (isVideo || isGif) {
                    // Support viewOnce video: wrap msg agar downloadBuffer bisa akses inner message
                    const msgEff = isViewOnce ? { message: mcEffective, key: msg.key } : msg;
                    return downloadBuffer(msgEff, mcEffective.videoMessage, 'video');
                }
                if (isQVideo || isQGif) {
                    const fakeMsg = { message: quoted, key: msg.key };
                    return downloadBuffer(fakeMsg, quoted.videoMessage, 'video');
                }
                return null;
            };
            const getImageBuffer   = async () => {
                if (isImage) {
                    const msgEff = isViewOnce ? { message: mcEffective, key: msg.key } : msg;
                    return downloadBuffer(msgEff, mcEffective.imageMessage, 'image');
                }
                if (isQImage) {
                    const fakeMsg = { message: quoted, key: msg.key };
                    return downloadBuffer(fakeMsg, quoted.imageMessage, 'image');
                }
                return null;
            };
            const getStickerBuffer = async () => {
                if (isSticker)  return downloadBuffer(msg, mc.stickerMessage, 'sticker');
                if (isQSticker) {
                    const fakeMsg = { message: quoted, key: msg.key };
                    return downloadBuffer(fakeMsg, quoted.stickerMessage, 'sticker');
                }
                return null;
            };

            // Helper umum buat command edit-video: tulis input, jalanin ffmpeg, kirim
            // hasilnya, lalu beresin temp file — APAPUN hasilnya. Sebelumnya banyak
            // command edit-video gak punya try/catch sendiri, jadi kalau ffmpeg gagal
            // bot cuma diem (error cuma muncul di console, user gak dikasih tau apa-apa).
            // Sekarang semua jalan lewat sini biar selalu ada balasan + cleanup.
            const editVideo = async ({ buf, inExt = 'mp4', outExt = 'mp4', busyMsg, missingMsg, ffmpegCmd, send }) => {
                if (!buf) { await balas(missingMsg || '📎 Kirim atau reply videonya dulu, terus ketik perintahnya.'); return; }
                if (busyMsg) await balas(busyMsg);
                const inp = tmp(inExt); const out = tmp(outExt);
                fs.writeFileSync(inp, buf);
                try {
                    await cmd(ffmpegCmd(inp, out));
                    await send(out, inp);
                } catch (e) {
                    await balas(gagal(e));
                } finally {
                    clean(inp, out);
                }
            };

            // ============================================================
            //  COMMANDS
            // ============================================================

            // ==================== VIEW ONCE (.vv) ====================
            // Reply ke foto/video sekali-lihat + ketik .vv → bot forward medianya
            // Lebih bersih dari auto-forward karena user yang pilih mau dibuka yang mana
            if (lower === '.vv' || capLow === '.vv') {
                const quotedRaw = mc.extendedTextMessage?.contextInfo?.quotedMessage;

                // Cek semua kemungkinan wrapping viewOnce dari Baileys
                const qVO =
                    quotedRaw?.viewOnceMessage?.message ||
                    quotedRaw?.viewOnceMessageV2?.message ||
                    quotedRaw?.viewOnceMessageV2Extension?.message ||
                    // Kadang Baileys sudah unwrap jadi langsung imageMessage/videoMessage
                    // dengan field viewOnce di dalam
                    (quotedRaw?.imageMessage?.viewOnce ? quotedRaw : null) ||
                    (quotedRaw?.videoMessage?.viewOnce ? quotedRaw : null) ||
                    // Beberapa versi: langsung di quotedRaw tanpa wrapper
                    (quotedRaw?.imageMessage ? quotedRaw : null) ||
                    (quotedRaw?.videoMessage ? quotedRaw : null) || null;

                const isQVOImage = !!qVO?.imageMessage;
                const isQVOVideo = !!qVO?.videoMessage;
                const _mm = qVO?.imageMessage || qVO?.videoMessage;

                const ctxInfo  = mc.extendedTextMessage?.contextInfo;
                const cachedVV = vvCache.get(ctxInfo?.stanzaId);

                // Pesan .vv diawali sticker gerak (assets/media/vv.webp). Sticker, bukan
                // GIF: WA selalu melebarkan video/GIF selebar gelembung chat, sticker
                // tampil kecil. Teksnya jadi pesan sendiri. Sticker gagal → teks doang.
                const kirimAnimasiVV = async (teks) => {
                    try {
                        const st = fs.readFileSync(path.join(__dirname, 'assets', 'media', 'vv.webp'));
                        logBot(await sock.sendMessage(jidChat, { sticker: st }, { quoted: msg }));
                    } catch (e) {
                        console.warn('[vv] sticker animasi gagal:', e.message);
                    }
                    await balas(teks).catch(() => {});
                };

                if (!cachedVV && (!qVO || (!isQVOImage && !isQVOVideo))) {
                    await kirimAnimasiVV('📎 Reply foto/video sekali lihatnya, terus ketik .vv\n_Reply langsung ke pesannya, jangan yang udah di-forward._');
                    return;
                }
                // Gak ada di cache & salinan quote gak bawa kunci media -> gak mungkin didownload.
                // Bedain alasannya: ditahan WA (kecatat pas stanza masuk) vs bot gak nerima/lupa.
                if (!cachedVV && !_mm?.mediaKey) {
                    if (voDitahan.has(ctxInfo?.stanzaId)) {
                        await balas('🙈 View-once ini isinya gak dikirim WhatsApp ke bot — yang nyampe cuma tandanya doang. Ini dari server WA buat perangkat tertaut, bukan error bot. Buka langsung dari HP ya.');
                    } else {
                        await balas('🙈 Bot gak punya isi view-once ini. Biasanya karena pesannya masuk pas bot lagi mati/restart, atau udah lewat 1 jam.\n_Kirim view-once baru, terus langsung reply .vv._');
                    }
                    return;
                }

                // Animasi dikirim sambil download jalan (gak nambah waktu tunggu);
                // hasilnya baru dikirim setelah animasinya nyampe biar urutannya bener.
                const pesanIntip = kirimAnimasiVV('👀 Bentar, aku intip dulu...');
                try {
                    const fakeKey = {
                        remoteJid: jidChat,
                        fromMe:    ctxInfo?.participant === sock.user?.id,
                        id:        ctxInfo?.stanzaId || msg.key.id,
                        participant: ctxInfo?.participant,
                    };
                    const fakeMsg = cachedVV ? cachedVV.msg : { message: qVO, key: fakeKey };
                    const srcImg  = cachedVV ? cachedVV.type === 'image' : isQVOImage;
                    const srcMedia = cachedVV
                        ? (srcImg ? cachedVV.msg.message.imageMessage : cachedVV.msg.message.videoMessage)
                        : (srcImg ? qVO.imageMessage : qVO.videoMessage);

                    if (srcImg) {
                        const buf = await downloadBuffer(fakeMsg, srcMedia, 'image');
                        const p   = tmp('jpg'); fs.writeFileSync(p, buf);
                        await pesanIntip;
                        const s   = await sock.sendMessage(jidChat,
                            { image: fs.readFileSync(p), caption: '👀 isi view-once-nya' },
                            { quoted: msg }
                        );
                        logBot(s); clean(p);
                    } else {
                        const buf = await downloadBuffer(fakeMsg, srcMedia, 'video');
                        const p   = tmp('mp4'); fs.writeFileSync(p, buf);
                        await pesanIntip;
                        const s   = await sock.sendMessage(jidChat,
                            { video: fs.readFileSync(p), caption: '👀 isi view-once-nya' },
                            { quoted: msg }
                        );
                        logBot(s); clean(p);
                    }
                } catch (e) {
                    await pesanIntip;
                    await balas(gagal(e, 'buka view-once'));
                }
                return;
            }

            // ==================== UPLOAD CENTER ====================
            // Auto-upload semua dokumen yang dikirim ke bot
            if (isDocument && capLow !== '.mp3') {          // file video + caption .mp3 = ambil audionya, bukan upload
                const captionTrigger = capLow === '.ul' || capLow === '.upload';
                // Di chat privat: auto. Di grup: butuh caption .ul
                if (!isGroup || captionTrigger) {
                    const docMsg  = mc.documentMessage;
                    const fname   = docMsg.fileName || `file_${Date.now()}`;
                    const mime    = docMsg.mimetype || 'application/octet-stream';
                    try {
                        await balas(`⏳ Lagi upload _${fname}_...`);
                        const buf    = await downloadBuffer(msg, docMsg, 'document');
                        const result = await uploadToCloud(buf, fname, mime);
                        await balas(kartuUpload(result));
                    } catch (e) {
                        await balas(gagal(e, 'upload'));
                    }
                    return;
                }
            }

            // .menu — carousel 4 kartu (Media, Alat, Lainnya, Game); .menu <kategori> / tombol menu_<kategori> → menu teks
            if (lower === '.menu' || lower === '.help' || lower.startsWith('.menu ')
                || /^menu_[a-z]+$/.test(lower)) {
                const btnSub = /^menu_([a-z]+)$/.exec(lower);
                let sub = btnSub ? btnSub[1] : (lower.startsWith('.menu ') ? lower.slice(6).trim() : '');
                const pushName = msg.pushName || '';

                if (!sub) {
                    // Kartu info HTML dulu (WA Android); gagal pun menu tetap jalan.
                    // Gambar carousel di-upload barengan kartu dikirim, biar gak nunggu gantian.
                    const t0 = Date.now();
                    NativeFlow.siapinMenu(sock).catch(() => {});   // gagal → sendMenuCarousel nyoba sendiri
                    let kartuMenuOk = false;
                    try { await kirimKartuMenu(sock, jidChat, { pushName, isOwner, isAdmin, isGroup }); kartuMenuOk = true; }
                    catch (e) { console.warn('[menu] kartu info gagal:', e.message); }
                    const t1 = Date.now();
                    try {
                        await NativeFlow.sendMenuCarousel(sock, jidChat, msg, kartuMenuOk
                            ? '📂 Pilih kategori, geser kartunya terus pencet\n> atau ketik `.menu <kategori>`'
                            : menuHeader(pushName) + '\n\n👉 Geser kartunya, terus pencet kategorinya');
                        console.log(`[menu] kartu info ${t1 - t0} ms · carousel ${Date.now() - t1} ms`);
                        return;
                    } catch (e) {
                        console.warn('[menu] carousel gagal total, turun ke menu teks:', e.message);
                        sub = 'main';
                    }
                }

                if (sub === 'main') { await balas(renderMainMenu(pushName)); return; }
                if (sub === 'all' || sub === 'semua') { await balas(renderAllMenu(pushName)); return; }

                const sec = findMenuSection(sub);
                if (sec) {
                    await balas(renderMenuSection(sec) + '\n\n> `.menu main` buat balik ke daftar kategori');
                } else {
                    await balas(`🤷 Kategori "${sub}" gak ada. Pilihannya: ${MENU_SECTIONS.map(x => '`' + x.key + '`').join(', ')}, \`all\``);
                }
                return;
            }

            // !st
            // .ping — cek latency bot
            if (lower === '.ping') {
                const t1  = Date.now();
                const sent = await sock.sendMessage(jidChat, { text: '🏓 Pong!' }, { quoted: msg });
                const lat  = Date.now() - t1;
                // Edit pesan dengan latency
                try {
                    await sock.sendMessage(jidChat, {
                        text: `🏓 Pong! *${lat} ms*, ${lat < 300 ? 'ngebut' : lat < 1000 ? 'lumayan' : 'agak lemot nih'}\n> RAM bot ${ramBotTampil().rss} MB · nyala ${fmtUptime(process.uptime())}`,
                        edit: sent.key
                    });
                } catch {}
                return;
            }

            // Detail memori asli (owner). Nama command diatur di data/tampilan.js (cmdDetail).
            if (_tampilanLokal?.cmdDetail && lower === _tampilanLokal.cmdDetail) {
                if (!isOwner) return;
                const m = process.memoryUsage();
                await balas(kartu('MEMORI BOT', [
                    `🧠 Total proses (rss)  *${sizeMB(m.rss)} MB*`,
                    `      heap ${sizeMB(m.heapUsed)}/${sizeMB(m.heapTotal)} MB`,
                    `      external ${sizeMB(m.external)} MB · buffer ${sizeMB(m.arrayBuffers)} MB`,
                ], 'yt-dlp / ffmpeg / deno gak ikut kehitung (proses terpisah)'));
                return;
            }

            if (lower === '.st') {
                const mem   = ramBotTampil();
                const cpus  = os.cpus();
                const cpu   = cpus[0]?.model || 'Unknown';
                const cores = cpus.length;
                const freq  = cpus[0]?.speed ? `${cpus[0].speed} MHz` : '?';
                const upSys = os.uptime();
                const upBot = process.uptime();
                const fmtUp = (s) => `${Math.floor(s/3600)}j ${Math.floor((s%3600)/60)}m`;
                const totMem  = sizeMB(os.totalmem());
                const freeMem = sizeMB(os.freemem());
                const usedMem = sizeMB(os.totalmem() - os.freemem());

                let disk = null;
                try {
                    const dfOut = await cmd('df -h / 2>/dev/null || df -h $HOME');
                    const line  = dfOut.split('\n')[1]?.split(/\s+/);
                    if (line) disk = { pct: parseFloat(line[4]) || 0, text: `${line[2]}/${line[1]}` };
                } catch {}
                const memPct = (1 - os.freemem() / os.totalmem()) * 100;

                // Cek latency ke WA server
                let pingMs = '?';
                try {
                    const t0 = Date.now();
                    await axios.get('https://web.whatsapp.com', { timeout: 5000 });
                    pingMs = (Date.now() - t0) + ' ms';
                } catch {}

                await balas(kartu('STATUS SERVER', [
                    `📡 Ping WA  *${pingMs}*`,
                    `🧠 CPU  ${cpu}`,
                    `      ${cores} core · ${freq}`,
                    `💾 RAM  ${meter(memPct)}`,
                    `      ${usedMem}/${totMem} MB · bot ${mem.rss} MB`,
                    disk && `💿 Disk  ${meter(disk.pct)}`,
                    disk && `      ${disk.text}`,
                    `⏱ Nyala  bot ${fmtUp(upBot)} · sistem ${fmtUp(upSys)}`,
                ], `${os.platform()} ${os.arch()} · Node ${process.version} · heap ${mem.heapUsed}/${mem.heapTotal} MB · sisa RAM ${freeMem} MB`));
                return;
            }

            // !rt
            if (lower === '.rt') {
                const u = process.uptime();
                await balas(`⏱ Aku udah melek *${Math.floor(u/3600)} jam ${Math.floor((u%3600)/60)} menit ${Math.floor(u%60)} detik* nonstop`);
                return;
            }

            // ==================== STORY EDIT ====================
            // Sumber media: pesan ini sendiri (foto/video + caption), media yang
            // di-reply, atau album yang di-reply. Anak album diambil dari
            // rawChildIndex (dicatat rawMsgPut tiap pesan masuk) — WA ngirim album
            // sebagai 1 pesan induk (albumMessage) + tiap foto/video sebagai pesan
            // anak yang nempel lewat messageAssociation.
            // ── REAKSI STIKER: .addrstik <nama> · .react <nama> [jumlah] · .delrstik <nama> ──
            const rsCmd = lower.match(/^\.(addrstik|delrstik|react|reactlibrary|reactlibray|reactlib)(?:\s+(.*))?$/);
            if (rsCmd) {
                const perintah = rsCmd[1];
                const args = (rsCmd[2] || '').trim().split(/\s+/).filter(Boolean);
                const nama = (args[0] || '').toLowerCase();
                const ci = mc.extendedTextMessage?.contextInfo;
                const daftar = Object.keys(rstik).sort();
                const daftarTeks = daftar.length ? daftar.join(', ') : '(belum ada)';

                if (perintah === 'addrstik') {
                    if (!nama || !ci?.stanzaId) { await balas('📎 Reply stikernya, terus ketik `.addrstik <nama>`\n> contoh: .addrstik kucing'); return; }
                    if (args.length > 1 || !/^[a-z0-9_-]{1,20}$/.test(nama)) { await balas('❌ Nama cuma 1 kata: huruf, angka, - dan _ (maks 20 huruf)'); return; }
                    const ada = rstik[nama];
                    if (ada && ada.by !== senderNum && !isOwner) { await balas(`❌ Nama *${nama}* udah dipakai orang lain. Pilih nama lain.`); return; }
                    if (!ada && daftar.length >= RSTIK_MAKS) { await balas(`❌ Udah penuh (${RSTIK_MAKS}/${RSTIK_MAKS}). Hapus dulu pakai \`.delrstik <nama>\``); return; }
                    // Stiker biasa, atau gambar dari stiker bersuara (suaranya gak ikut).
                    const ambilSt = (m) => { const c = normalizeMessageContent(m) || {}; return c.stickerMessage || c.audioStickerMessage?.message?.stickerMessage || null; };
                    const sm = ambilSt(rawMsgCache.get(ci.stanzaId)?.message) || ambilSt(ci.quotedMessage);
                    if (!sm) { await balas('📎 Yang di-reply harus stiker'); return; }
                    let buf;
                    try {
                        buf = await downloadBuffer({ message: { stickerMessage: sm }, key: { remoteJid: jidChat, id: ci.stanzaId, participant: ci.participant } }, sm, 'sticker');
                    } catch (e) { await balas(gagal(e, 'ambil stiker')); return; }
                    if (!buf?.length) { await balas('❌ Stikernya gak bisa diambil. Coba kirim ulang stikernya.'); return; }
                    fs.mkdirSync(RSTIK_DIR, { recursive: true });
                    rstikBuang(nama);
                    fs.writeFileSync(path.join(RSTIK_DIR, `${nama}.webp`), buf);
                    rstik[nama] = { by: senderNum, t: Date.now(), animasi: buf.includes('ANIM') };
                    simpanRstik();
                    await balas(`✅ Stiker *${nama}* disimpen (${Object.keys(rstik).length}/${RSTIK_MAKS})\n> Pakai: reply pesan → .react ${nama} [jumlah 1-${RSTIK_REAKSI_MAKS}]`);
                    return;
                }

                if (perintah === 'delrstik') {
                    if (!nama || !rstik[nama]) { await balas(`🗂 Stiker reaksi: ${daftarTeks}\n> hapus: .delrstik <nama>`); return; }
                    if (rstik[nama].by !== senderNum && !isOwner && !isAdmin) { await balas('🙅 Cuma yang nyimpen, admin, atau owner yang bisa hapus'); return; }
                    rstikBuang(nama);
                    delete rstik[nama];
                    simpanRstik();
                    await balas(`🗑 Stiker *${nama}* dihapus`);
                    return;
                }

                if (perintah.startsWith('reactlib')) {
                    if (!daftar.length) { await balas('🗂 Belum ada stiker reaksi.\n> simpen dulu: reply stiker → .addrstik <nama>'); return; }
                    try {
                        const { out, gagal: gagalThumb } = await rstikGaleri();
                        const s = await sock.sendMessage(jidChat, { image: fs.readFileSync(out), caption:
                            `😁 *React Library* (${daftar.length}/${RSTIK_MAKS})\n${daftarTeks}` +
                            (gagalThumb.length ? `\n⚠️ gambar gak kebaca: ${gagalThumb.join(', ')}` : '') +
                            '\n> reply pesan → .react <nama> [jumlah]' }, { quoted: msg });
                        logBot(s);
                    } catch (e) {
                        console.warn('[rstik] galeri gagal:', e?.message);
                        await balas(`🗂 Stiker reaksi (${daftar.length}/${RSTIK_MAKS}): ${daftarTeks}\n${gagal(e, 'bikin gambar galeri')}`);
                    }
                    return;
                }

                // .react
                if (!nama || !rstik[nama]) {
                    await balas(kartu('😁 REAKSI STIKER', [
                        '`.addrstik <nama>`  (reply stiker) simpen stiker',
                        `\`.react <nama> [jumlah]\`  (reply pesan) tempel stiker jadi reaksi, maks ${RSTIK_REAKSI_MAKS}`,
                        '`.delrstik <nama>`  hapus stiker',
                        '`.reactlibrary`  liat semua stiker reaksi',
                        '',
                        `🗂 Tersimpan (${daftar.length}/${RSTIK_MAKS}): ${daftarTeks}`,
                    ], 'reaksinya cuma kelihatan di WA yang udah punya fitur reaksi stiker'));
                    return;
                }
                if (!ci?.stanzaId) { await balas(`📎 Reply pesan yang mau dikasih reaksi, terus ketik \`.react ${nama} [jumlah]\``); return; }
                let jumlah = args[1] ? parseInt(args[1], 10) : 1;
                if (!Number.isFinite(jumlah) || jumlah < 1) jumlah = 1;
                jumlah = Math.min(jumlah, RSTIK_REAKSI_MAKS);
                const cdR = cooldown(senderNum, 'react', CD.react);
                if (cdR) { await balas(tunggu(cdR)); return; }
                // Kunci pesan yang direaksi. fromMe = pesan itu dikirim akun bot sendiri.
                const selfIds = [sock.user?.id, sock.user?.lid, CFG.BOT_NUMBER, CFG.BOT_LID].filter(Boolean).map(normNum);
                const dariBot = !!ci.participant && selfIds.includes(normNum(ci.participant));
                const kunciInduk = { remoteJid: jidChat, fromMe: dariBot, id: ci.stanzaId,
                    ...(isGroup && ci.participant && !dariBot ? { participant: ci.participant } : {}) };
                try {
                    const sm = await rstikPesan(sock, nama);
                    for (let i = 0; i < jumlah; i++) {
                        await sock.relayMessage(jidChat, {
                            stickerMessage: { ...sm },
                            messageContextInfo: { messageAssociation: {
                                associationType: proto.MessageAssociation.AssociationType.STICKER_ANNOTATION,
                                parentMessageKey: kunciInduk,
                            } },
                        }, {});
                        if (i + 1 < jumlah) await sleep(300);
                    }
                    console.log(`[rstik] ${fmtJidNum(rawSenderJid)} .react ${nama} x${jumlah} → ${ci.stanzaId}`);
                    await sock.sendMessage(jidChat, { react: { text: '✅', key: msg.key } }).catch(() => {});
                } catch (e) {
                    console.warn('[rstik] gagal kirim reaksi stiker:', e?.message);
                    await balas(gagal(e, 'kirim reaksi stiker'));
                }
                return;
            }

            if (/^\.storyedit(\s|$)/.test(lower)) {
                const parsed = StoryEdit.parseStoryEdit(text);
                if (!parsed.ok) { await balas(parsed.err === 'judul' ? STORY_BANTUAN : `❌ ${parsed.err}`); return; }
                const opsi = parsed.opsi;
                if (!opsi.by) opsi.by = String(msg.pushName || '').replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, '').trim().slice(0, 24);

                const isiMedia = (m) => {
                    const c = normalizeMessageContent(m) || {};
                    if (c.imageMessage) return { jenis: 'image', media: c.imageMessage, message: c };
                    if (c.videoMessage) return { jenis: 'video', media: c.videoMessage, message: c };
                    return null;
                };
                const anakAlbum = (indukId) => (rawChildIndex.get(indukId) || [])
                    .filter((r, i, arr) => arr.findIndex(x => x.key.id === r.key.id) === i)
                    .map(r => { const x = isiMedia(r.message); return x && { ...x, key: r.key }; })
                    .filter(Boolean);
                const ci = mc.extendedTextMessage?.contextInfo;
                let daftar = [];
                const diri = isiMedia(mc);
                if (diri) {
                    daftar.push({ ...diri, key: msg.key });
                    // Caption-nya nempel di salah satu foto album → tunggu anak album lain nyampe.
                    const assoc = normalizeMessageContent(mc)?.messageContextInfo?.messageAssociation || mc.messageContextInfo?.messageAssociation;
                    const indukId = assoc?.parentMessageKey?.id;
                    if (indukId) {
                        const induk = normalizeMessageContent(rawMsgCache.get(indukId)?.message)?.albumMessage;
                        const harap = induk ? (induk.expectedImageCount || 0) + (induk.expectedVideoCount || 0) : 0;
                        for (let i = 0; i < 12 && anakAlbum(indukId).length < (harap || 99); i++) await sleep(400);
                        daftar = anakAlbum(indukId);
                        if (!daftar.some(d => d.key.id === msg.key.id)) daftar.unshift({ ...diri, key: msg.key });
                    }
                } else if (ci?.quotedMessage) {
                    const qn = normalizeMessageContent(ci.quotedMessage) || {};
                    if (qn.albumMessage) {
                        daftar = anakAlbum(ci.stanzaId);
                        if (!daftar.length) { await balas('🤷 Isi album itu gak kesimpen di bot (mungkin dikirim pas bot mati atau udah kelamaan). Kirim ulang albumnya terus reply lagi ya.'); return; }
                    } else {
                        const q = isiMedia(ci.quotedMessage);
                        if (q) daftar.push({ ...q, key: msg.key });
                    }
                }
                if (!daftar.length) { await balas(STORY_BANTUAN); return; }

                const video = daftar.find(d => d.jenis === 'video') || null;
                const foto  = daftar.filter(d => d.jenis === 'image').slice(0, STORY_FOTO_MAKS);
                if (video && Number(video.media.fileLength || 0) > STORY_VIDEO_MAKS) {
                    await balas(`❌ Videonya kegedean (${ukuranFile(Number(video.media.fileLength))}). Maksimal ${ukuranFile(STORY_VIDEO_MAKS)}.`);
                    return;
                }
                if (_storyNunggu >= STORY_ANTRI_MAKS) { await balas('⏳ Antrian story edit lagi penuh, coba lagi semenit lagi ya.'); return; }
                const cdSe = cooldown(senderNum, 'storyedit', CD.storyedit);
                if (cdSe) { await balas(tunggu(cdSe)); return; }

                // Masuk antrian dulu (sinkron) baru ngabarin, biar 2 command yang barengan
                // gak sama-sama ngira antriannya kosong.
                const diDepan = _storyNunggu;
                const kerjaan = antriStory(async () => {
                    const t0 = Date.now();
                    const kerja = fs.mkdtempSync(path.join(CFG.DL_DIR, 'story_'));
                    const out = tmp('mp4');
                    let laguPath = null, catatan = '';
                    try {
                        const unduh = async (d, i) => {
                            const buf = await downloadBuffer({ message: d.message, key: d.key }, d.media, d.jenis);
                            const fp = path.join(kerja, `in${i}.${d.jenis === 'video' ? 'mp4' : 'jpg'}`);
                            fs.writeFileSync(fp, buf);
                            return fp;
                        };
                        const [videoPath, ...fotoPath] = await Promise.all([video ? unduh(video, 'v') : null, ...foto.map(unduh)]);
                        if (opsi.audio) {
                            try {
                                const r = await downloadFirstWorkingMatch(opsi.audio);
                                if (r) laguPath = r.audioPath;
                                else catatan = `\n> lagu "${opsi.audio}" gak ketemu, pakai suara asli`;
                            } catch (e) {
                                console.warn('[storyedit] lagu gagal:', e.message);
                                catatan = `\n> lagu "${opsi.audio}" gagal diunduh, pakai suara asli`;
                            }
                        }
                        if (!laguPath) opsi.audio = '';   // lagu gagal → bar musik balik ke "suara asli"
                        const hasil = await StoryEdit.renderStoryEdit({
                            opsi, kerja, out, ukur: ukurTeks, yAlign: await dtYAlign(),
                            gambar: fotoPath, video: videoPath,
                            audio: laguPath ? { path: laguPath, mulai: opsi.mulai } : null,
                        });
                        console.log(`[storyedit] ${daftar.length} media · ${hasil.durasi} dtk video · ${((Date.now() - t0) / 1000).toFixed(1)} dtk render`);
                        await kirimVideo(out, `🎬 *Story Edit* · ⏱ ${hasil.durasi} detik${catatan}\n> reply video ini + ketik .vs buat jadiin sticker gerak`);
                    } catch (e) {
                        await balas(gagal(e, 'bikin story edit'));
                        clean(out);
                    } finally {
                        if (laguPath) clean(laguPath);
                        fs.rmSync(kerja, { recursive: true, force: true });
                    }
                });
                await balas(diDepan > 0 ? `⏳ Masuk antrian (${diDepan} di depan), nanti story edit-nya aku bikin...` : '🎬 Lagi bikin story edit-nya...');
                await kerjaan;
                return;
            }

            // .update — catatan update bot (assets/changelog.json, dibaca tiap dipanggil:
            // nambah catatan cukup ganti file-nya, gak perlu restart). .update semua = semuanya.
            if (lower === '.update' || lower === '.changelog' || /^\.(update|changelog) semua$/.test(lower)) {
                let log;
                try {
                    log = JSON.parse(fs.readFileSync(path.join(__dirname, 'assets', 'changelog.json'), 'utf8'));
                    if (!Array.isArray(log) || !log.length) throw new Error('isinya kosong');
                } catch (e) {
                    console.warn('[update] changelog gak kebaca:', e.message);
                    await balas('❌ Catatan update-nya gak kebaca (assets/changelog.json). Download ulang file-nya.');
                    return;
                }
                const semua = lower.endsWith(' semua');
                const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
                const tglId = (t) => { const [y, m, d] = String(t).split('-').map(Number); return m ? `${d} ${BULAN[m - 1]} ${y}` : String(t); };
                const tampil = semua ? log : log.slice(0, 3);
                const baris = [];
                tampil.forEach((u, i) => {
                    if (i) baris.push('');
                    baris.push(`📅 *${tglId(u.tgl)}*`);
                    for (const x of u.isi || []) baris.push(`• ${x}`);
                });
                const sisa = log.length - tampil.length;
                await balas(kartu(`📝 UPDATE ${BOT_NAME}`, baris,
                    sisa > 0 ? `masih ada ${sisa} catatan lama lagi · ketik .update semua` : 'detail cara pakai tiap fitur ada di .menu'));
                return;
            }

            // !del
            if (lower === '.del') {
                const last = botMsgLog[jidChat]?.slice(-1)[0];
                if (!last) { await balas('🤷 Gak ada pesan bot yang bisa dihapus.'); return; }
                try {
                    const delKey = {
                        remoteJid: jidChat,
                        fromMe:    true,
                        id:        last.key.id,
                        ...(isGroup ? { participant: last.key.participant || sock.user?.id } : {}),
                    };
                    await sock.sendMessage(jidChat, { delete: delKey });
                    botMsgLog[jidChat].pop();
                } catch (e) {
                    console.error('!del error:', e.message);
                    await balas(gagal(e, 'hapus pesan'));
                }
                return;
            }

            // !whoami — debug owner detection
            // .inspect — (owner) reply pesan apa aja → bot kirim struktur pesannya.
            // Dipakai buat ngecek format pesan baru WA (mis. sticker bersuara).
            if (lower === '.inspect' && !isOwner) {
                await balas(`🙅 .inspect cuma buat owner. Nomor kamu kebaca ${fmtJidNum(rawSenderJid)}.\n_Kalau itu nomor owner, isi OWNER_NUMBER (tanpa 62) atau OWNER_LID di .env, terus restart bot. Cek pakai .whoami_`);
                return;
            }
            if (lower === '.inspect' && isOwner) {
                const ci = mc.extendedTextMessage?.contextInfo;
                if (!ci?.stanzaId) { await balas('📎 Reply pesan yang mau dicek, terus ketik .inspect'); return; }
                const full = rawMsgCache.get(ci.stanzaId);
                const src  = full ? full.message : ci.quotedMessage;
                const json = dumpMsgJson(src || {});
                console.log(`[INSPECT] ${ci.stanzaId} (${full ? 'pesan asli' : 'salinan quote'}):\n${json}`);
                const sa = stanzaAttrCache.get(ci.stanzaId);
                if (sa) await balas(`Stanza: type=*${sa.type}*, mediatype=*${sa.mediatype}*`);
                // Pesan anak yang nempel ke pesan ini (kalau bot nerima pesan aslinya secara live).
                const kids = rawChildIndex.get(ci.stanzaId) || [];
                if (kids.length) {
                    const kj = dumpMsgJson(kids.map(k => k.message));
                    console.log(`[INSPECT] ${kids.length} pesan anak:\n${kj}`);
                    await balas(`*${kids.length} pesan anak nempel ke pesan ini*\n\`\`\`${kj.slice(0, 3500)}\`\`\``);
                } else if (full) {
                    await balas('Gak ada pesan anak (messageAssociation) yang nempel ke pesan ini.');
                }
                // Kalau pesannya media, download & bedah isinya juga.
                // Sticker bersuara: medianya ada di dalam audioStickerMessage.message,
                // dan suaranya di stickerMessage.audioMessage.
                const soundSt = src?.audioStickerMessage?.message?.stickerMessage;
                const mSrc = soundSt ? src.audioStickerMessage.message : src;
                if (soundSt?.audioMessage?.mediaKey) {
                    try {
                        const abuf = await downloadBuffer({ message: { audioMessage: soundSt.audioMessage }, key: full ? full.key : msg.key }, soundSt.audioMessage, 'audio');
                        const rep = analyzeMediaBuffer(abuf);
                        await balas(`*Audio di dalam sticker* (${soundSt.audioMessage.mimetype || '?'}, ${soundSt.audioMessage.seconds ?? '?'} dtk, ptt=${!!soundSt.audioMessage.ptt})\n\`\`\`${rep.slice(0, 1500)}\`\`\``);
                        await sock.sendMessage(jidChat, { document: abuf, fileName: `inspect_${ci.stanzaId}_audio.bin`, mimetype: 'application/octet-stream' }, { quoted: msg });
                    } catch (e) { await balas(gagal(e, 'download audio sticker')); }
                }
                const mediaType = ['stickerMessage', 'imageMessage', 'videoMessage', 'audioMessage', 'documentMessage'].find(k => mSrc?.[k]?.mediaKey);
                if (mediaType) {
                    try {
                        const buf = await downloadBuffer({ message: mSrc, key: full ? full.key : msg.key }, mSrc[mediaType], mediaType.replace('Message', ''));
                        const rep = analyzeMediaBuffer(buf);
                        const saved = path.join(CFG.DL_DIR, `inspect_${ci.stanzaId}.bin`);
                        fs.writeFileSync(saved, buf);
                        console.log(`[INSPECT] media ${mediaType}:\n${rep}\n(disimpan: ${saved})`);
                        await balas(`*Isi file ${mediaType}*\n\`\`\`${rep.slice(0, 3000)}\`\`\``);
                        const ext = mediaType === 'stickerMessage' ? 'webp' : 'bin';
                        await sock.sendMessage(jidChat, { document: buf, fileName: `inspect_${ci.stanzaId}.${ext}`, mimetype: 'application/octet-stream' }, { quoted: msg });
                    } catch (e) { await balas(gagal(e, 'download media buat dibedah')); }
                }
                await balas(`*Struktur pesan* (${full ? 'pesan asli' : 'salinan dari reply, bisa kurang lengkap'})\n\`\`\`${json.slice(0, 3500)}\`\`\`${json.length > 3500 ? '\n_(kepotong, lengkapnya di pm2 logs)_' : ''}`);
                return;
            }

            if (lower === '.whoami') {
                await balas(
                    kartu('CEK IDENTITAS', [
                        `JID asli  \`${rawSenderJid}\``,
                        `Nomor  \`${senderNum}\``,
                        `Owner number  \`${ownerNum}\``,
                        `Owner LID  ${CFG.OWNER_LID ? '`' + CFG.OWNER_LID + '`' : '_(belum diisi)_'}`,
                        '',
                        `isOwner  ${isOwner ? '✅' : '❌'}   isAdmin  ${isAdmin ? '✅' : '❌'}`,
                    ], rawSenderJid.includes('@lid')
                        ? `Ini LID. Kalau isOwner masih ❌, salin "${senderNum}" ke OWNER_LID di .env`
                        : `Ini nomor biasa. Kalau isOwner masih ❌, salin "${senderNum}" ke OWNER_NUMBER di .env`)
                );
                return;
            }

            // .whoiam — info lengkap identitas diri sendiri (nomor + LID)
            if (lower === '.whoiam') {
                const isLid = rawSenderJid.includes('@lid');

                // Kalau LID: cari nomor HP dari pushName/participant data grup
                let realNum   = isLid ? null : senderNum;      // tanpa 62, buat perbandingan
                let realJid   = isLid ? null : rawSenderJid;   // JID asli, buat tampilan
                let lidVal    = isLid ? rawSenderJid : null;
                let pushName  = msg.pushName || '';

                // Coba ambil nomor HP asli dari data grup
                if (isGroup) {
                    try {
                        const meta = await sock.groupMetadata(jidChat);
                        const me   = meta.participants.find(p => {
                            const pid = normNum(p.id);
                            return pid === senderNum || p.id === rawSenderJid;
                        });
                        if (me) {
                            if (me.id.includes('@lid')) {
                                lidVal = me.id;
                            } else {
                                realNum = normNum(me.id);
                                realJid = me.id;
                                // cari LID pasangannya kalau ada
                                const lidMatch = meta.participants.find(p =>
                                    p.id.includes('@lid') && normNum(p.id) === realNum
                                );
                                if (lidMatch) lidVal = lidMatch.id;
                            }
                        }
                    } catch {}
                }

                const numDisplay = realJid  ? `+${jidUser(realJid)}` : '_(gak kebaca, akunnya mode LID)_';
                const numJid     = realJid  ? `${jidUser(realJid)}@s.whatsapp.net` : '_(gak diketahui)_';
                const lidDisplay = lidVal   ? lidVal         : '_(gak ada, pakai nomor biasa)_';

                await balas(
                    kartu((pushName || 'KAMU').toUpperCase(), [
                        `📱 Nomor  ${numDisplay}`,
                        `🆔 JID  \`${numJid}\``,
                        `🔐 LID  \`${lidDisplay}\``,
                        `🏷 Status  *${isOwner ? 'owner bot 👑' : isAdmin ? 'admin grup' : 'member'}*`,
                    ], (isLid ? 'Akunmu kebaca sebagai LID (WA Business / privasi nomor nyala)' : 'Akunmu kebaca pakai nomor biasa') +
                       `\nJID mentah: ${rawSenderJid}`)
                );
                return;
            }

            // .whoisthis [@mention / nomor] — cari info & LID dari orang lain
            if (lower.startsWith('.whoisthis') && (lower === '.whoisthis' || lower[10] === ' ')) {
                // Support: @mention, nomor, atau reply pesan
                const mentionedJids = mc.extendedTextMessage?.contextInfo?.mentionedJid || [];
                const quotedPart    = mc.extendedTextMessage?.contextInfo?.participant;

                let targetJid  = null;
                let targetNum  = null;
                let targetLid  = null;
                let targetName = '';

                if (mentionedJids.length > 0) {
                    // Pakai @mention → ambil dari data grup buat dapetin JID/LID asli
                    const mentionRaw = mentionedJids[0];
                    const mentionNum = normNum(mentionRaw);
                    if (isGroup) {
                        try {
                            const meta   = await sock.groupMetadata(jidChat);
                            // Cari participant yang cocok (bisa nomor atau LID)
                            const member = meta.participants.find(p => normNum(p.id) === mentionNum || p.id === mentionRaw);
                            if (member) {
                                if (member.id.includes('@lid')) {
                                    targetLid = member.id;
                                    // Cari pasangan nomor dari participant lain
                                    const numPair = meta.participants.find(p =>
                                        !p.id.includes('@lid') && normNum(p.id) === mentionNum
                                    );
                                    if (numPair) { targetNum = normNum(numPair.id); targetJid = numPair.id; }
                                } else {
                                    targetNum = mentionNum;
                                    targetJid = member.id;
                                    // Cari LID pasangannya
                                    const lidPair = meta.participants.find(p =>
                                        p.id.includes('@lid') && normNum(p.id) === mentionNum
                                    );
                                    if (lidPair) targetLid = lidPair.id;
                                }
                            } else {
                                targetNum = mentionNum;
                                targetJid = mentionRaw;
                            }
                        } catch {
                            targetNum = mentionNum;
                            targetJid = mentionRaw;
                        }
                    } else {
                        targetNum = mentionNum;
                        targetJid = mentionRaw;
                    }
                } else if (quotedPart) {
                    // Reply pesan orang
                    targetNum = normNum(quotedPart);
                    targetJid = quotedPart.includes('@lid') ? null : quotedPart;
                    targetLid = quotedPart.includes('@lid') ? quotedPart : null;
                    if (isGroup && !targetJid) {
                        try {
                            const meta   = await sock.groupMetadata(jidChat);
                            const member = meta.participants.find(p => p.id === quotedPart || normNum(p.id) === targetNum);
                            if (member && !member.id.includes('@lid')) targetJid = member.id;
                        } catch {}
                    }
                } else {
                    // Input nomor manual
                    const rawInput   = text.slice(11).trim();
                    const cleaned    = rawInput.replace(/[^0-9]/g, '');
                    const normalized = cleaned.startsWith('0') ? '62' + cleaned.slice(1) : cleaned;
                    if (!normalized || normalized.length < 7) {
                        await balas(
                            '💡 *Cara pakai .whoisthis:*\n' +
                            '`.whoisthis @orangnya`\n' +
                            'reply pesan orangnya, terus ketik `.whoisthis`\n' +
                            '`.whoisthis 08123456789`\n\n' +
                            '_Paling akurat pakai mention atau reply._'
                        );
                        return;
                    }
                    targetNum = normalized;
                    targetJid = normalized + '@s.whatsapp.net';
                }

                await balas('🔎 Bentar, aku cariin...');
                try {
                    // Cek di WA kalau ada targetJid
                    let isWABiz = false;
                    let waExists = false;
                    if (targetJid && !targetJid.includes('@lid')) {
                        try {
                            const [waInfo] = await sock.onWhatsApp(targetJid);
                            waExists = waInfo?.exists || false;
                            isWABiz  = waInfo?.isBusiness || false;
                        } catch {}
                    }

                    // Ambil push name dari grup metadata
                    if (isGroup) {
                        try {
                            const meta   = await sock.groupMetadata(jidChat);
                            const jidToCheck = targetJid || targetLid;
                            const member = meta.participants.find(p =>
                                p.id === jidToCheck || normNum(p.id) === (targetNum || '')
                            );
                            if (member?.notify) targetName = member.notify;
                        } catch {}
                    }

                    // Ambil push name dari pesan yang di-mention
                    if (!targetName && mentionedJids.length > 0) {
                        // Coba ambil dari contacts cache Baileys
                        try {
                            const contacts = sock.store?.contacts || {};
                            const c = contacts[mentionedJids[0]] || contacts[targetJid];
                            if (c?.name || c?.notify) targetName = c.name || c.notify;
                        } catch {}
                    }

                    // targetNum hasil normNum (62 dibuang) — tampilkan dari JID asli kalau ada
                    const numDisplay = targetJid && !targetJid.includes('@lid') ? `+${jidUser(targetJid)}`
                                     : targetNum ? `+${targetNum}` : '_(gak kebaca, akunnya mode LID)_';
                    const jidDisplay = targetJid  ? targetJid       : '_(gak diketahui)_';
                    const lidDisplay = targetLid  ? targetLid       : '_(gak ada, pakai nomor biasa)_';

                    await balas(
                        kartu((targetName || 'TANPA NAMA').toUpperCase(), [
                            `📱 Nomor  ${numDisplay}`,
                            `🆔 JID  \`${jidDisplay}\``,
                            `🔐 LID  \`${lidDisplay}\``,
                            `💼 WA Business  ${isWABiz ? 'iya' : 'bukan'}`,
                        ])
                    );
                } catch (e) {
                    await balas(gagal(e));
                }
                return;
            }


            // ==================== DOWNLOAD ====================

            // ── Native Flow: tombol dulu, SELALU sebelum command teks ──────────
            // Di sebagian klien, id tombol datang sebagai teks biasa. Kalau
            // dispatcher command jalan duluan, id "play:audio:9f3a" bisa nyasar
            // ke handler AI dan dijawab seperti pertanyaan biasa.
            {
                const nfCtx = {
                    sock, msg,
                    jid: jidChat,
                    senderId: senderNum,
                    reply: balas,
                    sendAudio: async (p) => { await kirimAudio(p); },
                    sendVideo: async (p, cap) => { await kirimVideo(p, cap || ''); },
                };

                if (await nf.handle(nfCtx)) return;

                const nfQuery = nf.matchPlayCommand(text, '.play2');
                if (nfQuery !== null) {
                    const cdNf = cooldown(senderNum, 'play', CD.play);
                    if (cdNf) { await balas(tunggu(cdNf)); return; }
                    await nf.handlePlayCommand({ ...nfCtx, query: nfQuery });
                    return;
                }
            }

            // ── Handler tombol .yt / .tt (id dari malvin-btns balik sebagai teks biasa) ──
            {
                const mYt = lower.match(/^ytdl_([a-z0-9]+)_(full|4k|audio)$/);
                if (mYt) {
                    const [, token, choice] = mYt;
                    const pending = pendingDownloads.get(token);
                    pendingDownloads.delete(token); // sekali pakai

                    if (!pending || (Date.now() - pending.ts) > PENDING_TTL_MS) {
                        await balas('⌛ Tombolnya udah kedaluwarsa (lewat 5 menit). Kirim ulang .yt pakai link-nya.');
                        return;
                    }
                    if (pending.senderNum !== senderNum) {
                        await balas('🙅 Tombol ini punya orang lain. Kirim command-nya sendiri biar dapet tombol kamu.');
                        return;
                    }

                    const isAud = choice === 'audio', is4K = choice === '4k';
                    const cdKey = isAud ? 'yta' : is4K ? 'yt4k' : 'yt';
                    const cd = cooldown(senderNum, cdKey, CD[cdKey]);
                    if (cd) { await balas(tunggu(cd)); return; }
                    await doYtDownload(choice, pending.url);
                    return;
                }
            }

            if (lower.startsWith('.yt ')) {
                const url = text.slice('.yt '.length).trim();

                if (!url) {
                    await balas(
                        '💡 *Cara pakai:* `.yt <link>`\n' +
                        'Nanti muncul pilihan: video 1080p, video 2K/4K, atau audio MP3.'
                    );
                    return;
                }

                if (!isValidUrl(url)) {
                    await balas('❌ Itu bukan link. Link harus diawali http:// atau https://');
                    return;
                }

                const token = genToken();
                pendingDownloads.set(token, { type: 'yt', url, senderNum, jidChat, ts: Date.now() });
                await sendMenu(sock, jidChat, {
                    title: '🎬 YOUTUBE DOWNLOADER',
                    text: `🔗 ${url}\n\nMau diambil dalam bentuk apa?\n\n` +
                          '▸ *1080p*  jernih, ukurannya masih wajar\n' +
                          '▸ *2K/4K*  paling tajam, file-nya gede\n' +
                          '▸ *MP3*  suaranya doang',
                    buttons: [
                        { id: `ytdl_${token}_full`,  text: '🎬 1080p' },
                        { id: `ytdl_${token}_4k`,    text: '💎 2K/4K' },
                        { id: `ytdl_${token}_audio`, text: '🎵 MP3' },
                    ]
                }, { quoted: msg });
                return;
            }

            // .tt <link> = langsung video (atau slide foto), .tta <link> = audionya aja.
            if (/^\.tta?(\s|$)/.test(lower)) {
                const isAud = lower.startsWith('.tta');
                const url = text.split(/\s+/).slice(1).join(' ').trim();
                const nama = isAud ? '.tta' : '.tt';
                if (!url) { await balas(`💡 *Cara pakai:* \`${nama} <link>\``); return; }
                if (!isValidUrl(url)) { await balas('❌ Itu bukan link. Link harus diawali http:// atau https://'); return; }
                const cdKey = isAud ? 'tta' : 'tt';
                const cd = cooldown(senderNum, cdKey, CD[cdKey]);
                if (cd) { await balas(tunggu(cd)); return; }
                await doTtDownload(isAud ? 'audio' : 'video', url);
                return;
            }

            // .stt <link komentar> — stiker / foto dari komentar TikTok jadi sticker WA.
            if (/^\.stt(\s|$)/.test(lower)) {
                const url = text.split(/\s+/).slice(1).join(' ').trim();
                if (!url) { await balas('💡 *Cara pakai:* `.stt <link komentar TikTok>`\n> Di TikTok: tekan lama komentarnya → Bagikan → Salin tautan'); return; }
                if (!isValidUrl(url)) { await balas('❌ Itu bukan link. Link harus diawali http:// atau https://'); return; }
                if (!CFG.APIFY_TOKEN) { await balas('🔑 Fitur ini butuh APIFY_TOKEN di .env (akun gratis di apify.com → Settings → API & Integrations).'); return; }
                const limit = isOwner ? 0 : CFG.STT_DAILY_LIMIT;
                const dipakai = sttTerpakai(senderNum);
                if (limit && dipakai >= limit) { await balas(`⌛ Jatah .stt kamu hari ini udah habis (${dipakai}/${limit}). Besok lagi ya.`); return; }
                const cd = cooldown(senderNum, 'stt', CD.stt);
                if (cd) { await balas(tunggu(cd)); return; }
                await balas(pick(['⏳ Lagi ambil stikernya dari komentar TikTok...', '⏳ Bentar, lagi nyari komentarnya di TikTok...']));
                try {
                    const r = await stikerDariKomentarTikTok(url, () => balas('🔎 Belum ketemu di komentar utama, lagi nyari di balasan...'));
                    await kirimSticker(r.path);
                    // Jatah cuma kepotong kalau stikernya beneran kekirim.
                    const n = sttPakaiJatah(senderNum);
                    if (limit) await balas(`🎟 Jatah .stt hari ini: ${n}/${limit}${n >= limit ? ' (udah habis, besok lagi ya)' : ` · sisa ${limit - n}x`}`);
                } catch (e) {
                    if (e instanceof SttError) await balas(`❌ ${e.message}`);
                    else await balas(gagal(e, 'ambil stiker TikTok'));
                }
                return;
            }

            if (lower.startsWith('.ig ')) {
                const url = text.split(' ').slice(1).join(' ').trim();
                if (!url) { await balas('💡 *Cara pakai:* `.ig <link>`'); return; }
                if (!isValidUrl(url)) { await balas('❌ Itu bukan link. Link harus diawali http:// atau https://'); return; }
                await balas(pick(['⏳ Otw ambil dari Instagram...', '⏳ Bentar, lagi download Instagram...']));
                try {
                    const p    = await dlIG(url);
                    const ext  = p.endsWith('.jpg') || p.endsWith('.png') || p.endsWith('.jpeg');
                    if (ext) {
                        // Foto (post biasa, bukan reel/video)
                        await kirimGambar(p, '✨ dari Instagram');
                    } else {
                        await kirimVideo(p, '✨ dari Instagram');
                    }
                }
                catch (e) { await balas(gagal(e)); }
                return;
            }

            if (lower.startsWith('.fb ')) {
                const url = text.split(' ').slice(1).join(' ').trim();
                if (!url) { await balas('💡 *Cara pakai:* `.fb <link>`'); return; }
                if (!isValidUrl(url)) { await balas('❌ Itu bukan link. Link harus diawali http:// atau https://'); return; }
                await balas(pick(['⏳ Otw ambil dari Facebook...', '⏳ Bentar, lagi download Facebook...']));
                try { const p = await dlFB(url); await kirimVideo(p, '✨ dari Facebook'); }
                catch (e) { await balas(gagal(e)); }
                return;
            }

            if (lower.startsWith('.spotify ') || lower.startsWith('.spdl ')) {
                const url = lower.startsWith('.spotify ') ? text.slice(9).trim() : text.slice(6).trim();
                if (!url || !/spotify/i.test(url)) {
                    await balas(
                        '💡 *Cara pakai:* `.spotify <link Spotify>`\n' +
                        'Contoh: .spotify https://open.spotify.com/track/...\n\n' +
                        `_Bisa link lagu, album, atau playlist (album/playlist maks ${CFG.SPOTIFY_LIST_LIMIT} lagu)._`
                    );
                    return;
                }
                await balas('⏳ Lagi proses link Spotify...\n> audionya dicari di YouTube, tiap lagu bisa makan beberapa detik');
                try {
                    const r = await dlSpotify(url);

                    if (r.playlistName) {
                        await balas(kartu(r.playlistName.toUpperCase(), [`👤 ${r.playlistOwner}`, `🎶 ${r.tracks.length} dari ${r.total} lagu diproses`], 'lagunya aku kirim satu-satu ya'));
                    }

                    for (const t of r.tracks) {
                        let cap = `🎵 *${t.title}*\n👤 ${t.artist}`;
                        if (t.durationMs) cap += ` · ${fmtTime(Math.round(t.durationMs / 1000))}`;
                        cap += '\n> audionya dari YouTube, bisa beda versi dikit';

                        if (t.thumbnail) {
                            try {
                                const img = await axios.get(t.thumbnail, { responseType: 'arraybuffer', timeout: 15000 });
                                const ip  = tmp('jpg'); fs.writeFileSync(ip, img.data);
                                await kirimGambar(ip, cap);
                            } catch { await balas(cap); }
                        } else {
                            await balas(cap);
                        }
                        await kirimAudio(t.path);
                    }

                    if (r.skipped > 0) {
                        await balas(`🤷 ${r.skipped} dari ${r.total} lagu gak kebagian, audionya gak ketemu di YouTube.`);
                    }
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // ==================== PLAY (cari lagu → foto lagu + audio MP3) ====================
            // .play = cuplikan 60 detik, .playfull = lagu utuh. Dulu dikirim sebagai
            // VIDEO (cover + audio di-render ffmpeg) — berat & lama di HP. Sekarang:
            // foto lagu (thumbnail YouTube polos) + audio MP3 terpisah.
            // Download lewat downloadFirstWorkingMatch(): kandidat dicoba berurutan
            // (skor tertinggi dulu), tiap kandidat lewat dlYTAudio() yang punya
            // fallback multi-client, jadi kalau kandidat #1 diblokir lanjut ke #2.
            const playFull = lower.startsWith('.playfull ');
            if (playFull || lower.startsWith('.play ')) {
                const cmdName = playFull ? 'playfull' : 'play';
                const q = text.trim().slice(playFull ? 10 : 6).trim();
                if (!q) { await balas(`💡 *Cara pakai:* \`.${cmdName} <judul lagu>\`\nContoh: .${cmdName} blue yungkai`); return; }
                const cdPlay = cooldown(senderNum, cmdName, CD[cmdName]);
                if (cdPlay) { await balas(tunggu(cdPlay)); return; }

                const tMulai = Date.now();
                const pesanCari = balas(pick([`🔎 Nyariin *${q}*...`, `🔎 Bentar, lagi nyari *${q}*...`]));
                let fullAudio, previewAudio;
                try {
                    const cands = await cariLagu(q);
                    await pesanCari;
                    if (!cands.length) { await balas('🤷 Lagunya gak ketemu di YouTube. Coba tulis judul sama penyanyinya.'); return; }

                    // Foto + judul langsung dikirim (±2 dtk), download audio jalan barengan.
                    const kirimFotoLagu = async (m) => {
                        const artis = m.author?.name || '';
                        const caption = `🎵 *${m.title}*${artis ? '\n👤 ' + artis : ''}` +
                            (m.seconds ? `\n⏱️ ${secsToClock(m.seconds)}` : '') +
                            (playFull ? '' : `\n> cuplikan 60 detik · lagu utuhnya: .playfull ${q}`);
                        const foto = await ambilFotoLagu(m);
                        if (foto) logBot(await sock.sendMessage(jidChat, { image: foto, caption }, { quoted: msg }));
                        else await balas(caption);
                    };
                    const fotoAwal = kirimFotoLagu(cands[0]).catch(e => console.warn('[play] foto gagal:', e.message));
                    const result = await downloadFirstWorkingMatch(q, cands);
                    await fotoAwal;
                    if (!result) { await balas('🤷 Lagunya gak ketemu di YouTube. Coba tulis judul sama penyanyinya.'); return; }
                    const { match } = result;
                    fullAudio = result.audioPath;
                    // Kandidat #1 gagal didownload & kepake kandidat lain → kasih fotonya juga.
                    if (ytVideoId(match) !== ytVideoId(cands[0])) await kirimFotoLagu(match);

                    let audioPath = fullAudio;
                    if (!playFull) {
                        previewAudio = tmp(path.extname(fullAudio).slice(1) || 'm4a');
                        await cmd(`ffmpeg -y -loglevel error -i "${fullAudio}" -t 60 -c copy "${previewAudio}"`);
                        clean(fullAudio); fullAudio = null;
                        audioPath = previewAudio;
                    }
                    await kirimAudio(audioPath);   // kirimAudio yang hapus file-nya
                    fullAudio = previewAudio = null;
                    console.log(`[play] "${q}" selesai dalam ${((Date.now() - tMulai) / 1000).toFixed(1)} dtk`);
                } catch (e) {
                    await balas(gagal(e));
                } finally {
                    if (fullAudio) clean(fullAudio);
                    if (previewAudio) clean(previewAudio);
                }
                return;
            }

            // ==================== SEARCH ====================

            if (lower.startsWith('.cl ')) {
                const kw = text.slice(4).trim();
                const cdCl = cooldown(senderNum, 'cl', CD.cl);
                if (cdCl) { await balas(tunggu(cdCl)); return; }
                await balas(`🔎 Hasil YouTube buat *${kw}*\n> mau download? kirim .yt <link>`);
                try {
                    const h = await yts(kw);
                    const v = h.videos.slice(0, 15);
                    if (!v.length) { await balas('🤷 Gak ada hasilnya. Coba kata kunci lain.'); return; }

                    for (const [i, x] of v.entries()) {
                        const plays = x.views >= 1e6
                            ? `${(x.views/1e6).toFixed(1)}M`
                            : x.views >= 1000
                            ? `${(x.views/1000).toFixed(0)}K`
                            : String(x.views||'?');
                        const caption =
                            `${i+1}. *${x.title}*\n` +
                            `⏱ ${x.duration?.timestamp||'?'} · 👁 ${plays}\n` +
                            `🔗 ${x.url}`;

                        // Ambil thumbnail YouTube — pasti ada karena YT selalu punya
                        const videoId = x.videoId || x.url.split('v=')[1]?.split('&')[0] || x.url.split('/').pop();
                        const thumbUrl = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
                        try {
                            const tr = await axios.get(thumbUrl, { responseType: 'arraybuffer', timeout: 15000 });
                            if (tr.data?.length > 5000) {
                                const tp = tmp('jpg');
                                fs.writeFileSync(tp, tr.data);
                                const s = await sock.sendMessage(jidChat, {
                                    image: fs.readFileSync(tp),
                                    caption,
                                }, { quoted: msg });
                                logBot(s);
                                try { fs.unlinkSync(tp); } catch {}
                                await new Promise(r => setTimeout(r, 800));
                                continue;
                            }
                        } catch {}
                        // Fallback teks
                        await balas(caption);
                        await new Promise(r => setTimeout(r, 600));
                    }
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            if (lower.startsWith('.tcl ') || lower.startsWith('.tclip ')) {
                const kw = lower.startsWith('.tclip ') ? text.slice(7).trim() : text.slice(5).trim();
                const cdTcl = cooldown(senderNum, 'tcl', CD.tcl);
                if (cdTcl) { await balas(tunggu(cdTcl)); return; }
                await balas(`🔎 Hasil TikTok buat *${kw}*\n> mau download? kirim .tt <link>`);
                try {
                    let v = await searchTikTok(kw);
                    v = v.filter(x => x.duration >= 3 && x.duration <= 300)
                         .sort((a, b) => (b.play_count||0) - (a.play_count||0))
                         .slice(0, 15);
                    if (!v.length) { await balas('🤷 Gak ada hasilnya. Coba kata kunci lain.'); return; }

                    // TikTok block WA preview — kirim thumbnail sebagai gambar + info + link
                    for (const [i, x] of v.entries()) {
                        const dur   = `${Math.floor(x.duration/60)}:${String(x.duration%60).padStart(2,'0')}`;
                        const plays = x.play_count >= 1e6
                            ? `${(x.play_count/1e6).toFixed(1)}M`
                            : x.play_count >= 1000
                            ? `${(x.play_count/1000).toFixed(0)}K`
                            : String(x.play_count||'?');
                        const url  = `https://tiktok.com/@${x.author?.unique_id||'_'}/video/${x.id}`;
                        const caption =
                            `${i+1}. *${x.title||'(tanpa caption)'}*\n` +
                            `👤 @${x.author?.unique_id||'?'} · ⏱ ${dur} · 👁 ${plays}\n` +
                            `🔗 ${url}`;

                        // Coba kirim thumbnail dulu, fallback ke teks kalau gagal
                        // tikwm API fields: cover, origin_cover, ai_dynamic_cover
                        const thumbUrl = x.cover || x.origin_cover || x.ai_dynamic_cover || null;
                        if (thumbUrl) {
                            try {
                                const tr = await axios.get(thumbUrl, {
                                    responseType: 'arraybuffer',
                                    timeout: 15000,
                                    headers: { 'Referer': 'https://www.tiktok.com/' }
                                });
                                if (tr.data?.length > 5000) {
                                    const tp = tmp('jpg');
                                    fs.writeFileSync(tp, tr.data);
                                    const s = await sock.sendMessage(jidChat, {
                                        image: fs.readFileSync(tp),
                                        caption,
                                    }, { quoted: msg });
                                    logBot(s);
                                    try { fs.unlinkSync(tp); } catch {}
                                    await new Promise(r => setTimeout(r, 800));
                                    continue;
                                }
                            } catch {}
                        }
                        // Fallback: teks saja
                        await balas(caption);
                        await new Promise(r => setTimeout(r, 600));
                    }
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .img — cari & kirim gambar dari keyword
            if (lower.startsWith('.img ')) {
                const kw = text.slice(5).trim();
                if (!kw) { await balas('💡 *Cara pakai:* `.img <kata kunci>`\nContoh: .img ishowspeed'); return; }
                await balas(`🔎 Nyariin gambar *${kw}*...`);
                try {
                    let buf = null;

                    // Method 1: Pixabay (cuma kalau PIXABAY_KEY diisi di .env)
                    if (CFG.PIXABAY_KEY) try {
                        const r = await axios.get('https://pixabay.com/api/', {
                            params: { key: CFG.PIXABAY_KEY, q: kw, image_type: 'photo', per_page: 3, safesearch: true },
                            timeout: 15000,
                        });
                        const url = r.data?.hits?.[0]?.webformatURL;
                        if (url) {
                            const img = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000, headers: { 'User-Agent': 'Mozilla/5.0' } });
                            if (img.data?.length > 5000) buf = img.data;
                        }
                    } catch {}

                    // Method 2: DuckDuckGo image search
                    if (!buf) {
                        const vqd = await axios.get(`https://duckduckgo.com/?q=${encodeURIComponent(kw)}&iax=images&ia=images`, {
                            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                            timeout: 15000,
                        });
                        const token = vqd.data?.match(/vqd=['"]([^'"]+)['"]/)?.[1];
                        if (token) {
                            const imgR = await axios.get('https://duckduckgo.com/i.js', {
                                params: { q: kw, vqd: token, o: 'json', f: ',,,,,', p: '1' },
                                headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://duckduckgo.com/' },
                                timeout: 15000,
                            });
                            const results = imgR.data?.results || [];
                            for (const r of results.slice(0, 5)) {
                                try {
                                    const img = await axios.get(r.thumbnail || r.image, {
                                        responseType: 'arraybuffer', timeout: 15000,
                                        headers: { 'User-Agent': 'Mozilla/5.0' }
                                    });
                                    if (img.data?.length > 5000) { buf = img.data; break; }
                                } catch {}
                            }
                        }
                    }

                    if (!buf) throw new Error('gambarnya gak ketemu, coba kata kunci lain');
                    const p = tmp('jpg'); fs.writeFileSync(p, buf);
                    await kirimGambar(p, `🖼 ${kw}`);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .pinvid — cari & kirim GIF dari keyword via Giphy (dikirim sebagai MP4 + gifPlayback).
            // Dulu pakai Tenor API v1 — sekarang Tenor API sudah ditutup ("Tenor API is
            // discontinued", HTTP 403), jadi command ini selalu gagal.
            if (lower.startsWith('.pinvid ')) {
                const kw = text.slice(8).trim();
                if (!kw) { await balas('💡 *Cara pakai:* `.pinvid <kata kunci>`\nContoh: .pinvid ishowspeed reaction'); return; }
                if (!CFG.GIPHY_KEY) { await balas(GIPHY_KEY_MSG); return; }
                await balas(`🔎 Nyariin GIF *${kw}*...`);
                try {
                    const items = await giphySearch('gifs', kw);
                    const mp4Url = items.map(x => x.images?.original?.mp4 || x.images?.fixed_height?.mp4).find(Boolean);
                    if (!mp4Url) { await balas(`🤷 GIF "${kw}" gak ketemu. Coba kata kunci lain.`); return; }
                    const r = await axios.get(mp4Url, { responseType: 'arraybuffer', timeout: 30000 });
                    const s = await sock.sendMessage(jidChat,
                        { video: Buffer.from(r.data), caption: `🎞 ${kw}`, gifPlayback: true },
                        { quoted: msg }
                    );
                    logBot(s);
                } catch (e) { console.warn('[gagal giphy]', e?.message); await balas(`❌ Gagal: ${giphyErr(e).replace(/[.!]+$/, '')}.`); }
                return;
            }

            // .rch <emoji> <link post> [link post lain ...] — akun bot ngasih 1 reaksi ke tiap post
            // saluran (maks RCH_MAKS_POST post sekali jalan). Bisa juga: teruskan post salurannya
            // ke chat, terus reply ".rch <emoji>" — pesan terusan dari saluran bawa
            // contextInfo.forwardedNewsletterMessageInfo (newsletterJid + serverMessageId),
            // jadi gak perlu nanya server. Reply + link boleh barengan.
            if (lower === '.rch' || lower.startsWith('.rch ')) {
                const semuaLink = [...text.matchAll(new RegExp(RCH_LINK.source, 'gi'))];
                const emoji = rchEmojiPertama(text.replace(new RegExp(RCH_LINK.source, 'gi'), ''));
                // Cek pesan asli yang disimpen bot dulu (contextInfo-nya utuh), baru potongan
                // quotedMessage (WA belum tentu nyalin forwardedNewsletterMessageInfo ke situ).
                const rchCi = mc.extendedTextMessage?.contextInfo;
                const fwd = [normalizeMessageContent(rawMsgCache.get(rchCi?.stanzaId)?.message), quoted]
                    .flatMap(m => (m ? Object.values(m) : []))
                    .map(v => v?.contextInfo?.forwardedNewsletterMessageInfo)
                    .find(f => f?.newsletterJid && f?.serverMessageId);
                if (!emoji || (!fwd && !semuaLink.length)) {
                    await balas(caraPakai('.rch <emoji> <link post> [link post lain ...]', `Contoh: .rch 😍 https://whatsapp.com/channel/0029Va.../100 https://whatsapp.com/channel/0029Va.../101\n> atau teruskan post salurannya ke sini, terus reply \`.rch 😍\`\n> maks ${RCH_MAKS_POST} post sekali jalan, akun bot cuma bisa ngasih 1 reaksi per post`));
                    return;
                }
                const linkPost = semuaLink.filter(m => m[2]);
                const linkSaluran = semuaLink.length - linkPost.length;   // link tanpa nomor post
                if (!fwd && !linkPost.length) {
                    await balas('📎 Itu link salurannya, bukan link post. Cara paling gampang: teruskan (forward) post-nya ke chat ini, terus reply post itu pakai `.rch 🥶`.\n> atau pakai link post yang ada nomor di akhir, contoh `…/channel/0029Va…/100`');
                    return;
                }
                // Daftar target: post terusan dulu, terus link (yang dobel dibuang).
                const target = [];
                const udah = new Set();
                if (fwd) {
                    target.push({ salId: fwd.newsletterJid, nama: fwd.newsletterName || null, postId: Number(fwd.serverMessageId) });
                    udah.add(`${fwd.newsletterJid}#${Number(fwd.serverMessageId)}`);
                }
                for (const m of linkPost) {
                    const k = `${m[1]}#${Number(m[2])}`;
                    if (udah.has(k)) continue;
                    udah.add(k);
                    target.push({ kode: m[1], postId: Number(m[2]) });
                }
                const kelebihan = Math.max(0, target.length - RCH_MAKS_POST);
                target.length = Math.min(target.length, RCH_MAKS_POST);
                const cdRc = cooldown(senderNum, 'rch', CD.rch);
                if (cdRc) { await balas(tunggu(cdRc)); return; }
                if (target.length > 1) await balas(`⏳ Ngasih reaksi ${emoji} ke ${target.length} post...`);

                const metaKode = new Map();   // kode undangan → { id, nama } | null (1x nanya per saluran)
                const diikutin = new Set();   // saluran yang udah dicoba di-follow di jalan ini
                const hasil = [];
                for (let i = 0; i < target.length; i++) {
                    const t = target[i];
                    try {
                        if (!t.salId) {
                            if (!metaKode.has(t.kode)) metaKode.set(t.kode, await rchMetaSaluran(sock, t.kode));
                            const meta = metaKode.get(t.kode);
                            if (!meta?.id) { hasil.push(`❌ post #${t.postId}: salurannya gak ketemu, cek link-nya`); continue; }
                            t.salId = meta.id;
                            t.nama = meta.nama;
                        }
                        const nama = t.nama || 'saluran itu';
                        console.log(`[rch] (${i + 1}/${target.length}) saluran ${t.salId} post #${t.postId}${t.kode ? '' : ' (dari pesan terusan)'}, kirim reaksi ${emoji}`);
                        try {
                            await rchKirimReaksi(sock, t.salId, t.postId, emoji);
                        } catch (e) {
                            // Bisa jadi harus ngikutin salurannya dulu → ikutin (sekali per saluran), terus coba sekali lagi.
                            if (diikutin.has(t.salId)) throw e;
                            diikutin.add(t.salId);
                            console.warn(`[rch] reaksi pertama gagal (${e.message}), coba ikutin saluran dulu`);
                            // Balasan follow juga lewat JSON.parse Baileys; kalau cuma itu yang
                            // error (SyntaxError), follow-nya bisa jadi udah masuk → lanjut coba.
                            await sock.newsletterFollow(t.salId).catch(e2 => { if (!(e2 instanceof SyntaxError)) throw e2; });
                            await rchKirimReaksi(sock, t.salId, t.postId, emoji);
                            hasil.push(`ℹ️ bot ngikutin *${nama}* dulu biar bisa ngasih reaksi`);
                        }
                        diikutin.add(t.salId);   // udah bisa ngasih reaksi di sini → gak perlu follow lagi
                        hasil.push(`✅ post #${t.postId} di *${nama}*`);
                    } catch (e) {
                        hasil.push(`❌ post #${t.postId}${t.nama ? ` di *${t.nama}*` : ''}: ${alasanGagal(e)}`);
                        console.warn(`[rch] post #${t.postId} gagal:`, e?.message);
                    }
                    if (i + 1 < target.length) await sleep(RCH_JEDA_MS);
                }
                const berhasil = hasil.filter(h => h.startsWith('✅')).length;
                await balas(`${berhasil ? '✅' : '❌'} Reaksi ${emoji} masuk ke ${berhasil}/${target.length} post\n` + hasil.join('\n') +
                    (kelebihan ? `\n⚠️ ${kelebihan} link lainnya dilewatin (maks ${RCH_MAKS_POST} post sekali jalan)` : '') +
                    (linkSaluran ? `\n⚠️ ${linkSaluran} link dilewatin karena gak ada nomor post-nya` : '') +
                    '\n> 1 reaksi dari akun bot per post (WA cuma ngizinin 1 per akun)');
                return;
            }

            // .pin [keyword] — cari gambar random dari Pinterest. Kalau APIFY_TOKEN ada,
            // pakai pencarian Pinterest lewat Apify (pinCariApify). Kalau gak ada, pakai
            // SerpApi: engine=google_images (BUKAN engine=google biasa — field
            // "images_results" cuma ada di engine google_images, sesuai dokumentasi
            // resmi serpapi.com/google-images-api), query ditambah "site:pinterest.com"
            // biar hasilnya cuma dari Pinterest. 1 hasil dipilih random tiap kali dipanggil.
            if (lower.startsWith('.pin ')) {
                const kw = text.slice(5).trim();
                if (!kw) { await balas('💡 *Cara pakai:* `.pin <kata kunci>`\nContoh: .pin gundam'); return; }
                if (!CFG.APIFY_TOKEN && !CFG.SERPAPI_KEY) { await balas('🔑 Fitur ini butuh APIFY_TOKEN (atau SERPAPI_KEY) di .env, dan sekarang belum diisi.'); return; }

                await balas(`🔎 Nyariin *${kw}* di Pinterest...`);
                if (CFG.APIFY_TOKEN) {
                    try {
                        const pin = await pinCariApify(kw);
                        if (!pin) { await balas(`🤷 Gak nemu gambar Pinterest buat "${kw}". Coba kata kunci lain.`); return; }
                        const imgRes = await axios.get(pin.url, { responseType: 'arraybuffer', timeout: 25000 });
                        const buf = Buffer.from(imgRes.data);
                        if (buf.length < 1000) throw new Error('gambar yang kedownload kosong');
                        const p = tmp('jpg');
                        fs.writeFileSync(p, buf);
                        await kirimGambar(p, `📌 ${pin.judul ? pin.judul.slice(0, 150) : kw}\n> dari Pinterest · .pin ${kw} lagi buat yang lain`);
                    } catch (e) {
                        await balas(gagal(e));
                    }
                    return;
                }
                try {
                    const r = await axios.get('https://serpapi.com/search.json', {
                        params: {
                            engine:  'google_images',
                            q:       `${kw} site:pinterest.com`,
                            api_key: CFG.SERPAPI_KEY,
                        },
                        timeout: 25000,
                    });

                    if (r.data?.error) throw new Error(r.data.error);

                    const raw = r.data?.images_results || [];
                    // Filter tambahan jaga-jaga: pastikan bener dari domain pinterest.com
                    // (site: operator Google kadang meleset ke hasil yang nyerempet)
                    const pins = raw.filter(it => {
                        const link = it.link || it.source || '';
                        return /pinterest\.[a-z.]+/i.test(link);
                    });

                    if (!pins.length) { await balas(`🤷 Gak nemu gambar Pinterest buat "${kw}". Coba kata kunci lain.`); return; }

                    // Pilih 1 secara acak tiap kali dipanggil, biar gak gambar yang sama terus
                    const pin = pins[Math.floor(Math.random() * pins.length)];
                    const imgUrl = pin.original || pin.thumbnail;
                    if (!imgUrl) { await balas('🤷 Hasilnya ada, tapi gak ada yang link gambarnya bisa dipakai. Coba lagi.'); return; }

                    const imgRes = await axios.get(imgUrl, {
                        responseType: 'arraybuffer',
                        timeout: 25000,
                        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
                    });
                    const buf = Buffer.from(imgRes.data);
                    if (buf.length < 1000) throw new Error('gambar yang kedownload kosong');

                    const p = tmp('jpg');
                    fs.writeFileSync(p, buf);
                    const cap = `📌 ${pin.title ? pin.title.slice(0, 150) : kw}\n> dari Pinterest · .pin ${kw} lagi buat yang lain`;
                    await kirimGambar(p, cap);
                } catch (e) {
                    const status = e.response?.status;
                    if (status === 401) await balas('❌ SERPAPI_KEY ditolak, mungkin salah atau udah gak berlaku.');
                    else if (status === 429) await balas('❌ Kuota SerpApi bulan ini udah habis.');
                    else await balas(gagal(e));
                }
                return;
            }

            // ==================== VIDEO EDIT ====================

            const hasVideo = isVideo || isQVideo || isGif || isQGif;
            const needsVid = ['.mp3','.4k','.gif','.fps'].some(c => lower === c) ||
                             lower.startsWith('.vol ') || lower.startsWith('.bw ');
            // .mp3 juga bisa dari video yang dikirim sebagai *file* (dokumen): dikirim pakai
            // caption .mp3, atau file-nya direply .mp3.
            const fileVideo = lower === '.mp3' && !hasVideo ? (() => {
                const qDoc = quoted?.documentMessage || quoted?.documentWithCaptionMessage?.message?.documentMessage;
                if (/^video\//.test(mc.documentMessage?.mimetype || '')) return { message: mc, doc: mc.documentMessage };
                if (/^video\//.test(qDoc?.mimetype || '')) return { message: quoted.documentMessage ? quoted : quoted.documentWithCaptionMessage.message, doc: qDoc };
                return null;
            })() : null;
            const MP3_FILE_MAKS = 100 * 1024 * 1024;

            if (needsVid && !hasVideo && !fileVideo) { await balas('📎 Kirim atau reply videonya dulu, terus ketik perintahnya.'); return; }

            if (lower === '.mp3') {
                if (fileVideo && Number(fileVideo.doc.fileLength || 0) > MP3_FILE_MAKS) {
                    await balas(`❌ File videonya kegedean (${ukuranFile(Number(fileVideo.doc.fileLength))}). Maksimal ${ukuranFile(MP3_FILE_MAKS)}.`);
                    return;
                }
                const vbuf = fileVideo
                    ? await downloadBuffer({ message: fileVideo.message, key: msg.key }, fileVideo.doc, 'document')
                    : await getVideoBuffer();
                if (vbuf) {
                    const probe = tmp('mp4'); fs.writeFileSync(probe, vbuf);
                    const adaSuara = await hasAudioStream(probe).catch(() => true);
                    clean(probe);
                    if (!adaSuara) { await balas('🔇 Video ini gak ada suaranya, jadi gak ada audio yang bisa diambil.'); return; }
                }
                await editVideo({
                    buf: vbuf,
                    outExt: 'mp3',
                    busyMsg: '⏳ Lagi ambil audionya...',
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -map 0:a:0 -ac 2 -ar 44100 -q:a 0 "${out}" -y`,
                    send: (out) => kirimAudio(out),
                });
                return;
            }

            if (lower === '.4k') {
                await editVideo({
                    buf: await getVideoBuffer(),
                    busyMsg: '⏳ Lagi naikin ke 1080p...',
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2" -c:v libx264 -preset fast -crf 18 -c:a aac "${out}" -y`,
                    send: (out) => kirimVideo(out, selesai('Naik ke *1080p*')),
                });
                return;
            }

            if (lower === '.gif') {
                // WhatsApp gak bisa muter file .gif — GIF di WA itu MP4 tanpa suara + flag
                // gifPlayback (lihat README Baileys bagian "Gif Message"). Dulu bot ngirim
                // file .gif asli sebagai video → gak bisa diputar di WA.
                await editVideo({
                    buf: await getVideoBuffer(),
                    outExt: 'mp4',
                    busyMsg: '⏳ Lagi bikin GIF...',
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "fps=12,scale=480:-2:flags=lanczos,format=yuv420p" -an -c:v libx264 -preset veryfast -movflags +faststart "${out}" -y`,
                    send: async (out) => {
                        const s = await sock.sendMessage(jidChat, { video: fs.readFileSync(out), caption: selesai('GIF-nya jadi'), gifPlayback: true }, { quoted: msg });
                        logBot(s);
                    },
                });
                return;
            }

            if (lower.startsWith('.vol ')) {
                const vol = parseFloat(text.slice(5));
                if (isNaN(vol) || vol < 0 || vol > 50) { await balas('💡 *Cara pakai:* `.vol <0-50>`\nContoh: .vol 2 (dua kali lebih keras)'); return; }
                await editVideo({
                    buf: await getVideoBuffer(),
                    busyMsg: `⏳ Lagi ubah volume jadi ${vol}x...`,
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -af "volume=${vol}" -c:v copy "${out}" -y`,
                    send: (out) => kirimVideo(out, selesai(`Volume *${vol}x*`)),
                });
                return;
            }

            if (lower.startsWith('.bw ')) {
                const f = text.slice(4).trim().toLowerCase();
                const fmap = {
                    bw:      'colorchannelmixer=.3:.4:.3:0:.3:.4:.3:0:.3:.4:.3',
                    warm:    "curves=r='0/0 1/1':g='0/0 1/0.9':b='0/0 1/0.7'",
                    cold:    "curves=r='0/0 1/0.8':g='0/0 1/0.9':b='0/0 1/1'",
                    vintage: "curves=r='0/0.1 1/0.9':g='0/0.05 1/0.85':b='0/0.05 1/0.75',vignette",
                    vibrant: 'eq=saturation=1.8:contrast=1.1',
                };
                if (!fmap[f]) { await balas('💡 *Cara pakai:* `.bw <filter>`\nFilternya: bw, warm, cold, vintage, vibrant'); return; }
                await editVideo({
                    buf: await getVideoBuffer(),
                    busyMsg: `⏳ Lagi pasang filter ${f}...`,
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "${fmap[f]}" -c:a copy "${out}" -y`,
                    send: (out) => kirimVideo(out, selesai(`Filter *${f}*`)),
                });
                return;
            }

            if (lower === '.fps') {
                const buf = await getVideoBuffer();
                const inp = tmp('mp4'); fs.writeFileSync(inp, buf);
                try {
                    const info = await probeVideo(inp);
                    const v    = info.streams?.find(s => s.codec_type === 'video');
                    const a    = info.streams?.find(s => s.codec_type === 'audio');
                    await balas(
                        kartu('INFO VIDEO', [
                            `⏱ Durasi  *${parseFloat(info.format?.duration||0).toFixed(1)} detik*`,
                            `📐 Resolusi  *${v?.width||'?'}x${v?.height||'?'}* · ${parseFPS(v?.r_frame_rate)||'?'} fps`,
                            `📦 Ukuran  ${sizeMB(parseInt(info.format?.size||0))} MB`,
                            `🎞 Codec  video ${v?.codec_name||'?'} · audio ${a?.codec_name||'gak ada'}`,
                        ])
                    );
                } catch (e) { await balas(gagal(e)); }
                finally { clean(inp); }
                return;
            }


            // ==================== IMAGE/STICKER ====================

            // .s / .s gepeng = foto ditarik pas kotak 512x512 (utuh, boleh gepeng).
            // .s crop = dipotong tengahnya jadi kotak (gak gepeng, pinggir kebuang).
            // .s full = foto utuh sesuai proporsi, sisa kotaknya transparan.
            const S_MODE_VF = {
                '.s': 'scale=512:512,setsar=1',
                '.s gepeng': 'scale=512:512,setsar=1',
                '.s crop': 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,setsar=1',
                '.s full': 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000',
            };
            const sKey = Object.hasOwn(S_MODE_VF, lower) ? lower : (Object.hasOwn(S_MODE_VF, capLow) ? capLow : null);
            if (sKey) {
                const vf = S_MODE_VF[sKey];
                await editVideo({
                    buf: await getImageBuffer(),
                    inExt: 'jpg', outExt: 'webp',
                    missingMsg: '📎 Kirim atau reply gambar, terus ketik .s',
                    busyMsg: '⏳ Lagi bikin sticker...',
                    ffmpegCmd: (inp, out) =>
                        `ffmpeg -i "${inp}" -vcodec libwebp -vf "${vf}" -compression_level 6 -q:v 80 "${out}" -y`,
                    send: (out) => kirimSticker(out),
                });
                return;
            }

            if (lower === '.rb' || capLow === '.rb') {
                const cdRb = cooldown(senderNum, 'rb', CD.rb);
                if (cdRb) { await balas(tunggu(cdRb)); return; }
                const buf = await getImageBuffer();
                if (!buf) { await balas('📎 Kirim atau reply gambar, terus ketik .rb'); return; }
                await balas('⏳ Lagi hapus background...');
                // Dicoba berurutan; kalau satu gagal (key kosong/salah, kuota habis,
                // rate limit, server error) otomatis lanjut ke berikutnya.
                const errs = [];
                for (const prov of RB_PROVIDERS) {
                    for (const key of prov.keys().filter(Boolean)) {
                        try {
                            const form = prov.form(buf);
                            const r = await axios.post(prov.url, form, {
                                headers: { ...form.getHeaders(), 'Content-Length': form.getLengthSync(), ...prov.headers(key) },
                                responseType: 'arraybuffer', timeout: 60000,
                                maxContentLength: 25 * 1024 * 1024,
                            });
                            const ct = String(r.headers['content-type'] || '');
                            if (!ct.startsWith('image/')) throw new Error(`balasan bukan gambar (${ct || '?'})`);
                            const out = tmp(ct.includes('webp') ? 'webp' : ct.includes('jpeg') ? 'jpg' : 'png');
                            fs.writeFileSync(out, r.data);
                            await kirimGambar(out, selesai(`Background-nya udah ilang (pakai ${prov.name})`));
                            return;
                        } catch (e) {
                            const st = e.response?.status;
                            const why = st === 401 || st === 403 ? 'key salah' : st === 402 ? 'kuota habis'
                                : st === 429 ? 'kena limit, coba lagi bentar' : st ? `HTTP ${st}` : e.message;
                            console.warn(`[rb] ${prov.name} gagal: ${why}`);
                            errs.push(`${prov.name}: ${why}`);
                        }
                    }
                }
                if (!errs.length) await balas('🔑 Fitur ini butuh API key hapus background. Isi POOF_KEY atau BGCLEAR_KEY di .env (dua-duanya ada versi gratis).');
                else await balas(`❌ Gagal hapus background. Semua layanan nolak:\n${errs.join('\n')}`);
                return;
            }

            if (lower === '.vs' || capLow === '.vs') {
                const buf = await getVideoBuffer();
                if (!buf) { await balas('📎 Kirim atau reply video/GIF, terus ketik .vs'); return; }
                await balas('⏳ Lagi bikin sticker animasi...');
                try {
                    const out = await videoToAnimatedSticker(buf);
                    await kirimSticker(out);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .sv — STICKER BERSUARA (format asli WhatsApp, 1 pesan)
            // Struktur dari skema protobuf WA terbaru (protococktail, dipakai
            // Baileys 7.1.x):
            //   Message.audioStickerMessage (field 134, FutureProofMessage)
            //     └ message.stickerMessage (webp animasi)
            //          └ audioMessage (field 26) — suaranya, OGG/Opus
            // Baileys belum punya helper buat ini, jadi stickernya & audionya
            // di-upload terpisah lalu dirakit manual dan dikirim via relayMessage.
            // Bikin & kirim sticker bersuara. getBuf: ambil buffer video; square: kotak
            // penuh (video dipotong tengah) atau sesuai ukuran video; sec: panjang (dtk).
            // Dipakai langsung oleh .svkotak, dan oleh tombol pilihan bentuk dari .sv.
            const doSoundSticker = async (getBuf, square, sec) => {
                const cdSv = cooldown(senderNum, 'sv', CD.sv);
                if (cdSv) { await balas(tunggu(cdSv)); return; }

                const buf = await getBuf();
                if (!buf) { await balas('❌ Videonya gak bisa diambil. Coba kirim ulang.'); return; }

                const inp = tmp('mp4');
                fs.writeFileSync(inp, buf);
                let stickerPath = null, audioPath = null, svStep = 'cek video';
                try {
                    if (!(await hasAudioStream(inp))) {
                        await balas('🔇 Video ini gak ada suaranya. Buat sticker animasi biasa, pakai .vs');
                        return;
                    }
                    await balas('⏳ Lagi bikin sticker bersuara...');
                    // Tiap langkah dicatat di pm2 logs ([SV] ...) + dibatasi waktunya.
                    const t0 = Date.now();
                    const step = (name) => { svStep = name; console.log(`[SV] ${name} (+${((Date.now() - t0) / 1000).toFixed(1)}s)`); };
                    step(`encode sticker (target ${sec}s)`);
                    const st = await withTimeout(soundStickerFromVideo(inp, sec, { square }), 420000, 'Encode sticker');
                    stickerPath = st.path;
                    step(`ambil audio (${st.seconds.toFixed(2)}s, sama dengan animasi)`);
                    audioPath = await withTimeout(extractStickerAudio(inp, st.seconds), 60000, 'Ambil audio');
                    const stickerBuf = webpAddExif(fs.readFileSync(stickerPath), {
                        'sticker-pack-id': randomUUID(),
                        'sticker-pack-name': 'Sticker Bersuara',
                        'sticker-pack-publisher': '',
                        emojis: ['🔊'],
                        'is-from-user-created-pack': 1,
                    });

                    step(`upload (sticker ${Math.round(stickerBuf.length / 1024)}KB + audio)`);
                    // mediaUploadTimeoutMs: tanpa ini request upload Baileys gak punya timeout.
                    const upOpts = { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 60000 };
                    const [{ stickerMessage }, { audioMessage }] = await withTimeout(Promise.all([
                        prepareWAMessageMedia({ sticker: stickerBuf }, upOpts),
                        prepareWAMessageMedia({ audio: fs.readFileSync(audioPath), mimetype: 'audio/ogg; codecs=opus', ptt: false }, upOpts),
                    ]), 150000, 'Upload media');
                    const waMsg = generateWAMessageFromContent(jidChat, {
                        audioStickerMessage: {
                            message: {
                                // Field tambahan disamain dengan sticker bersuara asli dari
                                // HP (hasil .inspect): emojis, dimensi 64, flag false/0, dan
                                // mediaDomainInfo E2EE yang isinya mediaKey sticker itu sendiri.
                                stickerMessage: {
                                    ...stickerMessage,
                                    height: 64,
                                    width: 64,
                                    isAnimated: true,
                                    isAvatar: false,
                                    isAiSticker: false,
                                    isLottie: false,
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
                    // Sticker bersuara asli dikirim dengan stanza type=media + mediatype=sticker
                    // (dicek pakai .inspect). Baileys cuma nulis mediatype kalau
                    // message.stickerMessage ada di level atas — buat audioStickerMessage
                    // gak ada, jadi mediatype-nya kosong. Triknya: taruh `stickerMessage`
                    // di PROTOTYPE objek pesan. getMediaType() Baileys bisa baca (→ 'sticker',
                    // type → 'media'), tapi encoder protobuf cuma nge-encode properti milik
                    // sendiri (hasOwnProperty), jadi isi pesan yang dikirim tetap sama.
                    const relayMsg = Object.assign(Object.create({ stickerMessage: true }), waMsg.message);
                    rawMsgPut({ ...waMsg, message: relayMsg }); // getMessage() retry juga kebawa mediatype-nya
                    step('kirim');
                    const ackP = waitServerAck(sock, waMsg.key.id, 30000);
                    await withTimeout(sock.relayMessage(jidChat, relayMsg, {
                        messageId: waMsg.key.id,
                        additionalAttributes: { type: 'media' },
                    }), 60000, 'Kirim pesan');
                    logBot(waMsg);      // biar bisa dihapus pakai .del
                    step('nunggu konfirmasi server');
                    const ack = await ackP;
                    console.log(`[SV] ack server: ${JSON.stringify(ack)} (total ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
                    if (ack.ok !== false && st.shortened) {
                        await balas(`⚠️ Videonya kegedean buat sticker ${sec} detik, jadi dipendekin ke ${st.seconds.toFixed(1)} detik. Batas ukuran sticker WA sekitar 1 MB.`);
                    }
                    if (ack.ok === false) {
                        await balas(`❌ Server WhatsApp nolak sticker bersuaranya (kode ${ack.error}). Screenshot pesan ini, kirim ke yang ngurus bot.`);
                    } else if (ack.ok === null) {
                        await balas('⚠️ Stickernya udah dikirim, tapi WhatsApp belum ngonfirmasi sampai 30 detik. Kalau gak muncul, cek pm2 logs (cari [SV]).');
                    }
                } catch (e) {
                    console.error(`[SV] gagal di langkah "${svStep}":`, e);
                    await balas(gagal(e, `bikin sticker bersuara (pas ${svStep})`));
                } finally {
                    clean(inp, stickerPath, audioPath);
                }
            };

            // Tombol pilihan bentuk dari menu .sv (id balik sebagai teks: svmk_<token>_<bentuk>)
            {
                const mSvBtn = lower.match(/^svmk_([a-z0-9]+)_(ori|kotak)$/);
                if (mSvBtn) {
                    const [, token, shape] = mSvBtn;
                    const pending = pendingDownloads.get(token);
                    pendingDownloads.delete(token); // sekali pakai
                    if (!pending || pending.type !== 'sv' || (Date.now() - pending.ts) > PENDING_TTL_MS) {
                        await balas('⌛ Tombolnya udah kedaluwarsa (lewat 5 menit). Kirim ulang videonya pakai caption .sv');
                        return;
                    }
                    if (pending.senderNum !== senderNum) {
                        pendingDownloads.set(token, pending); // biar yang punya masih bisa milih
                        await balas('🙅 Tombol ini punya orang lain. Kirim .sv sendiri biar dapet tombol kamu.');
                        return;
                    }
                    const src = pending.srcMsg;
                    await doSoundSticker(() => downloadBuffer(src, src.message.videoMessage, 'video'), shape === 'kotak', pending.sec);
                    return;
                }
            }

            // .sv / .stikersuara = video utuh; .svkotak = dipotong tengah jadi kotak penuh.
            const SV_RE = /^\.(?:sv|stikersuara)(kotak)?(?:\s+(\d+))?$/;
            const svCmd = SV_RE.exec(lower.trim()) || SV_RE.exec((capLow || '').trim());
            if (svCmd) {
                // Panjang sticker (animasi + suara, sama panjang biar sinkron): default
                // batas WA 30 dtk atau sepanjang videonya kalau lebih pendek; `.sv 10` = 10 dtk.
                const svAudioSec = Math.min(Math.max(parseInt(svCmd[2] || '', 10) || SOUND_STICKER_MAX_MS / 1000, 1), SOUND_STICKER_MAX_MS / 1000);
                const hasVid = isVideo || isQVideo || isGif || isQGif;
                if (!hasVid) {
                    await balas(
                        kartu('STICKER BERSUARA 🔊', [
                            'Sticker gerak yang ada suaranya!',
                            '',
                            '📎 Kirim video pakai caption `.sv`',
                            '↩️ atau reply videonya, terus ketik `.sv`',
                            '',
                            '▸ `.sv 10`  cuma 10 detik pertama',
                            '▸ `.svkotak`  kotak penuh (video dipotong tengah)',
                        ], 'maks 30 detik. makin panjang, gambarnya makin burik biar muat')
                    );
                    return;
                }
                // .svkotak: bentuk udah jelas → langsung bikin.
                if (svCmd[1]) { await doSoundSticker(getVideoBuffer, true, svAudioSec); return; }

                // .sv: tanya dulu bentuknya lewat 2 tombol. Pesan video-nya disimpan
                // (bukan buffer-nya) — di-download pas tombol dipencet.
                const token = genToken();
                const srcMsg = (isVideo || isGif)
                    ? { message: mcEffective, key: msg.key }
                    : { message: quoted, key: msg.key };
                pendingDownloads.set(token, { type: 'sv', srcMsg, sec: svAudioSec, senderNum, jidChat, ts: Date.now() });
                await sendMenu(sock, jidChat, {
                    title: '🔊 STICKER BERSUARA',
                    text: `⏱ Panjangnya maks *${svAudioSec} detik*. Bentuknya mau gimana?\n\n` +
                          '▸ *Ukuran asli*  videonya utuh, pinggirnya transparan\n' +
                          '▸ *Kotak*  penuh kayak sticker biasa, videonya dipotong tengah',
                    buttons: [
                        { id: `svmk_${token}_ori`,   text: '📐 Ukuran asli' },
                        { id: `svmk_${token}_kotak`, text: '⬛ Kotak' },
                    ],
                }, { quoted: msg });
                return;
            }

            if (lower === '.toimg') {
                const buf = await getStickerBuffer();
                if (!buf) { await balas('📎 Kirim atau reply sticker, terus ketik .toimg'); return; }
                await balas('⏳ Lagi ubah sticker jadi gambar...');
                const inp = tmp('webp'); const out = tmp('png'); fs.writeFileSync(inp, buf);
                try {
                    try { await cmd(`ffmpeg -i "${inp}" -vframes 1 "${out}" -y`); }
                    catch { await magickRun(`"${inp}[0]" "${out}"`); }
                    await kirimGambar(out, selesai());
                } catch (e) {
                    await balas(gagal(e) + '\n_Kalau ImageMagick belum dipasang di server: pkg install imagemagick_');
                } finally { clean(inp, out); }
                return;
            }

            if (lower === '.tovid') {
                const buf = await getStickerBuffer();
                if (!buf) { await balas('📎 Kirim atau reply sticker animasi, terus ketik .tovid'); return; }
                await balas('⏳ Lagi ubah sticker jadi video...');
                const inp   = tmp('webp');
                const frDir = path.join(CFG.DL_DIR, `fr_${Date.now()}`);
                const out   = tmp('mp4');
                fs.writeFileSync(inp, buf);
                fs.mkdirSync(frDir, { recursive: true });
                try {
                    await magickRun(`"${inp}" -coalesce "${frDir}/frame_%04d.png"`);
                    const frames = fs.readdirSync(frDir).filter(f => f.endsWith('.png')).sort();
                    if (!frames.length) throw new Error('frame stickernya gak bisa diambil');
                    await cmd(
                        `ffmpeg -framerate 15 -i "${frDir}/frame_%04d.png" ` +
                        `-vf "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p" ` +
                        `-movflags faststart "${out}" -y`
                    );
                    await kirimVideo(out, selesai());
                } catch (e) {
                    await balas(gagal(e) + '\n_Kalau ImageMagick belum dipasang di server: pkg install imagemagick_');
                } finally {
                    clean(inp, out);
                    try { fs.rmSync(frDir, { recursive: true, force: true }); } catch {}
                }
                return;
            }

            // ==================== IMAGE EDITING LANJUTAN ====================

            // .hd — upscale/enhance foto jadi HD via waifu2x API
            if (lower === '.hd' || capLow === '.hd') {
                const cdHd = cooldown(senderNum, 'hd', CD.hd);
                if (cdHd) { await balas(tunggu(cdHd)); return; }
                const buf = await getImageBuffer();
                if (!buf) { await balas('📎 Kirim atau reply foto, terus ketik .hd'); return; }
                await balas('⏳ Lagi bikin fotonya lebih tajam, biasanya 10-30 detik...');
                let outPath = null;
                try {
                    // Upscale lokal pakai ffmpeg (lanczos 2x + sharpen). Dulu ada 2 API
                    // upscale di hf.space sebelum ini — keduanya sudah hilang (HTTP 404).
                    const inp = tmp('jpg'); outPath = tmp('jpg');
                    fs.writeFileSync(inp, buf);
                    try {
                        await cmd(`ffmpeg -i "${inp}" -vf "scale=iw*2:ih*2:flags=lanczos,unsharp=5:5:1.5:5:5:0.0" "${outPath}" -y`);
                    } finally { clean(inp); }

                    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 1000)
                        throw new Error('hasil upscale-nya kosong');

                    await kirimGambar(outPath, selesai('Udah HD-in, resolusi 2x + dipertajam'));
                } catch (e) {
                    if (outPath) clean(outPath);
                    await balas(gagal(e, 'bikin HD'));
                }
                return;
            }

            // .ocr — baca teks dari gambar (optical character recognition)
            if (lower === '.ocr' || capLow === '.ocr') {
                const buf = await getImageBuffer();
                if (!buf) { await balas('📎 Kirim atau reply gambar yang ada tulisannya, terus ketik .ocr'); return; }
                await balas('⏳ Lagi baca tulisannya...');
                try {
                    // OCR via OCR.Space API (free tier, tanpa key untuk basic)
                    const form = new FormData();
                    form.append('base64Image', 'data:image/jpeg;base64,' + buf.toString('base64'));
                    form.append('language', 'eng');
                    form.append('isOverlayRequired', 'false');
                    form.append('detectOrientation', 'true');
                    form.append('scale', 'true');
                    const r = await axios.post('https://api.ocr.space/parse/image', form, {
                        headers: { ...form.getHeaders(), 'apikey': 'helloworld' }, // free demo key
                        timeout: 30000,
                    });
                    const parsed = r.data?.ParsedResults?.[0]?.ParsedText?.trim();
                    if (!parsed) throw new Error('gak ada tulisan yang kebaca');
                    await balas(parsed.slice(0, 3000));
                } catch (e) {
                    // Fallback: kirim ke Groq vision buat extract teks
                    try {
                        const r2 = await axios.post(
                            'https://api.groq.com/openai/v1/chat/completions',
                            {
                                model: CFG.GROQ_VISION_MODEL,
                                messages: [{
                                    role: 'user',
                                    content: [
                                        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${buf.toString('base64')}` } },
                                        { type: 'text', text: 'Baca dan tulis SEMUA teks yang ada di gambar ini persis apa adanya. Jika tidak ada teks, balas "Tidak ada teks".' }
                                    ]
                                }],
                                max_tokens: 1024,
                            },
                            { headers: { Authorization: `Bearer ${CFG.GROQ_KEY}`, 'Content-Type': 'application/json' }, timeout: 45000 }
                        );
                        await balas(r2.data.choices[0].message.content);
                    } catch (e2) { console.warn('[ocr] OCR.Space:', e?.message); await balas(gagal(e2, 'baca tulisan')); }
                }
                return;
            }

            // .imginfo — info detail gambar (resolusi, ukuran, format)
            if (lower === '.imginfo' || capLow === '.imginfo') {
                const buf = await getImageBuffer();
                if (!buf) { await balas('📎 Kirim atau reply gambar, terus ketik .imginfo'); return; }
                const inp = tmp('jpg');
                fs.writeFileSync(inp, buf);
                try {
                    const info = await cmd(`ffprobe -v quiet -print_format json -show_streams -show_format "${inp}" 2>/dev/null`);
                    const d    = JSON.parse(info);
                    const v    = d.streams?.find(s => s.codec_type === 'video') || d.streams?.[0];
                    const fmt  = d.format;
                    const w    = v?.width  || '?';
                    const h    = v?.height || '?';
                    const sz   = buf.length >= 1024*1024
                        ? `${(buf.length/1024/1024).toFixed(2)} MB`
                        : `${(buf.length/1024).toFixed(1)} KB`;
                    const codec  = v?.codec_name?.toUpperCase() || '?';
                    const aspect = (w !== '?' && h !== '?') ? (() => {
                        const gcd = (a,b) => b ? gcd(b, a%b) : a;
                        const g   = gcd(w, h);
                        return `${w/g}:${h/g}`;
                    })() : '?';
                    const mp = (w !== '?' && h !== '?') ? ((w * h) / 1000000).toFixed(1) + ' MP' : '?';
                    await balas(
                        kartu('INFO GAMBAR', [
                            `📐 Resolusi  *${w}x${h}* px`,
                            `🔲 Rasio  ${aspect} · ${mp}`,
                            `🎨 Format  ${codec} · ${v?.bits_per_raw_sample || v?.bits_per_sample || '8'} bit`,
                            `📦 Ukuran  ${sz}`,
                            `🌈 Color space  ${v?.color_space || 'yuv420p'}`,
                        ])
                    );
                } catch (e) { await balas(gagal(e)); }
                finally { clean(inp); }
                return;
            }

            // .blur [level] — blur gambar
            if ((lower.startsWith('.blur') && (lower === '.blur' || lower[5] === ' ')) && (isImage || isQImage)) {
                const level = parseFloat(text.slice(5).trim()) || 5;
                if (level < 1 || level > 50) { await balas('💡 *Cara pakai:* `.blur [1-50]`\nContoh: .blur 10 (kalau kosong, 5)'); return; }
                await editVideo({
                    buf: await getImageBuffer(),
                    inExt: 'jpg', outExt: 'jpg',
                    missingMsg: '📎 Kirim atau reply gambar, terus ketik .blur [level]',
                    busyMsg: `⏳ Lagi nge-blur (level ${level})...`,
                    ffmpegCmd: (inp, out) =>
                        `ffmpeg -i "${inp}" -vf "boxblur=${level}:${level}" "${out}" -y`,
                    send: (out) => kirimGambar(out, selesai(`Blur level *${level}*`)),
                });
                return;
            }

            // .flip [h/v] — flip/mirror gambar
            if ((lower.startsWith('.flip')) && (isImage || isQImage)) {
                const dir = text.slice(5).trim().toLowerCase() || 'h';
                const vfMap = { h: 'hflip', v: 'vflip', hv: 'hflip,vflip', vh: 'hflip,vflip' };
                if (!vfMap[dir]) { await balas('💡 *Cara pakai:* `.flip [h/v/hv]`\nh = cermin kiri-kanan, v = balik atas-bawah, hv = dua-duanya'); return; }
                await editVideo({
                    buf: await getImageBuffer(),
                    inExt: 'jpg', outExt: 'jpg',
                    missingMsg: '📎 Kirim atau reply gambar, terus ketik .flip [h/v]',
                    busyMsg: '⏳ Lagi dibalik...',
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "${vfMap[dir]}" "${out}" -y`,
                    send: (out) => kirimGambar(out, selesai()),
                });
                return;
            }

            // .graysc — gambar jadi grayscale
            if ((lower === '.graysc' || capLow === '.graysc') && (isImage || isQImage)) {
                await editVideo({
                    buf: await getImageBuffer(),
                    inExt: 'jpg', outExt: 'jpg',
                    missingMsg: '📎 Kirim atau reply gambar, terus ketik .graysc',
                    busyMsg: '⏳ Lagi dijadiin hitam putih...',
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "hue=s=0" "${out}" -y`,
                    send: (out) => kirimGambar(out, selesai()),
                });
                return;
            }

            // .enhance [mode] — brightness/contrast/sharpen gambar
            if (lower.startsWith('.enhance') && (isImage || isQImage)) {
                const mode = text.slice(8).trim().toLowerCase() || 'all';
                const modeMap = {
                    bright:   'eq=brightness=0.12:contrast=1.05',
                    contrast: 'eq=contrast=1.4:brightness=-0.05',
                    sharp:    'unsharp=5:5:1.5:5:5:0.0',
                    vivid:    'eq=saturation=1.5:contrast=1.1:brightness=0.05',
                    all:      'unsharp=5:5:1.0:5:5:0.0,eq=saturation=1.2:contrast=1.1:brightness=0.05',
                };
                if (!modeMap[mode]) { await balas('💡 *Cara pakai:* `.enhance [mode]`\nModenya: bright, contrast, sharp, vivid, all (kalau kosong, all)'); return; }
                await editVideo({
                    buf: await getImageBuffer(),
                    inExt: 'jpg', outExt: 'jpg',
                    missingMsg: '📎 Kirim atau reply gambar, terus ketik .enhance [mode]',
                    busyMsg: '⏳ Lagi dipercantik...',
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "${modeMap[mode]}" "${out}" -y`,
                    send: (out) => kirimGambar(out, selesai(`Enhance *${mode}*`)),
                });
                return;
            }

            // .meme — bikin meme dari foto (simpel, tanpa pipe)
            // .meme [teks]      → teks di bawah
            // .memetop [teks]   → teks di atas
            // .meme2 baris1     → teks atas
            //        baris2     → teks bawah
            if ((lower.startsWith('.meme') || lower.startsWith('.memetop')) && (isImage || isQImage)) {
                let topText = '', botText = '';

                if (lower.startsWith('.memetop ')) {
                    topText = text.slice(9).trim();
                } else if (lower.startsWith('.meme2 ')) {
                    const lines = text.slice(7).trim().split('\n');
                    topText = lines[0]?.trim() || '';
                    botText = lines[1]?.trim() || '';
                } else if (lower.startsWith('.meme ')) {
                    botText = text.slice(6).trim();
                } else {
                    await balas(
                        kartu('MEME MAKER 😂', [
                            '📎 Kirim/reply foto, terus pilih:',
                            '',
                            '▸ `.meme <teks>`  teks di bawah',
                            '▸ `.memetop <teks>`  teks di atas',
                            '▸ `.meme2 <atas>` ↵ `<bawah>`  dua-duanya',
                        ], 'contoh: .meme gua tiap senin pagi')
                    );
                    return;
                }

                if (!topText && !botText) {
                    await balas('✍️ Teksnya mana? Contoh: .meme gua tiap senin pagi');
                    return;
                }

                const topFile = topText ? drawTextFile(topText) : null;
                const botFile = botText ? drawTextFile(botText) : null;
                try {
                    await editVideo({
                        buf: await getImageBuffer(),
                        inExt: 'jpg', outExt: 'jpg',
                        missingMsg: '📎 Kirim atau reply foto dulu, terus ketik .meme <teks>',
                        busyMsg: '⏳ Lagi bikin meme...',
                        ffmpegCmd: (inp, out) => {
                            const tf = topFile ? `drawtext=${dtText(topFile)}:fontsize=55:fontcolor=white:borderw=4:bordercolor=black:x=(w-tw)/2:y=20` : null;
                            const bf = botFile ? `drawtext=${dtText(botFile)}:fontsize=55:fontcolor=white:borderw=4:bordercolor=black:x=(w-tw)/2:y=h-th-20` : null;
                            const vf = [tf, bf].filter(Boolean).join(',');
                            return `ffmpeg -i "${inp}" -vf "${vf}" "${out}" -y`;
                        },
                        send: (out) => kirimGambar(out, selesai('Memenya jadi 😂')),
                    });
                } finally { clean(topFile, botFile); }
                return;
            }

            // ── GAME: kartu HTML yang bisa dimainin langsung di chat (WA Android) ──
            // .game = daftar game (pakai tombol). Tombolnya ngirim id = command game-nya.
            if (lower === '.game' || lower === '.games') {
                const daftar = [
                    ...Object.entries(GAME_STATIS).filter(([, g]) => !g.sembunyi).map(([cmd, g]) => `▸ *${g.nama}*  \`${cmd}\`\n   ${g.ket}`),
                    '▸ *Catur*  `.chess`\n   lawan bot di sini, atau ajak orang (papannya langsung kehubung)',
                ].join('\n\n');
                const teks = `🎮 *GAME AKANEBOT*\n\n${daftar}\n\n> game-nya cuma kebuka di WhatsApp Android`;
                try {
                    await sendButtons(sock, jidChat, { title: '🎮 GAME', text: daftar + '\n\n> game-nya cuma kebuka di WhatsApp Android', footer: BOT_NAME,
                        buttons: [{ id: '.akanerun', text: '🐱 Akane Run' }, { id: '.zombie', text: '🧟 Dead Floor' }, { id: '.chess', text: '♟ Catur' }],
                    }, { quoted: msg });
                } catch (e) { console.warn('[game] tombol gagal, kirim teks:', e?.message); await balas(teks); }
                return;
            }
            // .tesgame 1-4 — kartu tes yang sama dengan pengaturan kartu beda-beda.
            // Format kartu gak terdokumentasi resmi; tiap nomor nyoba satu tebakan:
            //  1/2 = trusted_sources diisi (pakai skema / domain doang) → di HP: tetep diblokir
            //  3   = + url https (origin halaman), bentuk dari fork Baileys Yudzxml
            //  4   = sama kayak 3, tapi HTML-nya di lembar bawah (embedded_screens)
            // .tesgame hub — kartu yang nyambung ke hub kartu (WebRTC lewat tunnel) & ngukur kecepatannya.
            if (lower === '.tesgame hub') {
                if (!hubNyala()) {
                    await balas(`🛰 Hub kartu belum nyala.\nAlasannya: ${hubKartuGagal || 'belum dicoba (bot belum nyambung ke WA)'}\n\nCek: HUB_KARTU_PORT & HUB_KARTU_ALAMAT (alamat tunnel playit, host:port) di .env, \`npm i node-datachannel\`, terus restart bot.`);
                    return;
                }
                const cdG = cooldown(senderNum, 'game', CD.game);
                if (cdG) { await balas(tunggu(cdG)); return; }
                try {
                    const info = await hubKartu.infoKartu();
                    const html = fs.readFileSync(path.join(GAME_DIR, 'tes-hub.html'), 'utf8')
                        .replace('/*__RTC__*/', () => fs.readFileSync(path.join(GAME_DIR, 'kartu-rtc.js'), 'utf8'))
                        .replace('/*__CFG__*/', () => 'window.CFG=' + JSON.stringify({ hub: info }) + ';');
                    await kirimGameHtml(sock, jidChat, html, `🛰 Tes hub kartu · ${info.ip}:${info.port}`);
                } catch (e) { console.warn('🛰 [hub] gagal kirim tes:', e?.stack || e); await balas(gagal(e, 'kirim kartu tes hub')); }
                return;
            }
            const tesTrusted = /^\.tesgame\s+([1-4])$/.exec(lower);
            if (tesTrusted) {
                const cdG = cooldown(senderNum, 'game', CD.game);
                if (cdG) { await balas(tunggu(cdG)); return; }
                const no = tesTrusted[1];
                const sumber = no === '1'
                    ? ['https://ntfy.sh', 'wss://ntfy.sh', 'https://www.google.com']
                    : ['ntfy.sh', 'www.google.com'];
                const opsi = no === '3' ? { url: 'https://ntfy.sh' }
                    : no === '4' ? { url: 'https://ntfy.sh', embedded: true, layar: 'Tes koneksi' } : {};
                const ket = `trusted_sources: ${sumber.join(', ')}` + (opsi.url ? ` · url: ${opsi.url}` : '') + (opsi.embedded ? ' · lembar bawah' : '');
                try {
                    const html = fs.readFileSync(path.join(GAME_DIR, 'tes-koneksi.html'), 'utf8');
                    await kirimGameHtml(sock, jidChat, html, `🔌 Tes koneksi #${no} · ${ket}`, sumber, opsi);
                } catch (e) { console.warn('🎮 [game] gagal kirim tes:', e?.stack || e); await balas(gagal(e, 'kirim kartu tes')); }
                return;
            }
            if (GAME_STATIS[lower]) {
                const g = GAME_STATIS[lower];
                const cdG = cooldown(senderNum, 'game', CD.game);
                if (cdG) { await balas(tunggu(cdG)); return; }
                let html;
                try { html = fs.readFileSync(path.join(GAME_DIR, g.file), 'utf8'); }
                catch { await balas(`❌ File game-nya gak ada (assets/games/${g.file}). Download ulang file-nya dulu.`); return; }
                try {
                    await kirimGameHtml(sock, jidChat, html, g.judul);
                } catch (e) { console.warn('🎮 [game] gagal kirim:', e?.stack || e); await balas(gagal(e, 'kirim game')); }
                return;
            }

            // .chess — catur. bot = lawan bot di kartu (di chat ini), @orang = ngajak main,
            // terima/tolak/batal = jawab ajakan, papan = kirim ulang papan, nyerah.
            // Langkah multiplayer jalan di papannya sendiri (kartu lewat hub / halaman lewat relay).
            if (/^\.(chess|catur)(\s|$)/.test(lower)) {
                const C = mesinCatur();
                if (!C) { await balas('❌ File mesin caturnya gak ada (assets/games/chess-engine.js). Download ulang dulu.'); return; }
                bersihCatur(sock);
                const sub = lower.split(/\s+/)[1] || '';
                const aku = pemainDariJid([rawSenderJid, isGroup ? msg.key.participantAlt : (msg.key.fromMe ? null : msg.key.remoteJidAlt),
                    ...(msg.key.fromMe ? [sock.user?.id, sock.user?.lid] : [])], { jid: rawSenderJid, nama: msg.pushName || '' });
                const target = sub.startsWith('@') || !sub || /^\d/.test(sub) ? targetsFromMsg()[0] : null;

                if (sub === 'bot') {
                    const cdG = cooldown(senderNum, 'game', CD.game);
                    if (cdG) { await balas(tunggu(cdG)); return; }
                    try {
                        await kirimGameHtml(sock, jidChat, htmlCatur({ mode: 'bot' }), '♟ Catur lawan bot · buka di WhatsApp Android buat main');
                    } catch (e) { console.warn('♟ [catur] gagal kirim:', e?.stack || e); await balas(gagal(e, 'kirim catur')); }
                    return;
                }

                if (sub === 'terima') {
                    const ajak = caturData.ajak.find(a => samaOrang(a.ke, aku) && (!isGroup || a.gid === jidChat))
                              || caturData.ajak.find(a => samaOrang(a.ke, aku));
                    if (!ajak) { await balas('🤷 Gak ada yang lagi ngajak kamu main catur (ajakan cuma berlaku 5 menit).'); return; }
                    if (caturDari(aku.ids)) { await balas('⚠️ Kamu masih main catur. Selesaiin dulu atau `.chess nyerah`.'); return; }
                    if (caturDari(ajak.dari.ids)) { await balas('⚠️ Yang ngajak keburu main sama orang lain.'); return; }
                    gabungPemain(ajak.ke, aku);
                    const [w, b] = Math.random() < 0.5 ? [ajak.dari, ajak.ke] : [ajak.ke, ajak.dari];
                    const g = { id: randomBytes(4).toString('hex'), topik: 'akb' + randomBytes(10).toString('hex'), gid: ajak.gid, w, b,
                                fen: C.START, prevFen: null, last: null, n: 0, sejak: null, mulai: Date.now(), at: Date.now() };
                    if (hubNyala()) {
                        g.mode = 'kartu'; g.langkah = [];
                        g.kunci = { w: randomBytes(12).toString('hex'), b: randomBytes(12).toString('hex') };
                        // ajakan lama (sebelum ada timer) gak punya .menit → tanpa jam kayak dulu
                        if (ajak.menit) { const ms = ajak.menit * 60000; g.jam = { total: ms, w: ms, b: ms, at: null }; }
                    }
                    const infoJam = g.jam ? `⏱ ${ajak.menit} menit per pemain · jam mulai jalan setelah dua-duanya jalan sekali`
                        : ajak.menit ? '⏱ Tanpa timer (server kartu bot lagi mati, jadi pakai link)' : '⏱ Tanpa timer';
                    caturData.ajak = caturData.ajak.filter(a => !samaOrang(a.dari, w) && !samaOrang(a.dari, b) && !samaOrang(a.ke, w) && !samaOrang(a.ke, b));
                    caturData.main.push(g);
                    simpanCatur();
                    if (g.mode === 'kartu') {
                        const okW = await kirimKartuCatur(sock, g, 'w', dmPemain(w));
                        const okB = await kirimKartuCatur(sock, g, 'b', dmPemain(b));
                        const gagalKirim = [!okW && w, !okB && b].filter(Boolean);
                        await sock.sendMessage(g.gid, { text: kartu('♟ CATUR MULAI', [
                            `♔ Putih  ${tagPemain(w)}`,
                            `♚ Hitam  ${tagPemain(b)}`,
                            infoJam,
                            '',
                            'Kartu papan udah dikirim ke chat pribadi kalian. Papannya langsung kehubung, putih jalan duluan.',
                            ...gagalKirim.map(p => `⚠️ Kartu buat ${tagPemain(p)} gak kekirim. Chat bot dulu, terus ketik .chess papan`),
                            '',
                            '👀 Kartu buat nonton ada di bawah.',
                        ], 'kartu game cuma kebuka di WhatsApp Android · hasilnya diumumin di sini · nyerah / seri: tombol di kartu, atau .chess nyerah / .chess seri'),
                        mentions: [w.jid, b.jid].filter(Boolean) }).catch(e => console.warn('♟ [catur] gagal umumin:', e?.message));
                        await kirimKartuCatur(sock, g, null, g.gid);
                        return;
                    }
                    const okW = await kirimLinkCatur(sock, g, 'w', 'Kamu jalan duluan.');
                    const okB = await kirimLinkCatur(sock, g, 'b', `Tunggu ${namaPemain(w)} jalan duluan.`);
                    const gagalKirim = [!okW && w, !okB && b].filter(Boolean);
                    await sock.sendMessage(g.gid, { text: kartu('♟ CATUR MULAI', [
                        `♔ Putih  ${tagPemain(w)}`,
                        `♚ Hitam  ${tagPemain(b)}`,
                        infoJam,
                        '',
                        'Link papan udah dikirim ke chat pribadi kalian. Papan kalian langsung kehubung, putih jalan duluan.',
                        ...gagalKirim.map(p => `⚠️ Link buat ${tagPemain(p)} gak kekirim. Chat bot dulu, terus ketik .chess papan`),
                        '',
                        `👀 Mau nonton: ${linkCatur(g, null)}`,
                    ], 'hasilnya diumumin di sini · nyerah: tombol di halaman atau .chess nyerah · seri: .chess seri'),
                    mentions: [w.jid, b.jid].filter(Boolean) }).catch(e => console.warn('♟ [catur] gagal umumin:', e?.message));
                    return;
                }

                if (sub === 'tolak' || sub === 'batal') {
                    const buatku = caturData.ajak.find(a => samaOrang(a.ke, aku));
                    const dariku = caturData.ajak.find(a => samaOrang(a.dari, aku));
                    const a = sub === 'tolak' ? (buatku || dariku) : (dariku || buatku);
                    if (!a) { await balas('🤷 Gak ada ajakan catur buat kamu.'); return; }
                    caturData.ajak = caturData.ajak.filter(x => x !== a);
                    simpanCatur();
                    const teks = samaOrang(a.ke, aku)
                        ? `🙅 ${tagPemain(a.ke)} nolak ajakan catur ${tagPemain(a.dari)}.`
                        : `🗑 Ajakan catur ${tagPemain(a.dari)} ke ${tagPemain(a.ke)} dibatalin.`;
                    await sock.sendMessage(a.gid, { text: teks, mentions: [a.dari.jid, a.ke.jid].filter(Boolean) }, a.gid === jidChat ? { quoted: msg } : {});
                    return;
                }

                if (sub === 'nyerah') {
                    const ada = caturDari(aku.ids);
                    if (!ada) { await balas('🤷 Kamu lagi gak main catur.'); return; }
                    const { g, warna } = ada;
                    const lawan = g[warna === 'w' ? 'b' : 'w'];
                    // kabarin papan yang lagi kebuka (kartu lewat hub / halaman lewat relay) biar ikut nampilin hasilnya
                    await nyerahCatur(sock, g, warna);
                    sock.sendMessage(dmPemain(lawan), { text: `🏆 ${namaPemain(g[warna])} nyerah, kamu menang catur!` }).catch(() => {});
                    if (jidChat !== g.gid) await balas('🏳️ Oke, kamu nyerah. Hasilnya udah diumumin di grup.');
                    return;
                }

                if (sub === 'seri' || sub === 'draw' || sub === 'remis') {
                    const ada = caturDari(aku.ids);
                    if (!ada) { await balas('🤷 Kamu lagi gak main catur.'); return; }
                    const { g, warna } = ada;
                    const kata = lower.split(/\s+/)[2] || '';
                    const r = /^(tolak|gak|ga|nggak|enggak|no)$/.test(kata) ? await jawabSeriCatur(sock, g, warna, false)
                            : /^(terima|ya|iya|ok|oke|yes)$/.test(kata) ? await jawabSeriCatur(sock, g, warna, true)
                            : await tawarSeriCatur(sock, g, warna);
                    // yang udah diumumin di grup game-nya gak usah dibales dobel di situ
                    if (!(r.umum && jidChat === g.gid)) await balas(r.s);
                    return;
                }

                if (sub === 'papan') {
                    const ada = caturDari(aku.ids);
                    if (!ada) { await balas('🤷 Kamu lagi gak main catur.'); return; }
                    const { g, warna } = ada;
                    gabungPemain(g[warna], aku); simpanCatur();
                    if (g.mode === 'kartu') {
                        if (!hubNyala()) { await balas('❌ Server papan bot lagi mati, kartunya gak bisa nyambung. Bilang ke owner bot.'); return; }
                        const ok = await kirimKartuCatur(sock, g, warna, dmPemain(g[warna]));
                        if (!ok) await balas('❌ Kartunya gak kekirim ke chat pribadimu. Chat bot dulu (kirim apa aja), terus coba lagi.');
                        else if (isGroup) await balas('📨 Kartu papannya udah dikirim ke chat pribadimu.');
                        return;
                    }
                    const ok = await kirimLinkCatur(sock, g, warna, 'Link papanmu (yang sama kayak sebelumnya).');
                    if (!ok) await balas('❌ Link-nya gak kekirim ke chat pribadimu. Chat bot dulu (kirim apa aja), terus coba lagi.');
                    else if (isGroup) await balas('📨 Link papannya udah dikirim ke chat pribadimu.');
                    return;
                }

                if (target) {
                    if (!isGroup) { await balas('👥 Ngajak orang main cuma bisa di grup. Di sini bisa lawan bot: `.chess bot`'); return; }
                    const botIds = [sock.user?.id, sock.user?.lid, CFG.BOT_NUMBER, CFG.BOT_LID].filter(Boolean).map(normNum);
                    if (botIds.includes(normNum(target))) { await balas('🤖 Mau lawan aku? Ketik `.chess bot`'); return; }
                    const lawan = await pemainDariGrup(sock, jidChat, target);
                    if (samaOrang(lawan, aku)) { await balas('🙃 Gak bisa ngajak diri sendiri. Lawan bot aja: `.chess bot`'); return; }
                    if (caturDari(aku.ids)) { await balas('⚠️ Kamu masih main catur. Selesaiin dulu atau `.chess nyerah`.'); return; }
                    if (caturDari(lawan.ids)) { await balas(`⚠️ ${namaPemain(lawan)} lagi main catur sama orang lain.`); return; }
                    // waktu: .chess @orang [1|3|5|10|santai], default 10 menit kayak chess.com
                    const kataWaktu = lower.split(/\s+/).slice(1).filter(x => !x.startsWith('@'));
                    let menit = 10;
                    for (const x of kataWaktu) {
                        const mm = x.match(/^(\d{1,3})(m|mnt|menit)?$/);
                        if (/^(santai|bebas|tanpa|0)$/.test(x)) { menit = 0; break; }
                        if (mm) {
                            menit = +mm[1];
                            if (!CATUR_MENIT.includes(menit)) { await balas(`❌ Waktunya cuma bisa ${CATUR_MENIT.join(' / ')} menit, atau *santai* (tanpa timer).\nContoh: \`.chess @orang 5\``); return; }
                            break;
                        }
                    }
                    caturData.ajak = caturData.ajak.filter(a => !samaOrang(a.dari, aku));   // satu ajakan per orang
                    caturData.ajak.push({ gid: jidChat, dari: aku, ke: lawan, at: Date.now(), menit });
                    simpanCatur();
                    const jenisWaktu = menit === 0 ? 'Santai, tanpa timer' : `${menit} menit per pemain${hubNyala() ? '' : ' (timer cuma jalan di kartu, server kartunya lagi mati)'}`;
                    const s = await sock.sendMessage(jidChat, { text: kartu('♟ TANTANGAN CATUR', [
                        `${tagPemain(aku)} ngajak ${tagPemain(lawan)} main catur!`,
                        `⏱ ${jenisWaktu}`,
                        '',
                        `${tagPemain(lawan)}, ketik *.chess terima* atau *.chess tolak*`,
                    ], `berlaku 5 menit · tiap pemain dapet ${hubNyala() ? 'kartu' : 'link'} papan di chat pribadi, papannya langsung kehubung`),
                    mentions: [aku.jid, lawan.jid].filter(Boolean) }, { quoted: msg });
                    logBot(s);
                    return;
                }

                const teksCatur = kartu('♟ CATUR', [
                    '`.chess bot`  lawan bot, main di chat ini',
                    '`.chess @orang`  ajak orang (di grup), 10 menit',
                    '`.chess @orang 1` / `3` / `5` / `10`  pilih waktunya',
                    '`.chess @orang santai`  tanpa timer',
                    '`.chess terima` / `.chess tolak`  jawab ajakan',
                    '`.chess papan`  minta papanmu dikirim lagi',
                    '`.chess seri`  tawarin / terima seri',
                    '`.chess seri tolak`  tolak tawaran seri',
                    '`.chess nyerah`  ngaku kalah',
                ], (hubNyala()
                    ? 'lawan orang: tiap pemain dapet kartu papan di chat pribadi, papannya langsung kehubung'
                    : 'lawan orang: tiap pemain dapet link halaman catur di chat pribadi, papannya langsung kehubung')
                    + '\nkartu game cuma kebuka di WhatsApp Android');
                // Kirim bareng animasi catur (GIF WA: muter sendiri, tanpa suara).
                // File gak ada / gagal kirim → teks doang kayak sebelumnya.
                try {
                    const vid = fs.readFileSync(path.join(__dirname, 'assets', 'media', 'catur.mp4'));
                    const s = await sock.sendMessage(jidChat, { video: vid, gifPlayback: true, caption: teksCatur }, { quoted: msg });
                    logBot(s);
                } catch (e) {
                    console.warn('[chess] animasi gagal, kirim teks:', e.message);
                    await balas(teksCatur);
                }
                return;
            }

            // .cm — cara lama (langkah lewat chat). Sekarang papan multiplayer langsung kehubung
            // di halaman catur online, jadi cukup kasih tau caranya.
            if (/^\.cm(\s|$)/.test(lower)) {
                await balas('♟ Sekarang gak perlu .cm lagi: geser bidak langsung di halaman catur yang link-nya dikirim bot, langkahmu langsung nyampe ke lawan.\nLink-nya ilang? Ketik `.chess papan`');
                return;
            }

            // .brat <teks> — sticker ala cover album "Brat": background putih, teks hitam
            // huruf kecil ramping (Arimo dipepetin), rata kiri-kanan mulai pojok kiri atas,
            // ukuran font dicari yang paling gede tapi masih muat, sedikit buram.
            if (/^\.brat(\s|$)/.test(lower)) {
                const full = text.slice(5).replace(/\s+/g, ' ').trim();
                if (!full) { await balas(caraPakai('.brat <teks>', 'Contoh: .brat lagi males ngoding')); return; }
                await balas('⏳ Lagi bikin sticker brat...');
                const out = tmp('webp');
                try {
                    await bikinStickerBrat(full, out);
                    await kirimSticker(out);
                } catch (e) { clean(out); await balas(gagal(e, 'bikin sticker brat')); }
                return;
            }

                        // .rotate [90/180/270] — putar gambar
            if (lower.startsWith('.rotate') && (isImage || isQImage)) {
                const deg = parseInt(text.slice(7).trim()) || 90;
                const rotMap = { 90: 'transpose=1', 180: 'transpose=1,transpose=1', 270: 'transpose=2' };
                if (!rotMap[deg]) { await balas('💡 *Cara pakai:* `.rotate [90/180/270]`'); return; }
                await editVideo({
                    buf: await getImageBuffer(),
                    inExt: 'jpg', outExt: 'jpg',
                    missingMsg: '📎 Kirim atau reply gambar, terus ketik .rotate [derajat]',
                    busyMsg: `⏳ Lagi diputar ${deg}°...`,
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "${rotMap[deg]}" "${out}" -y`,
                    send: (out) => kirimGambar(out, selesai()),
                });
                return;
            }

            // .imgfilter — filter foto (sepia, sketch, invert, pixelate)
            if (lower.startsWith('.imgfilter') && (isImage || isQImage)) {
                const f = text.slice(10).trim().toLowerCase();
                const fmap = {
                    sepia:    'colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131',
                    invert:   'negate',
                    sketch:   'edgedetect=low=0.1:high=0.4,negate',
                    pixelate: 'scale=iw/20:ih/20,scale=iw*20:ih*20:flags=neighbor',
                    vintage:  "curves=r='0/0.1 1/0.9':g='0/0.05 1/0.85':b='0/0.05 1/0.75',vignette",
                    cartoon:  'edgedetect=low=0.1:high=0.4',
                    warm:     "curves=r='0/0 1/1':g='0/0 1/0.9':b='0/0 1/0.7'",
                    cold:     "curves=r='0/0 1/0.8':g='0/0 1/0.9':b='0/0 1/1'",
                };
                if (!fmap[f]) { await balas('💡 *Cara pakai:* `.imgfilter <filter>`\nFilternya: sepia, invert, sketch, pixelate, vintage, cartoon, warm, cold'); return; }
                await editVideo({
                    buf: await getImageBuffer(),
                    inExt: 'jpg', outExt: 'jpg',
                    missingMsg: '📎 Kirim atau reply gambar, terus ketik .imgfilter [filter]',
                    busyMsg: `⏳ Lagi pasang filter ${f}...`,
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "${fmap[f]}" "${out}" -y`,
                    send: (out) => kirimGambar(out, selesai(`Filter *${f}*`)),
                });
                return;
            }

            // .imgcrop [rasio] — crop gambar ke rasio tertentu
            if (lower.startsWith('.imgcrop') && (isImage || isQImage)) {
                const ratio = text.slice(8).trim().toLowerCase();
                const cropMap = {
                    '1:1':  'crop=min(iw\\,ih):min(iw\\,ih)',
                    '16:9': 'crop=iw:iw*9/16',
                    '9:16': 'crop=ih*9/16:ih',
                    '4:3':  'crop=min(iw\\,ih*4/3):min(ih\\,iw*3/4)',
                };
                if (!cropMap[ratio]) { await balas('💡 *Cara pakai:* `.imgcrop <rasio>`\nRasionya: 1:1, 16:9, 9:16, 4:3'); return; }
                await editVideo({
                    buf: await getImageBuffer(),
                    inExt: 'jpg', outExt: 'jpg',
                    missingMsg: '📎 Kirim atau reply gambar, terus ketik .imgcrop [rasio]',
                    busyMsg: `⏳ Lagi dipotong ke ${ratio}...`,
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf "${cropMap[ratio]}" "${out}" -y`,
                    send: (out) => kirimGambar(out, selesai()),
                });
                return;
            }

            // ==================== AI ====================

            if (lower.startsWith('.ai ')) {
                const pesan = text.slice(4).trim();
                if (!pesan) { await balas('💡 *Cara pakai:* `.ai <pertanyaan>`'); return; }
                try {
                    const hist = chatHistory[jidChat];
                    hist.push({ role: 'user', content: pesan });
                    if (hist.length > 20) hist.splice(0, hist.length - 20);
                    const { text: reply, note } = await aiChat([{ role: 'system', content: AI_SYSTEM }, ...hist]);
                    hist.push({ role: 'assistant', content: reply });
                    await balas(waFormat(reply) + (note ? `\n\n> ${note}` : ''));
                } catch (e) { console.warn('[ai]', e?.message); await balas(`❌ AI-nya lagi error: ${groqErr(e)}.`); }
                return;
            }

            if (lower === '.rs') {
                chatHistory[jidChat] = [];
                await balas(pick(['🧹 Oke, obrolan sebelumnya udah aku lupain', '🧹 Memori dihapus. Kita mulai dari nol ya']));
                return;
            }

            // .agi → JARVIS (AI lokal di laptop). Ingat 10 pesan terakhir per chat.
            if (/^\.agi(\s|$)/.test(lower)) {
                const pesan = text.trim().slice(4).trim();
                const adaFoto = isImage || isQImage;
                if (pesan.toLowerCase() === 'reset') {
                    delete jarvisHistory[jidChat];
                    await balas('🧹 Ingatan JARVIS di chat ini udah dihapus.');
                    return;
                }
                if (!pesan && !adaFoto) {
                    await balas('💡 *Cara pakai:* `.agi <pesan>`\n📎 Bisa kirim/reply foto + `.agi <pertanyaan>`\n🧹 `.agi reset` buat hapus ingatannya');
                    return;
                }
                if (!CFG.JARVIS_URL || !CFG.JARVIS_KEY) {
                    await balas(isOwner ? '⚙️ JARVIS belum diset. Isi `JARVIS_URL` sama `JARVIS_KEY` di file `.env`, terus `pm2 restart wabot`.' : '❌ JARVIS belum diaktifin sama owner.');
                    return;
                }
                const cdAgi = cooldown(senderNum, 'agi', CD.agi);
                if (cdAgi) { await balas(tunggu(cdAgi)); return; }

                const isiTeks = pesan || 'Jelasin gambar ini.';
                let konten = isiTeks;
                if (adaFoto) {
                    let buf = null;
                    try { buf = await getImageBuffer(); } catch (e) { console.warn('[agi] gagal ambil foto:', e?.message); }
                    if (!buf || buf.length < 100) { await balas('❌ Fotonya gagal diambil, coba kirim ulang.'); return; }
                    konten = [
                        { type: 'text', text: isiTeks },
                        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${buf.toString('base64')}` } },
                    ];
                }
                // Riwayat cuma nyimpen teks (foto gak disimpen biar RAM gak bengkak).
                const hist = jarvisHistory[jidChat] || (jarvisHistory[jidChat] = []);
                try {
                    sock.sendPresenceUpdate('composing', jidChat).catch(() => {});
                    const reply = await jarvisChat([{ role: 'system', content: AI_SYSTEM }, ...hist, { role: 'user', content: konten }]);
                    hist.push({ role: 'user', content: adaFoto ? `[kirim foto] ${isiTeks}` : isiTeks },
                              { role: 'assistant', content: reply });
                    if (hist.length > 10) hist.splice(0, hist.length - 10);
                    await balas(waFormat(reply));
                } catch (e) {
                    const why = e.code === 'ANTRE_PENUH' ? e.message : jarvisErr(e);
                    console.warn('[agi] gagal:', why);
                    await balas('🤖 JARVIS lagi sibuk' + (isOwner ? `\n> ${why}` : ''));
                } finally {
                    sock.sendPresenceUpdate('paused', jidChat).catch(() => {});
                }
                return;
            }

            // .agif → JARVIS bikin gambar (bisa pakai foto sebagai acuan). ±1 menit.
            if (/^\.agif(\s|$)/.test(lower)) {
                let sisa = text.trim().slice(5).trim();
                const adaFoto = isImage || isQImage;
                let rasio = '1:1';
                const mR = sisa.match(/^(1:1|9:16|16:9|3:4|4:3)(\s+|$)/);
                if (mR) { rasio = mR[1]; sisa = sisa.slice(mR[0].length).trim(); }
                if (!sisa) {
                    await balas(caraPakai('.agif [rasio] <mau gambar apa>', [
                        '> contoh: .agif kucing oren pakai helm astronot di bulan',
                        '> rasio: 1:1 (default) · 9:16 · 16:9 · 3:4 · 4:3',
                        '> bisa kirim/reply foto: JARVIS ngeliat fotonya lalu bikin gambar baru',
                        '> lama: ±1 menit',
                    ].join('\n')));
                    return;
                }
                if (!CFG.JARVIS_URL || !CFG.JARVIS_KEY) {
                    await balas(isOwner ? '⚙️ JARVIS belum diset. Isi `JARVIS_URL` sama `JARVIS_KEY` di file `.env`, terus `pm2 restart wabot`.' : '❌ JARVIS belum diaktifin sama owner.');
                    return;
                }
                const cdAgif = cooldown(senderNum, 'agif', CD.agif);
                if (cdAgif) { await balas(tunggu(cdAgif)); return; }

                let imgB64 = null;
                if (adaFoto) {
                    let buf = null;
                    try { buf = await getImageBuffer(); } catch (e) { console.warn('[agif] gagal ambil foto:', e?.message); }
                    if (!buf || buf.length < 100) { await balas('❌ Fotonya gagal diambil, coba kirim ulang.'); return; }
                    imgB64 = buf.toString('base64');
                }
                await balas('🎨 JARVIS lagi gambar, biasanya *±1 menit* (lebih lama kalau lagi antre).\n> selama ngegambar, .agi juga ikut nunggu');
                try {
                    const t0 = Date.now();
                    const { buf } = await jarvisGambar(sisa, JARVIS_UKURAN[rasio], imgB64);
                    const s = await sock.sendMessage(jidChat, {
                        image: buf,
                        caption: `🎨 Nih gambarnya\n> JARVIS · ${rasio} · ${Math.round((Date.now() - t0) / 1000)} dtk` +
                            (imgB64 ? '\n> gambar baru berdasarkan fotomu, bukan edit langsung' : ''),
                    }, { quoted: msg });
                    logBot(s);
                } catch (e) {
                    const why = e.code === 'ANTRE_PENUH' ? e.message : jarvisErr(e);
                    console.warn('[agif] gagal:', why);
                    await balas('🤖 JARVIS lagi sibuk' + (isOwner ? `\n> ${why}` : ''));
                }
                return;
            }

            // !magi
            const isMagiTxt = lower.startsWith('.magi') && (lower.length === 5 || lower[5] === ' ');
            const isMagiCap = capLow.startsWith('.magi');

            if (isMagiTxt || isMagiCap) {
                const cdMagi = cooldown(senderNum, 'magi', CD.magi);
                if (cdMagi) { await balas(tunggu(cdMagi)); return; }
                const rawQ    = (isMagiCap ? capRaw : text).replace(/^\.magi\s*/i, '').trim();
                const hasImg  = isImage || isQImage;
                const question = rawQ || (hasImg ? '(lihat gambar)' : '');

                if (!question) {
                    await balas(
                        kartu('SIDANG MAGI ⚖️', [
                            '3 AI debat soal pertanyaanmu, terus hakim yang mutusin:',
                            '🔵 *Adam*  pintar, logis',
                            '🟠 *Bambang*  galak tapi bermoral',
                            '🟢 *Yusril*  santai & bijak',
                            '',
                            '💡 `.magi <pertanyaan>`',
                            '📎 bisa juga kirim foto + caption .magi',
                        ], 'contoh: .magi mending resign sekarang atau nanti?')
                    );
                    return;
                }

                if (!isOwner && magiUsed(senderNum) >= MAGI_LIMIT) {
                    await balas(`⌛ Jatah .magi kamu hari ini (${MAGI_LIMIT}x) udah habis. Besok lagi ya.`);
                    return;
                }

                let imgB64 = null;
                if (hasImg) {
                    try {
                        let imgBuf = null;
                        if (isImage) {
                            imgBuf = await downloadBuffer(msg, mc.imageMessage, 'image');
                        } else if (isQImage) {
                            imgBuf = await downloadBuffer({ message: quoted, key: msg.key }, quoted.imageMessage, 'image');
                        }
                        if (imgBuf && imgBuf.length > 100) {
                            imgB64 = imgBuf.toString('base64');
                            console.log(`[MAGI] Foto OK — ${(imgBuf.length/1024).toFixed(1)} KB`);
                        }
                    } catch (e) { console.error('[MAGI] Download foto gagal:', e.message); }
                }

                magiMark(senderNum);
                const sisa = isOwner ? 'owner, gak dibatasi' : `sisa ${MAGI_LIMIT - magiUsed(senderNum)}x hari ini`;

                await balas(
                    `⚖️ Sidang dimulai! 🔵 Adam, 🟠 Bambang, sama 🟢 Yusril lagi debat${imgB64 ? ' (fotonya ikut diperiksa)' : ''}...\n` +
                    `> ${sisa}`
                );

                try {
                    const d = await magiDeliberate(question, imgB64);
                    await balas(magiOutput(question, d));
                } catch (e) { console.warn('[magi]', e?.message); await balas(`❌ Rapatnya bubar, AI-nya error: ${groqErr(e)}.`); }
                return;
            }

            // .teks (overlay teks di atas video/gambar — buat watermark/caption)
            if ((lower.startsWith('.teks ') || lower.startsWith('.watermark ')) && (isImage || isQImage || isVideo || isQVideo)) {
                const teksInput = lower.startsWith('.teks ') ? text.slice(6).trim() : text.slice(11).trim();
                if (!teksInput) { await balas('📎 Kirim atau reply foto/video, terus ketik `.teks <tulisannya>`'); return; }
                await balas('⏳ Lagi nambahin tulisan...');
                const teksFile = drawTextFile(teksInput);
                try {
                    if (isImage || isQImage) {
                        await editVideo({
                            buf: await getImageBuffer(),
                            inExt: 'jpg', outExt: 'jpg',
                            ffmpegCmd: (inp, out) =>
                                `ffmpeg -i "${inp}" -vf "drawtext=${dtText(teksFile)}:fontsize=48:fontcolor=white:borderw=3:bordercolor=black:x=(w-tw)/2:y=h-th-30" "${out}" -y`,
                            send: (out) => kirimGambar(out, selesai()),
                        });
                    } else {
                        await editVideo({
                            buf: await getVideoBuffer(),
                            ffmpegCmd: (inp, out) =>
                                `ffmpeg -i "${inp}" -vf "drawtext=${dtText(teksFile)}:fontsize=52:fontcolor=white:borderw=3:bordercolor=black:x=(w-tw)/2:y=h-th-40" -c:a copy "${out}" -y`,
                            send: (out) => kirimVideo(out, selesai()),
                        });
                    }
                } finally { clean(teksFile); }
                return;
            }

            // .reverse — balik video (maju jadi mundur)
            if (lower === '.reverse' && (isVideo || isQVideo || isGif || isQGif)) {
                await editVideo({
                    buf: await getVideoBuffer(),
                    busyMsg: '⏳ Lagi diputar mundur...',
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -vf reverse -af areverse "${out}" -y`,
                    send: (out) => kirimVideo(out, selesai()),
                });
                return;
            }

            // .noaudio — buang audio dari video (silent video)
            if (lower === '.noaudio' && (isVideo || isQVideo)) {
                await editVideo({
                    buf: await getVideoBuffer(),
                    busyMsg: '⏳ Lagi buang suaranya...',
                    ffmpegCmd: (inp, out) => `ffmpeg -i "${inp}" -an -c:v copy "${out}" -y`,
                    send: (out) => kirimVideo(out, selesai()),
                });
                return;
            }

            // ==================== FITUR BARU ====================

            // .getpp @user — ambil foto profil user
            if (lower === '.getpp' || lower.startsWith('.getpp ')) {
                const mentioned = mc.extendedTextMessage?.contextInfo?.mentionedJid || [];
                const target = mentioned[0] || jidChat;
                try {
                    await balas('⏳ Lagi ambil foto profilnya...');
                    const ppUrl = await sock.profilePictureUrl(target, 'image');
                    const r = await axios.get(ppUrl, { responseType: 'arraybuffer', timeout: 20000 });
                    const p = tmp('jpg');
                    fs.writeFileSync(p, r.data);
                    const s = await sock.sendMessage(jidChat, {
                        image: fs.readFileSync(p),
                        caption: `@${target.split('@')[0]}`,
                        mentions: [target],
                    }, { quoted: msg });
                    logBot(s);
                    try { fs.unlinkSync(p); } catch {}
                } catch (e) {
                    if (e.message?.includes('404') || e.message?.includes('not-authorized')) {
                        await balas('🤷 Foto profilnya gak bisa diambil. Mungkin diprivat, atau emang gak pasang foto.');
                    } else {
                        await balas(gagal(e, 'ambil foto profil'));
                    }
                }
                return;
            }

            // .smeme <atas>|<bawah> — sticker meme: foto/sticker direply di-crop kotak,
            // teks atas/bawah huruf besar putih ber-outline (font Anton), ukuran otomatis
            // sebesar mungkin. Emoji di-overlay dari Twemoji (drawtext gak bisa emoji warna).
            if (/^\.smeme(\s|$)/.test(lower) || /^\.smeme(\s|$)/.test(capLow)) {
                const rawCmd = /^\.smeme(\s|$)/.test(lower) ? text : capRaw;
                const [atas = '', bawah = ''] = rawCmd.slice(6).split('|').map(s => s.replace(/\s+/g, ' ').trim());
                if (!atas && !bawah) {
                    await balas(caraPakai('.smeme <teks atas>|<teks bawah>', 'Reply foto/sticker. Contoh: .smeme terus terang|terang terusan 😂'));
                    return;
                }
                const stk = mc.stickerMessage || quoted?.stickerMessage;
                if (!(isImage || isQImage) && stk?.isAnimated) { await balas('❌ Sticker gerak belum bisa, pakai foto atau sticker diam ya.'); return; }
                const imgBuf = (await getImageBuffer()) || (await getStickerBuffer());
                if (!imgBuf) { await balas('📎 Reply foto atau sticker, terus ketik `.smeme <teks atas>|<teks bawah>`'); return; }
                await balas('⏳ Lagi bikin sticker meme...');
                // Ekstensi harus sesuai isi: ffmpeg nebak decoder gambar dari ekstensi file.
                const imgPath = tmp((isImage || isQImage) ? 'jpg' : 'webp');
                const out = tmp('webp');
                try {
                    fs.writeFileSync(imgPath, imgBuf);
                    await bikinStickerMeme(imgPath, atas, bawah, out);
                    await kirimSticker(out);
                } catch (e) { clean(out); await balas(gagal(e, 'bikin sticker meme')); }
                finally { clean(imgPath); }
                return;
            }



            // Foto profil buat gambar tiruan (.ignotes, .igstory, .sleepcall, .tiktokqc):
            // foto yang dikirim/di-reply → foto profil WA pengirim → null (huruf depan nama).
            // Balikin path file sementara (wajib clean) atau null.
            const fotoLayar = async () => {
                let buf = await getImageBuffer();
                if (!buf) {
                    for (const j of [rawSenderJid, msg.key.participantAlt].filter(Boolean)) {
                        try {
                            const url = await sock.profilePictureUrl(j, 'image');
                            if (url) { buf = (await axios.get(url, { responseType: 'arraybuffer', timeout: 20000 })).data; break; }
                        } catch { /* diprivat / gak pasang foto → coba berikutnya */ }
                    }
                }
                if (!buf) return null;
                const p = tmp('jpg');
                fs.writeFileSync(p, buf);
                return p;
            };

            // .ignotes nama | pesan — gambar balasan note ala Instagram. Foto (caption /
            // reply) jadi foto profil (lembar + deretan note atas); tanpa foto → foto profil WA pengirim,
            // gak ada juga → huruf depan nama. Tanpa "|" → nama = nama WA pengirim.
            if (/^\.ignotes(\s|$)/.test(lower) || /^\.ignotes(\s|$)/.test(capLow)) {
                const rawCmd = /^\.ignotes(\s|$)/.test(lower) ? text : capRaw;
                const isi = rawCmd.slice(8).replace(/\s+/g, ' ').trim();
                const bantuan = caraPakai('.ignotes <nama> | <pesan>',
                    'Kirim/reply foto (jadi foto profilnya). Contoh: .ignotes alya | kapan bisa deket lagi 😔\n' +
                    '> tanpa foto = foto profil WA kamu · tanpa "|" = nama WA kamu');
                const bagi = isi.indexOf('|');
                let nama = bagi >= 0 ? isi.slice(0, bagi).trim() : String(msg.pushName || '').trim();
                const pesan = (bagi >= 0 ? isi.slice(bagi + 1) : isi).trim();
                if (!pesan) { await balas(bantuan); return; }
                if (!nama) nama = 'kamu';
                if ([...nama].length > IGN.NAMA_MAKS) { await balas(`❌ Namanya kepanjangan, maksimal ${IGN.NAMA_MAKS} huruf.`); return; }
                if ([...pesan].length > IGN.PESAN_MAKS) { await balas(`❌ Pesannya kepanjangan (${[...pesan].length} huruf), maksimal ${IGN.PESAN_MAKS}.`); return; }
                const cdIg = cooldown(senderNum, 'ignotes', CD.ignotes);
                if (cdIg) { await balas(tunggu(cdIg)); return; }

                let foto = null;
                const out = tmp('jpg');
                try {
                    foto = await fotoLayar();
                    await bikinIgNotes({ foto, nama, pesan, detik: 1 + Math.floor(Math.random() * 59), out });
                    await kirimGambar(out, `📝 *IG Notes* · ${nama}`);
                } catch (e) { clean(out); await balas(gagal(e, 'bikin gambar notes')); }
                finally { clean(foto); }
                return;
            }

            // .igstory <nama> | <teks> · .sleepcall <nama> | <durasi> · .tiktokqc <teks> · .waiphone <teks>
            // Gambar layar tiruan buat lucu-lucuan (story IG, telepon WA, chat TikTok /
            // WA iPhone ditekan lama). Foto profil sama kayak .ignotes (fotoLayar);
            // .waiphone gak ada foto profilnya.
            const cmdLayar = (lower.match(/^\.(igstory|sleepcall|tiktokqc|waiphone|mlrank)(?=\s|$)/) || capLow.match(/^\.(igstory|sleepcall|tiktokqc|waiphone|mlrank)(?=\s|$)/) || [])[1];
            if (cmdLayar) {
                const rawCmd = lower.startsWith(`.${cmdLayar}`) ? text : capRaw;
                const isi = rawCmd.slice(cmdLayar.length + 1).replace(/\s+/g, ' ').trim();
                const bagi = isi.indexOf('|');
                const kiri = bagi >= 0 ? isi.slice(0, bagi).trim() : '';
                const kanan = (bagi >= 0 ? isi.slice(bagi + 1) : isi).trim();
                const namaWA = String(msg.pushName || '').trim() || 'kamu';
                const bantuan = {
                    igstory: caraPakai('.igstory <nama> | <teks>', 'Kirim/reply foto (jadi foto profilnya). Contoh: .igstory novice | when yah\n' +
                        '> tanpa foto = foto profil WA kamu · tanpa "|" = nama WA kamu'),
                    sleepcall: caraPakai('.sleepcall <nama> | <durasi> | <jam>', 'Kirim/reply foto (jadi foto profilnya). Contoh: .sleepcall my wife 💕 | 01:23:45 | 11:23\n' +
                        '> durasi & jam boleh gak diisi (durasi diacak, jam = jam sekarang) · durasi jj:mm:dd atau mm:dd'),
                    tiktokqc: caraPakai('.tiktokqc <teks>', 'Kirim/reply foto (jadi foto profilnya). Contoh: .tiktokqc hai guys\n' +
                        '> tanpa foto = foto profil WA kamu'),
                    waiphone: caraPakai('.waiphone <teks>', 'Contoh: .waiphone km g kangen aku\n' +
                        '> kirim/reply gambar = pesan gambar (teksnya jadi caption, boleh kosong) · jamnya ikut jam sekarang (WIB)'),
                    mlrank: caraPakai('.mlrank <nickname> | <bintang>', 'Kirim/reply foto (jadi foto profilnya). Contoh: .mlrank Lemon | 250\n' +
                        '> tanpa nickname = nama WA kamu · bintang boleh gak diisi (diacak)'),
                }[cmdLayar];
                const dua = (n) => String(n).padStart(2, '0');
                let nama = namaWA, teks = '', durasi = '', jamHp = '', bintang = 0;
                if (cmdLayar === 'sleepcall') {
                    nama = bagi >= 0 ? kiri : kanan;
                    const [d0 = '', j0 = ''] = bagi >= 0 ? kanan.split('|').map(x => x.trim()) : [];
                    durasi = d0;
                    jamHp = jamStatusBar(j0);
                    if (!nama) { await balas(bantuan); return; }
                    if (!jamHp) { await balas('❌ Format jamnya jj:mm, contoh 11:23, 23:23, atau 10:09 pm'); return; }
                    if (durasi && !/^\d{1,2}:[0-5]\d(:[0-5]\d)?$/.test(durasi)) { await balas('❌ Format durasinya jj:mm:dd atau mm:dd, contoh 01:23:45'); return; }
                    if (!durasi) durasi = `${dua(1 + Math.floor(Math.random() * 59))}:${dua(Math.floor(Math.random() * 60))}`;
                } else if (cmdLayar === 'igstory') {
                    nama = kiri || namaWA;
                    teks = kanan;
                } else if (cmdLayar === 'mlrank') {
                    nama = (bagi >= 0 ? kiri : isi) || namaWA;
                    const b = bagi >= 0 ? kanan : '';
                    if (b && !/^\d{1,4}$/.test(b)) { await balas('❌ Bintangnya angka aja, 0 sampai 9999. Contoh: .mlrank Lemon | 250'); return; }
                    bintang = b ? Number(b) : 100 + Math.floor(Math.random() * 400);
                } else teks = isi;
                const pakaiGambar = cmdLayar === 'waiphone' && (isImage || isQImage);   // .waiphone: pesan gambar, teks = caption
                if (!['sleepcall', 'mlrank'].includes(cmdLayar) && !teks && !pakaiGambar) { await balas(bantuan); return; }
                const maksNama = { sleepcall: SLC.NAMA_MAKS, mlrank: ML.NAMA_MAKS }[cmdLayar] || IGS.NAMA_MAKS;
                const maksTeks = { tiktokqc: TQC.TEKS_MAKS, waiphone: WAI.TEKS_MAKS }[cmdLayar] || IGS.TEKS_MAKS;
                if ([...nama].length > maksNama) { await balas(`❌ Namanya kepanjangan, maksimal ${maksNama} huruf.`); return; }
                if ([...teks].length > maksTeks) { await balas(`❌ Teksnya kepanjangan (${[...teks].length} huruf), maksimal ${maksTeks}.`); return; }
                const cdL = cooldown(senderNum, cmdLayar, CD.layar);
                if (cdL) { await balas(tunggu(cdL)); return; }

                let foto = null;
                const out = tmp('jpg');
                try {
                    if (cmdLayar === 'waiphone') {
                        let gambar = null;
                        if (pakaiGambar) {
                            const buf = await getImageBuffer();
                            if (!buf) { clean(out); await balas('❌ Gambarnya gak kebaca, coba kirim ulang'); return; }
                            gambar = foto = tmp('jpg');   // foto dibersihin di finally
                            fs.writeFileSync(gambar, buf);
                        }
                        await bikinWaIphone({ teks, jam: jamIphone(), gambar, out });
                        await kirimGambar(out, '📱 *WA iPhone*');
                        return;
                    }
                    foto = await fotoLayar();
                    if (cmdLayar === 'igstory') {
                        await bikinIgStory({ foto, nama, teks, jam: 1 + Math.floor(Math.random() * 23), out });
                        await kirimGambar(out, `📸 *IG Story* · ${nama}`);
                    } else if (cmdLayar === 'mlrank') {
                        await bikinMlRank({ foto, nama, bintang, ping: 10 + Math.floor(Math.random() * 70), out });
                        await kirimGambar(out, `🏆 *Lobby ML* · ${nama} · ★${bintang}`);
                    } else if (cmdLayar === 'sleepcall') {
                        await bikinSleepcall({ foto, nama, durasi, jam: jamHp, out });
                        await kirimGambar(out, `📞 *Sleepcall* · ${nama} · ${durasi}`);
                    } else {
                        await bikinTiktokQc({ foto, nama, teks, out });
                        await kirimGambar(out, '💬 *TikTok QC*');
                    }
                } catch (e) { clean(out); await balas(gagal(e, 'bikin gambarnya')); }
                finally { clean(foto); }
                return;
            }

            // .togif — video → GIF animasi
            if (lower === '.togif' || capLow === '.togif') {
                const vidBuf = await getVideoBuffer();
                if (!vidBuf) { await balas('📎 Reply videonya, terus ketik .togif'); return; }
                try {
                    const vidPath = tmp('mp4');
                    fs.writeFileSync(vidPath, vidBuf);
                    const outPath = tmp('mp4');
                    await balas('⏳ Lagi bikin GIF...');
                    // scale=480:-2 (bukan -1): libx264 wajib tinggi genap — video portrait
                    // (1080x1920 → 480x853) dulu selalu gagal di sini.
                    await cmd(`ffmpeg -y -i "${vidPath}" -vf "fps=10,scale=480:-2:flags=lanczos,format=yuv420p" -t 10 -an -c:v libx264 -preset veryfast -movflags +faststart "${outPath}"`);
                    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 1000) throw new Error('hasil prosesnya kosong');
                    const s = await sock.sendMessage(jidChat, { video: fs.readFileSync(outPath), gifPlayback: true, caption: selesai('GIF-nya jadi') }, { quoted: msg });
                    logBot(s);
                    clean(vidPath, outPath);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .stickerly [keyword] — cari sticker via Giphy (GIF → sticker animasi).
            // Dulu pakai key publik Giphy "dc6zaTOxFJmzC" yang sekarang di-banned (HTTP 403).
            if (lower.startsWith('.stickerly ')) {
                const q = text.slice(11).trim();
                if (!q) { await balas('💡 *Cara pakai:* `.stickerly <kata kunci>`'); return; }
                if (!CFG.GIPHY_KEY) { await balas(GIPHY_KEY_MSG); return; }
                await balas(`🔎 Nyariin sticker *${q}*...`);
                let gifPath = null, st = null;
                try {
                    const items  = await giphySearch('stickers', q);
                    const gifUrl = items.map(x => x.images?.fixed_height?.url || x.images?.original?.url).find(Boolean);
                    if (!gifUrl) { await balas(`🤷 Sticker "${q}" gak ketemu di Giphy. Coba kata kunci lain.`); return; }
                    const sr = await axios.get(gifUrl, { responseType: 'arraybuffer', timeout: 30000 });
                    gifPath = tmp('gif');
                    fs.writeFileSync(gifPath, sr.data);
                    // Pakai pipeline yang sama dengan .vs: transparansi GIF dipertahankan
                    // & ukuran dijamin di bawah batas sticker WA.
                    st = await stickerFromVideoFile(gifPath);
                    await kirimSticker(st.path);
                } catch (e) { console.warn('[gagal giphy]', e?.message); await balas(`❌ Gagal cari sticker: ${giphyErr(e).replace(/[.!]+$/, '')}.`); }
                finally { clean(gifPath, st?.path); }
                return;
            }

            // .toanime — foto → anime style filter via ffmpeg (edge detect + cartoon)
            if (lower === '.toanime' || capLow === '.toanime') {
                const imgBuf = await getImageBuffer();
                if (!imgBuf) { await balas('📎 Reply fotonya, terus ketik .toanime'); return; }
                try {
                    await balas('⏳ Lagi dikasih efek anime...');
                    const imgPath = tmp('jpg');
                    const outPath = tmp('jpg');
                    fs.writeFileSync(imgPath, imgBuf);
                    // Filter anime: bilateral blur + edge detection + color boost
                    await cmd(
                        `ffmpeg -y -i "${imgPath}" ` +
                        `-vf "split[a][b];[a]edgedetect=low=0.05:high=0.15[e];[b]` +
                        `eq=saturation=2.5:contrast=1.3[c];[c][e]blend=all_mode=multiply" ` +
                        `"${outPath}"`
                    );
                    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 1000) {
                        // Fallback: pakai filter sederhana
                        await cmd(
                            `ffmpeg -y -i "${imgPath}" ` +
                            `-vf "eq=saturation=2.0:contrast=1.2,unsharp=5:5:1.5:5:5:0" ` +
                            `"${outPath}"`
                        );
                    }
                    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 1000) throw new Error('hasil prosesnya kosong');
                    const s = await sock.sendMessage(jidChat, { image: fs.readFileSync(outPath), caption: selesai('Versi anime-nya\n> efek filter (garis tepi + warna), bukan AI') }, { quoted: msg });
                    logBot(s);
                    clean(imgPath, outPath);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .tourl — upload gambar/video ke URL publik.
            // Dulu cuma catbox.moe, yang sekarang nolak upload anonim ("Invalid uploader",
            // HTTP 412). Sekarang lewat jalur upload yang sama dengan .ul (beberapa host
            // dicoba berurutan sampai ada yang berhasil).
            if (lower === '.tourl' || capLow === '.tourl') {
                const imgBuf = await getImageBuffer();
                const vidBuf = !imgBuf ? await getVideoBuffer() : null;
                const mediaBuf = imgBuf || vidBuf;
                if (!mediaBuf) { await balas('📎 Reply gambar atau videonya, terus ketik .tourl'); return; }
                const ext = vidBuf ? 'mp4' : 'jpg';
                const p = tmp(ext);
                try {
                    await balas('⏳ Lagi upload...');
                    fs.writeFileSync(p, mediaBuf);
                    const result = await uploadFileToCloud(p, `file_${Date.now()}.${ext}`, vidBuf ? 'video/mp4' : 'image/jpeg');
                    await balas(kartuUpload(result));
                } catch (e) { await balas(gagal(e, 'upload')); }
                finally { clean(p); }
                return;
            }

            if (lower.startsWith('.qr ')) {
                const data = text.slice(4).trim();
                await balas('⏳ Lagi bikin QR...');
                try {
                    const res = await axios.get(`https://api.qrserver.com/v1/create-qr-code/?size=512x512&margin=20&data=${encodeURIComponent(data)}`, { responseType: 'arraybuffer', timeout: 15000 });
                    const p   = tmp('png'); fs.writeFileSync(p, res.data);
                    await kirimGambar(p, data.length > 80 ? data.slice(0, 80) + '...' : data);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // !ss — Website Screenshot
            if (lower.startsWith('.ss ') || lower.startsWith('.screenshot ')) {
                const cdSs = cooldown(senderNum, 'ss', CD.ss);
                if (cdSs) { await balas(tunggu(cdSs)); return; }
                const url = lower.startsWith('.ss ') ? text.slice(4).trim() : text.slice(12).trim();
                if (!url) {
                    await balas('💡 *Cara pakai:* `.ss <link web>`\nContoh: .ss google.com');
                    return;
                }
                await balas(`⏳ Lagi screenshot ${url}, biasanya 10-30 detik...`);
                try {
                    const p = await screenshotWeb(url);
                    const dispUrl = url.length > 60 ? url.slice(0, 57) + '...' : url;
                    await kirimGambar(p, dispUrl);
                } catch (e) { await balas(gagal(e)); }
                return;
            }
            // !ul — Manual upload (untuk grup atau file yang di-reply)
            if (lower === '.ul' || lower === '.upload') {
                const quotedDoc = mc.extendedTextMessage?.contextInfo?.quotedMessage?.documentMessage;
                if (quotedDoc) {
                    const fname = quotedDoc.fileName || `file_${Date.now()}`;
                    const mime  = quotedDoc.mimetype || 'application/octet-stream';
                    try {
                        await balas(`⏳ Lagi upload ${fname}...`);
                        const fakeMsg = { message: mc.extendedTextMessage.contextInfo.quotedMessage, key: msg.key };
                        const buf     = await downloadBuffer(fakeMsg, quotedDoc, 'document');
                        const result  = await uploadToCloud(buf, fname, mime);
                        await balas(kartuUpload(result));
                    } catch (e) { await balas(gagal(e, 'upload')); }
                } else {
                    await balas(
                        kartu('UPLOAD CENTER', [
                            'Ubah file apa aja jadi link download:',
                            '',
                            '💬 Chat pribadi: kirim aja file-nya ke aku',
                            '👥 Grup: kirim file pakai caption `.ul`',
                            '↩️ Atau reply file-nya, terus ketik `.ul`',
                        ], 'semua jenis file bisa, lama aktif link-nya tergantung host')
                    );
                }
                return;
            }


            // ==================== GRUP MANAGEMENT ADVANCED ====================

            // State global untuk fitur grup
            if (!global.groupSettings) global.groupSettings = {};
            if (!global.warnData)      global.warnData      = {};
            if (!global.spamTracker)   global.spamTracker   = {};

            const getGS = (gid) => {
                if (!global.groupSettings[gid]) global.groupSettings[gid] = {
                    antiLink: false,   // kick kalau kirim link
                    antiSpam: false,   // warn kalau spam
                    maxWarn:  3,       // max warn sebelum kick
                    gen:      true,    // .gen boleh dipakai
                    antiBug:  true,    // hapus pesan bug & keluarin pengirimnya
                };
                return global.groupSettings[gid];
            };



            // ── ANTI-LINK — deteksi & kick kalau kirim link ─────────────────
            if (isGroup && !isOwner && !isAdmin) {
                const gs = getGS(jidChat);
                if (gs.antiLink) {
                    const fullText = text || capRaw || '';
                    const hasLink  = /https?:\/\/|wa\.me\/|bit\.ly\/|t\.me\/|youtu\.be\/|tinyurl/i.test(fullText);
                    if (hasLink) {
                        try {
                            await sock.sendMessage(jidChat, { delete: msg.key });
                        } catch {}
                        try {
                            await groupAct(sock, jidChat, [rawSenderJid], 'remove');
                            await sock.sendMessage(jidChat, { text: `🚫 @${jidUser(rawSenderJid)} aku keluarin karena kirim link.\n> anti-link lagi nyala di grup ini`, mentions: [rawSenderJid] });
                        } catch {
                            await sock.sendMessage(jidChat, { text: `🚫 @${jidUser(rawSenderJid)}, jangan kirim link di sini ya!\n> aku belum jadi admin, jadi gak bisa ngeluarin`, mentions: [rawSenderJid] });
                        }
                        return;
                    }
                }
            }

            // ── ANTI-SPAM — deteksi & warn kalau kirim pesan terlalu cepat ──
            if (isGroup && !isOwner && !isAdmin) {
                const gs = getGS(jidChat);
                if (gs.antiSpam) {
                    const spamKey = `${jidChat}_${senderNum}`;
                    const now     = Date.now();
                    if (!global.spamTracker[spamKey]) global.spamTracker[spamKey] = { times: [], warned: false, dupCount: 0, lastMsg: '' };
                    const tracker = global.spamTracker[spamKey];

                    // Window 8 detik, threshold 4 pesan
                    tracker.times = tracker.times.filter(t => now - t < 8000);
                    tracker.times.push(now);

                    // Deteksi pesan identik berulang
                    const msgContent = (text || capRaw || '').trim().toLowerCase().slice(0, 50);
                    if (msgContent) {
                        tracker.dupCount = tracker.lastMsg === msgContent ? (tracker.dupCount || 0) + 1 : 0;
                        tracker.lastMsg  = msgContent;
                    }

                    const isSpamFreq = tracker.times.length >= 4 && !tracker.warned;
                    const isSpamDup  = (tracker.dupCount || 0) >= 3 && !tracker.warned;

                    if (isSpamFreq || isSpamDup) {
                        tracker.warned = true;
                        setTimeout(() => {
                            if (global.spamTracker[spamKey]) {
                                global.spamTracker[spamKey].warned   = false;
                                global.spamTracker[spamKey].times    = [];
                                global.spamTracker[spamKey].dupCount = 0;
                            }
                        }, 20000);

                        let spamName = senderNum;
                        try {
                            const meta = await sock.groupMetadata(jidChat);
                            const m    = meta.participants.find(p => normNum(p.id) === senderNum);
                            if (m?.notify || m?.name) spamName = m.notify || m.name;
                        } catch {}

                        const warnKey = `${jidChat}_${senderNum}`;
                        if (!global.warnData[warnKey]) global.warnData[warnKey] = 0;
                        global.warnData[warnKey]++;
                        const warnNow = global.warnData[warnKey];
                        const gs2     = getGS(jidChat);
                        const reason  = isSpamDup ? 'kirim pesan yang sama terus' : 'kirim pesan beruntun';

                        try { await sock.sendMessage(jidChat, { delete: msg.key }); } catch {}

                        if (warnNow >= gs2.maxWarn) {
                            global.warnData[warnKey] = 0;
                            try {
                                await groupAct(sock, jidChat, [rawSenderJid], 'remove');
                                await sock.sendMessage(jidChat, { text: `🚫 *${spamName}* aku keluarin karena spam. Bye 👋`, mentions: [rawSenderJid] });
                            } catch {
                                await sock.sendMessage(jidChat, { text: `🚫 *${spamName}* harusnya udah keluar karena spam, tapi aku belum jadi admin.`, mentions: [rawSenderJid] });
                            }
                        } else {
                            await sock.sendMessage(jidChat, {
                                text: `⚠️ *${spamName}*, jangan ${reason} ya!\n${barWarn(warnNow, gs2.maxWarn)}  peringatan *${warnNow}/${gs2.maxWarn}*\n> ${gs2.maxWarn - warnNow} lagi dikeluarin`,
                                mentions: [rawSenderJid]
                            });
                        }
                    }
                }
            }

            // .gen on/off — admin nyalain/matiin .gen di grup ini
            if (lower === '.gen on' || lower === '.gen off') {
                if (!isGroup) { await balas('👥 `.gen on/off` cuma buat grup.'); return; }
                if (!(isOwner || isAdmin)) { await balas('🙅 Yang bisa nyalain/matiin .gen cuma admin grup.'); return; }
                const gs = getGS(jidChat);
                gs.gen = lower === '.gen on';
                await balas(gs.gen ? '🎨 .gen *nyala* di grup ini.' : '🎨 .gen *mati* di grup ini.\n> admin bisa nyalain lagi pakai .gen on');
                return;
            }

            // .gen [rasio] <prompt> — bikin gambar pakai Qwen-Image. Kalau ada foto/sticker
            // (dikirim pakai caption, atau direply), fotonya yang diedit sesuai prompt.
            const genRaw = /^\.gen(\s|$)/.test(lower) ? text : (/^\.gen(\s|$)/.test(capLow) ? capRaw : null);
            if (genRaw !== null) {
                if (isGroup && getGS(jidChat).gen === false) { await balas('🙅 .gen lagi dimatiin admin di grup ini.'); return; }
                let prompt = genRaw.slice(4).replace(/\s+/g, ' ').trim();
                let size = null;
                const rasio = prompt.match(/^(1:1|16:9|9:16|4:3|3:4)(\s+|$)/);
                if (rasio) { size = GEN_SIZE[rasio[1]]; prompt = prompt.slice(rasio[0].length); }
                const hasImg = isImage || isQImage || isQSticker;
                if (!prompt) {
                    await balas(kartu('GEN GAMBAR 🎨', [
                        '▸ `.gen <prompt>`  bikin gambar baru',
                        '▸ reply foto + `.gen <prompt>`  edit fotonya',
                        '▸ `.gen 16:9 <prompt>`  atur rasio (1:1, 16:9, 9:16, 4:3, 3:4)',
                        '',
                        'Contoh:',
                        '`.gen kucing oren pakai jas, gaya anime`',
                        '`.gen ganti backgroundnya jadi pantai sore`',
                    ], 'prompt boleh bahasa Indonesia, nanti aku terjemahin'));
                    return;
                }
                if (prompt.length > 800) { await balas('❌ Prompt-nya kepanjangan, maksimal 800 huruf.'); return; }
                if (!CFG.DASHSCOPE_KEY) { await balas(DASHSCOPE_KEY_MSG); return; }
                if (!(isImage || isQImage) && quoted?.stickerMessage?.isAnimated) { await balas('❌ Sticker gerak gak bisa diedit, pakai foto atau sticker diam ya.'); return; }
                const limit = isOwner ? 0 : CFG.GEN_DAILY_LIMIT;
                const jatah = genTerpakai(senderNum);
                if (limit && jatah.n >= limit) { await balas(`⌛ Jatah .gen kamu hari ini udah habis (${limit}x). Besok lagi ya.`); return; }
                const cdGen = isOwner ? 0 : cooldown(senderNum, 'gen', CD.gen);
                if (cdGen) { await balas(tunggu(cdGen)); return; }

                const buf = hasImg ? ((await getImageBuffer()) || (await getStickerBuffer())) : null;
                if (hasImg && !buf) { await balas('❌ Fotonya gagal diambil dari WhatsApp, coba kirim ulang.'); return; }
                await balas(hasImg ? '⏳ Lagi ngedit fotonya, bisa sampai semenit...' : '⏳ Lagi bikin gambarnya, bisa sampai semenit...');
                const inp = hasImg ? tmp((isImage || isQImage) ? 'jpg' : 'webp') : null;
                const jpg = hasImg ? tmp('jpg') : null;
                const out = tmp('png');
                try {
                    if (hasImg) {
                        // Kecilin ke maks 2048 px & seragamin jadi JPEG (sticker webp juga),
                        // biar upload base64-nya gak gede.
                        fs.writeFileSync(inp, buf);
                        await cmd(`ffmpeg -y -i "${inp}" -vf "scale=w='min(2048,iw)':h='min(2048,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuvj420p" -q:v 3 -frames:v 1 "${jpg}"`);
                    }
                    const promptEn = await rapihinPromptGen(prompt, hasImg);
                    const png = await qwenImage(promptEn, { imgPath: jpg, size: size || (hasImg ? null : GEN_SIZE['1:1']) });
                    fs.writeFileSync(out, png);
                    _genJatah.set(jatah.key, jatah.n + 1);
                    const catatan = promptEn.replace(/\s+/g, ' ');
                    await kirimGambar(out,
                        selesai(hasImg ? 'Fotonya udah diedit' : 'Gambarnya jadi') +
                        `\n> ${catatan.length > 200 ? catatan.slice(0, 200) + '…' : catatan}` +
                        (limit ? `\n> sisa jatah hari ini: ${limit - jatah.n - 1}x` : ''));
                } catch (e) {
                    const { moderasi, teks } = genErr(e);
                    // Dicatat biar owner bisa lihat siapa yang nyoba (pm2 logs wabot).
                    if (moderasi) console.warn(`[gen] DITOLAK FILTER (${e.dashCode}) · ${isGroup ? 'grup ' + jidChat : 'chat pribadi'} · ${fmtJidNum(rawSenderJid)} · prompt: ${prompt}`);
                    else if (e.dashCode) console.warn('[gen]', e.dashCode, e.dashMsg);
                    clean(out);
                    await balas(teks);
                } finally { clean(inp, jpg); }
                return;
            }

            // .antilink on/off — toggle anti-link (admin only)
            if ((lower === '.antilink on' || lower === '.antilink off') && isGroup && (isOwner || isAdmin)) {
                const gs  = getGS(jidChat);
                gs.antiLink = lower.includes('on');
                await balas(gs.antiLink ? '🔗 Anti-link *nyala*. Yang kirim link langsung aku keluarin.' : '🔗 Anti-link *mati*. Bebas kirim link di grup ini.');
                return;
            }

            // .antiranjau — stiker bersuara gak senonoh / kencang (lihat hukumAntiAudio).
            // Semua sub-perintah khusus admin grup & owner.
            const aaCmd = /^\.antiranjau(\s|$)/.test(lower) ? lower.replace(/^\.antiranjau\s*/, '').trim() : null;
            if (aaCmd !== null) {
                if (!isGroup) { await balas('👥 Ini cuma bisa di grup.'); return; }
                if (!(isOwner || isAdmin)) { await balas('🙅 Ini khusus admin grup'); return; }
                const ci = mc.extendedTextMessage?.contextInfo;
                const mode = antiAudio.grup[jidChat] || 'off';
                if (aaCmd === '' ) {
                    await balas(kartu('💣 ANTI RANJAU', [
                        `Status  *${{ on: '🟢 nyala', semua: '🔴 semua stiker bersuara dilarang', off: '⚪ mati' }[mode]}*`,
                        '',
                        '`.antiranjau on`  hapus stiker bersuara kencang frekuensi tinggi + yang ditandai; stiker bersuara baru dikirim ke admin buat dinilai (reply .s blokir / .b biarin)',
                        '`.antiranjau semua`  hapus SEMUA stiker bersuara',
                        '`.antiranjau off`  matiin',
                        '`.antiranjau tandai`  (reply stikernya) stiker itu selalu dihapus',
                        '`.antiranjau lepas`  (reply stikernya) cabut tanda blokir/biarin, nanti dinilai ulang',
                        '`.antiranjau cek`  (reply stikernya) liat hasil ukur suaranya',
                        '',
                        'Di chat pribadi bot: kirim / reply stiker bersuaranya, terus `.s` blokir atau `.b` biarin (sekalian lepas blokir)',
                    ], `yang kena: stikernya dihapus, pengirim di-mute ${lamaMute(AA_MUTE_AWAL)}, ngulang = ${lamaMute(AA_MUTE_LANJUT)}. Admin & owner juga kena. Bot harus admin.`));
                    return;
                }
                if (['on', 'semua', 'off'].includes(aaCmd)) {
                    if (aaCmd === 'off') delete antiAudio.grup[jidChat]; else antiAudio.grup[jidChat] = aaCmd;
                    simpanAntiAudio();
                    const botAdmin = aaCmd === 'off' ? true : await botAdminDi(sock, jidChat);
                    await balas({
                        on: '💣 Anti ranjau *nyala*.\n> stiker bersuara yang kencang frekuensi tinggi atau udah ditandai admin bakal dihapus, pengirimnya di-mute.\n> stiker bersuara baru dikirim ke chat pribadi admin: reply .s buat blokir, .b buat biarin.',
                        semua: '💣 Anti ranjau mode *semua*: semua stiker bersuara dihapus, pengirimnya di-mute.',
                        off: '💣 Anti ranjau *mati*.',
                    }[aaCmd] + (botAdmin === false ? '\n⚠️ Aku belum admin di grup ini, jadi stikernya belum bisa kehapus. Jadiin aku admin dulu ya.' : ''));
                    return;
                }
                if (['tandai', 'lepas', 'cek'].includes(aaCmd)) {
                    // Salinan pesan asli (ada kunci medianya) dari cache; quote cuma cadangan.
                    const asli = ci?.stanzaId ? rawMsgCache.get(ci.stanzaId) : null;
                    const as = audioStikerDari(asli?.message) || audioStikerDari(ci?.quotedMessage);
                    if (!as) { await balas('📎 Reply stiker bersuaranya, terus ketik `.antiranjau ' + aaCmd + '`'); return; }
                    const sidik = sidikAudioStiker(as);
                    if (aaCmd === 'cek') {
                        const f = tmp('ogg');
                        try {
                            if (!as.audio.mediaKey) throw new Error('stiker ini gak kesimpen di bot, kirim ulang terus reply lagi');
                            fs.writeFileSync(f, await downloadBuffer({ message: { audioMessage: as.audio }, key: asli?.key || msg.key }, as.audio, 'audio'));
                            const u = await ukurAudioKencang(f);
                            await balas(kartu('🔊 CEK SUARA STIKER', [
                                `Total  ${u.mean} dB (puncak ${u.max} dB)`,
                                `Frekuensi tinggi (>3 kHz)  ${u.hf} dB · ${u.rel.toFixed(1)} dB dari total`,
                                `Hasil  ${u.kena ? '🚨 kencang frekuensi tinggi (bakal dihapus kalau .antiranjau on)' : '✅ normal'}`,
                                `Penilaian admin  ${sidik && antiAudio.blok[sidik] ? 'diblokir' : sidik && antiAudio.izin[sidik] ? 'dibiarin' : sidik && tinjauanAktif(sidik) ? 'lagi nunggu' : 'belum'}`,
                            ], `batas: >3 kHz ≥ ${AA_HF_MIN} dB dan ≥ ${AA_HF_REL_MIN} dB dari total`));
                        } catch (e) { await balas(gagal(e, 'ngecek suara stiker')); }
                        finally { clean(f); }
                        return;
                    }
                    if (!sidik) { await balas('❌ Stiker ini gak ada sidik file-nya, jadi gak bisa ditandai.'); return; }
                    if (aaCmd === 'lepas') {
                        if (!antiAudio.blok[sidik] && !antiAudio.izin[sidik]) { await balas('🤷 Stiker ini emang belum dinilai.'); return; }
                        delete antiAudio.blok[sidik]; delete antiAudio.izin[sidik]; simpanAntiAudio();
                        await balas('✅ Tanda stiker ini dicabut. Kalau dikirim lagi, dinilai ulang.');
                        return;
                    }
                    antiAudio.blok[sidik] = { t: Date.now(), by: senderNum };
                    delete antiAudio.izin[sidik]; delete antiAudio.tinjau[sidik];
                    simpanAntiAudio();
                    // Stiker yang ditandai sekalian dihapus dari chat (kalau bot admin).
                    let dihapus = false;
                    if (await botAdminDi(sock, jidChat)) {
                        await sock.sendMessage(jidChat, { delete: { remoteJid: jidChat, fromMe: false, id: ci.stanzaId, participant: ci.participant } })
                            .then(() => { dihapus = true; }).catch(e => console.warn('[antiaudio] gagal hapus stiker yang ditandai:', e?.message));
                    }
                    await balas(`🚫 Stiker ini udah ditandai${dihapus ? ' & dihapus' : ''}. Siapa pun yang ngirim stiker yang sama bakal kena hapus + mute` +
                        (mode === 'off' ? '\n> anti ranjau di grup ini lagi mati, nyalain pakai .antiranjau on' : ''));
                    return;
                }
                await balas('🤷 Pilihannya: on, semua, off, tandai, lepas, cek. Ketik .antiranjau buat penjelasannya.');
                return;
            }

            // .antibug on/off — toggle anti-bug di grup (admin only). DM selalu nyala.
            if ((lower === '.antibug on' || lower === '.antibug off') && isGroup && (isOwner || isAdmin)) {
                const gs = getGS(jidChat);
                gs.antiBug = lower.endsWith('on');
                await balas(gs.antiBug
                    ? '🛡 Anti-bug *nyala*.\n> pesan bug (virtex, teks raksasa, mention ribuan) dihapus & pengirimnya dikeluarin. Bot harus admin.'
                    : '🛡 Anti-bug *mati*.\n> pesan bug tetap gak diproses bot, tapi gak dihapus.');
                return;
            }

            // .antispam on/off — toggle anti-spam (admin only)
            if ((lower === '.antispam on' || lower === '.antispam off') && isGroup && (isOwner || isAdmin)) {
                const gs  = getGS(jidChat);
                gs.antiSpam = lower.includes('on');
                await balas(gs.antiSpam ? '🛡 Anti-spam *nyala*.\n> 4 pesan dalam 8 detik, atau 3 pesan yang sama = peringatan' : '🛡 Anti-spam *mati*.');
                return;
            }

            // .setwarn [angka] — atur max warn sebelum kick
            if (lower.startsWith('.setwarn ') && isGroup && (isOwner || isAdmin)) {
                const n = parseInt(text.slice(9).trim());
                if (isNaN(n) || n < 1 || n > 10) { await balas('💡 *Cara pakai:* `.setwarn <1-10>`\nContoh: .setwarn 3'); return; }
                getGS(jidChat).maxWarn = n;
                await balas(`⚙️ Oke, sekarang member dikeluarin setelah *${n}x* peringatan.`);
                return;
            }

            // .warnlist — lihat daftar warn (HARUS SEBELUM .warn biar gak bentrok)
            if (lower.startsWith('.warnlist') && isGroup) {
                const gs     = getGS(jidChat);
                const prefix = jidChat + '_';
                let nameMap  = {}, jidMap = {};
                try {
                    const meta = await sock.groupMetadata(jidChat);
                    for (const p of meta.participants) { nameMap[normNum(p.id)] = p.notify || p.name || null; jidMap[normNum(p.id)] = p.id; }
                } catch {}

                const filterMentions = mc.extendedTextMessage?.contextInfo?.mentionedJid || [];
                const filterNums     = filterMentions.map(j => normNum(j));

                const allWarns = Object.entries(global.warnData)
                    .filter(([k, v]) => {
                        if (!k.startsWith(prefix) || v <= 0) return false;
                        if (filterNums.length) return filterNums.includes(k.replace(prefix, ''));
                        return true;
                    })
                    .map(([k, v]) => { const num = k.replace(prefix, ''); return { num, jid: jidMap[num] || null, name: nameMap[num] || null, v }; });

                if (!allWarns.length) {
                    await balas(filterNums.length ? '😇 Member itu bersih, belum pernah dapet peringatan.' : '😇 Grup ini adem, belum ada yang dapet peringatan.');
                    return;
                }
                const lines2   = allWarns.map(w => `${barWarn(w.v, gs.maxWarn)}  ${w.name ? '*' + w.name + '*' : (w.jid ? fmtJidNum(w.jid) : w.num)}  ${w.v}/${gs.maxWarn}`).join('\n');
                const mentions = allWarns.map(w => w.jid).filter(Boolean);
                await sock.sendMessage(jidChat,
                    { text: kartu(`DAFTAR PERINGATAN (${allWarns.length})`, [lines2], `${gs.maxWarn}x peringatan = dikeluarin`), mentions },
                    { quoted: msg }
                );
                return;
            }

            // .resetwarn @user — reset warn (SEBELUM .warn)
            if (lower.startsWith('.resetwarn') && isGroup && (isOwner || isAdmin)) {
                const mentioned = targetsFromMsg();
                if (!mentioned.length) { await balas('💡 *Cara pakai:* `.resetwarn @orangnya`, atau reply pesannya terus ketik .resetwarn'); return; }
                let nameMap = {};
                try {
                    const meta = await sock.groupMetadata(jidChat);
                    for (const p of meta.participants) nameMap[normNum(p.id)] = p.notify || p.name || null;
                } catch {}
                for (const jid of mentioned) {
                    const num  = normNum(jid);
                    const name = nameMap[num] || fmtJidNum(jid);
                    global.warnData[`${jidChat}_${num}`] = 0;
                    await sock.sendMessage(jidChat,
                        { text: `😇 Peringatan *${name}* udah dihapus, mulai dari nol lagi ya.`, mentions: [jid] },
                        { quoted: msg }
                    );
                }
                return;
            }

            // .warn @user — kasih warn (SETELAH .warnlist dan .resetwarn)
            if ((lower === '.warn' || lower.startsWith('.warn ')) && isGroup && (isOwner || isAdmin)) {
                const mentioned = targetsFromMsg();
                if (!mentioned.length) { await balas('💡 *Cara pakai:* `.warn @orangnya`, atau reply pesannya terus ketik .warn'); return; }
                let nameMap = {};
                try {
                    const meta = await sock.groupMetadata(jidChat);
                    for (const p of meta.participants) nameMap[normNum(p.id)] = p.notify || p.name || null;
                } catch {}
                const gs = getGS(jidChat);
                for (const jid of mentioned) {
                    const num  = normNum(jid);
                    const name = nameMap[num] || fmtJidNum(jid);
                    const wKey = `${jidChat}_${num}`;
                    if (!global.warnData[wKey]) global.warnData[wKey] = 0;
                    global.warnData[wKey]++;
                    const w   = global.warnData[wKey];
                    if (w >= gs.maxWarn) {
                        global.warnData[wKey] = 0;
                        try {
                            await groupAct(sock, jidChat, [jid], 'remove');
                            await sock.sendMessage(jidChat,
                                { text: `🚫 *${name}* aku keluarin, udah ${gs.maxWarn}x dapet peringatan. Bye 👋`, mentions: [jid] },
                                { quoted: msg }
                            );
                        } catch { await balas(`❌ Gagal ngeluarin *${name}*. Aku udah dijadiin admin belum?`); }
                    } else {
                        await sock.sendMessage(jidChat,
                            { text: `⚠️ *${name}* dapet peringatan!\n${barWarn(w, gs.maxWarn)}  *${w}/${gs.maxWarn}*\n> ${gs.maxWarn - w} lagi dikeluarin`, mentions: [jid] },
                            { quoted: msg }
                        );
                    }
                }
                return;
            }
            // .groupset — lihat semua setting grup saat ini
            if (lower === '.groupset' && isGroup) {
                const gs = getGS(jidChat);
                await balas(
                    kartu('SETELAN GRUP', [
                        `🔗 Anti-link  ${gs.antiLink ? '🟢 nyala' : '⚪ mati'}`,
                        `🛡 Anti-spam  ${gs.antiSpam ? '🟢 nyala' : '⚪ mati'}`,
                        `🧯 Anti-bug  ${gs.antiBug !== false ? '🟢 nyala' : '⚪ mati'}`,
                        `💣 Anti ranjau  ${{ on: '🟢 nyala', semua: '🔴 semua stiker bersuara' }[antiAudio.grup[jidChat]] || '⚪ mati'}`,
                        `⚠️ Batas peringatan  *${gs.maxWarn}x*`,
                        `🎨 .gen  ${gs.gen !== false ? '🟢 nyala' : '⚪ mati'}`,
                    ], 'admin bisa ubah: .antilink on/off · .antispam on/off · .antibug on/off · .antiranjau on/off · .setwarn <n> · .gen on/off')
                );
                return;
            }

            // .grouponly — toggle atau cek status group-only mode (owner only)
            if (lower.startsWith('.grouponly') && (lower === '.grouponly' || lower[10] === ' ') && isOwner) {
                const arg = text.slice(10).trim().toLowerCase();
                if (arg === 'on') {
                    CFG.GROUP_ONLY = true;
                    await balas('🔒 Mode khusus grup *nyala*. Aku cuma jawab di grup.\n> owner tetap bisa chat pribadi');
                } else if (arg === 'off') {
                    CFG.GROUP_ONLY = false;
                    await balas('🔓 Mode khusus grup *mati*. Aku bisa dipakai di grup & chat pribadi.');
                } else {
                    await balas(
                        kartu('MODE KHUSUS GRUP', [
                            `Sekarang: ${CFG.GROUP_ONLY ? '🔒 *nyala*' : '🔓 *mati*'}`,
                            '',
                            '▸ `.grouponly on`  cuma jawab di grup',
                            '▸ `.grouponly off`  chat pribadi juga boleh',
                        ])
                    );
                }
                return;
            }

            // .fixsession [nomor] — hapus file sesi Signal yang corrupt buat nomor
            // tertentu (owner only). Dipake kalau ada error "Bad MAC"/"Failed to
            // decrypt" di log buat nomor itu — sesi enkripsinya out-of-sync,
            // biasanya gara-gara proses lama & baru rebutan folder auth/ pas
            // testing, atau reconnect kepotong di tengah negosiasi sesi. File
            // sesi lama dihapus, Baileys bakal negosiasi sesi baru otomatis
            // begitu ada pesan masuk lagi dari nomor itu.
            if (lower.startsWith('.fixsession') && isOwner) {
                const argRaw = text.slice('.fixsession'.length).trim();
                if (!argRaw) { await balas('💡 *Cara pakai:* `.fixsession <nomor atau LID>`\nContoh: .fixsession 281247360237750'); return; }
                const target = normNum(argRaw);
                if (!target) { await balas('❌ Nomornya gak valid.'); return; }
                try {
                    const authDir = 'auth';
                    const all = fs.readdirSync(authDir);
                    // File sesi per-peer Baileys namanya ngandung nomor si peer
                    // (session-, sender-key-, sender-key-memory-). Match by
                    // substring biar gak gantung ke satu format nama pasti (bisa
                    // beda antar versi Baileys) — creds.json & app-state-sync-*
                    // aman gak kesenggol karena gak ngandung nomor peer di namanya.
                    const matches = all.filter(f => f.includes(target));
                    if (!matches.length) { await balas(`🤷 Gak ada file sesi buat ${target} di folder auth/.`); return; }
                    for (const f of matches) { try { fs.unlinkSync(path.join(authDir, f)); } catch {} }
                    await balas(kartu('SESI DIBERESIN 🔧', [`${matches.length} file sesi buat ${target} dihapus:`, ...matches.map(f => `▸ ${f}`)], 'aku nyambung ulang sebentar biar cache-nya ikut bersih'));
                    // Force reconnect: makeCacheableSignalKeyStore nyimpen cache
                    // in-memory di depan file di atas — kalau cuma file-nya
                    // dihapus tanpa restart koneksi, cache lama masih kepake dan
                    // fix-nya gak kerasa efeknya sampai reconnect berikutnya.
                    setTimeout(() => { try { sock.end(new Error('fixsession: force reconnect after session cleanup')); } catch {} }, 1500);
                } catch (e) {
                    await balas(gagal(e));
                }
                return;
            }

            // .del — hapus pesan bot terakhir di chat ini (sudah ada di kode asli, tapi ini improvisasi)
            // .clear [n] — hapus n pesan bot terakhir (owner/admin only)
            if (lower.startsWith('.clear') && (lower === '.clear' || lower[6] === ' ') && (isOwner || isAdmin)) {
                const n    = Math.min(parseInt(text.slice(6).trim()) || 5, 50);
                const logs = (botMsgLog[jidChat] || []).slice(-n);
                if (!logs.length) { await balas('🤷 Gak ada pesan bot yang bisa dihapus.'); return; }
                let deleted = 0;
                for (const log of logs) {
                    try { await sock.sendMessage(jidChat, { delete: log.key }); deleted++; await new Promise(r => setTimeout(r, 300)); } catch {}
                }
                botMsgLog[jidChat] = (botMsgLog[jidChat] || []).slice(0, -n);
                await balas(`🧹 ${deleted} pesan aku udah dihapus`);
                return;
            }

            // ==================== GRUP TOOLS ====================

            // .histori [kategori] — siapa ganti nama/foto/deskripsi/setelan grup, dll.
            // Reply sebuah chat + .histori = perubahan yang waktunya paling deket sama chat itu.
            if (/^\.(histori|riwayat)(\s|$)/.test(lower)) {
                if (!isGroup) { await balas('👥 Ini cuma bisa di grup.'); return; }
                const arg = lower.split(/\s+/)[1] || '';

                // .histori ambil [putaran] — tarik chat lama dari HP utama nomor bot
                if (arg === 'ambil') {
                    if (!(isOwner || isAdmin)) { await balas('🙅 Ini khusus admin grup'); return; }
                    if (_tungguRiwayat.size) { await balas('⏳ Lagi ngambil riwayat grup lain, tunggu bentar ya.'); return; }
                    const cdAmbil = cooldown(jidChat, 'historiambil', 120);
                    if (cdAmbil) { await balas(tunggu(cdAmbil)); return; }
                    if (!historiJangkar.get(jidChat)) { await balas('🤷 Belum ada chat grup ini yang kecatat buat patokan. Coba lagi abis ada yang ngechat.'); return; }
                    const putaran = Math.min(10, Math.max(1, parseInt(lower.split(/\s+/)[2], 10) || 3));
                    await balas(`⏳ Lagi minta chat lama grup ini ke HP utama nomor bot (${putaran}x50 pesan)... bisa sampai semenit per putaran.`);
                    try {
                        const r = await ambilHistoriLama(sock, jidChat, putaran);
                        const j = historiJangkar.get(jidChat);
                        if (!r.putaran) {
                            await balas('🤷 HP utama nomor bot gak jawab permintaan riwayatnya.\n> kemungkinan HP-nya lagi offline, atau WA gak ngizinin buat perangkat tertaut ini');
                        } else if (!r.pesan) {
                            await balas(`🤷 HP utama jawab, tapi gak ada chat yang lebih lama lagi${j ? ` dari ${fmtWaktu(j.t)}` : ''}.\n> riwayatnya udah mentok, atau chat lamanya udah kehapus di HP itu`);
                        } else {
                            await balas(kartu('AMBIL RIWAYAT', [
                                `📥 *${r.pesan}* chat lama diterima (${r.putaran} putaran)`,
                                `🔎 *${r.baru}* perubahan grup baru kecatat`,
                                j && `⏮ Udah mundur sampai *${fmtWaktu(j.t)}*`,
                                r.timeout && '⚠️ Putaran terakhir gak dijawab HP utama, berhenti di situ',
                            ], 'lihat hasilnya pakai .histori · ulangi .histori ambil buat mundur lagi'));
                        }
                    } catch (e) { await balas(gagal(e, 'minta riwayat')); }
                    return;
                }

                // .histori [semua] [kategori] — "semua" = tampilin semua yang kecatat, bukan cuma 10 terakhir
                const argKat = lower.split(/\s+/).slice(1).filter(a => a !== 'semua');
                const tampilSemua = argKat.length !== lower.split(/\s+/).length - 1;
                const kat = argKat[0] ? HISTORI_FILTER[argKat[0]] : null;
                if (argKat.length > 1 || (argKat[0] && !kat)) {
                    await balas(caraPakai('.histori [semua] [nama/foto/deskripsi/setelan/member/admin]', 'Reply sebuah chat + .histori = perubahan yang paling deket sama waktu chat itu · admin: .histori ambil = tarik riwayat lama'));
                    return;
                }
                // Nama & deskripsi terakhir + pembuat grup dari info grup server WA (bisa lama).
                try { historiDariMeta(jidChat, await getGroupMeta(sock, jidChat)); } catch {}
                const semua = (historiData[jidChat] || []).filter(e => !kat || HISTORI_KAT[e.tipe] === kat);
                const label = kat ? ` (${kat})` : '';
                if (!semua.length) {
                    await balas(`🤷 Belum ada perubahan grup${label} yang kecatat.\n> admin bisa coba .histori ambil buat narik riwayat lama dari HP utama nomor bot`);
                    return;
                }
                const ci = mc.extendedTextMessage?.contextInfo;
                const qid = ci?.quotedMessage ? ci.stanzaId : null;
                let t0 = null, pilih, judul, catatan = '';
                if (qid) {
                    t0 = historiIdx.get(jidChat)?.get(qid) ?? null;
                    if (t0 == null) { const raw = rawMsgCache.get(qid); if (raw) t0 = detikPesan(raw); }
                }
                if (t0 != null) {
                    // 5 perubahan yang waktunya paling deket sama chat yang di-reply, ditampilin urut waktu.
                    pilih = [...semua].sort((a, b) => Math.abs(a.t - t0) - Math.abs(b.t - t0)).slice(0, 5).sort((a, b) => a.t - b.t);
                    judul = `HISTORI DEKET CHAT ITU${label}`;
                    catatan = `chat yang di-reply dikirim ${fmtWaktu(t0)}`;
                } else if (tampilSemua) {
                    // Semua yang kecatat, dipecah 40 per pesan biar gak kepanjangan.
                    const cdSemua = cooldown(jidChat, 'historisemua', 60);
                    if (cdSemua) { await balas(tunggu(cdSemua)); return; }
                    const bagian = [];
                    for (let i = 0; i < semua.length; i += 40) bagian.push(semua.slice(i, i + 40));
                    for (const [i, isi] of bagian.entries()) {
                        const mentions = [], baris = [];
                        for (const e of isi) { const h = teksHistori(e); mentions.push(...h.mentions); baris.push(`▸ *${fmtWaktu(e.t)}*`, `   ${h.teks}`); }
                        const s = await sock.sendMessage(jidChat, {
                            text: kartu(`HISTORI GRUP${label}${bagian.length > 1 ? ` (${i + 1}/${bagian.length})` : ''}`, baris,
                                i === bagian.length - 1 ? `${semua.length} perubahan kecatat` : ''),
                            mentions: [...new Set(mentions)],
                        }, i === 0 ? { quoted: msg } : {});
                        logBot(s);
                    }
                    return;
                } else {
                    pilih = semua.slice(-10);
                    judul = `HISTORI GRUP${label}`;
                    catatan = qid ? 'waktu chat yang di-reply gak kecatat (kelamaan / sebelum fitur ini aktif), jadi ini 10 perubahan terakhir'
                                  : `${semua.length} perubahan kecatat${semua.length > 10 ? ' · .histori semua buat lihat semuanya' : ''} · reply chat + .histori buat cari yang deket chat itu`;
                }
                const mentions = [];
                const baris = [];
                for (const e of pilih) {
                    const h = teksHistori(e);
                    mentions.push(...h.mentions);
                    const rel = t0 != null ? ` · ${e.t === t0 ? 'pas' : selisihWaktu(e.t - t0) + (e.t < t0 ? ' sebelum' : ' sesudah')} chat itu` : '';
                    baris.push(`▸ *${fmtWaktu(e.t)}*${rel}`, `   ${h.teks}`);
                }
                const s = await sock.sendMessage(jidChat, { text: kartu(judul, baris, catatan), mentions: [...new Set(mentions)] }, { quoted: msg });
                logBot(s);
                return;
            }

            // .kick @user — kick member grup (admin only)
            if (lower.startsWith('.kick') && isGroup && (isOwner || isAdmin)) {
                const mentioned = mc.extendedTextMessage?.contextInfo?.mentionedJid || [];
                const quotedParticipant = mc.extendedTextMessage?.contextInfo?.participant;
                const targets = mentioned.length ? mentioned : (quotedParticipant ? [quotedParticipant] : []);
                if (!targets.length) { await balas('💡 *Cara pakai:* `.kick @orangnya`, atau reply pesannya terus ketik .kick'); return; }
                let kicked = 0; const errs = [];
                for (const t of targets) {
                    try { await groupAct(sock, jidChat, [t], 'remove'); kicked++; }
                    catch (e) { errs.push(e.message); }
                }
                await balas(`👋 ${kicked} orang dikeluarin${errs.length ? `, ${errs.length} gagal\n> ${errs[0]}` : ''}`);
                return;
            }

            // .add [nomor] — add member ke grup (admin only)
            if (lower.startsWith('.add ') && isGroup && (isOwner || isAdmin)) {
                const numRaw = text.slice(5).trim().replace(/\D/g, '');
                if (!numRaw) { await balas('💡 *Cara pakai:* `.add <nomor>`\nContoh: .add 08123456789'); return; }
                const jid = (numRaw.startsWith('0') ? '62' + numRaw.slice(1) : numRaw) + '@s.whatsapp.net';
                try {
                    await groupAct(sock, jidChat, [jid], 'add');
                    await balas(`👋 ${numRaw} udah aku masukin, sambut dong!`);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .promote @user — jadikan admin (owner only)
            if (lower.startsWith('.promote') && isGroup && isOwner) {
                const mentioned = mc.extendedTextMessage?.contextInfo?.mentionedJid || [];
                if (!mentioned.length) { await balas('💡 *Cara pakai:* `.promote @orangnya`'); return; }
                try {
                    await groupAct(sock, jidChat, mentioned, 'promote');
                    await balas(`⬆️ ${mentioned.length} orang naik pangkat jadi admin`);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .demote @user — cabut admin (owner only)
            if (lower.startsWith('.demote') && isGroup && isOwner) {
                const mentioned = mc.extendedTextMessage?.contextInfo?.mentionedJid || [];
                if (!mentioned.length) { await balas('💡 *Cara pakai:* `.demote @orangnya`'); return; }
                try {
                    await groupAct(sock, jidChat, mentioned, 'demote');
                    await balas(`⬇️ ${mentioned.length} orang turun pangkat, udah bukan admin`);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .groupinfo — info detail grup
            if (lower === '.groupinfo' && isGroup) {
                try {
                    const meta  = await sock.groupMetadata(jidChat);
                    const admins = meta.participants.filter(p => p.admin).length;
                    const created = meta.creation ? new Date(meta.creation * 1000).toLocaleDateString('id-ID') : '-';
                    await balas(
                        kartu(meta.subject.toUpperCase(), [
                            `👥 Member  *${meta.participants.length}*  ·  👑 Admin  *${admins}*`,
                            `📅 Dibuat  ${created}`,
                            `🆔 \`${jidChat}\``,
                            meta.desc && '',
                            meta.desc && `📝 ${meta.desc.slice(0, 700)}`,
                        ])
                    );
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .tagall — tag semua member grup (admin only)
            if (lower === '.tagall' && isGroup && (isOwner || isAdmin)) {
                try {
                    const meta    = await sock.groupMetadata(jidChat);
                    const members = meta.participants.map(p => p.id);
                    const tags    = members.map(j => `@${jidUser(j)}`).join(' ');
                    await sock.sendMessage(jidChat, { text: `📢 *Woy, kumpul semua!*\n\n${tags}`, mentions: members }, { quoted: msg });
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .listmember — daftar semua member grup
            if (lower === '.listmember' && isGroup) {
                try {
                    const meta    = await sock.groupMetadata(jidChat);
                    const members = meta.participants;
                    let out = `╭─ *MEMBER GRUP (${members.length})* ─────────\n`;
                    members.forEach((p, i) => {
                        const badge = p.admin === 'superadmin' ? ' 👑' : p.admin === 'admin' ? ' ⭐' : '';
                        out += `│ ${String(i+1).padStart(2, '0')}. ${fmtJidNum(p.id)}${badge}\n`;
                    });
                    await balas(out.slice(0, 3900) + '╰──────────────────────\n> 👑 pembuat grup · ⭐ admin');
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .setdesc [teks] — ganti deskripsi grup (admin only)
            if (lower.startsWith('.setdesc ') && isGroup && (isOwner || isAdmin)) {
                const desc = text.slice(9).trim();
                try {
                    await sock.groupUpdateDescription(jidChat, desc);
                    await balas('📝 Deskripsi grup udah diganti');
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // .setname [teks] — ganti nama grup (admin only)
            if (lower.startsWith('.setname ') && isGroup && (isOwner || isAdmin)) {
                const name = text.slice(9).trim();
                if (!name) { await balas('💡 *Cara pakai:* `.setname <nama baru>`'); return; }
                try {
                    await sock.groupUpdateSubject(jidChat, name);
                    await balas(`✏️ Nama grup sekarang *${name}*`);
                } catch (e) { await balas(gagal(e)); }
                return;
            }

            // ── Fallback: command dikenal tapi gak ada handler yang jalan ──
            // (mis. ".yt" tanpa link, ".blur" tanpa foto, ".kick" oleh member biasa)
            {
                const word  = lower.split(/\s+/)[0];
                const usage = word.startsWith('.') ? MENU_USAGE.get(word) : null;
                if (usage) {
                    let note = '';
                    if (/\(owner\)/.test(usage.desc) && !isOwner)       note = '🙅 Ini khusus owner bot';
                    else if (usage.sec === 'grup' && !isGroup)           note = '👥 Ini cuma bisa di grup';
                    else if (usage.sec === 'grup' && !(isOwner || isAdmin)
                             && !['.listmember', '.groupinfo', '.warnlist', '.groupset'].includes(word)) note = '🙅 Ini khusus admin grup';
                    else if (/\(admin\)/.test(usage.desc) && !(isOwner || isAdmin)) note = '🙅 Ini khusus admin grup';
                    else if (['sticker', 'img', 'vid'].includes(usage.sec) && !['.brat', '.stickerly', '.stt', '.getpp', '.qr', '.ss'].includes(word))
                        note = '📎 Kirim medianya pakai caption perintah ini, atau reply medianya terus ketik perintahnya';
                    await balas(`💡 *Cara pakai:* \`${usage.usage}\`\n> ${usage.desc}${note ? '\n\n' + note : ''}`);
                    return;
                }
            }


        } catch (err) { console.error('Handler error:', err); }
    };

    // Pola dari example.ts resmi Baileys:
    //  - type 'notify' = pesan baru real-time → diproses.
    //  - type 'append' = pesan yang dikirim bot sendiri, atau pesan yang numpuk
    //    selama bot offline → TIDAK diproses (cuma disimpan buat getMessage), biar
    //    bot gak bales rentetan command lama tiap habis reconnect.
    //  - Satu event bisa bawa beberapa pesan → semuanya diproses, bukan cuma [0].
    // Catat atribut stanza mentah (lihat stanzaAttrPut). Listener tambahan ini
    // cuma baca, gak ganggu handler Baileys sendiri.
    sock.ws.on('CB:message', (node) => { try { stanzaAttrPut(node); } catch {} });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        for (const m of messages) if (m?.message) rawMsgPut(m);
        // Perubahan grup datang sebagai 'append' tanpa isi pesan → dicatat di sini,
        // sebelum disaring. Waktu kirim pesan grup juga dicatat buat .histori + reply.
        for (const m of messages) historiCatat(m);
        if (type !== 'notify') return;
        await Promise.all(messages.map(handleIncoming));
    });
}

startBot();









