/*
 * Mesin catur kecil tanpa dependency. Dipakai di dua tempat:
 *  - bot.js (Node, require) buat ngecek & nyimpen langkah catur multiplayer
 *  - kartu chess.html (disisipin apa adanya) buat mode lawan bot
 *
 * Papan: array 64, indeks 0 = a8, 7 = h8, 56 = a1, 63 = h1.
 * Bidak: huruf FEN ('P','N','B','R','Q','K' putih; huruf kecil hitam), '' = kosong.
 * Langkah: { from, to, promo } — notasi UCI "e2e4", promosi "e7e8q".
 */
(function (root) {
'use strict';

var FILES = 'abcdefgh';
var START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
var N = -8, S = 8, E = 1, W = -1;
var KNIGHT = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
var KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
var DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
var ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];

function rowOf(i) { return i >> 3; }
function colOf(i) { return i & 7; }
function name(i) { return FILES[colOf(i)] + (8 - rowOf(i)); }
function idx(sq) {
    if (!/^[a-h][1-8]$/.test(sq)) return -1;
    return (8 - +sq[1]) * 8 + FILES.indexOf(sq[0]);
}
function white(p) { return p !== '' && p === p.toUpperCase(); }
function colorOf(p) { return p === '' ? null : (white(p) ? 'w' : 'b'); }

function parse(fen) {
    var parts = String(fen || START).trim().split(/\s+/);
    var b = [], rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('FEN salah');
    for (var r = 0; r < 8; r++) {
        for (var k = 0; k < rows[r].length; k++) {
            var ch = rows[r][k];
            if (/[1-8]/.test(ch)) for (var e = 0; e < +ch; e++) b.push('');
            else if (/[prnbqkPRNBQK]/.test(ch)) b.push(ch);
            else throw new Error('FEN salah');
        }
    }
    if (b.length !== 64) throw new Error('FEN salah');
    return {
        b: b,
        turn: parts[1] === 'b' ? 'b' : 'w',
        castle: parts[2] && parts[2] !== '-' ? parts[2] : '',
        ep: parts[3] && parts[3] !== '-' ? idx(parts[3]) : -1,
        half: +(parts[4] || 0),
        full: +(parts[5] || 1),
    };
}

function fen(s) {
    var out = '';
    for (var r = 0; r < 8; r++) {
        var empty = 0;
        for (var c = 0; c < 8; c++) {
            var p = s.b[r * 8 + c];
            if (p === '') empty++;
            else { if (empty) { out += empty; empty = 0; } out += p; }
        }
        if (empty) out += empty;
        if (r < 7) out += '/';
    }
    return out + ' ' + s.turn + ' ' + (s.castle || '-') + ' ' + (s.ep >= 0 ? name(s.ep) : '-') + ' ' + s.half + ' ' + s.full;
}

/** Apakah kotak i diserang oleh warna `by`. */
function attacked(s, i, by) {
    var r = rowOf(i), c = colOf(i), b = s.b, k, rr, cc, p;
    // pion
    var pr = by === 'w' ? r + 1 : r - 1, pawn = by === 'w' ? 'P' : 'p';
    if (pr >= 0 && pr < 8) {
        if (c > 0 && b[pr * 8 + c - 1] === pawn) return true;
        if (c < 7 && b[pr * 8 + c + 1] === pawn) return true;
    }
    var kn = by === 'w' ? 'N' : 'n', kg = by === 'w' ? 'K' : 'k';
    for (k = 0; k < 8; k++) {
        rr = r + KNIGHT[k][0]; cc = c + KNIGHT[k][1];
        if (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && b[rr * 8 + cc] === kn) return true;
        rr = r + KING[k][0]; cc = c + KING[k][1];
        if (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 && b[rr * 8 + cc] === kg) return true;
    }
    var bq = by === 'w' ? 'BQ' : 'bq', rq = by === 'w' ? 'RQ' : 'rq';
    for (k = 0; k < 4; k++) {
        rr = r + DIAG[k][0]; cc = c + DIAG[k][1];
        while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
            p = b[rr * 8 + cc];
            if (p !== '') { if (bq.indexOf(p) >= 0) return true; break; }
            rr += DIAG[k][0]; cc += DIAG[k][1];
        }
        rr = r + ORTH[k][0]; cc = c + ORTH[k][1];
        while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
            p = b[rr * 8 + cc];
            if (p !== '') { if (rq.indexOf(p) >= 0) return true; break; }
            rr += ORTH[k][0]; cc += ORTH[k][1];
        }
    }
    return false;
}

