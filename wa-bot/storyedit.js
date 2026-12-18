'use strict';
// ============================================================
//  STORY EDIT — video story 9:16 dari foto/video user (.storyedit)
// ------------------------------------------------------------
//  Semua dirender pakai ffmpeg aja (gak butuh browser/canvas), biar jalan
//  di Termux. Alurnya 2 tahap:
//   1) Siapin lapisan statis (PNG transparan): bingkai, baris tag, judul,
//      "storytelling by", kolom cari, kartu foto, bar musik. Bentuk bulat
//      (kotak sudut tumpul, pil, lingkaran) digambar pakai rumus jarak (SDF)
//      di filter geq — sekali per lapisan, bukan per frame.
//   2) Satu proses ffmpeg nyusun semuanya di atas latar (video user atau
//      foto yang digeser pelan), tiap lapisan muncul bergantian (fade +
//      geser), teks pencarian diketik per huruf, ada efek glitch di akhir.
//  Teks dari user selalu lewat textfile (expansion=none), gak pernah masuk
//  ke string filter — jadi karakter apa pun aman & tampil apa adanya.
// ============================================================
const fs   = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const W = 720, H = 1280, FPS = 30;
const FONT_DIR    = path.join(__dirname, 'assets', 'fonts');
const F_JUDUL     = path.join(FONT_DIR, 'Anton-Regular.ttf');
const F_SKRIP     = path.join(FONT_DIR, 'PinyonScript-Regular.ttf');
const F_SERIF     = path.join(FONT_DIR, 'DMSerifDisplay-Italic.ttf');
const F_SANS      = path.join(FONT_DIR, 'Arimo.ttf');

const DURASI_MIN = 3, DURASI_MAKS = 15;
const BATAS = { judul: 40, tag: 18, by: 24, cari: 26, audio: 40, atas: 12 };

// ffmpeg tanpa shell: argumen dikirim apa adanya (gak ada quoting shell).
function ff(args) {
    return new Promise((res, rej) => execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args],
        { maxBuffer: 64 * 1024 * 1024 }, (e, o, er) => e ? rej(new Error(String(er || e.message).trim())) : res()));
}
function ffprobeDur(file) {
    return new Promise((res) => execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
        (e, o) => res(e ? 0 : (parseFloat(o) || 0))));
}
function adaAudio(file) {
    return new Promise((res) => execFile('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index', '-of', 'csv=p=0', file],
        (e, o) => res(!e && String(o).trim() !== '')));
}

// Emoji & simbol gambar gak ada di font mana pun di sini (jadi kotak kosong),
// jadi dibuang. Spasi berlebih dirapihin.
const bersih = (s, max) => String(s ?? '')
    .replace(/\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
    .replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);

const KUNCI = {
    judul: 'judul', title: 'judul', tags: 'tags', tag: 'tags', by: 'by', oleh: 'by',
    search: 'cari', cari: 'cari', audio: 'audio', lagu: 'audio', mulai: 'mulai', start: 'mulai',
    durasi: 'durasi', duration: 'durasi', atas: 'atas',
};

/** "1:05" / "65" / "1.05" → detik. NaN kalau gak kebaca. */
function parseWaktu(s) {
    const t = String(s || '').trim().replace('.', ':');
    if (/^\d+$/.test(t)) return +t;
    const m = t.match(/^(\d+):([0-5]?\d)$/);
    return m ? (+m[1]) * 60 + (+m[2]) : NaN;
}

/**
 * Baca teks command. Baris pertama = judul (boleh "judul | tag1, tag2, tag3"),
 * baris berikutnya "kunci: isi" (tags/by/search/audio/mulai/durasi/atas).
 * @returns {{ok:true, opsi:object} | {ok:false, err:string}}
 */
