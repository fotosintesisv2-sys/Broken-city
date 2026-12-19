# Bikin template statis buat .igstory & .tiktokqc (bagian yang gak
# berubah: latar, ikon, tombol, menu). Bagian yang berubah (foto profil, nama,
# teks, durasi, jam) digambar bot.js pakai ffmpeg. Kalau angka posisi di sini
# diubah, samain juga LAYAR_* di bot.js.
#
# Jalanin dari folder wa-bot:  python3 assets/layar/buat_template.py
# Butuh Pillow. Digambar 2x lalu dikecilin biar pinggirannya halus.
# Semua ikon & pola latar digambar sendiri di sini (bukan dari aplikasi aslinya).
# Template .sleepcall beda: dari screenshot owner (lihat buat_sleepcall.py).
import math
import os
import random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

DIR = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(DIR, '..', 'fonts')
S = 2


def kanvas(w, h, warna=(0, 0, 0, 0)):
    img = Image.new('RGBA', (w * S, h * S), warna)
    return img, ImageDraw.Draw(img)


def s(*v):
    return tuple(int(round(x * S)) for x in v)


def font(px, tebal=False):
    return ImageFont.truetype(os.path.join(FONTS, 'Inter-SemiBold.otf' if tebal else 'Inter-Regular.otf'), int(px * S))


def simpan(img, nama, w, h):
    img.resize((w, h), Image.LANCZOS).save(os.path.join(DIR, nama), optimize=True)
    print(nama, (w, h))


def garis(d, titik, warna, lebar):
    d.line([s(*p) for p in titik], fill=warna, width=int(lebar * S), joint='curve')
    for p in (titik[0], titik[-1]):   # ujung bulat
        r = lebar / 2
        d.ellipse(s(p[0] - r, p[1] - r, p[0] + r, p[1] + r), fill=warna)


def hati(d, cx, cy, k, warna, lebar):
    t_ = []
    for i in range(200):
        t = 2 * math.pi * i / 200
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        t_.append((cx + x * k, cy - y * k))
    d.line([s(*p) for p in t_ + [t_[0]]], fill=warna, width=int(lebar * S), joint='curve')


# ─────────────────────────── .igstory (1080x1920) ───────────────────────────
def igstory():
    W, H = 1080, 1920
    img, d = kanvas(W, H, (0, 0, 0, 255))
    # Bar progres story (sebagian udah jalan)
    d.rounded_rectangle(s(24, 22, W - 24, 28), radius=3 * S, fill=(255, 255, 255, 90))
    d.rounded_rectangle(s(24, 22, 24 + (W - 48) * 0.42, 28), radius=3 * S, fill=(255, 255, 255, 255))
    # ⋯ dan ✕ di kanan atas
    for i in range(3):
        cx = 940 + i * 16
        d.ellipse(s(cx - 5, 113, cx + 5, 123), fill='white')
    garis(d, [(1012, 100), (1044, 132)], 'white', 4)
    garis(d, [(1044, 100), (1012, 132)], 'white', 4)
    # Bawah: hati, komentar, kirim, ⋮
    y = 1836
    hati(d, 92, y + 2, 1.55, 'white', 4.5)
    # gelembung komentar (lingkaran + ekor)
    d.ellipse(s(196, y - 26, 248, y + 26), outline='white', width=int(4.5 * S))
    d.polygon([s(203, y + 12), s(196, y + 30), s(216, y + 22)], fill='white')
    # pesawat kertas
    p = [(322, y - 24), (378, y - 24), (344, y + 28), (338, y + 2), (322, y - 24)]
    d.line([s(*q) for q in p], fill='white', width=int(4.5 * S), joint='curve')
    garis(d, [(338, y + 2), (378, y - 24)], 'white', 4.5)
    for i in range(3):
        cy = y - 16 + i * 16
        d.ellipse(s(1030 - 5, cy - 5, 1030 + 5, cy + 5), fill='white')
    simpan(img, 'igstory.png', W, H)