function kingSq(s, color) { return s.b.indexOf(color === 'w' ? 'K' : 'k'); }
function inCheck(s, color) {
    var k = kingSq(s, color || s.turn);
    return k >= 0 && attacked(s, k, (color || s.turn) === 'w' ? 'b' : 'w');
}

/** Langkah semu (belum dicek raja kena skak). */
function pseudo(s) {
    var out = [], b = s.b, me = s.turn, i, k, rr, cc, t;
    function add(f, to) {
        var p = b[f];
        if ((p === 'P' && rowOf(to) === 0) || (p === 'p' && rowOf(to) === 7)) {
            out.push({ from: f, to: to, promo: 'q' }, { from: f, to: to, promo: 'r' }, { from: f, to: to, promo: 'b' }, { from: f, to: to, promo: 'n' });
        } else out.push({ from: f, to: to });
    }
    for (i = 0; i < 64; i++) {
        var p = b[i];
        if (p === '' || colorOf(p) !== me) continue;
        var r = rowOf(i), c = colOf(i), lp = p.toLowerCase();
        if (lp === 'p') {
            var dir = me === 'w' ? -1 : 1, start = me === 'w' ? 6 : 1;
            rr = r + dir;
            if (rr >= 0 && rr < 8 && b[rr * 8 + c] === '') {
                add(i, rr * 8 + c);
                if (r === start && b[(r + 2 * dir) * 8 + c] === '') out.push({ from: i, to: (r + 2 * dir) * 8 + c });
            }
            for (var dc = -1; dc <= 1; dc += 2) {
                cc = c + dc;
                if (cc < 0 || cc > 7 || rr < 0 || rr > 7) continue;
                t = rr * 8 + cc;
                if ((b[t] !== '' && colorOf(b[t]) !== me) || t === s.ep) add(i, t);
            }
        } else if (lp === 'n' || lp === 'k') {
            var set = lp === 'n' ? KNIGHT : KING;
            for (k = 0; k < 8; k++) {
                rr = r + set[k][0]; cc = c + set[k][1];
                if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
                t = rr * 8 + cc;
                if (b[t] === '' || colorOf(b[t]) !== me) out.push({ from: i, to: t });
            }
            if (lp === 'k') {
                var opp = me === 'w' ? 'b' : 'w', home = me === 'w' ? 60 : 4;
                if (i === home && !attacked(s, home, opp)) {
                    var kc = me === 'w' ? 'K' : 'k', qc = me === 'w' ? 'Q' : 'q';
                    if (s.castle.indexOf(kc) >= 0 && b[home + 1] === '' && b[home + 2] === '' && b[home + 3] === (me === 'w' ? 'R' : 'r') &&
                        !attacked(s, home + 1, opp) && !attacked(s, home + 2, opp)) out.push({ from: i, to: home + 2 });
                    if (s.castle.indexOf(qc) >= 0 && b[home - 1] === '' && b[home - 2] === '' && b[home - 3] === '' && b[home - 4] === (me === 'w' ? 'R' : 'r') &&
                        !attacked(s, home - 1, opp) && !attacked(s, home - 2, opp)) out.push({ from: i, to: home - 2 });
                }
            }
        } else {
            var dirs = lp === 'b' ? DIAG : lp === 'r' ? ORTH : DIAG.concat(ORTH);
            for (k = 0; k < dirs.length; k++) {
                rr = r + dirs[k][0]; cc = c + dirs[k][1];
                while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
                    t = rr * 8 + cc;
                    if (b[t] === '') out.push({ from: i, to: t });
                    else { if (colorOf(b[t]) !== me) out.push({ from: i, to: t }); break; }
                    rr += dirs[k][0]; cc += dirs[k][1];
                }
            }
        }
    }
    return out;
}

