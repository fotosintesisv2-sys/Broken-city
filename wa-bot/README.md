# AkaneBot✨ (Bot WA v4 — Lite)

Versi ringan dari bot WA Mas Adam, sekarang namanya AkaneBot✨: fokus ke **download**, **sticker**, edit
gambar/video, `.ai`/`.magi`, dan tools grup.
Fitur hiburan (game, ramalan, joke), dev tools, dan utilitas kecil sudah dihapus.

## Cara pasang

### A. VPS Ubuntu/Debian (Oracle / Google Cloud) — 1 perintah

```bash
git clone https://github.com/fotosintesisv2-sys/Broken-city.git
cd Broken-city/wa-bot
bash install.sh      # run 1: pasang semua + bikin .env
nano .env            # isi API key + PAIRING_NUMBER
bash install.sh      # run 2: jalanin bot 24 jam via pm2
pm2 logs wabot       # ambil pairing code di sini
```

`install.sh` masang: Node.js 22, ffmpeg, ImageMagick, yt-dlp (binary resmi),
dependency npm (versi dikunci di `package.json`), pm2, dan swap 2 GB kalau RAM
< 2 GB. Bot dijalanin pm2 (`ecosystem.config.js`): auto-restart kalau crash
atau RAM > 600 MB. Jalanin perintah `sudo env PATH=...` yang dicetak
`pm2 startup` biar bot nyala lagi setelah VPS reboot.

**Login:** isi `PAIRING_NUMBER` di `.env` → bot nyetak pairing code (mis.
`ABCD-1234`) di `pm2 logs wabot` → di HP: WA › Perangkat tertaut › Tautkan
perangkat › *Tautkan dengan nomor telepon*. Gak perlu scan QR dari layar SSH.

**Pindah dari Termux:** bisa salin folder `auth/` dari HP ke VPS (gak perlu
login ulang), **tapi matiin dulu bot di Termux** — 1 sesi `auth/` yang jalan di
2 tempat bakal saling nendang (disconnect terus).

Perintah pm2 berguna: `pm2 restart wabot`, `pm2 stop wabot`, `pm2 logs wabot`.

### B. Termux / folder bot lama

```bash
cp .env.example .env && nano .env
npm install          # kalau node_modules belum ada
node bot.js
```

Dependency **sama** dengan versi lama, kecuali `jimp` yang sekarang gak di-load
lagi (dulu di-`require` tapi gak pernah dipakai — cuma makan RAM). Butuh juga
`ffmpeg`, `ffprobe`, `yt-dlp`, dan ImageMagick (buat `.tovid`).

> Semua API key sekarang dibaca dari `.env`, **bukan** ditulis di `bot.js`,
> jadi `bot.js` aman di-push ke GitHub. `.env` sudah masuk `.gitignore`.

## Sticker bersuara (`.sv`)

Kirim video dengan caption **`.sv`** (atau reply video lalu ketik `.sv`).
Bot munculin menu 2 tombol buat milih bentuk (sesuai ukuran video / kotak),
lalu kirim **1 sticker bersuara** pakai format asli WhatsApp: sticker animasi
yang suaranya ada di dalam sticker itu sendiri (maks 30 detik, gambar & suara
sama panjang). `.svkotak` langsung bikin versi kotak tanpa menu, dan
`.sv 10` membatasi panjangnya jadi 10 detik.

fps dipilih otomatis setinggi yang masih muat di batas ukuran sticker (~950 KB):
video pendek bisa 30–60 fps (tidak melebihi fps asli video), video panjang
turun ke 10 fps atau lebih rendah. Mau lebih halus? Pakai durasi pendek,
mis. `.sv 4`.

Butuh **Baileys 7.1.1** (skema protobuf baru yang kenal `audioStickerMessage`)
dan ffmpeg dengan `libopus` (ffmpeg Termux sudah ada). Penerima juga harus
pakai WhatsApp versi yang sudah dapat fitur sticker bersuara.

## Banner menu tombol

Menu tombol (`.yt`, `.tt`, `.sv`) pakai gambar `assets/banner.jpg` sebagai
banner di atas tombol. Ganti file itu kalau mau banner lain (JPG, ±16:9 /
3:2, usahakan < 200 KB). Kalau filenya gak ada, menu tetap jalan tanpa gambar.

## Telepon AI (`wa-call/`, eksperimental)

Program terpisah (Go) yang ngangkat telepon WhatsApp ke nomor bot, ngobrol pakai AI,
dan nutup telepon kalau penelepon ngomongin kekerasan nyata. Cara pasang & batasannya
ada di [`wa-call/README.md`](wa-call/README.md).

## Hosting gratis 24 jam

| Pilihan | Spek gratis | Catatan |
|---|---|---|
| **Oracle Cloud Always Free** (rekomendasi) | VM ARM Ampere A1, total 2 OCPU + 12 GB RAM (sejak Agu 2026, dulu 4/24) | Paling kuat & benar-benar nyala terus. Butuh kartu kredit/debit buat verifikasi. Pilih region terdekat (mis. Singapore). VM yang terlalu nganggur bisa di-reclaim Oracle — upgrade akun ke Pay-As-You-Go (tetap gratis selama di batas Always Free) supaya aman. |
| **Google Cloud e2-micro** | 1 VM e2-micro (≈1 GB RAM), region AS saja | Gratis selamanya tapi RAM kecil & server di Amerika (ping ke WA lebih tinggi). Tambahin swap 1–2 GB biar ffmpeg gak OOM. |
| **HP bekas + Termux** | Sesuai HP | Benar-benar gratis, IP rumahan (jarang diblokir YouTube). Pasang Termux:API + `termux-wake-lock`, colok charger, matiin battery optimization. |

**Gak disarankan** buat bot WA: Render (free tier tidur setelah 15 menit idle),
Koyeb (sekarang wajib kartu + scale-to-zero), Railway (cuma trial 30 hari).

⚠️ **Penting soal VPS/cloud:** YouTube sering ngeblokir IP datacenter
("Sign in to confirm you're not a bot"). Di VPS, `.yt`/`.play` kemungkinan butuh
cookies YouTube — simpan di `~/yt_cookies.txt` (sudah didukung bot). TikTok/IG/FB
biasanya aman.

### Hosting dari GitHub?

GitHub **gak punya** hosting gratis yang cocok buat bot WA 24 jam:

- **GitHub Pages** cuma file statis (HTML/CSS/JS) — gak bisa jalanin Node.js.
- **Codespaces** mati otomatis kalau idle (default 30 menit) & jatah gratis per
  bulan terbatas jam-nya.
- **GitHub Actions** tiap job maksimal 6 jam, dan ToS-nya bukan buat hosting
  terus-menerus; folder `auth/` (sesi login WA) juga harus disimpen di luar repo.

Jadi GitHub dipakai buat **nyimpen kode** aja; jalanin botnya di VPS di atas
pakai `install.sh` (tinggal `git clone` + `git pull` kalau ada update).
