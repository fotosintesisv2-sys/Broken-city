# Helper suara Microsoft Edge buat wa-call (ikut ke-embed di binary, gak perlu
# dijalanin manual). Pakai paket edge-tts (pip install edge-tts), jadi kalau
# Microsoft ngubah sesuatu, cukup `pip install -U edge-tts`.
#
# Protokol (satu baris JSON per pesan):
#   mulai  → {"ready": true, "version": "7.x"} atau {"ready": false, "error": "..."}
#   minta  ← {"text": "...", "voice": "...", "rate": "+20%", "pitch": "-15Hz", "out": "/path.mp3"}
#   jawab  → {"ok": true} atau {"ok": false, "error": "..."}
import asyncio
import json
import sys


def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


try:
    import edge_tts
except Exception as e:  # belum ke-install / rusak
    send({"ready": False, "error": f"{type(e).__name__}: {e}"})
    sys.exit(1)


async def main():
    send({"ready": True, "version": getattr(edge_tts, "__version__", "?")})
    loop = asyncio.get_running_loop()
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            return
        try:
            req = json.loads(line)
            c = edge_tts.Communicate(
                req["text"], req["voice"], rate=req["rate"], pitch=req["pitch"]
            )
            await c.save(req["out"])
            send({"ok": True})
        except Exception as e:
            send({"ok": False, "error": f"{type(e).__name__}: {e}"})


asyncio.run(main())