/** Jalanin langkah (anggap legal). Balikin state baru, state lama gak diubah. */
function play(s, m) {
    var b = s.b.slice(), p = b[m.from], me = s.turn, cap = b[m.to] !== '';
    var n = { b: b, turn: me === 'w' ? 'b' : 'w', castle: s.castle, ep: -1, half: s.half + 1, full: s.full + (me === 'b' ? 1 : 0) };
    b[m.to] = p; b[m.from] = '';
    var lp = p.toLowerCase();
    if (lp === 'p') {
        n.half = 0;
        if (m.to === s.ep) { b[m.to + (me === 'w' ? S : N)] = ''; cap = true; }
        if (Math.abs(m.to - m.from) === 16) n.ep = (m.to + m.from) / 2;
        if (rowOf(m.to) === 0 || rowOf(m.to) === 7) b[m.to] = me === 'w' ? (m.promo || 'q').toUpperCase() : (m.promo || 'q');
    }
    if (cap) n.half = 0;
    if (lp === 'k') {
        if (m.to - m.from === 2) { b[m.from + 1] = b[m.from + 3]; b[m.from + 3] = ''; }
        if (m.from - m.to === 2) { b[m.from - 1] = b[m.from - 4]; b[m.from - 4] = ''; }
        n.castle = n.castle.replace(me === 'w' ? /[KQ]/g : /[kq]/g, '');
    }
    // benteng gerak / dimakan → hak rokade sisi itu hilang
    [[63, 'K'], [56, 'Q'], [7, 'k'], [0, 'q']].forEach(function (x) {
        if (m.from === x[0] || m.to === x[0]) n.castle = n.castle.replace(x[1], '');
    });
    return n;
}

function moves(s) {
    var me = s.turn;
    return pseudo(s).filter(function (m) { return !inCheck(play(s, m), me); });
}

function insufficient(s) {
    var rest = s.b.filter(function (p) { return p !== '' && p.toLowerCase() !== 'k'; });
    if (rest.length === 0) return true;
    if (rest.length === 1 && /[nbNB]/.test(rest[0])) return true;
    return false;
}

/** 'mate' | 'stalemate' | 'draw50' | 'insufficient' | 'check' | 'play' */
function status(s) {
    var ms = moves(s);
    if (ms.length === 0) return inCheck(s) ? 'mate' : 'stalemate';
    if (s.half >= 100) return 'draw50';
    if (insufficient(s)) return 'insufficient';
    return inCheck(s) ? 'check' : 'play';
}

function uci(m) { return name(m.from) + name(m.to) + (m.promo || ''); }
/** Cari langkah legal dari teks "e2e4" / "e7e8q" (spasi & '-' diabaikan). Null kalau gak legal. */
function fromUci(s, str) {
    var t = String(str || '').toLowerCase().replace(/[\s-]/g, '');
    var mm = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(t);
    if (!mm) return null;
    var f = idx(mm[1]), to = idx(mm[2]), pr = mm[3] || '';
    var list = moves(s), i;
    for (i = 0; i < list.length; i++) {
        var m = list[i];
        if (m.from === f && m.to === to && (m.promo || '') === (m.promo ? (pr || 'q') : '')) return m;
    }
    return null;
}

