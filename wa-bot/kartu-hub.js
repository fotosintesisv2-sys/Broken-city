'use strict';
// ============================================================
//  HUB KARTU — server WebRTC buat kartu game WhatsApp
// ------------------------------------------------------------
//  Kartu HTML di WA dikunci CSP "connect-src 'none'": fetch, WebSocket, SSE
//  semuanya diblokir. Yang masih tembus cuma WebRTC (dites pakai .tesgame).
//  Biasanya WebRTC butuh "signaling" (tuker SDP lewat HTTP/WebSocket), dan itu
//  gak mungkin dari kartu. Jadi dibalik: data koneksi hub (IP, port, ufrag,
//  password ICE, sidik jari sertifikat) udah ditanam di kartu dari awal. Kartu
//  bikin "jawaban" hub sendiri, terus langsung ngirim paket ICE ke alamat hub.
//
//  Di sisi hub, IceUdpMuxListener (node-datachannel / libdatachannel) nangkep
//  paket ICE dari kartu yang belum dikenal. Kartu make ufrag acak yang SAMA buat
//  dirinya dan buat hub (ufrag hub harus beda tiap kartu: port-nya dipakai bareng
//  dan paket dibagi ke koneksi berdasarkan ufrag), password kartu = ufrag-nya.
//  Dari paket pertama itu hub tau semuanya dan bikin PeerConnection buat kartu
//  itu di port yang sama. Password hub tetap (ditanam di kartu).
//
//  Sertifikat DTLS dibikin sekali (Node murni, gak butuh openssl) dan disimpen
//  di data/, biar sidik jarinya tetap dan kartu lama masih bisa nyambung
//  walau bot restart.
//
//  Hub ini gak tau soal game: tiap koneksi dikasih ke handler (onPesan) sebagai
//  objek { id, data, kirim(obj), tutup() }. Pesan = JSON string.
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dns = require('dns').promises;
const net = require('net');

const MAKS_KONEKSI = 80;            // PeerConnection sekaligus
const MAKS_BARU_PER_MENIT = 120;    // koneksi baru per menit (semua kartu)
const MAKS_PESAN_PER_DETIK = 20;    // per koneksi
const MAKS_UKURAN_PESAN = 4096;     // byte
const BATAS_NYAMBUNG_MS = 20000;    // koneksi yang gak kebuka-buka dibuang

