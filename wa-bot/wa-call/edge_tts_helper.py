# Helper suara Microsoft Edge buat wa-call (ikut ke-embed di binary, gak perlu
# dijalanin manual). Pakai paket edge-tts (pip install edge-tts), jadi kalau
# Microsoft ngubah sesuatu, cukup `pip install -U edge-tts`.
#
# Protokol (satu baris JSON per pesan):
#   mulai  → {"ready": true, "version": "7.x", "keep": true}
#            atau {"ready": false, "error": "..."}
#   minta  ← {"id": 1, "text": "...", "voice": "...", "rate": "+20%", "pitch": "-15Hz",
#             "out": "/path.mp3", "stream": true}
#   jawab  → (kalau stream) {"id": 1, "first": true, "ms": 420}  ← potongan suara pertama
#             udah ketulis ke file, boleh mulai diputer sambil sisanya nyusul
#            {"id": 1, "ok": true, "ms_first": 420, "ms_total": 900, "mode": "pakai-ulang"}
#            atau {"id": 1, "ok": false, "error": "...", ...}
#   pemanasan ← {"cmd": "warm"}  (buka koneksi duluan pas telepon diangkat /
#             orang mulai ngomong, biar pas jawaban siap koneksinya udah ada)
#
# Biar cepet, satu koneksi WebSocket ke Microsoft dibiarin kebuka dan dipakai
# berkali-kali, jadi gak bayar nyambung + TLS + token tiap kalimat.
# mode: "pakai-ulang" = lewat koneksi yang udah kebuka, "sambung" = koneksi baru
# (terus disimpen), "biasa" = edge_tts.Communicate (dipakai kalau mode koneksi
# tetap gagal / gak didukung). Token & format pesan tetap dibikin paket edge-tts.
import asyncio
import json
import os
import sys
import time


def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


try:
    import edge_tts
except Exception as e:  # belum ke-install / rusak
    send({"ready": False, "error": f"{type(e).__name__}: {e}"})
    sys.exit(1)

# Bagian dalam edge-tts buat koneksi tetap. Kalau versi edge-tts ngubah ini,
# mode tetap dimatiin dan semua lewat Communicate (tetap jalan, cuma lebih lambat).
try:
    from xml.sax.saxutils import escape

    import aiohttp
    from edge_tts.config import TTSConfig
    from edge_tts.constants import SEC_MS_GEC_VERSION, WSS_HEADERS, WSS_URL
    from edge_tts.drm import DRM
    from edge_tts.network import SSL_CTX
    from edge_tts.protocol import (
        connect_id,
        date_to_string,
        get_headers_and_data,
        mkssml,
        ssml_headers_plus_data,
    )
    from edge_tts.text import remove_incompatible_characters

    KEEP_OK = True
except Exception as e:
    KEEP_OK = False
    print(f"wa-call edge helper: mode koneksi tetap mati ({type(e).__name__}: {e})", file=sys.stderr, flush=True)

WSS = os.environ.get("WACALL_EDGE_WSS") or (WSS_URL if KEEP_OK else "")

FIRST_WAIT_REUSED = 1.5  # koneksi lama yang gak nyaut segini → dianggap basi
FIRST_WAIT_FRESH = 4.0
NEXT_WAIT = 10.0
STALE = 20.0  # koneksi nganggur lebih lama dari ini disambung ulang pas pemanasan
MAX_TEXT = 4000  # edge-tts motong per 4096 byte; teks lebih panjang lewat cara biasa
CLOSED_TYPES = ()
if KEEP_OK:
    CLOSED_TYPES = (aiohttp.WSMsgType.CLOSE, aiohttp.WSMsgType.CLOSING,
                    aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR)


def log(msg):
    print(f"wa-call edge helper: {msg}", file=sys.stderr, flush=True)


class Gone(Exception):
    """Koneksi ketutup/basi sebelum ada suara (aman diulang di koneksi baru)."""