function parseStoryEdit(teks) {
    const baris = String(teks || '').split('\n');
    const pertama = baris.shift().replace(/^\S+\s*/, '');   // buang ".storyedit"
    const o = { judul: '', tags: [], by: '', cari: '', audio: '', mulai: 0, durasi: 0, atas: 'The' };
    const isi = {};
    const pakai = (line) => {
        const m = line.match(/^\s*([a-zA-Z]+)\s*:\s*(.*)$/);
        if (m && KUNCI[m[1].toLowerCase()]) { isi[KUNCI[m[1].toLowerCase()]] = m[2].trim(); return true; }
        return false;
    };
    if (!pakai(pertama)) {
        const [j, t] = pertama.split('|');
        isi.judul = (j || '').trim();
        if (t !== undefined && t.trim()) isi.tags = t.trim();
    }
    for (const b of baris) if (b.trim()) pakai(b);

    let judul = bersih(isi.judul, 200);
    // Judul "the waterfall vibes" → "The" kecil di atas + WATERFALL VIBES.
    const mThe = judul.match(/^the\s+(.+)$/i);
    if (mThe) judul = mThe[1];
    if (!judul) return { ok: false, err: 'judul' };
    if (judul.length > BATAS.judul) return { ok: false, err: `Judulnya kepanjangan (maks ${BATAS.judul} huruf).` };
    o.judul = judul.toUpperCase();

    if (isi.tags) o.tags = isi.tags.split(/[,|]/).map(t => bersih(t, BATAS.tag)).filter(Boolean).slice(0, 3);
    if (isi.by) o.by = bersih(isi.by, BATAS.by);
    // Teks pencarian default = judul; kalau kepanjangan dipotong di batas kata.
    o.cari = isi.cari ? bersih(isi.cari, BATAS.cari) : (() => {
        const j = judul.toLowerCase();
        if (j.length <= BATAS.cari) return j;
        const cut = j.slice(0, BATAS.cari + 1);
        return (cut.lastIndexOf(' ') > 8 ? cut.slice(0, cut.lastIndexOf(' ')) : cut.slice(0, BATAS.cari)).trim();
    })();
    o.audio = bersih(isi.audio, BATAS.audio);
    if (isi.atas !== undefined) o.atas = /^(-|kosong|none|off)?$/i.test(isi.atas.trim()) ? '' : bersih(isi.atas, BATAS.atas);
    if (isi.mulai) {
        const d = parseWaktu(isi.mulai);
        if (!Number.isFinite(d)) return { ok: false, err: 'Format *mulai:* salah. Contoh: mulai: 1:05 (menit:detik) atau mulai: 65' };
        o.mulai = d;
    }
    if (isi.durasi) {
        const d = parseFloat(String(isi.durasi).replace(',', '.'));
        if (!Number.isFinite(d) || d < DURASI_MIN || d > DURASI_MAKS) return { ok: false, err: `Durasi harus ${DURASI_MIN}–${DURASI_MAKS} detik.` };
        o.durasi = d;
    }
    return { ok: true, opsi: o };
}

// ---------- rumus bentuk buat geq ----------
const n = (v) => (Math.round(v * 100) / 100).toString();
// Jarak bertanda (negatif = di dalam) ke kotak sudut tumpul, disimpan di st(0).
function sdKotak(x, y, w, h, r) {
    const cx = x + w / 2, cy = y + h / 2;
    return `st(1,abs(X-${n(cx)})-${n(w / 2 - r)});st(2,abs(Y-${n(cy)})-${n(h / 2 - r)});` +
           `st(0,hypot(max(ld(1),0),max(ld(2),0))+min(max(ld(1),ld(2)),0)-${n(r)})`;
}
const isiA  = '(clip(0.5-ld(0),0,1))';                                   // bagian dalam
const garisA = (t) => `(clip(${n(t / 2 + 0.5)}-abs(ld(0)+${n(t / 2)}),0,1))`; // garis tepi (ke dalam)

// geq ngitung tiap kanal terpisah (register gak nyambung antar kanal), jadi
// rumus SDF ditulis ulang di tiap kanal.
function geqPilLengkap(w, h, r, isiAlpha, garis, garisAlpha) {
    const sd = sdKotak(0, 0, w, h, r);
    const g = `${garisA(garis)}*${garisAlpha}`, f = `${isiA}*${isiAlpha}`;
    const al = `(${g}+${f}*(1-${g}))`;
    const warna = `255*(${g})/max(${al},0.001)`;
    return `geq=r='${sd};${warna}':g='${sd};${warna}':b='${sd};${warna}':a='${sd};255*${al}'`;
}

// ---------- tata letak ----------
const BINGKAI = { x: 24, y: 24, w: W - 48, h: H - 48, r: 46, t: 3 };
const KARTU5 = [ // dari belakang ke depan
    { w: 150, h: 196, cx: 360 - 232, top: 10,  rot: -9, fx: 0.0 },
    { w: 150, h: 196, cx: 360 + 232, top: 10,  rot: 9,  fx: 1.0 },
    { w: 176, h: 232, cx: 360 - 128, top: 64,  rot: -4, fx: 0.2 },
    { w: 176, h: 232, cx: 360 + 128, top: 64,  rot: 4,  fx: 0.8 },
    { w: 232, h: 304, cx: 360,       top: 104, rot: 0,  fx: 0.5 },
];
const KARTU3 = [KARTU5[2], KARTU5[3], KARTU5[4]];
const URUT_MUNCUL5 = [4, 2, 3, 0, 1]; // index KARTU → urutan muncul (tengah dulu)

