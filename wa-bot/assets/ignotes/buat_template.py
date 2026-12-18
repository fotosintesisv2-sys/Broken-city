# Bikin template.png buat .ignotes (bagian yang gak berubah: lembar putih,
# kolom balas + emoji + ikon hati, keyboard). Bagian yang berubah (latar
# blur, foto profil, nama, isi note, "Balas ke ...") digambar bot.js pakai
# ffmpeg. Kalau angka posisi di sini diubah, samain juga IGN_* di bot.js.
#
# Jalanin dari folder wa-bot:  python3 assets/ignotes/buat_template.py
# Butuh Pillow. Digambar 2x lalu dikecilin biar pinggirannya halus.
import math
import os
from PIL import Image, ImageDraw, ImageFont

DIR = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(DIR, '..', 'fonts', 'Inter-Regular.otf')
S = 2                      # skala gambar sementara
W, H = 1080, 1406
SHEET_TOP, SHEET_R = 330, 44
BAR = (36, 752, 920, 852)  # kolom "Balas ke ..."
KB_TOP = 880               # keyboard

img = Image.new('RGBA', (W * S, H * S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
s = lambda *v: tuple(int(round(x * S)) for x in v)
font = lambda px: ImageFont.truetype(FONT, int(px * S))

# Lembar putih (sudut atas bulat)
d.rounded_rectangle(s(0, SHEET_TOP, W, H + SHEET_R), radius=SHEET_R * S, fill='#ffffff')
# Pegangan geser
d.rounded_rectangle(s(W / 2 - 48, SHEET_TOP + 22, W / 2 + 48, SHEET_TOP + 32), radius=5 * S, fill='#d4d4d4')

# Kolom balas
d.rounded_rectangle(s(*BAR), radius=(BAR[3] - BAR[1]) // 2 * S, fill='#efeff3', outline='#e4e4ea', width=2 * S)
cy = (BAR[1] + BAR[3]) / 2
for i, kode in enumerate(['2728', '1f62e', '1f494']):
    e = Image.open(os.path.join(DIR, 'emoji', f'{kode}.png')).convert('RGBA').resize(s(54, 54), Image.LANCZOS)
    img.alpha_composite(e, s(684 + i * 78, cy - 27))

# Ikon hati (garis)
hx, hy, hk = 992, cy + 2, 1.75
titik = []
for i in range(200):
    t = 2 * math.pi * i / 200
    x = 16 * math.sin(t) ** 3
    y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
    titik.append(s(hx + x * hk, hy - y * hk))
d.line(titik + [titik[0]], fill='#262626', width=5 * S, joint='curve')

# Keyboard
d.rectangle(s(0, KB_TOP, W, H), fill='#e2e3f3')
f_saran = font(38)
for i, kata in enumerate(['Aku', 'Saya', 'Itu']):
    d.text(s(180 + i * 360, KB_TOP + 35), kata, font=f_saran, fill='#303030', anchor='mm')
for x in (360, 720):
    d.line(s(x, KB_TOP + 18, x, KB_TOP + 52), fill='#b9bbd3', width=2 * S)

f_huruf = font(42)
GAP, MARGIN, KH = 12, 10, 90
KW = (W - 2 * MARGIN - 9 * GAP) / 10
BARIS_Y = [962, 1068, 1174, 1280]
ABU = '#c7c9df'


def tombol(x0, y0, w, isi=None, warna='#ffffff'):
    d.rounded_rectangle(s(x0, y0, x0 + w, y0 + KH), radius=14 * S, fill=warna)
    if isi:
        d.text(s(x0 + w / 2, y0 + KH / 2), isi, font=f_huruf, fill='#1c1c1c', anchor='mm')


for i, h in enumerate('QWERTYUIOP'):
    tombol(MARGIN + i * (KW + GAP), BARIS_Y[0], KW, h)
x0 = (W - (9 * KW + 8 * GAP)) / 2
for i, h in enumerate('ASDFGHJKL'):
    tombol(x0 + i * (KW + GAP), BARIS_Y[1], KW, h)
LEBAR = KW * 1.45
tombol(MARGIN, BARIS_Y[2], LEBAR, warna=ABU)
x0 = (W - (7 * KW + 6 * GAP)) / 2
for i, h in enumerate('ZXCVBNM'):
    tombol(x0 + i * (KW + GAP), BARIS_Y[2], KW, h)
tombol(W - MARGIN - LEBAR, BARIS_Y[2], LEBAR, warna=ABU)
# Panah shift
sx, sy = MARGIN + LEBAR / 2, BARIS_Y[2] + KH / 2
d.polygon([s(sx, sy - 20), s(sx + 18, sy), s(sx + 8, sy), s(sx + 8, sy + 18),
           s(sx - 8, sy + 18), s(sx - 8, sy), s(sx - 18, sy)], outline='#1c1c1c', width=3 * S)
# Hapus
bx, by = W - MARGIN - LEBAR / 2, BARIS_Y[2] + KH / 2
d.polygon([s(bx - 26, by), s(bx - 12, by - 16), s(bx + 24, by - 16), s(bx + 24, by + 16), s(bx - 12, by + 16)],
          outline='#1c1c1c', width=3 * S)
d.line([s(bx - 2, by - 7), s(bx + 12, by + 7)], fill='#1c1c1c', width=3 * S)
d.line([s(bx - 2, by + 7), s(bx + 12, by - 7)], fill='#1c1c1c', width=3 * S)
# Baris bawah: ?123 · koma · spasi · titik · enter
y4 = BARIS_Y[3]
tombol(MARGIN, y4, LEBAR, warna=ABU)
d.text(s(MARGIN + LEBAR / 2, y4 + KH / 2), '?123', font=font(34), fill='#1c1c1c', anchor='mm')
tombol(MARGIN + LEBAR + GAP, y4, KW, ',', warna=ABU)
spasi_x = MARGIN + LEBAR + KW + 2 * GAP
spasi_w = W - 2 * MARGIN - 2 * LEBAR - 2 * KW - 4 * GAP
tombol(spasi_x, y4, spasi_w)
tombol(spasi_x + spasi_w + GAP, y4, KW, '.', warna=ABU)
ex = W - MARGIN - LEBAR
tombol(ex, y4, LEBAR, warna='#3b82f6')
cx, cy2 = ex + LEBAR / 2, y4 + KH / 2
d.line([s(cx + 18, cy2 - 16), s(cx + 18, cy2 + 4), s(cx - 16, cy2 + 4)], fill='#ffffff', width=4 * S, joint='curve')
d.polygon([s(cx - 24, cy2 + 4), s(cx - 12, cy2 - 6), s(cx - 12, cy2 + 14)], fill='#ffffff')

img = img.resize((W, H), Image.LANCZOS)
img.save(os.path.join(DIR, 'template.png'), optimize=True)
print('template.png', img.size)
