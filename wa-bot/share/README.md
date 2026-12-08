# Potongan fitur `.sv` (sticker bersuara) & `.vv` (buka view-once)

Dua file mandiri buat ditempel ke bot WhatsApp lain yang pakai **Baileys**.

| File | Fitur |
|---|---|
| `sound-sticker.js` | `.sv`: video jadi **1 sticker bersuara asli WhatsApp** (suara di dalam sticker), maks 30 detik, gambar & suara sinkron |
| `viewonce.js` | `.vv`: reply foto/video sekali-lihat, bot kirim ulang medianya |

## Syarat

- Node.js **20+**
- **Baileys 7.1.1 atau lebih baru** (paket `baileys` atau `@whiskeysockets/baileys`).
  Versi lama gak kenal `audioStickerMessage`, jadi `.sv` gak bakal jalan.
  `npm install baileys@7.1.1`
- `.sv` butuh **ffmpeg + ffprobe** yang ada `libwebp` & `libopus`.
  Termux: `pkg install ffmpeg` (udah lengkap).

## Pasang

Taruh dua file ini di folder bot (sejajar file utama bot), lalu:

```js
const { sendSoundSticker, getMessage: svGetMessage } = require('./sound-sticker');
const { rememberViewOnce, openViewOnce } = require('./viewonce');
const { downloadMediaMessage } = require('baileys'); // atau '@whiskeysockets/baileys'

// 1) Di makeWASocket — biar HP penerima yang minta kirim ulang tetap dapet stickernya.
//    Kalau udah punya getMessage sendiri: (key) => svGetMessage(key) || getMessageLama(key)
const sock = makeWASocket({
    // ...opsi kamu yang lain...
    getMessage: async (key) => svGetMessage(key),
});

// 2) Di handler pesan
sock.ev.on('messages.upsert', async ({ messages, type }) => {
    for (const msg of messages) {
        rememberViewOnce(msg);              // WAJIB: paling atas, sebelum filter apa pun
        if (type !== 'notify' || !msg.message) continue;

        const jid  = msg.key.remoteJid;
        const m    = msg.message;
        const text = (m.conversation || m.extendedTextMessage?.text || m.videoMessage?.caption || '').trim();
        const low  = text.toLowerCase();

        // .vv — reply ke view-once
        if (low === '.vv') {
            const r = await openViewOnce(sock, msg);
            if (!r.ok) await sock.sendMessage(jid, { text: r.reason }, { quoted: msg });
        }

        // .sv [detik] / .svkotak [detik] — kirim video dengan caption, atau reply video
        const sv = /^\.sv(kotak)?(?:\s+(\d+))?$/.exec(low);
        if (sv) {
            const quoted = m.extendedTextMessage?.contextInfo?.quotedMessage;
            let buf = null;
            if (m.videoMessage) {
                buf = await downloadMediaMessage(msg, 'buffer', {});
            } else if (quoted?.videoMessage) {
                buf = await downloadMediaMessage({ key: msg.key, message: quoted }, 'buffer', {});
            }
            if (!buf) {
                await sock.sendMessage(jid, { text: 'Kirim video dengan caption .sv (atau reply video + .sv)' }, { quoted: msg });
                continue;
            }
            await sock.sendMessage(jid, { text: '🔊 Bikin sticker bersuara...' }, { quoted: msg });
            try {
                const r = await sendSoundSticker(sock, jid, buf, {
                    square: !!sv[1],                 // .svkotak = kotak penuh
                    seconds: Number(sv[2]) || 30,    // .sv 10 = maks 10 detik
                });
                if (r.ok === false) await sock.sendMessage(jid, { text: `⚠️ Server WhatsApp nolak stickernya (kode ${r.error})` });
                else if (r.shortened) await sock.sendMessage(jid, { text: `ℹ️ Videonya kepanjangan/berat, dipendekin ke ${r.seconds.toFixed(1)} detik.` });
            } catch (e) {
                await sock.sendMessage(jid, { text: `⚠️ Gagal: ${e.message}` }, { quoted: msg });
            }
        }
    }
});
```

Sesuaiin bagian ambil teks/command sama gaya bot kamu. Yang penting:
`rememberViewOnce(msg)` dipanggil buat **semua** pesan masuk, dan `sendSoundSticker`
dikasih **Buffer video**.

## Catatan

- **Penerima** juga harus pakai WhatsApp versi yang udah dapet fitur sticker bersuara.
- fps otomatis: video pendek bisa 30–60 fps, video panjang turun ke 10 fps ke bawah,
  biar muat di batas ukuran sticker (~950 KB). Mau lebih halus? Pakai durasi pendek, mis. `.sv 4`.
- `.vv`: sejak update WhatsApp, isi view-once **sering gak dikirim lagi** ke perangkat tertaut
  (termasuk bot). Kalau bot gak pernah nerima isinya, gak ada cara buat buka. Itu batasan WA.
  Pakai `browser: Browsers.android('13')` di makeWASocket bisa bantu.
- Encode video di HP bisa 10–60 detik tergantung panjang video.
