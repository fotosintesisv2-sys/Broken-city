"""Bikin template .waiphone dari screenshot WhatsApp iPhone (pesan ditekan lama).

    python3 assets/layar/buat_waiphone.py screenshot.jpg assets/layar/

Hasil:
  waiphone.jpg         screenshot yang bar emoji & gelembung pesannya sudah
                       dihapus (latar blur di bawahnya diisi halus).
  waiphone_reaksi.png  bar emoji (👍❤️😂😮😢🙏 +) dipotong dari screenshot,
                       transparan di luar bentuk kapsulnya. Bot nempelnya di
                       atas gelembung, naik-turun ikut tinggi gelembung.

Angka di bawah diukur dari screenshot 736x1308 kiriman owner bot.
"""
import sys
import os
import numpy as np
from PIL import Image

# Bar emoji (kapsul): tepi tinta x 30.5–611.5, y 435.5–541.5
BAR = (30.5, 435.5, 611.5, 541.5)
# Area yang dikosongin: bar + gelembung (x 31–380, y 563–621) + sela di antaranya.
# Menu mulai y 645, jadi berhenti di 640.
HAPUS = (22, 428, 622, 640)


def isi_halus(a, x0, y0, x1, y1, putaran=4000):
    """Isi kotak pakai rata-rata tetangga berulang (latarnya blur, jadi hasilnya nyatu)."""
    blok = a[y0 - 1:y1 + 1, x0 - 1:x1 + 1].copy()
    h, w = blok.shape[:2]
    # tebakan awal: campuran garis kiri-kanan & atas-bawah
    ty = np.linspace(0, 1, h)[:, None, None]
    tx = np.linspace(0, 1, w)[None, :, None]
    awal = ((1 - tx) * blok[:, :1] + tx * blok[:, -1:] + (1 - ty) * blok[:1] + ty * blok[-1:]) / 2
    blok[1:-1, 1:-1] = awal[1:-1, 1:-1]
    for _ in range(putaran):
        blok[1:-1, 1:-1] = (blok[:-2, 1:-1] + blok[2:, 1:-1] + blok[1:-1, :-2] + blok[1:-1, 2:]) / 4
    a[y0:y1, x0:x1] = blok[1:-1, 1:-1]


def kapsul(w, h, x0, y0, x1, y1):
    """Alpha kapsul (sudut setengah tinggi) dengan pinggiran halus."""
    r = (y1 - y0) / 2
    yy, xx = np.mgrid[0:h, 0:w] + 0.5
    cx = np.clip(xx, x0 + r, x1 - r)
    cy = (y0 + y1) / 2
    d = np.hypot(xx - cx, yy - cy)
    return np.clip(r - d + 0.5, 0, 1)


def main(src, folder):
    asli = Image.open(src).convert('RGB')
    if asli.size != (736, 1308):
        sys.exit(f'ukuran screenshot harus 736x1308 (ini {asli.size})')
    a = np.asarray(asli).astype(np.float64)

    # potong bar emoji dulu sebelum latarnya dihapus
    bx0, by0 = int(BAR[0]) - 1, int(BAR[1]) - 1
    bx1, by1 = int(BAR[2]) + 2, int(BAR[3]) + 2
    bar = a[by0:by1, bx0:bx1]
    alpha = kapsul(bx1 - bx0, by1 - by0, BAR[0] - bx0, BAR[1] - by0, BAR[2] - bx0, BAR[3] - by0)
    rgba = np.dstack([bar, alpha * 255]).round().clip(0, 255).astype(np.uint8)
    Image.fromarray(rgba, 'RGBA').save(os.path.join(folder, 'waiphone_reaksi.png'), optimize=True)

    isi_halus(a, *HAPUS)
    Image.fromarray(a.round().clip(0, 255).astype(np.uint8)).save(
        os.path.join(folder, 'waiphone.jpg'), quality=92, subsampling=0)
    print('posisi bar di screenshot:', bx0, by0, 'ukuran', bx1 - bx0, by1 - by0)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