/* ── AI: alpha-beta + nilai bidak & posisi sederhana ── */
var VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
var PST = {
    p: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
    n: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
    b: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
    r: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
    q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
    k: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
};
/** Nilai posisi dari sudut pandang yang lagi jalan. */
function evaluate(s) {
    var sc = 0;
    for (var i = 0; i < 64; i++) {
        var p = s.b[i];
        if (p === '') continue;
        var lp = p.toLowerCase();
        var v = VAL[lp] + PST[lp][white(p) ? i : (7 - rowOf(i)) * 8 + colOf(i)];
        sc += white(p) ? v : -v;
    }
    return s.turn === 'w' ? sc : -sc;
}
function order(s, list) {
    return list.map(function (m) {
        var cap = s.b[m.to];
        return { m: m, k: (cap ? 10 * VAL[cap.toLowerCase()] - VAL[s.b[m.from].toLowerCase()] : 0) + (m.promo === 'q' ? 800 : 0) };
    }).sort(function (a, b) { return b.k - a.k; }).map(function (x) { return x.m; });
}
var MATE = 100000;
function search(s, depth, alpha, beta, ply, budget) {
    if (--budget.n < 0) return evaluate(s);
    var list = moves(s);
    if (list.length === 0) return inCheck(s) ? -MATE + ply : 0;
    if (s.half >= 100) return 0;
    if (depth <= 0) return quiesce(s, alpha, beta, 4, budget);
    list = order(s, list);
    for (var i = 0; i < list.length; i++) {
        var v = -search(play(s, list[i]), depth - 1, -beta, -alpha, ply + 1, budget);
        if (v >= beta) return beta;
        if (v > alpha) alpha = v;
    }
    return alpha;
}
function quiesce(s, alpha, beta, depth, budget) {
    var stand = evaluate(s);
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;
    if (depth <= 0 || --budget.n < 0) return alpha;
    var caps = order(s, moves(s).filter(function (m) { return s.b[m.to] !== '' || m.to === s.ep; }));
    for (var i = 0; i < caps.length; i++) {
        var v = -quiesce(play(s, caps[i]), -beta, -alpha, depth - 1, budget);
        if (v >= beta) return beta;
        if (v > alpha) alpha = v;
    }
    return alpha;
}
/**
 * Langkah terbaik. depth 1..4. maxNodes membatasi waktu mikir di HP lemah.
 * Dicari bertahap (kedalaman 1, 2, ...) dan yang dipakai cuma hasil kedalaman
 * yang SELESAI penuh — kalau jatah node habis di tengah, hasil setengah jadi dibuang.
 * Variasi: urutan langkah diacak dulu (yang nilainya sama jadi gak selalu sama),
 * bukan nilai yang dikasih noise (itu ngerusak batas alpha-beta).
 */
function best(s, depth, maxNodes) {
    var list = moves(s);
    if (!list.length) return null;
    for (var i = list.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), tmp = list[i]; list[i] = list[j]; list[j] = tmp; }
    list = order(s, list);
    var budget = { n: maxNodes || 60000 }, chosen = list[0];
    for (var d = 1; d <= (depth || 2); d++) {
        var alpha = -Infinity, top = null;
        for (var k = 0; k < list.length; k++) {
            var v = -search(play(s, list[k]), d - 1, -Infinity, -alpha, 1, budget);
            if (budget.n < 0) { top = null; break; }
            if (v > alpha) { alpha = v; top = list[k]; }
        }
        if (!top) break;
        chosen = top;
        list = [top].concat(list.filter(function (m) { return m !== top; }));
        if (alpha >= MATE - 100) break;   // udah ketemu skakmat
    }
    return chosen;
}

var Chess = {
    START: START, parse: parse, fen: fen, moves: moves, play: play, status: status,
    inCheck: inCheck, uci: uci, fromUci: fromUci, best: best, name: name, idx: idx, colorOf: colorOf,
};
if (typeof module !== 'undefined' && module.exports) module.exports = Chess;
else root.Chess = Chess;
})(this);