# ─────────────────────────── .tiktokqc (1080x1500) ──────────────────────────
def tiktokqc():
    W, H = 1080, 1500
    # Latar: chat yang diblur
    bg = Image.new('RGBA', (W, H), (255, 255, 255, 255))
    b = ImageDraw.Draw(bg)
    rnd = random.Random(3)
    y = 40
    while y < H:
        if rnd.random() < 0.5:
            b.ellipse((32, y, 112, y + 80), fill=(205, 205, 210))
            w = rnd.randint(200, 520)
            b.rounded_rectangle((136, y, 136 + w, y + rnd.choice((86, 130))), radius=28, fill=(236, 236, 240))
        else:
            w = rnd.randint(180, 480)
            b.rounded_rectangle((W - 40 - w, y, W - 40, y + rnd.choice((86, 130))), radius=28, fill=(196, 186, 255))
        y += rnd.randint(150, 210)
    bg = bg.filter(ImageFilter.GaussianBlur(22))
    bg = Image.alpha_composite(bg, Image.new('RGBA', (W, H), (255, 255, 255, 70)))
    img = bg.resize((W * S, H * S), Image.BILINEAR)
    d = ImageDraw.Draw(img)

    # Menu tekan lama (bayangan + kartu putih)
    MX, MY, MW = 70, 880, 560
    items = [('Balas', 'balas'), ('Teruskan', 'teruskan'), ('Salin', 'salin'), ('Terjemahkan', 'terjemah'),
             ('Hapus untuk saya', 'hapus'), ('Laporkan', 'lapor')]
    IH = 92
    MH = 24 + IH * len(items)
    bay = Image.new('RGBA', img.size, (0, 0, 0, 0))
    ImageDraw.Draw(bay).rounded_rectangle(s(MX, MY + 6, MX + MW, MY + MH + 6), radius=24 * S, fill=(0, 0, 0, 40))
    img = Image.alpha_composite(img, bay.filter(ImageFilter.GaussianBlur(14 * S)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle(s(MX, MY, MX + MW, MY + MH), radius=24 * S, fill='white')
    f_menu = font(34)
    for i, (label, ikon) in enumerate(items):
        cy = MY + 12 + IH * i + IH / 2
        c = (254, 44, 85, 255) if ikon == 'lapor' else (22, 24, 35, 255)
        ix = MX + 52
        if ikon == 'balas':
            d.arc(s(ix - 12, cy - 6, ix + 20, cy + 26), 270, 360, fill=c, width=int(4 * S))
            d.polygon([s(ix - 18, cy - 6), s(ix - 2, cy - 18), s(ix - 2, cy + 6)], fill=c)
        elif ikon == 'teruskan':
            d.arc(s(ix - 20, cy - 6, ix + 12, cy + 26), 180, 270, fill=c, width=int(4 * S))
            d.polygon([s(ix + 18, cy - 6), s(ix + 2, cy - 18), s(ix + 2, cy + 6)], fill=c)
        elif ikon == 'salin':
            d.rounded_rectangle(s(ix - 14, cy - 18, ix + 12, cy + 10), radius=4 * S, outline=c, width=int(3.5 * S))
            d.rounded_rectangle(s(ix - 6, cy - 8, ix + 20, cy + 20), radius=4 * S, fill=c)
        elif ikon == 'terjemah':
            d.rounded_rectangle(s(ix - 20, cy - 15, ix + 20, cy + 15), radius=5 * S, outline=c, width=int(3.5 * S))
            d.text(s(ix - 7, cy), 'A', font=font(18, True), fill=c, anchor='mm')
            d.rectangle(s(ix + 3, cy - 8, ix + 14, cy + 8), fill=c)
        elif ikon == 'hapus':
            d.rounded_rectangle(s(ix - 13, cy - 12, ix + 13, cy + 20), radius=4 * S, fill=c)
            d.rectangle(s(ix - 18, cy - 17, ix + 18, cy - 13), fill=c)
            d.rectangle(s(ix - 6, cy - 22, ix + 6, cy - 17), fill=c)
            for dx in (-5, 5):
                d.line(s(ix + dx, cy - 6, ix + dx, cy + 14), fill='white', width=int(2.5 * S))
        elif ikon == 'lapor':
            garis(d, [(ix - 14, cy - 20), (ix - 14, cy + 22)], c, 4)
            d.polygon([s(ix - 14, cy - 20), s(ix + 18, cy - 20), s(ix + 8, cy - 8), s(ix + 18, cy + 4), s(ix - 14, cy + 4)], fill=c)
        d.text(s(MX + 110, cy), label, font=f_menu, fill=c, anchor='lm')
    simpan(img, 'tiktokqc.png', W, H)

    # Bar reaksi (ditempel bot.js di atas gelembung)
    RW, RH = 620, 116
    r, rd = kanvas(RW + 40, RH + 40)
    bay = Image.new('RGBA', r.size, (0, 0, 0, 0))
    ImageDraw.Draw(bay).rounded_rectangle(s(20, 26, 20 + RW, 26 + RH), radius=RH // 2 * S, fill=(0, 0, 0, 45))
    r = Image.alpha_composite(r, bay.filter(ImageFilter.GaussianBlur(10 * S)))
    rd = ImageDraw.Draw(r)
    rd.rounded_rectangle(s(20, 20, 20 + RW, 20 + RH), radius=RH // 2 * S, fill='white')
    for i, kode in enumerate(['2764', '1f602', '1f62d', '1f44d', '1f621', '1f914']):
        e = Image.open(os.path.join(DIR, 'emoji', f'{kode}.png')).convert('RGBA').resize(s(68, 68), Image.LANCZOS)
        r.alpha_composite(e, s(20 + 34 + i * 96, 20 + (RH - 68) / 2))
    simpan(r, 'reaksi.png', RW + 40, RH + 40)


igstory()
tiktokqc()
