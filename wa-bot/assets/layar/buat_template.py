# Bikin template statis buat .igstory, .sleepcall, .tiktokqc (bagian yang gak
# berubah: latar, ikon, tombol, menu). Bagian yang berubah (foto profil, nama,
# teks, durasi, jam) digambar bot.js pakai ffmpeg. Kalau angka posisi di sini
# diubah, samain juga LAYAR_* di bot.js.
#
# Jalanin dari folder wa-bot:  python3 assets/layar/buat_template.py
# Butuh Pillow. Digambar 2x lalu dikecilin biar pinggirannya halus.
# Semua ikon & pola latar digambar sendiri di sini (bukan dari aplikasi aslinya).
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


# ─────────────────────────── .sleepcall (1080x2340) ─────────────────────────
def pola_doodle(d, W, H, warna):
    """Pola doodle bikinan sendiri: bentuk-bentuk kecil garis tipis acak (seed tetap)."""
    rnd = random.Random(7)
    sel = 78
    for gy in range(0, H + sel, sel):
        for gx in range(0, W + sel, sel):
            cx = gx + rnd.uniform(-20, 20)
            cy = gy + rnd.uniform(-20, 20)
            r = rnd.uniform(11, 18)
            jenis = rnd.randrange(8)
            lw = 2.2
            if jenis == 0:
                d.ellipse(s(cx - r, cy - r, cx + r, cy + r), outline=warna, width=int(lw * S))
            elif jenis == 1:
                d.rounded_rectangle(s(cx - r, cy - r * 0.7, cx + r, cy + r * 0.7), radius=int(6 * S), outline=warna, width=int(lw * S))
            elif jenis == 2:   # bintang
                t = [(cx + r * math.cos(math.pi / 2 + i * math.pi / 5) * (1 if i % 2 == 0 else 0.45),
                      cy - r * math.sin(math.pi / 2 + i * math.pi / 5) * (1 if i % 2 == 0 else 0.45)) for i in range(10)]
                d.line([s(*q) for q in t + [t[0]]], fill=warna, width=int(lw * S), joint='curve')
            elif jenis == 3:
                hati(d, cx, cy, r / 17, warna, lw)
            elif jenis == 4:   # not balok
                d.line([s(cx - r * 0.5, cy + r * 0.6), s(cx - r * 0.5, cy - r * 0.7), s(cx + r * 0.6, cy - r), s(cx + r * 0.6, cy + r * 0.3)],
                       fill=warna, width=int(lw * S), joint='curve')
                d.ellipse(s(cx - r * 0.85, cy + r * 0.4, cx - r * 0.25, cy + r * 0.85), outline=warna, width=int(lw * S))
                d.ellipse(s(cx + r * 0.25, cy + r * 0.1, cx + r * 0.85, cy + r * 0.55), outline=warna, width=int(lw * S))
            elif jenis == 5:   # awan
                for ox, oy, rr in ((-0.45, 0.1, 0.45), (0.05, -0.2, 0.6), (0.5, 0.1, 0.42)):
                    d.ellipse(s(cx + ox * r - rr * r, cy + oy * r - rr * r, cx + ox * r + rr * r, cy + oy * r + rr * r), outline=warna, width=int(lw * S))
            elif jenis == 6:   # spiral kecil / tanda tambah
                garis(d, [(cx - r * 0.6, cy), (cx + r * 0.6, cy)], warna, lw)
                garis(d, [(cx, cy - r * 0.6), (cx, cy + r * 0.6)], warna, lw)
            else:              # segitiga
                d.polygon([s(cx, cy - r * 0.8), s(cx + r * 0.8, cy + r * 0.6), s(cx - r * 0.8, cy + r * 0.6)], outline=warna, width=int(lw * S))


