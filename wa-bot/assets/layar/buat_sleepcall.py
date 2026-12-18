# Bikin assets/layar/sleepcall.jpg dari screenshot telepon WA (1080x2340) yang
# dikirim owner: jam status bar, nama, baris "End-to-end encrypted", dan foto profilnya dihapus,
# bekasnya ditambal potongan doodle dari bagian lain yang pinggirannya paling
# cocok (SSD di cincin pinggir). Nama, durasi, foto baru digambar bot.js (SLC).
# Screenshot sumbernya gak ikut di repo.
#
#   python3 assets/layar/buat_sleepcall.py screenshot.jpg assets/layar/sleepcall.jpg
# Butuh Pillow + numpy. ±30 detik.
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

src, out = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
a = np.asarray(im).astype(np.float32)
H, W, _ = a.shape
hasil = a.copy()

def tambal(x0, y0, x1, y1, topeng=None, cincin=8, area=((0, 230, 1080, 700), (0, 1250, 1080, 1700))):
    w, h = x1 - x0, y1 - y0
    # topeng: True = piksel yang diganti (default kotak penuh)
    if topeng is None:
        topeng = np.ones((h, w), bool)
    # cincin pinggir di luar topeng (dalam kotak yang diperluas)
    X0, Y0, X1, Y1 = x0 - cincin, y0 - cincin, x1 + cincin, y1 + cincin
    besar = np.zeros((Y1 - Y0, X1 - X0), bool)
    besar[cincin:cincin + h, cincin:cincin + w] = topeng
    lebar = np.asarray(Image.fromarray(besar.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(2 * cincin + 1))) > 0
    ring = lebar & ~besar
    target = a[Y0:Y1, X0:X1][ring]
    terbaik = None
    for ax0, ay0, ax1, ay1 in area:
        for sy in range(ay0, ay1 - (Y1 - Y0), 2):
            for sx in range(ax0, ax1 - (X1 - X0), 2):
                c = a[sy:sy + Y1 - Y0, sx:sx + X1 - X0][ring]
                d = ((c - target) ** 2).sum()
                if terbaik is None or d < terbaik[0]:
                    terbaik = (d, sx, sy)
    d, sx, sy = terbaik
    patch = a[sy:sy + Y1 - Y0, sx:sx + X1 - X0]
    reg = hasil[Y0:Y1, X0:X1]
    reg[besar] = patch[besar]
    print('tambal', (x0, y0, x1, y1), 'dari', (sx, sy), 'skor', round(d / ring.sum(), 1))

# jam di status bar (tinta x 69–122, y 50–68) — digambar ulang bot.js (SLC.JAM_*)
tambal(63, 44, 128, 74, area=((0, 230, 1080, 700), (0, 1250, 1080, 1700)))
# nama + e2e
tambal(392, 118, 688, 200)
# foto: lingkaran d≈359 di (360,839) → topeng lingkaran d 368
x0, y0, D = 355, 834, 369
m = Image.new('L', (D, D), 0)
ImageDraw.Draw(m).ellipse((0, 0, D - 1, D - 1), fill=255)
tambal(x0, y0, x0 + D, y0 + D, np.asarray(m) > 0)
Image.fromarray(hasil.clip(0, 255).astype(np.uint8)).save(out, quality=92, optimize=True)