class Keep:
    def __init__(self):
        self.session = None
        self.ws = None
        self.lock = asyncio.Lock()
        self.turns = 0  # kalimat yang sukses di koneksi ini
        self.last = 0.0  # terakhir dipakai / disambung
        self.multi_fails = 0  # pakai ulang (turn ke-2 dst) gagal beruntun
        self.no_multi = False  # Microsoft gak mau 2 kalimat di 1 koneksi
        self.disabled = not KEEP_OK

    def alive(self):
        return self.ws is not None and not self.ws.closed

    async def close(self):
        ws, sess = self.ws, self.session
        self.ws, self.session, self.turns = None, None, 0
        try:
            if ws is not None:
                await ws.close()
        except Exception:
            pass
        try:
            if sess is not None:
                await sess.close()
        except Exception:
            pass

    async def connect(self):
        await self.close()
        self.session = aiohttp.ClientSession(trust_env=True)

        async def dial():
            url = (
                f"{WSS}&ConnectionId={connect_id()}"
                f"&Sec-MS-GEC={DRM.generate_sec_ms_gec()}"
                f"&Sec-MS-GEC-Version={SEC_MS_GEC_VERSION}"
            )
            kw = {"ssl": SSL_CTX} if url.startswith("wss:") else {}
            return await asyncio.wait_for(
                self.session.ws_connect(
                    url, compress=15, headers=DRM.headers_with_muid(WSS_HEADERS), **kw
                ),
                10,
            )

        try:
            self.ws = await dial()
        except aiohttp.ClientResponseError as e:
            if e.status != 403:
                raise
            DRM.handle_client_response_error(e)  # jam HP beda sama server: koreksi, coba lagi
            self.ws = await dial()
        self.last = time.monotonic()

    async def warm(self):
        """Pastiin ada koneksi siap pakai (dipanggil pas telepon diangkat / orang mulai ngomong)."""
        if self.disabled:
            return
        async with self.lock:
            if self.alive() and time.monotonic() - self.last < STALE:
                try:
                    msg = await self.ws.receive(timeout=0.01)
                except asyncio.TimeoutError:
                    return  # gak ada apa-apa = masih kebuka
                if msg.type not in CLOSED_TYPES:
                    return
            try:
                await self.connect()
            except Exception as e:
                await self.close()
                log(f"pemanasan gagal: {type(e).__name__}: {e}")

    async def turn(self, req, text, f, on_audio, first_wait):
        tc = TTSConfig(req["voice"], req["rate"], "+0%", req["pitch"], "SentenceBoundary")
        ws = self.ws
        await ws.send_str(
            f"X-Timestamp:{date_to_string()}\r\n"
            "Content-Type:application/json; charset=utf-8\r\n"
            "Path:speech.config\r\n\r\n"
            '{"context":{"synthesis":{"audio":{"metadataoptions":{'
            '"sentenceBoundaryEnabled":"true","wordBoundaryEnabled":"false"},'
            '"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n'
        )
        await ws.send_str(ssml_headers_plus_data(connect_id(), date_to_string(), mkssml(tc, text)))
        got = False
        paths = []  # pesan teks dari Microsoft, buat log kalau gagal

        def seen():
            return f"{time.monotonic() - t0:.1f} dtk, dapet: {', '.join(paths) or 'gak ada'}"

        t0 = time.monotonic()
        while True:
            try:
                msg = await ws.receive(timeout=NEXT_WAIT if got else first_wait)
            except asyncio.TimeoutError:
                if got:
                    raise ConnectionError(f"suara berhenti di tengah ({seen()})")
                raise Gone(f"gak ada suara ({seen()})")
            if msg.type == aiohttp.WSMsgType.TEXT:
                enc = msg.data.encode("utf-8")
                params, _ = get_headers_and_data(enc, enc.find(b"\r\n\r\n"))
                path = params.get(b"Path", b"?").decode("utf-8", "replace")
                if path != "audio.metadata":
                    paths.append(path)
                if path == "turn.end":
                    break
            elif msg.type == aiohttp.WSMsgType.BINARY:
                if len(msg.data) < 2:
                    continue
                hl = int.from_bytes(msg.data[:2], "big")
                if hl > len(msg.data):
                    raise ValueError("pesan suara rusak")
                params, data = get_headers_and_data(msg.data, hl)
                if params.get(b"Path") == b"audio" and data:
                    f.write(data)
                    f.flush()
                    if not got:
                        got = True
                        on_audio()
            elif got:
                raise ConnectionError(f"koneksi ketutup di tengah suara ({seen()})")
            else:
                raise Gone(f"koneksi ketutup {msg.type.name} ({seen()})")
        if not got:
            raise Gone(f"selesai tanpa suara ({seen()})")
        self.turns += 1
        self.last = time.monotonic()

    async def synth(self, req, f, on_audio):
        """Balikin mode ("pakai-ulang"/"sambung") kalau sukses, None = pakai cara biasa."""
        if self.disabled:
            return None
        text = escape(remove_incompatible_characters(req["text"]))
        if len(text.encode("utf-8")) > MAX_TEXT:
            return None
        async with self.lock:
            reused = self.alive()
            multi = reused and self.turns > 0  # koneksi ini udah pernah ngomong
            try:
                if not reused:
                    await self.connect()
                await self.turn(req, text, f, on_audio, FIRST_WAIT_REUSED if reused else FIRST_WAIT_FRESH)
                if multi:
                    self.multi_fails = 0
                if self.no_multi:
                    await self.close()  # koneksi berikutnya dibuka pas pemanasan
                return "pakai-ulang" if reused else "sambung"
            except Gone as e:
                await self.close()
                log(f"{'koneksi lama' if reused else 'koneksi baru'}: {e}")
                if not reused:
                    log(f"koneksi tetap gagal ({e}), pakai cara biasa")
                    return None
                if multi:
                    self.multi_fails += 1
                    if self.multi_fails >= 3 and not self.no_multi:
                        self.no_multi = True
                        log("Microsoft gak mau 1 koneksi dipakai buat banyak kalimat: "
                            "koneksi ditutup tiap kelar, dibuka lagi pas pemanasan")
                # Koneksi lama basi: sekali lagi pakai koneksi baru.
                try:
                    await self.connect()
                    await self.turn(req, text, f, on_audio, FIRST_WAIT_FRESH)
                    if self.no_multi:
                        await self.close()
                    return "sambung"
                except Exception as e2:
                    await self.close()
                    if f.tell() > 0:
                        raise
                    log(f"koneksi tetap gagal ({type(e2).__name__}: {e2}), pakai cara biasa")
                    return None
            except Exception as e:
                await self.close()
                if f.tell() > 0:
                    raise  # suara udah setengah keputer: jangan diulang dari awal
                log(f"koneksi tetap error ({type(e).__name__}: {e}), pakai cara biasa")
                return None


