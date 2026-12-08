# wa-call: AI yang ngangkat telepon WhatsApp

Kalau ada yang **nelpon nomor bot**, program ini:
1. ngangkat teleponnya, lalu nyapa
2. dengerin penelepon ngomong, terus ngubah suaranya jadi teks (Groq Whisper)
3. ngejawab pakai AI (Groq) dan ngucapinnya ke dalam telepon pakai suara cowok natural
   (Microsoft Edge `id-ID-ArdiNeural`; cadangannya Google TTS)
4. lanjut ngobrol bolak-balik, dan masih inget obrolan sebelumnya selama teleponnya nyambung
5. kalau penelepon **ngancam atau ngerencanain kekerasan nyata** (penembakan, bom, ngebunuh orang, dll): bot ngucapin kalimat penutup, **nutup telepon**, dan **ngeblokir nomor itu sementara**.
   Sekadar ngebahas berita, film, atau game soal kekerasan **gak** bikin telepon ditutup.

Program ini jalan **terpisah** dari bot Baileys (`bot.js`), sebagai **perangkat tertaut kedua**
di nomor bot. Bot chat tetap jalan kayak biasa.

> ⚠️ **Eksperimental.** Teleponnya pakai [meowcaller](https://github.com/purpshell/meowcaller),
> implementasi VoIP WhatsApp **yang gak resmi**. Bisa aja tiba-tiba gak jalan kalau WhatsApp
> ngubah sistemnya. Akun yang pakai alat gak resmi juga **ada risiko kena batasan atau blokir**
> dari WhatsApp. Pakai dengan risiko sendiri.

## Yang dibutuhin
- Termux dengan **Go 1.26+**: `pkg install golang` (versi Termux sekarang 1.27)
- `GROQ_KEY` di `.env` bot (key yang sama dengan `.ai`)
- Biar telinganya lebih tajam (disaranin): `GEMINI_API_KEY` dari aistudio.google.com (menu "Get API key",
  gratis, tanpa kartu kredit). Tanpa ini bot dengerin pakai Whisper Groq
- Buat suara natural: Python + edge-tts: `pkg install python && pip install edge-tts`
  (gak wajib: kalau gak ada, bot pakai suara Google)
- Internet yang lumayan stabil (suara telepon itu realtime)

## Pasang (Termux)

```bash
cd ~/bot-clip
mkdir -p wa-call && cd wa-call
B=https://raw.githubusercontent.com/fotosintesisv2-sys/Broken-city/claude/wa-bot-ui-voice-sticker-xjb3pr/wa-bot/wa-call
curl -L --compressed -O $B/main.go -O $B/tts_edge.go -O $B/mp3stream.go -O $B/stt_gemini.go -O $B/edge_tts_helper.py -O $B/go.mod -O $B/go.sum
pkg install golang python
pip install edge-tts
go build -o wa-call .
```
Build pertama bakal download library (puluhan MB) dan makan waktu beberapa menit.

## Nyobain telinga bot (tanpa nelpon)

```bash
./wa-call -coba-dengar "Woy jelek jelek, satu tambah satu berapa?"
./wa-call -coba-dengar rekaman/20261208-101500_44800.wav   # rekaman asli (CALL_REKAM_DIR)
```
Keluar hasil dengar Gemini dan Whisper Groq buat suara yang sama, jadi kelihatan mana yang lebih bener.

## Nyobain suara (tanpa nelpon)

```bash
./wa-call -coba-suara "Yo bro. Jelek? Ngaca dulu, heh."
cp coba-suara.mp3 ~/storage/downloads/
```
Buka di File Manager → Download. Kurang berat / kurang cepet? Ubah `CALL_TTS_PITCH` /
`CALL_TTS_RATE` di `.env`, jalanin perintah di atas lagi, terus `pm2 restart wacall`.

## Login (sekali aja)

```bash
./wa-call -pair 628NOMORBOT
```
Bakal muncul **KODE PAIRING**. Terus di **HP yang pegang nomor bot**:
**WhatsApp → Perangkat tertaut → Tautkan perangkat → Tautkan dengan nomor telepon**,
masukin kodenya. Kalau udah muncul `✅ login berhasil`, matiin dulu (Ctrl+C).

## Jalanin 24 jam pakai pm2

```bash
cd ~/bot-clip/wa-call
pm2 start ./wa-call --name wacall --interpreter none --cwd ~/bot-clip/wa-call
pm2 save
pm2 logs wacall      # lihat log telepon: 🗣 omongan penelepon, 🤖 jawaban bot
```

### Baca log telepon
| Log | Artinya |
|---|---|
| `tersambung (nama: "Budi")` | Telepon nyambung. Nama kosong (`""`) = nama penelepon gak ketemu |
| `👂 dengerin...` | Bot nunggu penelepon ngomong |
| `🎚 suara masuk N potong, level rata2 X maks Y, ambang T` | Muncul tiap 5 detik. Kalau **maks** pas kamu ngomong gak pernah lewat **ambang**, berarti suaramu kepelanan buat bot |
| `⚠️ 5 dtk terakhir GAK ADA suara masuk` | Suara penelepon gak nyampe ke bot sama sekali (masalah koneksi/codec, bukan soal pelan) |
| `bunyi pendek ... diabaikan` | Ada suara tapi kurang dari 0,3 detik (klik, batuk) |
| `🎙 nangkep omongan` | Omongan ketangkep, lagi diubah jadi teks |
| `teks "..." diabaikan` | Whisper gak nangkep kata apa-apa |
| `🗣 ...` / `🤖 ...` | Yang diomongin penelepon / jawaban bot |

## Pengaturan (`.env` bot, opsional)

| Nama | Default | Fungsi |
|---|---|---|
| `CALL_ALLOW` | kosong (semua boleh) | Nomor yang boleh nelpon, pisah koma, mis. `81234567890,6285xxx` |
| `CALL_BLOCK_MIN` | `60` | Lama blokir (menit) buat nomor yang ngomongin kekerasan |
| `CALL_MAX_MIN` | `10` | Batas panjang satu telepon (menit) |
| `CALL_GREETING` | `Yo {nama}. Ada apa?` | Kalimat pembuka. `{nama}` diganti nama penelepon (nama kontak di HP bot, kalau gak ada pakai nama profil WA-nya). Kalau namanya gak ketemu, `{nama}` dibuang: jadi `Yo. Ada apa?` |
| `CALL_TTS` | `edge` | `edge` = suara natural Microsoft (butuh `pip install edge-tts`), `google` = suara Google Translate. Kalau Edge gagal, kalimat itu otomatis pakai Google |
| `CALL_TTS_VOICE` | `id-ID-ArdiNeural` | Suara Edge. Cewek: `id-ID-GadisNeural` |
| `CALL_TTS_RATE` | `+20%` | Kecepatan ngomong (Edge), mis. `+10%`, `+30%`. Harus ada `+`/`-` dan `%` |
| `CALL_TTS_PITCH` | `-15Hz` | Berat suara (Edge): makin minus makin ngebass, mis. `-25Hz`. Harus ada `+`/`-` dan `Hz` |
| `CALL_TTS_TIMEOUT_MS` | `3000` | Maksimal nunggu potongan suara Edge PERTAMA (ms). Suara langsung diputer begitu potongan pertama nyampe, sisanya nyusul. Lewat dari batas ini, kalimat itu pakai Google. Gagal 2x berturut-turut → 1 menit pakai Google dulu |
| `CALL_PYTHON` | `python3` | Perintah Python buat edge-tts |
| `CALL_GREET_DELAY_MS` | `2000` | Abis diangkat, bot diam dulu segini (milidetik). Kalau penelepon ngomong duluan, langsung dijawab tanpa sapaan. Kalau tetap diam, baru bot nyapa |
| `CALL_REKAM_DIR` | kosong (mati) | Folder buat nyimpen tiap omongan yang ditangkap bot (`.wav`). Buat ngecek bot dengernya kayak gimana. Ingat hapus lagi, isinya suara orang |
| `CALL_GAYA` | gigachad: pede, kalem, singkat, sarkas santai kalau diejek | Kepribadian bot di telepon, tulis dalam satu baris. Mis. `CALL_GAYA=Gayamu: sopan, kalem, formal.` |
| `CALL_REASONING` | `low` | Cuma buat model `gpt-oss`: seberapa banyak AI "mikir" dulu (`low`/`medium`/`high`). Makin tinggi makin pinter tapi makin lama jawab |
| `CALL_TZ` | `TZ` sistem, kalau kosong `Asia/Jakarta` (WIB) | Zona waktu buat jawab "jam berapa sekarang". WITA: `Asia/Makassar`, WIT: `Asia/Jayapura` |
| `CALL_LOG` | `warn` | Isi `debug` buat log detail koneksi & audio telepon (buat lapor bug) |
| `CALL_MODEL` | sama dengan `GROQ_MODEL` | Model AI buat telepon. Mau lebih cepet: `openai/gpt-oss-20b` |
| `GEMINI_API_KEY` | kosong | Key Google AI Studio. Diisi → bot dengerin pakai Gemini (lebih ngerti bahasa Indonesia & gaul), Whisper Groq jadi cadangan. Catatan: di jatah gratis, Google boleh pakai datanya buat ngembangin produk |
| `CALL_STT` | `gemini` kalau ada `GEMINI_API_KEY`, selain itu `groq` | Paksa pilih telinga: `gemini` / `groq` |
| `CALL_GEMINI_STT_MODEL` | `gemini-3.5-transcribe` | Model Gemini buat suara→teks |
| `CALL_STT_KATA` | woy, jelek, anjir, bro, gue, lu, ... | Daftar kata (pisah koma) yang sering salah didengerin, biar Gemini lebih kena. Nama penelepon otomatis ikut. Isi kosong = mati |
| `CALL_STT_TIMEOUT_MS` | `4000` | Maksimal nunggu Gemini (ms). Lewat / error → kalimat itu pakai Whisper Groq. Gagal 2x berturut-turut → 1 menit pakai Whisper |
| `CALL_STT_MODEL` | `whisper-large-v3-turbo` | Model Groq buat ngubah suara jadi teks. Alternatif: `whisper-large-v3` (lebih lambat; di rekaman telepon yang dites gak lebih akurat) |
| `CALL_STT_PROMPT` | kosong (mati) | Contoh gaya ngomong buat Whisper. Hati-hati: Whisper bisa nyontek kalimat contohnya mentah-mentah (pernah: "woy jelek" jadi "gak tau sih"), makanya defaultnya mati |
| `CALL_WA_VERSION` | otomatis (versi terbaru) | Patok versi WhatsApp Web manual kalau muncul `Client outdated (405)`, mis. `2.3000.1057874394` |

Abis ngubah `.env`: `pm2 restart wacall`.

## Batasan
- **Satu telepon dalam satu waktu.** Kalau ada yang nelpon pas bot lagi nelpon, teleponnya ditolak.
- **Video call dan telepon grup ditolak.** Cuma telepon suara 1 lawan 1.
- **Gantian ngomong, gak bisa motong.** Bot nunggu penelepon diam ±0,8 detik, baru jawab.
  Selama bot lagi ngomong, suara penelepon gak didengerin.
- **Ada jeda ±1–2 detik sebelum bot jawab.** Bot nunggu kamu diam 0,8 detik biar omonganmu gak kepotong,
  tapi suara→teks dan AI udah mulai jalan dari detik ke-0,4 (log: `⚡ udah diproses duluan`).
  Kalau ternyata kamu lanjut ngomong, proses itu dibuang dan diulang. Efeknya, permintaan ke Groq bisa
  sedikit lebih banyak (Whisper Groq ngitung minimal 10 detik audio per permintaan).
- Blokir disimpan di memori, jadi ke-reset kalau `wacall` di-restart.
- Suara Edge dan Google TTS dua-duanya layanan gak resmi tanpa key. Kalau suara Edge tiba-tiba gagal
  (log: `⚠️ suara Edge gagal`), coba `pip install -U edge-tts` lalu `pm2 restart wacall`.
- Biar suara cepet keluar, koneksi ke Microsoft dibuka duluan (pas telepon diangkat & pas kamu mulai
  ngomong) lalu dipakai ulang. Log `🔊 Edge: ... (koneksi: dipakai ulang)` = jalur cepat;
  `baru, disimpen` = harus nyambung dulu; `biasa, sekali pakai` = jalur lama edge-tts (jalur cepat lagi
  gagal / versi edge-tts-nya beda). Pesan detailnya ada di `pm2 logs wacall --err`.
- meowcaller bilang dukungan buat aplikasi WhatsApp yang gak pakai codec MLow masih dikerjain.
  Kalau HP penelepon pakai WhatsApp versi lama, mungkin teleponnya gak jalan.

## Kalau logout
Kalau perangkat tertautnya dikeluarin dari HP, hapus `wa-call.db`, terus login ulang pakai `-pair`.
