# Bikin template .mlrank: latar kartu (mlrank.png) + lambang tiap rank
# (mlrank_<rank>.png). Semua digambar sendiri di sini pakai bentuk geometri
# (perisai, sayap, permata, mahkota), BUKAN aset/logo dari game aslinya.
# Teks (nama, rank, bintang, statistik) digambar bot.js pakai ffmpeg.
#
# Jalanin dari folder wa-bot:  python3 assets/layar/buat_ml.py
# Butuh Pillow + numpy. Digambar 2x lalu dikecilin biar pinggirannya halus.
import math
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

DIR = os.path.dirname(os.path.abspath(__file__))
S = 2
W, H = 1080, 1350
LAMBANG = 460   # ukuran png lambang (persegi)

# kunci: (warna perisai atas, warna perisai bawah, bingkai, permata, jumlah bulu sayap, mahkota, cahaya)
RANK = {
    'warrior':     ((150, 98, 64), (84, 50, 30), (214, 150, 98), (240, 190, 130), 0, 0, None),
    'elite':       ((170, 180, 196), (88, 98, 116), (226, 232, 242), (190, 220, 255), 0, 0, None),
    'master':      ((214, 160, 52), (120, 80, 18), (250, 218, 128), (255, 236, 160), 2, 0, None),
    'grandmaster': ((128, 84, 190), (60, 34, 104), (244, 206, 118), (214, 176, 255), 2, 0, None),
    'epic':        ((28, 150, 124), (8, 74, 64), (244, 210, 126), (130, 255, 214), 3, 0, None),
    'legend':      ((52, 98, 206), (20, 40, 110), (250, 216, 126), (150, 206, 255), 3, 1, None),
    'mythic':      ((176, 40, 62), (84, 10, 26), (252, 208, 116), (255, 130, 130), 4, 1, (255, 90, 90)),
    'honor':       ((116, 56, 190), (48, 16, 100), (255, 222, 136), (236, 160, 255), 4, 2, (190, 110, 255)),
    'glory':       ((230, 134, 30), (130, 56, 6), (255, 238, 168), (255, 214, 100), 5, 2, (255, 180, 60)),
    'immortal':    ((156, 14, 40), (40, 2, 12), (255, 228, 146), (255, 96, 96), 5, 3, (255, 60, 70)),
}


