# Bikin template.png buat .ignotes: bagian yang gak berubah (lembar putih,
# pegangan, kolom balas + kursor + emoji + ikon hati, keyboard 2 baris yang
# kepotong bawah). Bagian yang berubah (deretan note di atas, foto profil, nama,
# isi note, "Balas ke ...") digambar bot.js pakai ffmpeg. Kalau angka posisi di
# sini diubah, samain juga IGN di bot.js.
#
# Jalanin dari folder wa-bot:  python3 assets/ignotes/buat_template.py
# Butuh Pillow. Digambar 2x lalu dikecilin biar pinggirannya halus.
import math
import os
from PIL import Image, ImageDraw, ImageFont

DIR = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(DIR, '..', 'fonts', 'Inter-Regular.otf')
S = 2                        # skala gambar sementara
W, H = 1080, 1406
SHEET_TOP, SHEET_R = 378, 40
BAR = (18, 796, 962, 908)    # kolom "Balas ke ..."
KB_TOP = 944                 # keyboard

img = Image.new('RGBA', (W * S, H * S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
s = lambda *v: tuple(int(round(x * S)) for x in v)
font = lambda px: ImageFont.truetype(FONT, int(px * S))

# Lembar putih (sudut atas bulat)
d.rounded_rectangle(s(0, SHEET_TOP, W, H + SHEET_R), radius=SHEET_R * S, fill='#ffffff')
# Pegangan geser
d.rounded_rectangle(s(W / 2 - 30, SHEET_TOP + 31, W / 2 + 30, SHEET_TOP + 39), radius=4 * S, fill='#c7c7cf')

# Kolom balas + kursor
d.rounded_rectangle(s(*BAR), radius=(BAR[3] - BAR[1]) // 2 * S, fill='#edeefb')
cy = (BAR[1] + BAR[3]) / 2
d.rounded_rectangle(s(37, cy - 22, 40, cy + 22), radius=1 * S, fill='#4f6df5')
for x, kode in zip((652, 761, 866), ['2728', '1f62e', '1f494']):
    e = Image.open(os.path.join(DIR, 'emoji', f'{kode}.png')).convert('RGBA').resize(s(62, 62), Image.LANCZOS)
    img.alpha_composite(e, s(x - 31, cy - 31))

# Ikon hati (garis), di luar kolom balas
hx, hy, hk = 1022, cy + 2, 1.8
titik = []
for i in range(200):
    t = 2 * math.pi * i / 200
    x = 16 * math.sin(t) ** 3
    y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
    titik.append(s(hx + x * hk, hy - y * hk))
d.line(titik + [titik[0]], fill='#262626', width=5 * S, joint='curve')

# Keyboard lavender: baris saran + 2 baris tombol (bawahnya kepotong kayak screenshot)
d.rectangle(s(0, KB_TOP, W, H), fill='#cfd1f0')
f_saran = font(40)
for x, kata in zip((151, 525, 915), ['Aku', 'Saya', 'Itu']):
    d.text(s(x, 1031), kata, font=f_saran, fill='#2b2c3b', anchor='mm')

f_huruf = font(42)
KW, GAP, KH, MARGIN = 92, 15, 128, 12


def tombol(x0, y0, huruf):
    # bayangan tipis di bawah tombol
    d.rounded_rectangle(s(x0, y0 + 3, x0 + KW, y0 + KH + 3), radius=16 * S, fill='#b5b8dc')
    d.rounded_rectangle(s(x0, y0, x0 + KW, y0 + KH), radius=16 * S, fill='#ffffff')
    d.text(s(x0 + KW / 2, y0 + KH / 2), huruf, font=f_huruf, fill='#3a3a44', anchor='mm')


for i, h in enumerate('QWERTYUIOP'):
    tombol(MARGIN + i * (KW + GAP), 1100, h)
x0 = (W - (9 * KW + 8 * GAP)) / 2
for i, h in enumerate('ASDFGHJKL'):
    tombol(x0 + i * (KW + GAP), 1270, h)

img = img.resize((W, H), Image.LANCZOS)
img.save(os.path.join(DIR, 'template.png'), optimize=True)
print('template.png', img.size)
