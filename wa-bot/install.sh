#!/usr/bin/env bash
# Installer Bot WA v4 Lite untuk VPS Ubuntu/Debian (Oracle Cloud, Google Cloud, dll).
# Jalanin dari dalam folder wa-bot:  bash install.sh
set -euo pipefail

cd "$(dirname "$0")"
BOT_DIR="$(pwd)"

if [ "$(id -u)" -eq 0 ]; then SUDO=""; else SUDO="sudo"; fi

# Script ini khusus VPS Ubuntu/Debian. Termux (Android) pakai pkg, bukan apt + sudo.
if [ -n "${TERMUX_VERSION:-}" ] || [[ "${PREFIX:-}" == *com.termux* ]]; then
    echo "Ini Termux — install.sh cuma buat VPS Ubuntu/Debian. Di Termux jalanin:"
    echo "  pkg update && pkg upgrade -y"
    echo "  pkg install -y nodejs-lts ffmpeg imagemagick python termux-api"
    echo "  pip install -U yt-dlp && npm install && node bot.js"
    exit 1
fi

echo "==> [1/6] Paket sistem (ffmpeg, imagemagick, git, curl)"
$SUDO apt-get update -y
$SUDO apt-get install -y ffmpeg imagemagick git curl ca-certificates

echo "==> [2/6] Node.js 22"
NODE_MAJOR="$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/' || true)"
if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt 20 ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
    $SUDO apt-get install -y nodejs
fi
node -v

echo "==> [3/6] yt-dlp (binary resmi di ~/.local/bin, bisa update sendiri tanpa sudo)"
mkdir -p "$HOME/.local/bin"
curl -fL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o "$HOME/.local/bin/yt-dlp"
chmod a+rx "$HOME/.local/bin/yt-dlp"
grep -q '.local/bin' "$HOME/.bashrc" 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.bashrc"
export PATH="$HOME/.local/bin:$PATH"
yt-dlp --version

echo "==> [4/6] Dependency npm"
npm install --omit=dev

echo "==> [5/6] pm2"
command -v pm2 >/dev/null 2>&1 || $SUDO npm install -g pm2

echo "==> [6/6] Swap 2 GB (kalau RAM < 2 GB & belum ada swap) biar ffmpeg gak OOM"
MEM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
if [ "$MEM_MB" -lt 2048 ] && ! swapon --show | grep -q .; then
    $SUDO fallocate -l 2G /swapfile
    $SUDO chmod 600 /swapfile
    $SUDO mkswap /swapfile
    $SUDO swapon /swapfile
    grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | $SUDO tee -a /etc/fstab >/dev/null
fi

if [ ! -f .env ]; then
    cp .env.example .env
    echo
    echo "!! File .env baru dibuat. Isi dulu API key & PAIRING_NUMBER:  nano $BOT_DIR/.env"
    echo "!! Habis itu jalanin lagi:  bash install.sh"
    exit 0
fi

pm2 start ecosystem.config.js
pm2 save
echo
echo "==> Supaya bot nyala lagi otomatis kalau VPS reboot, jalanin perintah"
echo "    yang dicetak oleh baris di bawah ini (diawali 'sudo env PATH=...'):"
pm2 startup || true
echo
echo "==> Selesai. Lihat pairing code / QR & log bot:  pm2 logs wabot"