keep = Keep()


async def handle(req):
    rid = req.get("id")
    t0 = time.monotonic()
    first = None
    mode = None

    def ms(t):
        return None if t is None else int(t * 1000)

    def on_audio():
        nonlocal first
        if first is None:
            first = time.monotonic() - t0
            if req.get("stream"):
                send({"id": rid, "first": True, "ms": ms(first)})

    try:
        with open(req["out"], "wb") as f:
            mode = await keep.synth(req, f, on_audio)
            if mode is None:
                mode = "biasa"
                c = edge_tts.Communicate(
                    req["text"], req["voice"], rate=req["rate"], pitch=req["pitch"]
                )
                async for m in c.stream():
                    if m["type"] != "audio":
                        continue
                    f.write(m["data"])
                    f.flush()
                    on_audio()
        send({"id": rid, "ok": True, "ms_first": ms(first), "ms_total": ms(time.monotonic() - t0), "mode": mode})
    except Exception as e:
        send({
            "id": rid, "ok": False, "error": f"{type(e).__name__}: {e}",
            "ms_first": ms(first), "ms_total": ms(time.monotonic() - t0), "mode": mode,
        })


async def main():
    send({"ready": True, "version": getattr(edge_tts, "__version__", "?"), "keep": not keep.disabled})
    loop = asyncio.get_running_loop()
    tasks = set()
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            await keep.close()
            return
        try:
            req = json.loads(line)
        except Exception:
            continue
        if req.get("cmd") == "warm":
            t = asyncio.create_task(keep.warm())
        else:
            t = asyncio.create_task(handle(req))
        tasks.add(t)
        t.add_done_callback(tasks.discard)


asyncio.run(main())
