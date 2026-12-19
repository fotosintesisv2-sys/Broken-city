# Panduan buat asisten AI (AGENTS.md)

File ini dibaca otomatis sama asisten AI coding (Claude Code, Gemini, Codex,
Cursor, dll.). Ikutin semua aturan di sini sebelum ngubah apa pun.

## 1. Isi repo

| Folder / file | Isi |
|---|---|
| `wa-bot/` | **AkaneBot✨**: bot WhatsApp (Node.js + Baileys). Hampir semua kerjaan ada di sini. |
| `wa-bot/wa-call/` | Bot telepon WA (Go): ngangkat telepon, STT → AI → TTS. |
| `index.html`, `game.js`, `style.css`, `config.js` | Game web "Broken City" (vanilla JS + Leaflet). Proyek terpisah, jangan diubah kalau gak diminta. |
| `catur/` (di cabang `main`) | Halaman catur online buat GitHub Pages. |

Repo ini **PUBLIK** (GitHub Pages butuh repo publik). Apa pun yang di-commit
bisa dibaca semua orang.

## 2. Siapa yang jalanin bot

- Bot jalan di **Termux di HP Android milik owner**, folder `~/bot-clip`, pakai pm2:
  `wabot` (bot.js), `wacall` (wa-call), `wajaga` (penjaga.js), `playit` (tunnel).
- **Kamu (AI) gak bisa jalanin perintah di HP owner.** Kasih perintahnya, owner
  yang jalanin, terus owner kirim hasilnya balik.
- Owner gak update lewat `git pull`. Owner ngunduh file mentah pakai **hash
  commit** (jangan nama branch, biar gak kena cache):
  ```bash
  cd ~/bot-clip && H=<hash-commit-lengkap> && U=https://raw.githubusercontent.com/fotosintesisv2-sys/Broken-city/$H/wa-bot && for f in bot.js assets/changelog.json; do curl -fsSL "$U/$f" -o "$f" || echo "GAGAL: $f"; done; node --check bot.js && pm2 restart wabot --update-env
  ```
  Kalau ada file baru/berubah selain itu, tambahin path-nya ke daftar `for f in ...`
  (dan `mkdir -p` foldernya kalau perlu). Selalu kasih perintah ini setelah push.
- Nyalain ulang setelah HP mati: `termux-wake-lock && pm2 resurrect && pm2 ls`.
  Kalau ada proses yang gak muncul:
  ```bash
  cd ~/bot-clip && pm2 start ecosystem.config.js            # wabot
  cd ~/bot-clip && pm2 start penjaga.js --name wajaga
  cd ~/bot-clip/wa-call && pm2 start ./wa-call --name wacall --interpreter none --cwd ~/bot-clip/wa-call
  pm2 save
  ```

## 3. Cara kerja yang diminta owner

1. **Jawab pakai Bahasa Indonesia santai.**
2. **Benar dulu, baru cepat.** Jangan ngarang API, fungsi, endpoint, parameter,
   atau library. Cek dokumentasinya / tes dulu. Kalau gak yakin, bilang gak yakin.
3. **Cari akar masalah dulu** sebelum benerin bug. Jelasin kenapa terjadi, cek ke
   kodenya, baru ubah. Kalau akar masalahnya gak ketemu, bilang terus terang.
4. **Perubahan seminimal mungkin.** Jangan refactor yang gak diminta, jangan hapus
   fitur diam-diam, ikutin gaya kode yang ada (nama variabel & komentar bahasa
   Indonesia santai).
5. **Ukur dulu, baru optimasi.** Kalau disuruh "bikin cepat", ukur waktu tiap
   tahap dulu, baru ubah bagian yang paling lama.
6. Kalau info kurang, **tanya**. Kalau sesuatu emang gak bisa, bilang gak bisa
   dan kasih alternatif yang masuk akal.

## 4. Aturan keras (jangan dilanggar)

