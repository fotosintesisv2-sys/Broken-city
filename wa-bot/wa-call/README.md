# wa-call: AI yang ngangkat telepon WhatsApp

Kalau ada yang **nelpon nomor bot**, program ini:
1. ngangkat teleponnya, lalu nyapa
2. dengerin penelepon ngomong, terus ngubah suaranya jadi teks (Groq Whisper)
3. ngejawab pakai AI (Groq) dan ngucapinnya ke dalam telepon (Google TTS, bahasa Indonesia)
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
- Internet yang lumayan stabil (suara telepon itu realtime)

## Pasang (Termux)

```bash
cd ~/bot-clip
mkdir -p wa-call && cd wa-call
B=https://raw.githubusercontent.com/fotosintesisv2-sys/Broken-city/claude/wa-bot-ui-voice-sticker-xjb3pr/wa-bot/wa-call
curl -L --compressed -O $B/main.go -O $B/go.mod -O $B/go.sum
pkg install golang
go build -o wa-call .
```
Build pertama bakal download library (puluhan MB) dan makan waktu beberapa menit.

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

## Pengaturan (`.env` bot, opsional)

| Nama | Default | Fungsi |
|---|---|---|
| `CALL_ALLOW` | kosong (semua boleh) | Nomor yang boleh nelpon, pisah koma, mis. `81234567890,6285xxx` |
| `CALL_BLOCK_MIN` | `60` | Lama blokir (menit) buat nomor yang ngomongin kekerasan |
| `CALL_MAX_MIN` | `10` | Batas panjang satu telepon (menit) |
| `CALL_GREETING` | `Halo, ini asisten bot. Ada yang bisa aku bantu?` | Kalimat pembuka |
| `CALL_MODEL` | sama dengan `GROQ_MODEL` | Model AI buat telepon |
| `CALL_STT_MODEL` | `whisper-large-v3-turbo` | Model Groq buat ngubah suara jadi teks |
| `CALL_WA_VERSION` | otomatis (versi terbaru) | Patok versi WhatsApp Web manual kalau muncul `Client outdated (405)`, mis. `2.3000.1057874394` |

Abis ngubah `.env`: `pm2 restart wacall`.

## Batasan
- **Satu telepon dalam satu waktu.** Kalau ada yang nelpon pas bot lagi nelpon, teleponnya ditolak.
- **Video call dan telepon grup ditolak.** Cuma telepon suara 1 lawan 1.
- **Gantian ngomong, gak bisa motong.** Bot nunggu penelepon diam ±0,8 detik, baru jawab.
  Selama bot lagi ngomong, suara penelepon gak didengerin.
- **Ada jeda ±2–5 detik sebelum bot jawab.** Waktunya kepake buat suara→teks, AI, terus teks→suara.
- Blokir disimpan di memori, jadi ke-reset kalau `wacall` di-restart.
- Suara bot pakai Google Translate TTS, layanan gak resmi tanpa key.
- meowcaller bilang dukungan buat aplikasi WhatsApp yang gak pakai codec MLow masih dikerjain.
  Kalau HP penelepon pakai WhatsApp versi lama, mungkin teleponnya gak jalan.

## Kalau logout
Kalau perangkat tertautnya dikeluarin dari HP, hapus `wa-call.db`, terus login ulang pakai `-pair`.
