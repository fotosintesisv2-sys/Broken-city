'use strict';
// ============================================================
//  ANTI-BUG — deteksi pesan bug WA (dipakai bot.js & penjaga.js)
// ============================================================
// Pesan bug biasanya isinya ekstrem: puluhan ribu karakter, ribuan karakter
// penumpuk/tak terlihat (combining mark, zero-width, RTL), mention ribuan orang,
// struktur pesan bersarang sangat dalam, atau ukuran protobuf ratusan KB.
// Pesan normal gak pernah nyentuh batas di bawah ini (batas teks WA sendiri
// 65.536 karakter; grup maksimal 1.024 anggota).
const { proto } = require('baileys');

const BUG_BATAS = {
    teks:      30000,   // total karakter semua teks di pesan (tanpa ID yang di-mention)
    aneh:      2000,    // karakter penumpuk / tak terlihat
    mention:   1100,    // jumlah orang yang di-mention
    dalam:     25,      // kedalaman objek pesan
    simpul:    20000,   // jumlah field di pesan
    byte:      300000,  // ukuran pesan terenkode (byte)
};
const RE_KARAKTER_ANEH = /[\u0300-\u036f\u0483-\u0489\u0591-\u05bd\u0610-\u061a\u064b-\u065f\u0e31-\u0e3a\u0e47-\u0e4e\u1ab0-\u1aff\u1dc0-\u1dff\u200b-\u200f\u202a-\u202e\u2060-\u206f\u20d0-\u20ff\ufe00-\ufe0f\ufe20-\ufe2f\ufeff]/g;

/** Alasan (string) kalau pesan kelihatan kayak bug, null kalau normal. */
function deteksiBug(mc) {
    if (!mc || typeof mc !== 'object') return null;
    let teks = 0, aneh = 0, mention = 0, simpul = 0, dalamMax = 0;
    const tumpuk = [[mc, 0]];
    const dilihat = new Set();
    while (tumpuk.length) {
        const [o, d] = tumpuk.pop();
        if (d > dalamMax) dalamMax = d;
        if (dalamMax > BUG_BATAS.dalam) return `pesan bersarang terlalu dalam (${dalamMax} lapis)`;
        if (++simpul > BUG_BATAS.simpul) return `isi pesan kebanyakan (${simpul}+ field)`;
        if (dilihat.has(o)) continue;
        dilihat.add(o);
        if (Buffer.isBuffer(o) || ArrayBuffer.isView(o)) continue;  // thumbnail, kunci media
        for (const [k, v] of Object.entries(o)) {
            if (typeof v === 'string') {
                teks += v.length;
                const m = v.match(RE_KARAKTER_ANEH);
                if (m) aneh += m.length;
            } else if (v && typeof v === 'object') {
                // Daftar mention dihitung jumlahnya aja, isinya (ID) bukan teks pesan.
                if (k === 'mentionedJid' && Array.isArray(v)) { mention += v.length; continue; }
                tumpuk.push([v, d + 1]);
            }
        }
    }
    if (teks > BUG_BATAS.teks)       return `teks raksasa (${teks.toLocaleString('id-ID')} karakter)`;
    if (aneh > BUG_BATAS.aneh)       return `karakter aneh/tak terlihat berlebihan (${aneh.toLocaleString('id-ID')})`;
    if (mention > BUG_BATAS.mention) return `mention kebanyakan (${mention.toLocaleString('id-ID')} orang)`;
    try {
        const byte = proto.Message.encode(mc).finish().length;
        if (byte > BUG_BATAS.byte) return `ukuran pesan gak wajar (${Math.round(byte / 1024)} KB)`;
    } catch { /* struktur gak bisa dienkode ulang — biarin, cek lain udah jalan */ }
    return null;
}

module.exports = { deteksiBug, BUG_BATAS };