/**
 * Render video story edit.
 * @param {object} p
 * @param {string[]} p.gambar   path foto (boleh kosong kalau ada video)
 * @param {string|null} p.video path video (jadi latar & kartu tengah yang gerak)
 * @param {{path:string, mulai:number}|null} p.audio lagu (null = suara asli video)
 * @param {object} p.opsi       hasil parseStoryEdit
 * @param {string} p.out        path mp4 hasil
 * @param {string} p.kerja      folder kerja sementara (dihapus pemanggil)
 * @param {Function} p.ukur     ukurTeks(list, font, size) dari bot.js
 * @param {string} p.yAlign     hasil dtYAlign() bot.js (':y_align=font' atau '') — WAJIB sama
 *                              dengan yang dipakai ukur, karena offset y hasil ukur
 *                              relatif ke mode itu
 * @returns {Promise<{durasi:number}>}
 */
async function renderStoryEdit(p) {
    const { opsi, kerja, ukur } = p;
    const ya = p.yAlign || '';
    const f = (nama) => path.join(kerja, nama);
    const tulis = (nama, isi) => { const fp = f(nama); fs.writeFileSync(fp, String(isi)); return fp; };
    // Path di sini cuma folder kerja (mkdtemp di folder bot) & font repo — gak ada
    // kutip di dalamnya, jadi cukup dibungkus kutip kayak dtFont() di bot.js.
    const q = (fp) => `'${fp}'`;
    const font = (fp) => fs.existsSync(fp) ? `fontfile=${q(fp)}:` : '';
    const teks = (fp) => `textfile=${q(fp)}:expansion=none`;

    // ---- durasi ----
    let durVideo = p.video ? await ffprobeDur(p.video) : 0;
    if (p.video && durVideo <= 0.3) throw new Error('videonya gak kebaca (durasi 0)');
    let D = opsi.durasi || (p.video ? Math.min(Math.max(durVideo, 6), 10) : 8);
    D = Math.min(Math.max(D, DURASI_MIN), DURASI_MAKS);
    const k = Math.min(1, D / 6);         // durasi pendek → animasi dipadetin
    const T = {
        tag: 0.25 * k, judul: 0.5 * k, sub: 0.85 * k, cari: 1.1 * k,
        ketik: 1.35 * k, kartu: 1.6 * k, player: 2.1 * k,
    };

    // ---- gambar buat kartu ----
    const sumber = [...p.gambar];
    if (p.video) {
        // Ambil beberapa frame dari video buat ngisi kartu yang kosong.
        const butuh = Math.max(0, 5 - sumber.length);
        const ambil = Math.min(durVideo, D + 4);
        for (let i = 0; i < butuh; i++) {
            const at = ambil * (i + 0.5) / butuh;
            const fp = f(`fr${i}.jpg`);
            await ff(['-ss', n(at), '-i', p.video, '-frames:v', '1', '-q:v', '3', fp]).catch(() => {});
            if (fs.existsSync(fp)) sumber.push(fp);
        }
    }
    if (!sumber.length) throw new Error('gak ada gambar/video yang bisa dipakai');
    const layout = (sumber.length >= 4 || p.video) ? KARTU5 : KARTU3;
    const urut   = layout === KARTU5 ? URUT_MUNCUL5 : [2, 0, 1];
    const live   = !!p.video;                  // kartu paling depan = video yang lagi jalan

    // ---- ukur teks ----
    // Judul 1 baris kalau masih bisa gede (≥ 84px di lebar 600); kalau gak,
    // dipotong 2 baris yang panjangnya paling seimbang.
    const REF = 100, LEBAR = 600;
    let judulBaris = [opsi.judul];
    let ukurJudul = await ukur(judulBaris, F_JUDUL, REF);
    const kata = opsi.judul.split(' ');
    if (kata.length > 1 && REF * LEBAR / (ukurJudul[0]?.w || 1e9) < 84) {
        let best = null;
        for (let i = 1; i < kata.length; i++) {
            const a = kata.slice(0, i).join(' '), b = kata.slice(i).join(' ');
            const sk = Math.max(a.length, b.length);
            if (!best || sk < best.sk) best = { sk, l: [a, b] };
        }
        judulBaris = best.l;
        ukurJudul = await ukur(judulBaris, F_JUDUL, REF);
    }
    const lebarMaks = Math.max(...ukurJudul.map(m => m ? m.w : 400));
    const sizeJudul = Math.floor(Math.min(judulBaris.length > 1 ? 104 : 124, REF * LEBAR / lebarMaks));
    const skala = sizeJudul / REF;
    const mJudul = ukurJudul.map(m => m ? { w: m.w * skala, h: m.h * skala, x: m.x * skala, y: m.y * skala }
                                         : { w: 300, h: sizeJudul * 0.75, x: 0, y: sizeJudul * 0.2 });
    const tagSize = 30;
    const mTag = opsi.tags.length ? await ukur(opsi.tags, F_SERIF, tagSize) : [];
    const subSize = 26;
    const subTeks = opsi.by ? `storytelling by ${opsi.by}` : '';
    const mSub = subTeks ? (await ukur([subTeks], F_SERIF, subSize))[0] : null;
    const atasSize = 84;
    const mAtas = opsi.atas ? (await ukur([opsi.atas], F_SKRIP, atasSize))[0] : null;

    // ---- posisi vertikal ----
    const yTag = 76;                                   // tengah baris tag
    const yJudulTop = opsi.atas ? 214 : 160;           // garis atas tinta judul baris 1
    const gapBaris = Math.round(sizeJudul * 0.1);
    let y = yJudulTop;
    const posJudul = mJudul.map((m) => { const r = { x: Math.round((W - m.w) / 2 - m.x), y: Math.round(y - m.y), w: m.w, h: m.h }; y += m.h + gapBaris; return r; });
    const judulBawah = y - gapBaris;
    const xJudulKiri = Math.min(...posJudul.map((r, i) => r.x + mJudul[i].x));
    const ySub = judulBawah + 22;
    const subBawah = mSub ? ySub + mSub.h : judulBawah;
    const CARI = { w: 420, h: 60 };
    CARI.x = Math.round((W - CARI.w) / 2); CARI.y = Math.round(subBawah + 30);
    const PLAYER = { w: 600, h: 96, x: 60, y: H - 48 - 96 - 40 };
    // Kumpulan kartu (tinggi ±420) ditaruh di tengah antara kolom cari & bar musik.
    const ruangAtas = CARI.y + CARI.h + 30, ruangBawah = PLAYER.y - 30;
    const kartuTop = Math.round(ruangAtas + Math.max(0, (ruangBawah - ruangAtas - 420) / 2));

    // ---- 1) lapisan statis ----
    const job = [];
    // a) bingkai + gradasi gelap atas/bawah (biar teks kebaca di video terang)
    const fBingkai = f('bingkai.png');
    {
        const b = BINGKAI;
        const sd = sdKotak(b.x, b.y, b.w, b.h, b.r);
        const grad = `(0.62*pow(clip(1-Y/560,0,1),1.6)+0.7*pow(clip((Y-760)/520,0,1),1.5))`;
        const ring = `${garisA(b.t)}*0.92`;
        const al = `(${ring}+${grad}*(1-${ring}))`;
        const warna = `255*${ring}/max(${al},0.001)`;
        job.push(ff(['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:d=0.04`, '-vf',
            `format=rgba,geq=r='${sd};${warna}':g='${sd};${warna}':b='${sd};${warna}':a='${sd};255*${al}'`,
            '-frames:v', '1', fBingkai]));
    }
    // b) baris tag: "Healing (Nature) Escape" — tag tengah dikasih pil
    const fTag = opsi.tags.length ? f('tag.png') : null;
    if (fTag) {
        const LH = 70, padPil = 16, sela = 26;
        const lebar = mTag.map((m, i) => (m ? m.w : opsi.tags[i].length * 14) + (i === 1 ? padPil * 2 : 0));
        const total = lebar.reduce((a, b) => a + b, 0) + sela * (lebar.length - 1);
        let x = (W - total) / 2;
        const dt = [];
        let pil = '';
        opsi.tags.forEach((t, i) => {
            const m = mTag[i] || { w: lebar[i], h: tagSize * 0.7, x: 0, y: tagSize * 0.25 };
            const tf = tulis(`tag${i}.txt`, t);
            const isPil = i === 1;
            const tx = x + (isPil ? padPil : 0) - m.x;
            // tengah tinta di LH/2
            const ty = LH / 2 - m.h / 2 - m.y;
            dt.push(`drawtext=${font(F_SERIF)}${teks(tf)}:fontsize=${tagSize}:fontcolor=white@0.92:x=${n(tx)}:y=${n(ty)}${ya}`);
            if (isPil) {
                const pw = lebar[i], ph = 44;
                pil = { x: x, y: (LH - ph) / 2, w: pw, h: ph };
            }
            x += lebar[i] + sela;
        });
        const chain = [`format=rgba`];
        if (pil) {
            const sd = sdKotak(pil.x, pil.y, pil.w, pil.h, pil.h / 2);
            chain.push(`geq=r=255:g=255:b=255:a='${sd};255*${garisA(2)}*0.9'`);
        } else chain.push(`geq=r=255:g=255:b=255:a=0`);
        job.push(ff(['-f', 'lavfi', '-i', `color=c=white:s=${W}x${LH}:d=0.04`, '-vf', [...chain, ...dt].join(','), '-frames:v', '1', fTag]));
    }
    // c) judul ("The" skrip + judul besar)
    const fJudul = f('judul.png');
    const JUDUL_H = Math.ceil(judulBawah + 30);
    {
        const dt = [];
        posJudul.forEach((r, i) => {
            const tf = tulis(`judul${i}.txt`, judulBaris[i]);
            dt.push(`drawtext=${font(F_JUDUL)}${teks(tf)}:fontsize=${sizeJudul}:fontcolor=white:x=${r.x}:y=${r.y}${ya}:shadowcolor=black@0.35:shadowx=0:shadowy=4`);
        });
        if (mAtas) {
            const tf = tulis('atas.txt', opsi.atas);
            // "The" nempel di kiri atas judul, sedikit numpuk ke huruf pertama.
            const ax = Math.max(44, xJudulKiri - 30) - mAtas.x;
            const ay = yJudulTop - mAtas.h * 1.04 - mAtas.y;
            dt.push(`drawtext=${font(F_SKRIP)}${teks(tf)}:fontsize=${atasSize}:fontcolor=white:x=${n(ax)}:y=${n(ay)}${ya}:shadowcolor=black@0.55:shadowx=0:shadowy=3`);
        }
        job.push(ff(['-f', 'lavfi', '-i', `color=c=black@0:s=${W}x${JUDUL_H}:d=0.04`, '-vf', ['format=rgba,colorchannelmixer=aa=0', ...dt].join(','), '-frames:v', '1', fJudul]));
    }
    // d) "storytelling by ..."
    const fSub = mSub ? f('sub.png') : null;
    if (fSub) {
        const tf = tulis('sub.txt', subTeks);
        const SH = Math.ceil(mSub.h + 20);
        job.push(ff(['-f', 'lavfi', '-i', `color=c=black@0:s=${W}x${SH}:d=0.04`, '-vf',
            `format=rgba,colorchannelmixer=aa=0,drawtext=${font(F_SERIF)}${teks(tf)}:fontsize=${subSize}:fontcolor=white@0.95:shadowcolor=black@0.5:shadowx=0:shadowy=2:x=${n(xJudulKiri + 4 - mSub.x)}:y=${n(10 - mSub.y)}${ya}`,
            '-frames:v', '1', fSub]));
    }
    // e) kolom cari (pil + ikon kaca pembesar); teksnya diketik di tahap 2
    const fCari = f('cari.png');
    {
        const { w, h } = CARI;
        const pil = geqPilLengkap(w, h, h / 2, 0.55, 2, 0.75);
        // ikon: lingkaran (pusat 30,27 r 9) + gagang diagonal
        const ikon = `st(5,clip(1.9-abs(hypot(X-30,Y-27)-9),0,1));` +
                     `st(6,if(between((X+Y)/2-${n((36.5 + 33.5) / 2)},0,6.5),clip(2.2-abs(X-Y-3)/1.414,0,1),0));max(ld(5),ld(6))`;
        job.push(ff(['-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:d=0.04`, '-filter_complex',
            `format=rgba,${pil}[p];color=c=white:s=${w}x${h}:d=0.04,format=rgba,geq=r=255:g=255:b=255:a='255*(${ikon})'[i];[p][i]overlay=0:0:format=auto`,
            '-frames:v', '1', fCari]));
    }
    // f) kartu foto (sudut tumpul, pinggiran putih, bayangan, miring)
    const MARGIN = 24, TEPI = 5;
    const kartu = layout.map((L, i) => ({ ...L, src: sumber[i % sumber.length], file: f(`kartu${i}.png`) }));
    const depan = kartu.length - 1;
    kartu.forEach((c, i) => {
        const bw = c.w + TEPI * 2, bh = c.h + TEPI * 2;
        const sdDalam = sdKotak(0, 0, c.w, c.h, 16), sdLuar = sdKotak(0, 0, bw, bh, 20);
        const a = `${c.rot}*PI/180`;
        const gambar = live && i === depan
            ? `nullsrc=s=${c.w}x${c.h}:d=0.04,format=rgba,geq=r=0:g=0:b=0:a=0[img]`   // lubang: video diisi di tahap 2
            : `[0:v]scale=${c.w}:${c.h}:force_original_aspect_ratio=increase,crop=${c.w}:${c.h}:(iw-ow)*${c.fx}:(ih-oh)*0.5,` +
              `format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${sdDalam};255*${isiA}'[img]`;
        const fc = [
            gambar,
            `color=c=white:s=${bw}x${bh}:d=0.04,format=rgba,geq=r=255:g=255:b=255:a='${sdLuar};255*${isiA}'[bd]`,
            `[bd][img]overlay=${TEPI}:${TEPI}:format=auto,pad=iw+${MARGIN * 2}:ih+${MARGIN * 2}:${MARGIN}:${MARGIN}:color=black@0,split[c1][c2]`,
            `[c2]geq=r=0:g=0:b=0:a='alpha(X,Y)*0.5',boxblur=10:1[sh]`,
            `[sh][c1]overlay=0:-7:format=auto,rotate=${a}:c=none:ow=rotw(${a}):oh=roth(${a})`,
        ].join(';');
        const inp = live && i === depan ? [] : ['-i', c.src];
        job.push(ff([...inp, '-filter_complex', fc, '-frames:v', '1', c.file]));
    });
    // topeng kartu video (abu-abu: putih = kelihatan)
    const kartuLive = live ? kartu[depan] : null;
    const fTopeng = live ? f('topeng.png') : null;
    if (live) {
        const sd = sdKotak(0, 0, kartuLive.w, kartuLive.h, 16);
        job.push(ff(['-f', 'lavfi', '-i', `color=c=black:s=${kartuLive.w}x${kartuLive.h}:d=0.04`, '-vf',
            `format=gray,geq=lum='${sd};255*${isiA}'`, '-frames:v', '1', fTopeng]));
    }
    // g) bar musik: thumbnail, judul lagu / nama, "suara asli", ikon next
    const fPlayer = f('player.png');
    {
        const { w, h } = PLAYER;
        const pil = geqPilLengkap(w, h, 26, 0.5, 2, 0.6);
        // Baris 1: judul lagu (kalau pakai lagu) atau nama pembuat; baris 2 keterangannya.
        const T1 = opsi.audio || opsi.by || 'suara asli';
        const T2 = opsi.audio ? (opsi.by ? `by ${opsi.by}` : '') : (opsi.by ? 'suara asli' : '');
        // Muat ±26 huruf sebelum ikon; lebih dari itu dipotong di batas kata + "…".
        const pendek = (t, max = 26) => t.length <= max ? t
            : (t.slice(0, max).lastIndexOf(' ') > 10 ? t.slice(0, t.slice(0, max).lastIndexOf(' ')) : t.slice(0, max - 1)).trim() + '…';
        const t1 = tulis('pl1.txt', pendek(T1)), t2 = tulis('pl2.txt', pendek(T2));
        const th = 60, tx = 18, ty = (h - th) / 2;
        const sdThumb = sdKotak(0, 0, th, th, 12);
        // ikon next: segitiga (x 0..18, tinggi 22) + batang 4px
        const ix = w - 60, iy = h / 2 - 11;
        const segitiga = `if(between(X-${ix},0,18)*between(Y-${iy},0,22),clip(11*(1-(X-${ix})/18)-abs(Y-${iy + 11})+0.5,0,1),0)`;
        const batang = `if(between(X-${ix + 20},0,4)*between(Y-${iy},0,22),1,0)`;
        const fc = [
            `color=c=black:s=${w}x${h}:d=0.04,format=rgba,${pil}[p]`,
            `[0:v]scale=${th}:${th}:force_original_aspect_ratio=increase,crop=${th}:${th},format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${sdThumb};255*${isiA}'[th]`,
            `color=c=white:s=${w}x${h}:d=0.04,format=rgba,geq=r=255:g=255:b=255:a='255*max(${segitiga},${batang})*0.95'[ik]`,
            `[p][th]overlay=${tx}:${ty}:format=auto[a]`,
            `[a][ik]overlay=0:0:format=auto,` +
            `drawtext=${font(F_SANS)}${teks(t1)}:fontsize=25:fontcolor=white:x=${tx + th + 16}:y=${T2 ? h / 2 - 28 : h / 2 - 14}:borderw=0.6:bordercolor=white` +
            (T2 ? `,drawtext=${font(F_SANS)}${teks(t2)}:fontsize=19:fontcolor=white@0.6:x=${tx + th + 16}:y=${h / 2 + 6}` : ''),
        ].join(';');
        job.push(ff(['-i', sumber[0], '-filter_complex', fc, '-frames:v', '1', fPlayer]));
    }
    // h) latar foto (kalau gak ada video): diskalain sekali, digeser pelan di tahap 2
    const BGW = 780, BGH = 1388;
    const fLatar = !p.video ? f('latar.jpg') : null;
    if (fLatar) job.push(ff(['-i', sumber[0], '-vf', `scale=${BGW}:${BGH}:force_original_aspect_ratio=increase,crop=${BGW}:${BGH}`, '-q:v', '3', '-frames:v', '1', fLatar]));

    await Promise.all(job);

    // ---- 2) susun & animasikan ----
    const args = [];
    const inputs = [];
    const addLoop = (fp) => { inputs.push(fp); args.push('-loop', '1', '-framerate', String(FPS), '-t', n(D), '-i', fp); return inputs.length - 1; };
    // input 0: latar
    if (p.video) { inputs.push(p.video); args.push('-stream_loop', '-1', '-t', n(D), '-i', p.video); }
    else addLoop(fLatar);
    const iBingkai = addLoop(fBingkai);
    const iTag = fTag ? addLoop(fTag) : -1;
    const iJudul = addLoop(fJudul);
    const iSub = fSub ? addLoop(fSub) : -1;
    const iCari = addLoop(fCari);
    const iKartu = kartu.map(c => addLoop(c.file));
    const iTopeng = live ? addLoop(fTopeng) : -1;
    const iPlayer = addLoop(fPlayer);
    let iAudio = -1;
    if (p.audio?.path) {
        inputs.push(p.audio.path);
        args.push('-ss', n(Math.max(0, p.audio.mulai || 0)), '-t', n(D + 0.5), '-i', p.audio.path);
        iAudio = inputs.length - 1;
    }

    const fc = [];
    const ease = (t0, d, jarak) => `${n(jarak)}*pow(clip(1-(t-${n(t0)})/${n(d)},0,1),3)`;
    // latar: video di-cover ke 780x1388 lalu digeser pelan; agak digelapin
    const geser = `crop=${W}:${H}:x='${(BGW - W) / 2}+${(BGW - W) / 2 - 4}*sin(t*0.5)':y='${BGH - H}-${BGH - H}*t/${n(D)}'`;
    if (p.video) {
        fc.push(`[0:v]fps=${FPS},scale=${BGW}:${BGH}:force_original_aspect_ratio=increase,crop=${BGW}:${BGH},setsar=1,split[v0][v1]`);
        fc.push(`[v0]${geser},eq=brightness=-0.04:saturation=0.8[bg]`);
        fc.push(`[v1]scale=${kartuLive.w}:${kartuLive.h}:force_original_aspect_ratio=increase,crop=${kartuLive.w}:${kartuLive.h},format=rgba[lv]`);
        fc.push(`[lv][${iTopeng}:v]alphamerge[lvm]`);
    } else {
        fc.push(`[0:v]${geser},eq=brightness=-0.04:saturation=0.8,setsar=1[bg]`);
    }
    let cur = 'bg', idx = 0;
    const tempel = (label, x, y) => { const o = `s${idx++}`; fc.push(`[${cur}][${label}]overlay=x='${x}':y='${y}':format=auto[${o}]`); cur = o; };
    const muncul = (iIn, t0, d = 0.35) => { const o = `m${idx++}`; fc.push(`[${iIn}:v]format=rgba,fade=in:st=${n(t0)}:d=${n(d)}:alpha=1[${o}]`); return o; };

    tempel(`${iBingkai}:v`, 0, 0);
    if (iTag >= 0) tempel(muncul(iTag, T.tag), 0, `${yTag - 35}-${ease(T.tag, 0.45, 18)}`);
    tempel(muncul(iJudul, T.judul, 0.4), 0, `0+${ease(T.judul, 0.55, 46)}`);
    if (iSub >= 0) tempel(muncul(iSub, T.sub), 0, `${ySub - 10}+${ease(T.sub, 0.45, 16)}`);
    tempel(muncul(iCari, T.cari), CARI.x, `${CARI.y}+${ease(T.cari, 0.45, 24)}`);
    // kartu: muncul satu-satu, naik dari bawah
    const posKartu = kartu.map(c => {
        const a = Math.abs(c.rot) * Math.PI / 180;
        const tw = c.w + TEPI * 2 + MARGIN * 2, th = c.h + TEPI * 2 + MARGIN * 2;
        const rw = tw * Math.cos(a) + th * Math.sin(a), rh = tw * Math.sin(a) + th * Math.cos(a);
        const cy = kartuTop + c.top + (c.h + TEPI * 2) / 2;
        return { x: Math.round(c.cx - rw / 2), y: Math.round(cy - rh / 2) };
    });
    kartu.forEach((c, i) => {
        const t0 = T.kartu + urut.indexOf(i) * 0.14;
        const pos = posKartu[i];
        let lab = muncul(iKartu[i], t0, 0.3);
        if (live && i === depan) {
            // isi lubang kartu depan dengan video yang lagi jalan
            const o = `k${idx++}`;
            fc.push(`[${lab}][lvm]overlay=${MARGIN + TEPI}:${MARGIN + TEPI - 7}:format=auto,fade=in:st=${n(t0)}:d=0.3:alpha=1[${o}]`);
            lab = o;
        }
        tempel(lab, pos.x, `${pos.y}+${ease(t0, 0.5, 70)}`);
    });
    tempel(muncul(iPlayer, T.player), PLAYER.x, `${PLAYER.y}+${ease(T.player, 0.5, 40)}`);

    // teks pencarian diketik per huruf (kursor "|" selama ngetik)
    const huruf = [...opsi.cari];
    const langkah = Math.min(0.08, Math.max(0.04, (T.kartu + 0.6 - T.ketik) / Math.max(1, huruf.length)));
    const xTeks = CARI.x + 50, yTeks = CARI.y + CARI.h / 2 - 13;
    const dts = [];
    for (let i = 1; i <= huruf.length; i++) {
        const a = T.ketik + (i - 1) * langkah, b = i === huruf.length ? D + 1 : T.ketik + i * langkah;
        const tf = tulis(`cari${i}.txt`, huruf.slice(0, i).join('') + (i < huruf.length ? '|' : ''));
        dts.push(`drawtext=${font(F_SANS)}${teks(tf)}:fontsize=25:fontcolor=white:x=${xTeks}:y=${yTeks}:enable='between(t,${n(a)},${n(b)})'`);
    }
    // efek akhir: geser warna (glitch) 2x, kedip, lalu fade
    const g1 = Math.max(T.player + 0.6, D - 1.15), g2 = D - 0.5;
    const efek = [
        ...dts,
        `rgbashift=rh=-14:bh=14:gv=4:enable='between(t,${n(g1)},${n(g1 + 0.12)})+between(t,${n(g2)},${n(g2 + 0.1)})'`,
        `hflip=enable='between(t,${n(g1 + 0.04)},${n(g1 + 0.08)})'`,
        `noise=alls=28:allf=t:enable='between(t,${n(g1)},${n(g1 + 0.16)})+between(t,${n(g2)},${n(g2 + 0.12)})'`,
        `fade=out:st=${n(D - 0.3)}:d=0.3`, 'format=yuv420p',
    ];
    fc.push(`[${cur}]${efek.join(',')}[vout]`);

    let audioMap = [];
    if (iAudio >= 0) {
        fc.push(`[${iAudio}:a]atrim=0:${n(D)},asetpts=PTS-STARTPTS,afade=in:d=0.3,afade=out:st=${n(D - 0.6)}:d=0.6[aout]`);
        audioMap = ['-map', '[aout]', '-c:a', 'aac', '-b:a', '128k'];
    } else if (p.video && await adaAudio(p.video)) {
        fc.push(`[0:a]atrim=0:${n(D)},asetpts=PTS-STARTPTS,afade=out:st=${n(D - 0.4)}:d=0.4[aout]`);
        audioMap = ['-map', '[aout]', '-c:a', 'aac', '-b:a', '128k'];
    }
    await ff([...args, '-filter_complex', fc.join(';'), '-map', '[vout]', ...audioMap,
        '-t', n(D), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', p.out]);
    return { durasi: D };
}

module.exports = { parseStoryEdit, renderStoryEdit, DURASI_MIN, DURASI_MAKS };
