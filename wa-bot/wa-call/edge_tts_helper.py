# Helper suara Microsoft Edge buat wa-call (ikut ke-embed di binary, gak perlu
# dijalanin manual). Pakai paket edge-tts (pip install edge-tts), jadi kalau
# Microsoft ngubah sesuatu, cukup `pip install -U edge-tts`.
#
# Protokol (satu baris JSON per pesan):
#   mulai  → {"ready": true, "version": "7.x"} atau {"ready": false, "error": "..."}
#   minta  ← {"id": 1, "text": "...", "voice": "...", "rate": "+20%", "pitch": "-15Hz",
#             "out": "/path.mp3", "stream": true}
#   jawab  → (kalau stream) {"id": 1, "first": true, "ms": 420}  ← potongan suara pertama
#             udah ketulis ke file, boleh mulai diputer sambil sisanya nyusul
#            {"id": 1, "ok": true, "ms_first": 420, "ms_total": 900}
#            atau {"id": 1, "ok": false, "error": "...", ...}
# Tiap permintaan dikerjain barengan, jadi satu yang nyangkut gak nahan yang lain.
import asyncio
import json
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


async def handle(req):
    rid = req.get("id")
    t0 = time.monotonic()
    first = None

    def ms(t):
        return None if t is None else int(t * 1000)

    try:
        c = edge_tts.Communicate(
            req["text"], req["voice"], rate=req["rate"], pitch=req["pitch"]
        )
        with open(req["out"], "wb") as f:
            async for m in c.stream():
                if m["type"] != "audio":
                    continue
                f.write(m["data"])
                f.flush()
                if first is None:
                    first = time.monotonic() - t0
                    if req.get("stream"):
                        send({"id": rid, "first": True, "ms": ms(first)})
        send({"id": rid, "ok": True, "ms_first": ms(first), "ms_total": ms(time.monotonic() - t0)})
    except Exception as e:
        send({
            "id": rid, "ok": False, "error": f"{type(e).__name__}: {e}",
            "ms_first": ms(first), "ms_total": ms(time.monotonic() - t0),
        })


async def main():
    send({"ready": True, "version": getattr(edge_tts, "__version__", "?")})
    loop = asyncio.get_running_loop()
    tasks = set()
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            return
        try:
            req = json.loads(line)
        except Exception:
            continue
        t = asyncio.create_task(handle(req))
        tasks.add(t)
        t.add_done_callback(tasks.discard)


asyncio.run(main())