def campur(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def gradasi_dalam(mask, atas, bawah):
    """Isi mask (L) dengan gradasi atas→bawah, balikin RGBA."""
    w, h = mask.size
    t = np.linspace(0, 1, h)[:, None, None]
    warna = (np.array(atas)[None, None] * (1 - t) + np.array(bawah)[None, None] * t)
    warna = np.broadcast_to(warna, (h, w, 3))
    rgba = np.dstack([warna, np.asarray(mask)]).astype(np.uint8)
    return Image.fromarray(rgba, 'RGBA')


def perisai(cx, y0, y1, hw):
    """Titik-titik perisai: atas rata, sisi turun lalu meruncing ke bawah."""
    kiri, kanan = [], []
    for i in range(61):
        s = i / 60
        y = y0 + (y1 - y0) * s
        f = 1.0 if s < 0.42 else max(0.0, math.cos((s - 0.42) / 0.58 * math.pi / 2)) ** 0.75
        kiri.append((cx - hw * f, y))
        kanan.append((cx + hw * f, y))
    # sudut atas sedikit melengkung ke dalam di tengah
    atas = [(cx + hw * (1 - 2 * j / 20), y0 + 10 * S * math.sin(math.pi * j / 20)) for j in range(21)]
    return atas + kiri[1:] + kanan[::-1][:-1]


def lambang(kunci):
    atas, bawah, bingkai, permata, bulu, mahkota, cahaya = RANK[kunci]
    N = LAMBANG * S
    img = Image.new('RGBA', (N, N), (0, 0, 0, 0))
    cx = N / 2

    if cahaya:
        glow = Image.new('RGBA', (N, N), (0, 0, 0, 0))
        ImageDraw.Draw(glow).ellipse([N * 0.18, N * 0.16, N * 0.82, N * 0.84], fill=cahaya + (150,))
        img = Image.alpha_composite(img, glow.filter(ImageFilter.GaussianBlur(N * 0.08)))

    d = ImageDraw.Draw(img)
    gelap = campur(bingkai, (0, 0, 0), 0.45)

    # sayap: bulu-bulu panjang miring ke luar, makin tinggi rank makin banyak
    for sisi in (-1, 1):
        for i in range(bulu):
            sud = math.radians(-28 + i * 17)          # sudut bulu (dari horizontal)
            pj = N * (0.36 - i * 0.025)               # panjang bulu
            lb = N * 0.045                             # lebar pangkal bulu
            px, py = cx + sisi * N * 0.15, N * (0.40 + i * 0.07)
            ux, uy = math.cos(sud) * sisi, math.sin(sud)
            nx, ny = -uy, ux
            ujung = (px + ux * pj, py + uy * pj)
            tengah = (px + ux * pj * 0.55, py + uy * pj * 0.55)
            pol = [(px + nx * lb, py + ny * lb), (tengah[0] + nx * lb * 0.9, tengah[1] + ny * lb * 0.9), ujung,
                   (tengah[0] - nx * lb * 0.7, tengah[1] - ny * lb * 0.7), (px - nx * lb, py - ny * lb)]
            d.polygon(pol, fill=gelap)
            dalam = [(x * 0.92 + px * 0.08, y * 0.92 + py * 0.08) for x, y in pol]
            d.polygon(dalam, fill=campur(bingkai, (255, 255, 255), 0.1 if i % 2 else 0))

    # mahkota di atas perisai (mythic ke atas): 3/5/7 tanduk
    if mahkota:
        n = 1 + 2 * mahkota
        lebar, y_dasar, tinggi = N * 0.30, N * 0.215, N * 0.13
        pts = [(cx - lebar / 2, y_dasar)]
        for j in range(n):
            x = cx - lebar / 2 + lebar * (j + 0.5) / n
            t = tinggi * (1.0 if j == n // 2 else 0.72 - 0.08 * abs(j - n // 2))
            pts += [(x - lebar / n * 0.35, y_dasar - t * 0.45), (x, y_dasar - t), (x + lebar / n * 0.35, y_dasar - t * 0.45)]
        pts += [(cx + lebar / 2, y_dasar), (cx + lebar / 2, y_dasar + N * 0.04), (cx - lebar / 2, y_dasar + N * 0.04)]
        d.polygon(pts, fill=bingkai, outline=gelap)
        for j in range(n):
            x = cx - lebar / 2 + lebar * (j + 0.5) / n
            t = tinggi * (1.0 if j == n // 2 else 0.72 - 0.08 * abs(j - n // 2))
            r = N * 0.012
            d.ellipse([x - r, y_dasar - t - r, x + r, y_dasar - t + r], fill=permata)

    # perisai: bingkai luar → garis gelap → isi gradasi
    y0, y1, hw = N * 0.25, N * 0.86, N * 0.205
    d.polygon(perisai(cx, y0 - N * 0.02, y1 + N * 0.03, hw + N * 0.025), fill=gelap)
    d.polygon(perisai(cx, y0 - N * 0.01, y1 + N * 0.015, hw + N * 0.014), fill=bingkai)
    m = Image.new('L', (N, N), 0)
    ImageDraw.Draw(m).polygon(perisai(cx, y0 + N * 0.01, y1 - N * 0.01, hw - N * 0.006), fill=255)
    img = Image.alpha_composite(img, gradasi_dalam(m, atas, bawah))
    d = ImageDraw.Draw(img)

    # kilap di setengah atas perisai
    kil = Image.new('L', (N, N), 0)
    ImageDraw.Draw(kil).polygon(perisai(cx, y0 + N * 0.02, y1 - N * 0.02, hw - N * 0.02)[:40] +
                                [(cx + hw * 0.6, N * 0.48), (cx - hw * 0.6, N * 0.5)], fill=40)
    putih = Image.new('RGBA', (N, N), (255, 255, 255, 0))
    putih.putalpha(kil)
    img = Image.alpha_composite(img, putih)
    d = ImageDraw.Draw(img)

    # permata segi enam di tengah, sisi-sisinya terang/gelap biar kelihatan berfaset
    gy, gr = N * 0.53, N * 0.115
    titik = [(cx + gr * math.sin(math.pi / 3 * k), gy - gr * math.cos(math.pi / 3 * k)) for k in range(6)]
    d.polygon([(cx + (gr + N * 0.018) * math.sin(math.pi / 3 * k), gy - (gr + N * 0.018) * math.cos(math.pi / 3 * k))
               for k in range(6)], fill=bingkai)
    for k in range(6):
        terang = [0.55, 0.35, 0.05, -0.25, -0.1, 0.25][k]
        c = campur(permata, (255, 255, 255), terang) if terang > 0 else campur(permata, (0, 0, 0), -terang)
        d.polygon([(cx, gy), titik[k], titik[(k + 1) % 6]], fill=c)
    dalam = [(cx + (x - cx) * 0.45, gy + (y - gy) * 0.45) for x, y in titik]
    d.polygon(dalam, fill=campur(permata, (255, 255, 255), 0.4))

    # bintang kecil di ujung bawah perisai
    by, br = N * 0.76, N * 0.035
    bt = [(cx + (br if j % 2 == 0 else br * 0.45) * math.sin(math.pi / 5 * j),
           by - (br if j % 2 == 0 else br * 0.45) * math.cos(math.pi / 5 * j)) for j in range(10)]
    d.polygon(bt, fill=bingkai)

    img.resize((LAMBANG, LAMBANG), Image.LANCZOS).save(os.path.join(DIR, f'mlrank_{kunci}.png'), optimize=True)


def latar():
    N_W, N_H = W * S, H * S
    y = np.linspace(0, 1, N_H)[:, None]
    x = np.linspace(0, 1, N_W)[None, :]
    a = np.array([12, 16, 40]); b = np.array([38, 14, 58])
    t = np.clip(y * 0.85 + x * 0.15, 0, 1)[..., None]
    rgb = a * (1 - t) + b * t
    # cahaya lembut di belakang lambang
    d2 = ((x - 0.5) * W) ** 2 + ((y - 0.42) * H) ** 2
    rgb += (np.exp(-d2 / (2 * 260 ** 2)) * 46)[..., None] * np.array([1.0, 0.8, 1.2])
    img = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).convert('RGBA')

    # pola segi enam tipis
    pola = Image.new('RGBA', img.size, (0, 0, 0, 0))
    dp = ImageDraw.Draw(pola)
    r = 46 * S
    for row in range(-1, int(N_H / (r * 1.5)) + 2):
        for col in range(-1, int(N_W / (r * math.sqrt(3))) + 2):
            cx = col * r * math.sqrt(3) + (row % 2) * r * math.sqrt(3) / 2
            cy = row * r * 1.5
            pts = [(cx + r * math.sin(math.pi / 3 * k), cy - r * math.cos(math.pi / 3 * k)) for k in range(6)]
            dp.line(pts + [pts[0]], fill=(255, 255, 255, 10), width=S)
    img = Image.alpha_composite(img, pola)
    d = ImageDraw.Draw(img)

    # kartu profil atas & tiga kartu statistik bawah (putih transparan)
    lap = Image.new('RGBA', img.size, (0, 0, 0, 0))
    dl = ImageDraw.Draw(lap)
    dl.rounded_rectangle([40 * S, 40 * S, (W - 40) * S, 230 * S], radius=34 * S, fill=(255, 255, 255, 18),
                         outline=(255, 255, 255, 34), width=2 * S)
    for i in range(3):
        x0 = 40 + i * 340
        dl.rounded_rectangle([x0 * S, 1060 * S, (x0 + 320) * S, 1250 * S], radius=28 * S, fill=(255, 255, 255, 18),
                             outline=(255, 255, 255, 34), width=2 * S)
    # garis emas tipis di bawah nama rank
    dl.rounded_rectangle([390 * S, 1012 * S, 690 * S, 1016 * S], radius=2 * S, fill=(255, 214, 120, 150))
    img = Image.alpha_composite(img, lap)
    # bingkai emas avatar (avatar 150px di (70,60), bingkai 6px)
    d = ImageDraw.Draw(img)
    d.ellipse([62 * S, 52 * S, 228 * S, 218 * S], fill=(240, 196, 100, 255))
    d.ellipse([67 * S, 57 * S, 223 * S, 213 * S], fill=(30, 20, 50, 255))
    img.convert('RGB').resize((W, H), Image.LANCZOS).save(os.path.join(DIR, 'mlrank.png'), optimize=True)


if __name__ == '__main__':
    latar()
    for k in RANK:
        lambang(k)
    print('selesai:', 'mlrank.png +', len(RANK), 'lambang')
