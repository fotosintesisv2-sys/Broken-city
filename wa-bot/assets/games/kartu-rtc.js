/* Klien hub kartu (WebRTC tanpa signaling) — ditanam bot ke kartu game WA.
   Kartu WA gak boleh fetch/WebSocket (CSP connect-src 'none'), tapi WebRTC boleh.
   Data hub (ip, port, sidik jari sertifikat, ufrag & password ICE) udah ada di kartu,
   jadi kartu bikin sendiri "jawaban" hub lalu langsung nyambung ke alamatnya.
   Pasangannya: wa-bot/kartu-hub.js.

   KartuRTC.sambung(hub, { pesan(obj), status(s, ket) })
     hub    = { ip, port, fp, pw }
     status = 'nyambung' | 'buka' | 'putus' | 'gagal'
   → { kirim(obj) → true/false, tutup(), kebuka() } */
(function (root) {
  'use strict';
  function acak(n) {
    var a = 'abcdefghijklmnopqrstuvwxyz0123456789', b = new Uint8Array(n), s = '';
    crypto.getRandomValues(b);
    for (var i = 0; i < n; i++) s += a[b[i] % a.length];
    return s;
  }
  function jawabanHub(h, mid, uf) {
    var ip4 = h.ip.indexOf(':') >= 0 ? 'IP6' : 'IP4';
    return ['v=0', 'o=- 0 0 IN ' + ip4 + ' ' + h.ip, 's=-', 't=0 0', 'a=group:BUNDLE ' + mid, 'a=ice-lite',
      'm=application ' + h.port + ' UDP/DTLS/SCTP webrtc-datachannel', 'c=IN ' + ip4 + ' ' + h.ip, 'a=mid:' + mid,
      'a=ice-ufrag:' + uf, 'a=ice-pwd:' + h.pw, 'a=fingerprint:sha-256 ' + h.fp, 'a=setup:passive',
      'a=sctp-port:5000', 'a=max-message-size:16384',
      'a=candidate:1 1 UDP 2130706431 ' + h.ip + ' ' + h.port + ' typ host', 'a=end-of-candidates', ''].join('\r\n');
  }
  function sambung(hub, cb) {
    var pc = null, dc = null, gen = 0, coba = 0, mati = false, tunda = null, batas = null;
    function bersih() {
      clearTimeout(batas);
      try { dc && dc.close(); } catch (_) {}
      try { pc && pc.close(); } catch (_) {}
      pc = dc = null;
    }
    function putus(g, ket) {
      if (g !== gen || mati || tunda) return;
      bersih(); cb.status('putus', ket);
      coba++;
      tunda = setTimeout(function () { tunda = null; mulai(); }, Math.min(15000, 1500 * coba));
    }
    function mulai() {
      if (mati) return;
      var g = ++gen;
      bersih(); cb.status('nyambung');
      if (!root.RTCPeerConnection) { cb.status('gagal', 'WebRTC gak ada di sini'); return; }
      try {
        pc = new RTCPeerConnection({ iceServers: [] });
        dc = pc.createDataChannel('kartu');
      } catch (e) { cb.status('gagal', String(e && e.message || e)); return; }
      var p = pc, d = dc;
      d.onopen = function () { if (g !== gen) return; clearTimeout(batas); coba = 0; cb.status('buka'); };
      d.onmessage = function (e) { if (g !== gen) return; var m; try { m = JSON.parse(e.data); } catch (_) { return; } if (m && typeof m === 'object') cb.pesan(m); };
      d.onclose = function () { putus(g, 'kanal ketutup'); };
      p.onconnectionstatechange = function () { if (p.connectionState === 'failed' || p.connectionState === 'closed') putus(g, 'koneksi ' + p.connectionState); };
      var uf = acak(24);
      p.createOffer().then(function (o) {
        // hub cuma tau ufrag kartu dari paket ICE pertamanya, jadi password kartu = ufrag-nya,
        // dan ufrag hub juga disamain (hub ngebagi paket ke koneksi berdasarkan ufrag hub)
        var sdp = o.sdp.replace(/a=ice-ufrag:.*\r\n/g, 'a=ice-ufrag:' + uf + '\r\n').replace(/a=ice-pwd:.*\r\n/g, 'a=ice-pwd:' + uf + '\r\n');
        var mid = (/a=mid:(\S+)/.exec(sdp) || [0, '0'])[1];
        return p.setLocalDescription({ type: 'offer', sdp: sdp }).then(function () {
          return p.setRemoteDescription({ type: 'answer', sdp: jawabanHub(hub, mid, uf) });
        });
      }).catch(function (e) { putus(g, String(e && e.message || e)); });
      batas = setTimeout(function () { if (!d || d.readyState !== 'open') putus(g, 'kelamaan'); }, 15000);
    }
    mulai();
    return {
      kirim: function (obj) { if (!dc || dc.readyState !== 'open') return false; try { dc.send(JSON.stringify(obj)); return true; } catch (_) { return false; } },
      kebuka: function () { return !!dc && dc.readyState === 'open'; },
      tutup: function () { mati = true; clearTimeout(tunda); gen++; bersih(); },
      ulang: function () { if (mati || (dc && dc.readyState === 'open')) return; clearTimeout(tunda); tunda = null; mulai(); },
    };
  }
  root.KartuRTC = { sambung: sambung };
})(typeof window !== 'undefined' ? window : this);