def sleepcall():
    W, H = 1080, 2340
    img, d = kanvas(W, H, (11, 20, 26, 255))
    pola_doodle(d, W, H, (33, 45, 53, 255))
    # Tombol bulat kiri atas (kecilin) & kanan atas (tambah orang)
    bul = (30, 40, 46, 255)
    d.ellipse(s(22, 108, 114, 200), fill=bul)
    cx, cy = 68, 154
    garis(d, [(cx + 4, cy - 4), (cx + 20, cy - 20)], 'white', 4)
    garis(d, [(cx + 4, cy - 4), (cx + 4, cy - 15)], 'white', 4)
    garis(d, [(cx + 4, cy - 4), (cx + 15, cy - 4)], 'white', 4)
    garis(d, [(cx - 4, cy + 4), (cx - 20, cy + 20)], 'white', 4)
    garis(d, [(cx - 4, cy + 4), (cx - 4, cy + 15)], 'white', 4)
    garis(d, [(cx - 4, cy + 4), (cx - 15, cy + 4)], 'white', 4)
    d.ellipse(s(966, 108, 1058, 200), fill=bul)
    cx, cy = 1006, 154
    d.ellipse(s(cx - 14, cy - 24, cx + 10, cy), fill='white')
    d.pieslice(s(cx - 28, cy + 2, cx + 24, cy + 46), 180, 360, fill='white')
    garis(d, [(cx + 24, cy - 6), (cx + 24, cy + 14)], 'white', 4.5)
    garis(d, [(cx + 14, cy + 4), (cx + 34, cy + 4)], 'white', 4.5)

    # Panel tombol bawah
    d.rounded_rectangle(s(228, 1733, 852, 2222), radius=64 * S, fill=(17, 27, 33, 255), outline=(42, 52, 58, 255), width=2 * S)
    D = 122
    f_label = font(30)
    tombol = [
        (340, 1839, 'Speaker', 'speaker'), (540, 1839, 'Video', 'video'), (740, 1839, 'Mute', 'mute'),
        (340, 2063, 'More', 'more'), (540, 2063, 'Share', 'share'), (740, 2063, 'End', 'end'),
    ]
    for cx, cy, label, ikon in tombol:
        isi = (255, 255, 255, 255) if ikon == 'speaker' else (234, 0, 56, 255) if ikon == 'end' else (35, 45, 51, 255)
        d.ellipse(s(cx - D / 2, cy - D / 2, cx + D / 2, cy + D / 2), fill=isi)
        c = (17, 27, 33, 255) if ikon == 'speaker' else 'white'
        if ikon == 'speaker':
            d.polygon([s(cx - 20, cy - 9), s(cx - 10, cy - 9), s(cx + 4, cy - 22), s(cx + 4, cy + 22), s(cx - 10, cy + 9), s(cx - 20, cy + 9)], fill=c)
            d.arc(s(cx - 2, cy - 14, cx + 22, cy + 14), -55, 55, fill=c, width=int(4 * S))
        elif ikon == 'video':
            d.rounded_rectangle(s(cx - 26, cy - 17, cx + 10, cy + 17), radius=6 * S, fill=c)
            d.polygon([s(cx + 12, cy - 4), s(cx + 26, cy - 14), s(cx + 26, cy + 14), s(cx + 12, cy + 4)], fill=c)
        elif ikon == 'mute':
            d.rounded_rectangle(s(cx - 9, cy - 26, cx + 9, cy + 6), radius=9 * S, fill=c)
            d.arc(s(cx - 17, cy - 14, cx + 17, cy + 16), 0, 180, fill=c, width=int(4 * S))
            garis(d, [(cx, cy + 16), (cx, cy + 25)], c, 4)
            garis(d, [(cx - 22, cy - 26), (cx + 22, cy + 24)], (35, 45, 51, 255), 9)
            garis(d, [(cx - 22, cy - 26), (cx + 22, cy + 24)], c, 4)
        elif ikon == 'more':
            for i in (-1, 0, 1):
                d.ellipse(s(cx + i * 15 - 5, cy - 5, cx + i * 15 + 5, cy + 5), fill=c)
        elif ikon == 'share':
            d.rounded_rectangle(s(cx - 22, cy - 18, cx + 22, cy + 20), radius=5 * S, fill=c)
            d.polygon([s(cx, cy - 10), s(cx + 10, cy + 1), s(cx + 4, cy + 1), s(cx + 4, cy + 11), s(cx - 4, cy + 11), s(cx - 4, cy + 1), s(cx - 10, cy + 1)],
                      fill=(35, 45, 51, 255))
        elif ikon == 'end':
            d.chord(s(cx - 30, cy - 12, cx + 30, cy + 28), 200, 340, fill=c)
            d.rounded_rectangle(s(cx - 30, cy - 4, cx - 18, cy + 10), radius=4 * S, fill=c)
            d.rounded_rectangle(s(cx + 18, cy - 4, cx + 30, cy + 10), radius=4 * S, fill=c)
        d.text(s(cx, cy + 103), label, font=f_label, fill='white', anchor='mm')

    # Bar navigasi Android
    d.rectangle(s(0, 2252, W, H), fill=(0, 0, 0, 255))
    ny = 2296
    for i in range(3):
        garis(d, [(228 + i * 12, ny - 13), (228 + i * 12, ny + 13)], (170, 170, 170, 255), 3)
    d.rounded_rectangle(s(522, ny - 15, 558, ny + 15), radius=12 * S, outline=(170, 170, 170, 255), width=int(3 * S))
    garis(d, [(850, ny - 15), (836, ny), (850, ny + 15)], (170, 170, 170, 255), 3)
    # Ikon kanan status bar: baterai
    d.rounded_rectangle(s(970, 42, 1014, 70), radius=9 * S, fill=(90, 96, 100, 255))
    d.rounded_rectangle(s(1015, 51, 1019, 61), radius=2 * S, fill=(90, 96, 100, 255))
    for i in range(4):   # sinyal
        h = 8 + i * 6
        d.rectangle(s(920 + i * 9, 68 - h, 925 + i * 9, 68), fill='white')
    simpan(img, 'sleepcall.png', W, H)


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
sleepcall()
tiktokqc()