- **Gak boleh ada secret di kode/repo/commit**: API key, token, password, cookie,
  secret playit. Semua di file `.env` di HP (lihat `wa-bot/.env.example` buat
  daftar namanya). Contoh: AI lokal pakai env `JARVIS_KEY`. Kalau owner nempel
  key di chat, pakai cuma buat tes (lewat variabel lingkungan), jangan ditulis
  ke file mana pun, dan sarankan owner bikin ulang key-nya.
- **Jangan masukin data pribadi owner** ke repo (nomor HP, email, nama grup, dll.).
- **Aset milik pihak lain** (mis. gambar asli Mobile Legends) gak boleh masuk
  repo. Taruh di folder yang di-`.gitignore` (`wa-bot/assets/ml/`) dan kasih
  owner cara masangnya manual. Font/gambar yang di-commit harus berlisensi bebas
  (sertakan file lisensinya).
- **Nama command/teks jangan pakai kata "palsu", "ramasli", "fake".**
- **Yang udah ditolak dan gak dibikin:** tiruan saldo/transaksi DANA (bukti
  keuangan atas nama perusahaan asli).
- **Game harus desain sendiri**, bukan tiruan game yang udah ada.
- **Jangan bobol pengaman TikTok (atau platform lain):** gak bikin tanda tangan
  request sendiri (X-Bogus, X-Gorgon, X-Argus, X-Ladon, msToken), gak bikin
  tiruan aplikasi/perangkat palsu, gak pakai cookie/akun login orang. Cuma boleh
  lewat layanan pihak ketiga yang memang jual API atau endpoint publik.
- **Hormati batas layanan gratis.** tikwm = maks 1 request/detik (udah diatur di
  `sttTikwm`), jangan dibikin paralel.

## 5. Git

- Branch kerja: `claude/wa-bot-ui-voice-sticker-xjb3pr`. **Jangan push ke `main`
  tanpa izin owner. Jangan force-push. Jangan bikin PR kalau gak diminta.**
- Jangan ninggalin file sementara/hasil tes di repo. Kerjain tes di folder di
  luar repo.
- Pesan commit: jelasin apa yang berubah dan kenapa.

## 6. Wajib dicek sebelum commit

Dari folder `wa-bot/`:
```bash
node --check bot.js
npx -y eslint@9 -c eslint.config.cjs bot.js
```
- Hasil ESLint harus **0 error**. Patokan sekarang: **5 warning lama** (biarin):
  `DEFAULT_MAX_DURATION_SEC`, `WA_AUDIO_LIMIT`, `WA_IMAGE_LIMIT`, `waExists`, `fmt`.
  Warning baru = beresin dulu. Aturan yang dicek: `no-undef` (error) dan
  `no-unused-vars` (warning). Ini penting: pernah ada commit lolos padahal ada
  fungsi yang gak kedefinisi → bot error pas dipakai.
- File JS lain yang kamu ubah (`storyedit.js`, `penjaga.js`, `kartu-hub.js`, dll.)
  juga dicek pakai perintah yang sama.
- Kalau ngubah `wa-call/` (Go): `cd wa-bot/wa-call && go vet ./... && go test ./...`.
- `assets/changelog.json` harus tetap JSON valid.

## 7. Aturan tambahan tiap bikin/ubah fitur

- **Changelog:** tambahin 1 baris di **paling atas** daftar `isi` tanggal terbaru
  di `wa-bot/assets/changelog.json` (user lihat lewat `.update`). Tambahin
  teksnya aja, jangan format ulang file.
- **Menu:** command baru masuk ke `MENU_SECTIONS` di `bot.js`.
- **Env baru:** tambahin ke `CFG` di `bot.js` (pakai `env('NAMA')`) dan ke
  `wa-bot/.env.example` (nama + komentar, tanpa nilai asli).
- Kalau perlu file aset baru, kasih tahu owner path-nya biar ikut diunduh.

## 8. Struktur `wa-bot/`