// ── Sertifikat self-signed ECDSA P-256 (DER dirakit manual) ────────────────
function derPanjang(n) {
    if (n < 128) return Buffer.from([n]);
    const b = [];
    while (n) { b.unshift(n & 255); n >>= 8; }
    return Buffer.from([0x80 | b.length, ...b]);
}
const der = (tag, ...isi) => { const body = Buffer.concat(isi); return Buffer.concat([Buffer.from([tag]), derPanjang(body.length), body]); };
const derSeq = (...isi) => der(0x30, ...isi);
const derInt = (buf) => der(0x02, buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf);
const OID_ECDSA_SHA256 = Buffer.from('06082a8648ce3d040302', 'hex');
const OID_COMMON_NAME = Buffer.from('0603550403', 'hex');
function derWaktu(d) {
    const p = (x) => String(x).padStart(2, '0');
    const s = p(d.getUTCFullYear() % 100) + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
    return der(0x17, Buffer.from(s));   // UTCTime (berlaku sampai 2049)
}
function bikinSertifikat() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const nama = derSeq(der(0x31, derSeq(OID_COMMON_NAME, der(0x0c, Buffer.from('akanebot-kartu')))));
    const serial = crypto.randomBytes(16); serial[0] &= 0x7f;
    const mulai = new Date(Date.now() - 24 * 3600 * 1000);
    const habis = new Date(Date.now() + 20 * 365 * 24 * 3600 * 1000);
    const tbs = derSeq(
        der(0xa0, derInt(Buffer.from([2]))),             // versi 3
        derInt(serial),
        derSeq(OID_ECDSA_SHA256),
        nama,
        derSeq(derWaktu(mulai), derWaktu(habis)),
        nama,
        publicKey.export({ type: 'spki', format: 'der' }),
    );
    const tanda = crypto.sign('sha256', tbs, privateKey);   // ECDSA-Sig-Value (DER)
    const sertDer = derSeq(tbs, derSeq(OID_ECDSA_SHA256), der(0x03, Buffer.concat([Buffer.from([0]), tanda])));
    const pem = '-----BEGIN CERTIFICATE-----\n' + sertDer.toString('base64').match(/.{1,64}/g).join('\n') + '\n-----END CERTIFICATE-----\n';
    return { cert: pem, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/** Ambil (atau bikin sekali) sertifikat + password ICE hub dari folder data. */
function muatIdentitas(dir) {
    fs.mkdirSync(dir, { recursive: true });
    const fCert = path.join(dir, 'kartu-hub-cert.pem');
    const fKey = path.join(dir, 'kartu-hub-key.pem');
    const fPwd = path.join(dir, 'kartu-hub-pwd.txt');
    if (!fs.existsSync(fCert) || !fs.existsSync(fKey)) {
        const s = bikinSertifikat();
        fs.writeFileSync(fKey, s.key, { mode: 0o600 });
        fs.writeFileSync(fCert, s.cert);
    }
    if (!fs.existsSync(fPwd)) fs.writeFileSync(fPwd, crypto.randomBytes(18).toString('hex'), { mode: 0o600 });
    const fp = new crypto.X509Certificate(fs.readFileSync(fCert)).fingerprint256;   // "AA:BB:..."
    return { fCert, fKey, pwd: fs.readFileSync(fPwd, 'utf8').trim(), fp };
}

/** SDP "offer" kartu versi hub: dirakit dari ufrag kartu + alamat asal paket ICE-nya. */
function sdpKartu(ufrag, host, port) {
    const ip4 = net.isIPv6(host) ? 'IP6' : 'IP4';
    return [
        'v=0', `o=- 0 0 IN ${ip4} ${host}`, 's=-', 't=0 0', 'a=group:BUNDLE 0',
        'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', `c=IN ${ip4} ${host}`, 'a=mid:0',
        `a=ice-ufrag:${ufrag}`, `a=ice-pwd:${ufrag}`,
        // sidik jari kartu gak dicek (disableFingerprintVerification): kartu bikin sertifikat baru tiap buka
        'a=fingerprint:sha-256 ' + Array(32).fill('00').join(':'),
        'a=setup:active',                 // kartu = klien DTLS, hub = server
        'a=sctp-port:5000', 'a=max-message-size:16384',
        `a=candidate:1 1 UDP 2130706431 ${host} ${port} typ host`, 'a=end-of-candidates', '',
    ].join('\r\n');
}

class KartuHub {
    /**
     * @param {object} o
     * @param {number} o.port     port UDP lokal (yang diterusin tunnel)
     * @param {string} o.bind     alamat lokal buat dengerin (default 127.0.0.1)
     * @param {string} o.publik   "host:port" yang dipakai kartu buat nyampe ke hub (alamat tunnel)
     * @param {string} o.dir      folder simpan sertifikat
     * @param {function} [o.log]
     */
    constructor({ port, bind = '127.0.0.1', publik, dir, log = console.log }) {
        this.port = port; this.bind = bind; this.publik = publik; this.dir = dir; this.log = log;
        this.aktif = false; this.koneksi = new Map(); this._baru = []; this._onPesan = null; this._onTutup = null;
        this._alamat = null; this._alamatAt = 0;
    }

    onPesan(fn) { this._onPesan = fn; }
    onTutup(fn) { this._onTutup = fn; }

    mulai() {
        const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(String(this.publik || '').trim());
        if (!m) throw new Error('alamat publik hub harus "host:port" (contoh: nama-acak.ply.gg:12345)');
        this._host = m[1]; this._portPublik = +m[2];
        this.ndc = require('node-datachannel');
        this.id = muatIdentitas(this.dir);
        this.ndc.initLogger('Error', (lv, pesan) => this.log(`🛰 [hub] ${lv}: ${pesan}`));
        // disimpen di properti biar gak dibuang garbage collector (kalau kebuang, hub diem aja)
        this.mux = new this.ndc.IceUdpMuxListener(this.port, this.bind);
        this.mux.onUnhandledStunRequest((req) => {
            try { this._kartuBaru(req); } catch (e) { this.log('🛰 [hub] gagal terima kartu:', e?.message); }
        });
        this.aktif = true;
        this.log(`🛰 [hub] dengerin UDP ${this.bind}:${this.port} · alamat publik ${this.publik}`);
    }

    berhenti() {
        for (const k of this.koneksi.values()) k.tutup();
        try { this.mux?.stop(); } catch { /* udah mati */ }
        this.aktif = false;
    }

    /** Data yang ditanam di kartu biar bisa nyambung. IP tunnel di-resolve dulu (kartu butuh IP, bukan nama). */
    async infoKartu() {
        if (!this.aktif) throw new Error('hub kartu gak jalan');
        if (!this._alamat || Date.now() - this._alamatAt > 5 * 60 * 1000) {
            let ip = this._host;
            if (!net.isIP(ip)) ip = (await dns.lookup(this._host, { family: 4 })).address;
            this._alamat = ip; this._alamatAt = Date.now();
        }
        return { ip: this._alamat, port: this._portPublik, fp: this.id.fp, pw: this.id.pwd };
    }

    _kartuBaru(req) {
        const uf = String(req.ufrag || '');
        if (req.localUfrag !== uf || !/^[a-z0-9]{16,64}$/.test(uf) || this.koneksi.has(uf)) return;
        const now = Date.now();
        this._baru = this._baru.filter(t => now - t < 60000);
        if (this.koneksi.size >= MAKS_KONEKSI || this._baru.length >= MAKS_BARU_PER_MENIT) {
            this.log(`🛰 [hub] kartu ditolak (penuh: ${this.koneksi.size} koneksi, ${this._baru.length} baru/menit)`);
            return;
        }
        this._baru.push(now);

        const pc = new this.ndc.PeerConnection('k-' + uf.slice(0, 8), {
            iceServers: [], enableIceUdpMux: true, bindAddress: this.bind,
            portRangeBegin: this.port, portRangeEnd: this.port,
            certificatePemFile: this.id.fCert, keyPemFile: this.id.fKey,
            disableFingerprintVerification: true, disableAutoNegotiation: true, maxMessageSize: 16384,
        });
        const k = { id: uf.slice(0, 8), data: {}, dc: null, ditutup: false, jatah: [], pc };
        k.kirim = (obj) => {
            if (!k.dc || k.ditutup) return false;
            try { if (!k.dc.isOpen()) return false; k.dc.sendMessage(JSON.stringify(obj)); return true; } catch { return false; }
        };
        k.tutup = () => {
            if (k.ditutup) return;
            k.ditutup = true;
            clearTimeout(k.batas);
            this.koneksi.delete(uf);
            try { k.dc?.close(); } catch { /* */ }
            try { pc.close(); } catch { /* */ }
            try { this._onTutup?.(k); } catch (e) { this.log('🛰 [hub] onTutup error:', e?.message); }
        };
        this.koneksi.set(uf, k);
        k.batas = setTimeout(() => { if (!k.dc) k.tutup(); }, BATAS_NYAMBUNG_MS);

        pc.onStateChange((s) => { if (s === 'failed' || s === 'closed') k.tutup(); });
        pc.onDataChannel((dc) => {
            if (k.dc) { try { dc.close(); } catch { /* */ } return; }   // satu kanal per kartu
            k.dc = dc;
            dc.onMessage((raw) => {
                if (k.ditutup) return;
                const t = Date.now();
                k.jatah = k.jatah.filter(x => t - x < 1000); k.jatah.push(t);
                if (k.jatah.length > MAKS_PESAN_PER_DETIK) { this.log(`🛰 [hub] ${k.id} kebanyakan pesan, diputus`); k.tutup(); return; }
                if (typeof raw !== 'string' || raw.length > MAKS_UKURAN_PESAN) return;
                let msg; try { msg = JSON.parse(raw); } catch { return; }
                if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
                if (msg.t === 'ping') { k.kirim({ t: 'pong', w: msg.w }); return; }
                try { this._onPesan?.(k, msg); } catch (e) { this.log('🛰 [hub] handler error:', e?.stack || e); }
            });
            dc.onClosed(() => k.tutup());
        });
        pc.setRemoteDescription(sdpKartu(uf, req.host, req.port), 'offer');
        pc.setLocalDescription('answer', { iceUfrag: uf, icePwd: this.id.pwd });
    }
}

module.exports = { KartuHub, bikinSertifikat };
