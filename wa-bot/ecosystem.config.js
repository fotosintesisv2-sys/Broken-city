// Konfigurasi pm2: `pm2 start ecosystem.config.js`
const path = require('path');
const os = require('os');

module.exports = {
    apps: [{
        name: 'wabot',
        script: 'bot.js',
        cwd: __dirname,                 // folder auth/ & menu/ dibaca relatif dari sini
        max_memory_restart: '600M',
        restart_delay: 5000,
        env: {
            // yt-dlp dipasang di ~/.local/bin supaya `yt-dlp -U` (update otomatis) gak butuh sudo
            PATH: `${path.join(os.homedir(), '.local', 'bin')}:${process.env.PATH}`,
        },
    }],
};