| File / folder | Isi |
|---|---|
| `bot.js` | Bot utama, semua command (±11.600 baris, CommonJS) |
| `storyedit.js` | Renderer video `.storyedit` |
| `penjaga.js` | Penjaga/backup sesi (pm2 `wajaga`) |
| `kartu-hub.js` | Hub WebRTC buat kartu game (catur di dalam chat) |
| `antibug.js` | Deteksi pesan bug |
| `wa-call/` | Bot telepon (Go) |
| `ecosystem.config.js` | Konfigurasi pm2 `wabot` |
| `.env.example` | Daftar nama env (tanpa nilai) |
| `eslint.config.cjs` | Aturan lint (lihat bagian 6) |
| `assets/changelog.json` | Catatan update (`.update`) |
| `assets/fonts/` | Font berlisensi bebas + file lisensinya |
| `assets/games/` | `akane-run.html`, `zombie.html`, `chess.html`, `chess-engine.js`, `kartu-rtc.js` |
| `assets/ignotes/`, `assets/layar/` | Template gambar + skrip Python pembuatnya |
| `assets/ml/`, `data/`, `.env`, `auth/` | **Gak ada di repo** (`.gitignore`) — cuma di HP |

## 9. Pola kode di `bot.js`

- **Handler command** ada di dalam fungsi pesan besar; dicek pakai `lower`
  (teks pesan huruf kecil) atau `capLow`/`capRaw` (caption gambar). Cari contoh
  command yang mirip dulu, terus ikutin polanya.
- Helper per pesan: `balas(teks)`, `kirimGambar(path, caption)`, `kirimSticker(path)`,
  `getImageBuffer()`, `getVideoBuffer()`, `getStickerBuffer()`, flag `isImage`/`isQImage`.
- **Cooldown:** `cooldown(senderNum, nama, CD.xxx)` → kalau masih ada sisa, balas
  `tunggu(sisa)`. Angka cooldown ada di objek `CD`.
- **Pesan error:** `gagal(e, 'bikin gambarnya')`. Petunjuk pakai: `caraPakai(format, contoh)`.
- **File sementara:** `tmp('jpg')` → wajib `clean(path)` di `finally`.
- **Jalanin program luar:** `execFileP(bin, args, opsi)`.
- **Simpan data:** `tulisData(file, obj)`; file data di `data/` (gitignored).
- **Render gambar pakai ffmpeg:** `kanvasFF(W, H, warna)` → `kv.gambar`, `kv.lapis`,
  `kv.tumpul`, `kv.fotoBulat`, `await kv.tulis(ops)` (teks + emoji Twemoji),
  `await kv.simpan(out)`, `kv.bersih()` di `finally`. Teks: `susunParagraf` +
  `opsParagraf`, satu baris: `opsSebaris`.
- Pesan ke user pendek, santai, bahasa Indonesia, pakai emoji seperlunya
  (contoh: `❌ ...`, `⏳ ...`).

## 10. Cara ngetes tanpa WhatsApp

Bot gak bisa dijalanin beneran tanpa sesi WA. Cara yang dipakai selama ini:
1. Bikin skrip tes di folder **di luar repo**.
2. Baca `bot.js`, potong blok kode fungsi yang mau dites (pakai penanda komentar
   bagian, mis. dari `const STT_ACTOR` sampai `// Video → mp3`), terus `eval`
   bareng stub kecil (`CFG`, `tmp`, `clean`, `execFileP`, `tulisData`, dll.).
3. Panggil fungsinya dengan input asli, cek hasilnya (ukuran file, format,
   waktu tiap tahap), dan pastiin gak ada file sementara yang ketinggalan.
4. Kalau pakai API berbayar, hitung jumlah panggilannya dan kasih tahu owner
   kira-kira biayanya.

## 11. Catatan fitur yang rumit

### `.stt <link komentar TikTok>`
Ambil stiker (yang gerak tetap gerak) atau foto dari satu komentar TikTok, jadi
sticker WA. Kode: cari judul bagian `.stt — STIKER / FOTO DARI KOMENTAR TIKTOK` di `bot.js`.
- Env: `APIFY_TOKEN` (wajib), `STT_DAILY_LIMIT` (kosong = 7x/orang/hari, 0 = tanpa
  batas, owner bebas). Jatah di `data/stt-jatah.json`, cuma kepotong kalau
  berhasil. Hasil disimpan di `data/stt-cache/`.
- Alur (dari yang gratis dulu): cache hasil → komentar yang pernah kebaca (memori
  6 jam) → **barengan:** daftar komentar web TikTok (gratis, sebagian) & cari
  LETAK komentar lewat tikwm (gratis, 1 req/detik; induk balasan diurut pakai
  jumlah balasan yang disembunyiin web) → ScrapTik di Apify
  (`scraptik~tiktok-comments-scraper-api`, ±$0.002/request) cuma di letak itu,
  halamannya diminta barengan sesuai posisi dari tikwm (±posisi/40, maks 4).
- Data stiker cuma ada di respons ScrapTik: `cmt_sticker_struct.animated_url /
  static_url`, foto di `image_list`. Stiker gerak = WebP animasi; ffmpeg gak bisa
  decode, jadi frame dipecah pakai ImageMagick, lalu ffmpeg libwebp 512x512.
- **Batasan yang udah dipastiin (jangan dicari ulang dari nol):** komentar yang
  dilipat/disembunyiin TikTok gak bisa diambil. Udah dicek: ScrapTik, tikwm, web
  TikTok, parameter `insert_ids`, HTML halaman share, TikHub, TikAPI, EnsembleData
  (stiker ada tapi `cmt_sticker_struct` dibuang), ScrapeCreators, Tikfly,
  SocialCrawl/InsightSocial, beberapa API TikTok di RapidAPI — semuanya cuma baca
  daftar komentar. Satu-satunya yang punya endpoint ambil 1 komentar dari ID cuma
  TokAPI (`GET /v1/post/{post_id}/comment/{comment_id}`, bukan versi RapidAPI),
  tapi pendaftarannya rusak dan kontaknya gak bisa dihubungi. Bot sekarang bilang
  terus terang dan jatahnya gak kepotong.
- ScrapTik: `listComments_cursor: 0` bikin respons kosong (jangan dikirim kalau 0);
  `count` > 50 gak nambah isi, malah ngelompatin komentar.

### `.setcolor`
Ganti tema obrolan (warna bubble) buat semua orang: `protocolMessage` tipe
`CHAT_THEME_SETTING` (34) + `chatThemeSetting.colorSchemeId`. Proto-nya baru ada di
`protococktail` 2.1057788672.0 (paket proto Baileys 7); versi lama gak kenal, bot
bakal bilang ke owner buat `npm i protococktail@2.1057788672.0`. Daftar ID warna
(`TEMA_WARNA`) diambil dari yang kelihatan jalan di WA, jangan ditambah ID tebakan.
- **Status (belum kebukti jalan):** server WA nerima kirimannya (`ack server: ok`, bot admin),
  tapi WA owner cuma punya tema "buat diri sendiri", jadi gak bisa nampilin tema grup.
  Belum ada contoh pesan tema asli dari WA. Kalau ada anggota yang WA-nya punya pilihan
  "buat semua orang" dan ganti tema dari HP, bot nyatet formatnya di log `[TEMA] terima`
  (lengkap sama atribut stanza) — cocokin kiriman `kirimTema` ke situ, jangan nebak.

### `.mlrank`
Gambar aslinya milik pihak lain, jadi ada di `assets/ml/` (gitignored), cuma di HP owner.

### `wacall` (bot telepon) gak ngangkat
Pernah kejadian karena DNS: `$PREFIX/etc/resolv.conf` di Termux baris pertamanya
`nameserver 100.100.100.100` (Tailscale) dan `fixDNS()` di Go selalu pakai server
pertama. Solusinya ganti ke `1.1.1.1` / `8.8.8.8`.

## 12. Yang masih menggantung

- Log debug `[RAWLOG]` masih nyala di `bot.js`; belum diputusin dihapus atau nggak.
- `wajaga` sempat restart terus; log-nya belum dicek (`pm2 logs wajaga --lines 40 --nostream`).
- `.waiphone` belum dukung sticker. Huruf hias kecil-kapital di `.mlrank` masih tampil kotak.
- Ide yang belum diputusin: `.stt` dari rekaman layar HP.
