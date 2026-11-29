/*
 * 暗棋殘局庫（經典玩法、全部明子、沒有暗子可翻）：逆向分析（retrograde analysis，照定義自己寫的）。
 *
 * 只用一般 JS 與 typed array，不碰 fs／DOM／require：node（module.exports）與瀏覽器 Worker（self.BanqiEGTB）都能載。
 * 規則照 docs/rules-spec.md 與 engine.js（經典玩法、禁止長捉關）：
 *   走一格到空格；走步吃照子力（帥>仕>相>俥>傌>炮>兵；帥不吃兵、兵吃帥、炮不走步吃）；
 *   炮沿直線越過剛好一個「東西」（任何子，或擋格）吃後面第一個東西，要是對方明子才吃得到（不看子力）。
 *   輪到的人沒有子或沒有合法步就輸。不吃不翻和、三次重複和都「不看」（見下面的定義）。
 *
 * 擋格（blocked）：模擬沒人去翻的暗子。不能走進去、不能被吃、自己不動，但算炮台（規格 5.1：暗子可以當炮台）。
 *   擋格不屬於任何一方，不算子數；也不能翻（所以「沒有合法步」照樣可能發生）。擋格是空集合時就是一般的殘局。
 *
 * 局面＝（各子的格子, 輪到誰）。一張表＝一個「子組」（signature）：兩方各有哪些子。
 *   子組名稱：第一方大寫、第二方小寫，中間一個 '-'，例如 'KG-pp'；同一方的子照 K G M R N C P 排。
 *   顏色交換對稱：(A 對 B，A 走) 跟 (B 對 A，B 走) 是同一件事，所以每一對只解一次（canonical：子多的那方在前，
 *   一樣多時照 K<G<M<R<N<C<P 的字典序小的在前）。表裡「第 0 方」顯示成紅（大寫）、「第 1 方」顯示成黑（小寫）。
 *
 * 編碼：同一方同一種子是一「組」（k 個一樣的子），組內格子用組合數的 colex 排名（C(32,k) 種）；
 *   局面編號 p ＝ Σ 組排名 × 組的步長（混合進位），表項 e ＝ p ＋ 輪到誰 × size。不同組疊在同一格、或站在擋格上的是 INVALID。
 *
 * 值（輪到的人的觀點）：WIN／LOSS／DRAW（雙方都逼不出勝負）。
 * 距離 dist（只對勝負局面）：到「下一次吃子」或「對局結束」（被困輸）的手數（ply），
 *   勝方取最小、敗方取最大，只在保值的步之間選。吃子那一手算 1；吃完以後接到小一號子組的表（那是另一段）。
 *   沒有合法步的局面是 LOSS、dist 0；能吃掉對方最後一子是 WIN、dist 1。
 * 最長不吃段 str（只對勝負局面）：沿著「標準最佳線」走到對局結束，每一段（開始或吃子之後，到下一次吃子或被困）的手數取最大。
 *   標準最佳線：每一手都在保值、而且 dist 剛好最佳（勝方 dist−1 的敗局、敗方 dist−1 的勝局，或 dist 1 時的吃子／困死）的步裡，
 *   照本檔的產生順序取第一個。str(P) ＝ max(dist(P), str(下一個局面))；吃子的那一步接小表的 str（吃光對方則是 0）。
 *   和 drawPlies＝N 的關係：一段的手數 ≤ N 就不會被不吃不翻和打斷（吃子那一手歸零；被困判輸優先，規格 6.4）。
 *
 * 演算法：一張表先把所有吃子後的小表解完（子數由小到大）。
 *   1. 前向一次：每個局面產生合法步；吃子的結果查小表（或吃光對方＝贏）。有吃子能贏 → WIN 1；
 *      沒有任何步 → LOSS 0；只有吃子而且全都輸 → LOSS 1；有吃子能和 → 這個局面不可能是 LOSS（計數器加 128）；
 *      其他：計數器＝不吃子的步數。
 *   2. 逆向 BFS（一個 FIFO 佇列，就是照 dist 由小到大）：取出 Q，對 Q 的「上一手」（剛走的那一方某一子從相鄰空格走過來）
 *      找到前一個局面 P：Q 是 LOSS d → P 還沒定就是 WIN d+1；Q 是 WIN d → P 的計數器減一，歸零就是 LOSS d+1。
 *      不吃子的走法可逆，而且吃子永遠離開這張表，所以表內的前一手只有走一格這一種。
 *   3. 照佇列順序再走一次算 str。剩下沒定的就是 DRAW。
 */
(function (root, factory) {
  var X = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = X;
  else root.BanqiEGTB = X;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var N = 32, COLS = 4, ROWS = 8;
  var TYPES = 'KGMRNCP';                 // 型別編號 0..6，子力＝6−編號
  var MAXC = [1, 2, 2, 2, 2, 2, 5];      // 每方每種子的上限（規則 1.1）
  var T_K = 0, T_C = 5, T_P = 6;
  var DRAW = 0, WIN = 1, LOSS = 2, INVALID = 3;
  var VALUE_NAMES = ['DRAW', 'WIN', 'LOSS', 'INVALID'];
  var NO_LOSS = 128;                     // 計數器加這個＝有吃子能和，永遠不會歸零

  // 走步吃子表 CAN[a*7+t]（規則 4）
  var CAN = new Uint8Array(49);
  (function () {
    for (var a = 0; a < 7; a++) for (var t = 0; t < 7; t++) {
      var v;
      if (a === T_C) v = 0;
      else if (a === T_K && t === T_P) v = 0;
      else if (a === T_P && t === T_K) v = 1;
      else v = (6 - a) >= (6 - t) ? 1 : 0;
      CAN[a * 7 + t] = v;
    }
  })();

  // 鄰格與射線（不跨邊；方向順序同 engine.js：上、下、右、左）
  var DIRS = [[0, 1], [0, -1], [1, 0], [-1, 0]];
  var NB = new Int8Array(N * 4).fill(-1), NBC = new Uint8Array(N);
  var RAY = new Int8Array(N * 4 * 8).fill(-1), RAYL = new Uint8Array(N * 4);
  (function () {
    for (var i = 0; i < N; i++) {
      var c0 = i % COLS, r0 = (i - c0) / COLS;
      for (var d = 0; d < 4; d++) {
        var c = c0 + DIRS[d][0], r = r0 + DIRS[d][1], L = 0;
        while (c >= 0 && c < COLS && r >= 0 && r < ROWS) { RAY[(i * 4 + d) * 8 + L] = r * COLS + c; L++; c += DIRS[d][0]; r += DIRS[d][1]; }
        RAYL[i * 4 + d] = L;
        if (L) NB[i * 4 + NBC[i]++] = RAY[(i * 4 + d) * 8];
      }
    }
  })();

  // 組合數與 colex 排名
  var BIN = [];
  (function () {
    for (var n = 0; n <= N; n++) {
      BIN.push(new Float64Array(8));
      for (var k = 0; k < 8; k++) BIN[n][k] = k === 0 ? 1 : n === 0 ? 0 : BIN[n - 1][k - 1] + BIN[n - 1][k];
    }
  })();
  var C2 = new Int32Array(N), C3 = new Int32Array(N), C4 = new Int32Array(N), C5 = new Int32Array(N);
  for (var q = 0; q < N; q++) { C2[q] = BIN[q][2]; C3[q] = BIN[q][3]; C4[q] = BIN[q][4]; C5[q] = BIN[q][5]; }
  var COMB = [null];                      // COMB[k]：排名 r 的 k 個格子（由小到大）在 COMB[k][r*k ..]
  function buildComb(k) {
    var cnt = BIN[N][k], out = new Uint8Array(cnt * k), s = [];
    for (var j = 0; j < k; j++) s.push(j);
    for (;;) {
      var r = 0;
      for (j = 0; j < k; j++) r += BIN[s[j]][j + 1];
      for (j = 0; j < k; j++) out[r * k + j] = s[j];
      // 下一個組合（字典序）
      var i = k - 1;
      while (i >= 0 && s[i] === N - k + i) i--;
      if (i < 0) break;
      s[i]++;
      for (j = i + 1; j < k; j++) s[j] = s[j - 1] + 1;
    }
    return out;
  }
  for (var kk = 1; kk <= 5; kk++) COMB.push(buildComb(kk));

  // k 個格子（buf[off..off+k)，未排序，會被排序）的排名
  function rankOf(buf, off, k) {
    if (k === 1) return buf[off];
    for (var i = off + 1; i < off + k; i++) {
      var v = buf[i], j = i - 1;
      while (j >= off && buf[j] > v) { buf[j + 1] = buf[j]; j--; }
      buf[j + 1] = v;
    }
    var r = buf[off] + C2[buf[off + 1]];
    if (k >= 3) r += C3[buf[off + 2]];
    if (k >= 4) r += C4[buf[off + 3]];
    if (k >= 5) r += C5[buf[off + 4]];
    return r;
  }

  // ------------------------------------------------------------ 子組名稱

  function sideKey(counts) { var s = ''; for (var t = 0; t < 7; t++) for (var j = 0; j < counts[t]; j++) s += TYPES[t]; return s; }
  function countsOf(str) {
    var c = [0, 0, 0, 0, 0, 0, 0];
    for (var i = 0; i < str.length; i++) {
      var t = TYPES.indexOf(str.charAt(i).toUpperCase());
      if (t < 0) throw new Error('不認得的子：' + str.charAt(i));
      c[t]++;
      if (c[t] > MAXC[t]) throw new Error('子數超過上限：' + str);
    }
    return c;
  }
  // a、b 兩方的 key（大寫），回傳 a 是否要排在 b 後面（要交換）
  function keyLess(a, b) {
    if (a.length !== b.length) return a.length > b.length;
    for (var i = 0; i < a.length; i++) {
      var x = TYPES.indexOf(a.charAt(i)), y = TYPES.indexOf(b.charAt(i));
      if (x !== y) return x < y;
    }
    return true; // 相同：不交換
  }
  function canonical(a, b) {
    a = a.toUpperCase(); b = b.toUpperCase();
    if (keyLess(a, b)) return { name: a + '-' + b.toLowerCase(), swap: false };
    return { name: b + '-' + a.toLowerCase(), swap: true };
  }
  function parseSig(name) {
    var m = /^([A-Za-z]+)-([A-Za-z]+)$/.exec(String(name).trim());
    if (!m) throw new Error('子組名稱要像 KG-pp：' + name);
    var a = sideKey(countsOf(m[1])), b = sideKey(countsOf(m[2]));
    return canonical(a, b);
  }

  // 兩方都至少一子、總共 minN..maxN 子的所有 canonical 子組（照子數、名稱排）
  function allSignatures(maxN, minN) {
    minN = minN || 2;
    var sides = {};
    function rec(t, c, n) {
      if (t === 7) { if (n > 0) { var k = sideKey(c); (sides[n] = sides[n] || []).push(k); } return; }
      for (var j = 0; j <= MAXC[t] && n + j <= maxN - 1; j++) { c[t] = j; rec(t + 1, c, n + j); }
      c[t] = 0;
    }
    rec(0, [0, 0, 0, 0, 0, 0, 0], 0);
    var seen = {}, out = [];
    for (var total = minN; total <= maxN; total++) {
      var list = [];
      for (var na = 1; na < total; na++) {
        var A = sides[na] || [], B = sides[total - na] || [];
        for (var i = 0; i < A.length; i++) for (var j = 0; j < B.length; j++) {
          var cn = canonical(A[i], B[j]).name;
          if (!seen[cn]) { seen[cn] = 1; list.push(cn); }
        }
      }
      list.sort();
      out = out.concat(list);
    }
    return out;
  }

  // ------------------------------------------------------------ 擋格

  function parseBlocked(blocked) {
    var mask = new Uint8Array(N);
    if (!blocked) return mask;
    var list = typeof blocked === 'string' ? blocked.split(/[\s,]+/).filter(Boolean) : blocked;
    for (var i = 0; i < list.length; i++) {
      var x = list[i], s;
      if (typeof x === 'number') s = x;
      else {
        var m = /^([a-d])([1-8])$/.exec(x);
        if (!m) throw new Error('擋格名稱不對：' + x);
        s = (Number(m[2]) - 1) * COLS + 'abcd'.indexOf(m[1]);
      }
      if (!(s >= 0 && s < N)) throw new Error('擋格超出棋盤：' + x);
      mask[s] = 1;
    }
    return mask;
  }
  function squareName(i) { return 'abcd'.charAt(i % COLS) + String(Math.floor(i / COLS) + 1); }

  // ------------------------------------------------------------ 解題器

  // opts：{ blocked: ['a1',…] 或 'a1,b2' 或格子編號陣列, log: function(msg) }
  function Solver(opts) {
    opts = opts || {};
    this.blockedMask = parseBlocked(opts.blocked);
    this.blockedCount = 0;
    for (var i = 0; i < N; i++) this.blockedCount += this.blockedMask[i];
    this.log = opts.log || null;
    this.tables = {};
    // 共用的暫存（不在每個局面配置物件）
    this.occ = new Int8Array(N);
    for (i = 0; i < N; i++) this.occ[i] = this.blockedMask[i] ? -2 : -1;
    this.sq = new Int8Array(8);
    this.mv = new Int32Array(256);
    this.cbuf = new Int8Array(64);
    this.ccnt = new Int8Array(16);
  }

  Solver.prototype.blockedList = function () {
    var out = [];
    for (var i = 0; i < N; i++) if (this.blockedMask[i]) out.push(squareName(i));
    return out;
  };

  // 表的描述（不解）。name 要是 canonical
  Solver.prototype.describe = function (name) {
    if (this.tables[name]) return this.tables[name];
    var m = /^([A-Z]+)-([a-z]+)$/.exec(name);
    if (!m) throw new Error('不是 canonical 子組名稱：' + name);
    var cs = [countsOf(m[1]), countsOf(m[2])];
    var groups = [], slots = 0, size = 1;
    for (var side = 0; side < 2; side++) for (var t = 0; t < 7; t++) if (cs[side][t]) {
      var k = cs[side][t];
      groups.push({ side: side, type: t, k: k, start: slots, stride: size, C: BIN[N][k] });
      slots += k; size *= BIN[N][k];
    }
    var tb = {
      name: name, counts: cs, sideKeys: [m[1], m[2]], groups: groups, nSlots: slots, size: size, total: size * 2,
      nPieces: [m[1].length, m[2].length],
      slotSide: new Int8Array(slots), slotType: new Int8Array(slots), slotGroup: new Int8Array(slots),
      children: null, solved: false, val: null, dist: null, str: null, stats: null
    };
    for (var g = 0; g < groups.length; g++) for (var j = 0; j < groups[g].k; j++) {
      var s = groups[g].start + j;
      tb.slotSide[s] = groups[g].side; tb.slotType[s] = groups[g].type; tb.slotGroup[s] = g;
    }
    // 吃掉某一組的一子以後去哪一張表（每一組一個）
    tb.children = [];
    for (g = 0; g < groups.length; g++) {
      var G = groups[g], c2 = [cs[0].slice(), cs[1].slice()];
      c2[G.side][G.type]--;
      var left = 0;
      for (t = 0; t < 7; t++) left += c2[G.side][t];
      if (left === 0) { tb.children.push(null); continue; }
      var cn = canonical(sideKey(c2[0]), sideKey(c2[1]));
      var ch = { name: cn.name, swap: cn.swap, table: null, slotMap: new Int8Array(slots) };
      tb.children.push(ch);
    }
    this.tables[name] = tb;
    // 子表的描述與 slotMap
    for (g = 0; g < groups.length; g++) {
      var chi = tb.children[g];
      if (!chi) continue;
      var ct = this.describe(chi.name);
      chi.table = ct;
      for (s = 0; s < slots; s++) {
        var sd = tb.slotSide[s], ty = tb.slotType[s], csd = chi.swap ? 1 - sd : sd, found = -1;
        for (var h = 0; h < ct.groups.length; h++) if (ct.groups[h].side === csd && ct.groups[h].type === ty) found = h;
        chi.slotMap[s] = found; // 被吃那一組只剩被吃的那一子時是 −1（那一子本來就要拿掉）
      }
    }
    return tb;
  };

  // 解 name（canonical 或任意寫法）以及它需要的所有小表
  Solver.prototype.get = function (name) {
    var tb = this.describe(parseSig(name).name);
    if (!tb.solved) this.solveTable(tb);
    return tb;
  };

  // 丟掉一張表的資料（描述留著；之後要用會重解）
  Solver.prototype.drop = function (name) {
    var tb = this.tables[name];
    if (!tb) return;
    tb.solved = false; tb.val = null; tb.dist = null; tb.str = null;
  };

  // p（局面編號）→ this.sq；放上 occ。疊格或站在擋格上回 false（occ 已復原）
  Solver.prototype.place = function (tb, p) {
    var sq = this.sq, occ = this.occ, groups = tb.groups, s, g, i;
    for (g = 0; g < groups.length; g++) {
      var G = groups[g], C = G.C, r = p % C, k = G.k, base = r * k, cb = COMB[k];
      p = (p - r) / C;
      for (var j = 0; j < k; j++) sq[G.start + j] = cb[base + j];
    }
    var n = tb.nSlots;
    for (i = 0; i < n; i++) {
      s = sq[i];
      if (occ[s] !== -1) { for (var u = 0; u < i; u++) occ[sq[u]] = -1; return false; }
      occ[s] = i;
    }
    return true;
  };
  Solver.prototype.unplace = function (tb) {
    var sq = this.sq, occ = this.occ;
    for (var i = 0; i < tb.nSlots; i++) occ[sq[i]] = -1;
  };

  // 目前 this.sq／occ 上，side 方的合法步寫進 this.mv，回傳步數。
  // 編碼：不吃子＝ slot<<8 | 目的格；吃子＝ 1<<16 | 吃的 slot<<8 | 被吃的 slot。產生順序就是標準最佳線的取捨順序。
  Solver.prototype.gen = function (tb, side) {
    var sq = this.sq, occ = this.occ, mv = this.mv, n = 0, ns = tb.nSlots, ss = tb.slotSide, st = tb.slotType;
    for (var a = 0; a < ns; a++) {
      if (ss[a] !== side) continue;
      var u = sq[a], ty = st[a], nc = NBC[u], base = u * 4;
      for (var d = 0; d < nc; d++) {
        var w = NB[base + d], o = occ[w];
        if (o === -1) mv[n++] = (a << 8) | w;
        else if (o >= 0 && ss[o] !== side && CAN[ty * 7 + st[o]]) mv[n++] = 65536 | (a << 8) | o;
      }
      if (ty === T_C) {
        for (d = 0; d < 4; d++) {
          var L = RAYL[base + d], rb = (base + d) * 8, j = 0;
          while (j < L && occ[RAY[rb + j]] === -1) j++;
          j++;
          while (j < L && occ[RAY[rb + j]] === -1) j++;
          if (j >= L) continue;
          var tgt = occ[RAY[rb + j]];
          if (tgt >= 0 && ss[tgt] !== side) mv[n++] = 65536 | (a << 8) | tgt;
        }
      }
    }
    return n;
  };

  // 目前 this.sq 下，slot a 搬到 w 的新局面編號（p 是目前的局面編號）
  Solver.prototype.movedIndex = function (tb, p, a, w) {
    var g = tb.slotGroup[a], G = tb.groups[g], sq = this.sq;
    if (G.k === 1) return p + (w - sq[a]) * G.stride;
    var buf = this.cbuf, k = G.k;
    for (var j = 0; j < k; j++) { var s = G.start + j; buf[j] = s === a ? w : sq[s]; }
    var oldR = 0;
    // 舊排名：sq 裡這一組本來就是排好的
    for (j = 0; j < k; j++) oldR += BIN[sq[G.start + j]][j + 1];
    return p + (rankOf(buf, 0, k) - oldR) * G.stride;
  };

  // 吃子 a 吃 v 以後，在子表裡的表項（含輪到誰）。side＝吃的那一方（本表的編號）
  Solver.prototype.childEntry = function (tb, ch, a, v, side) {
    var ct = ch.table, sq = this.sq, buf = this.cbuf, cnt = this.ccnt, ng = ct.groups.length, i, s;
    for (i = 0; i < ng; i++) cnt[i] = 0;
    for (s = 0; s < tb.nSlots; s++) {
      if (s === v) continue;
      var cg = ch.slotMap[s];
      buf[cg * 5 + cnt[cg]++] = s === a ? sq[v] : sq[s];
    }
    var p = 0;
    for (i = 0; i < ng; i++) p += rankOf(buf, i * 5, ct.groups[i].k) * ct.groups[i].stride;
    var mover = 1 - side, cstm = ch.swap ? 1 - mover : mover;
    return p + cstm * ct.size;
  };

  Solver.prototype.solveTable = function (tb) {
    var t0 = Date.now(), g, i;
    // 先解小表
    for (g = 0; g < tb.children.length; g++) {
      var ch = tb.children[g];
      if (ch && !ch.table.solved) this.solveTable(ch.table);
    }
    var size = tb.size, total = tb.total, val = new Uint8Array(total), dist = new Uint16Array(total);
    var cntr = new Uint8Array(total), queue = new Int32Array(total), head = 0, tail1 = total;
    var sq = this.sq, occ = this.occ, mv = this.mv, ns = tb.nSlots, ss = tb.slotSide;
    // 1. 前向
    for (var p = 0; p < size; p++) {
      if (!this.place(tb, p)) { val[p] = INVALID; val[p + size] = INVALID; continue; }
      for (var side = 0; side < 2; side++) {
        var e = p + side * size, n = this.gen(tb, side), quiet = 0, win = false, canDraw = false;
        for (i = 0; i < n; i++) {
          var m = mv[i];
          if (m < 65536) { quiet++; continue; }
          var a = (m >> 8) & 255, v = m & 255, cg = tb.children[tb.slotGroup[v]];
          if (cg === null) { win = true; break; }                                  // 吃掉對方最後一子
          var cv = cg.table.val[this.childEntry(tb, cg, a, v, side)];
          if (cv === LOSS) { win = true; break; }
          if (cv === DRAW) canDraw = true;
          else if (cv === INVALID) throw new Error('內部錯誤：吃子以後是不合法的局面 ' + tb.name);
        }
        if (win) { val[e] = WIN; dist[e] = 1; queue[--tail1] = e; }
        else if (n === 0) { val[e] = LOSS; dist[e] = 0; queue[head++] = e; }
        else if (quiet === 0 && !canDraw) { val[e] = LOSS; dist[e] = 1; queue[--tail1] = e; }
        else cntr[e] = quiet + (canDraw ? NO_LOSS : 0);
      }
      this.unplace(tb);
    }
    // 第 1 層的種子接在第 0 層後面（順序反過來沒關係，同一層）
    queue.copyWithin(head, tail1, total);
    var tail = head + (total - tail1);
    head = 0;
    // 2. 逆向 BFS
    var maxD = 0;
    while (head < tail) {
      var qe = queue[head++], qs = qe >= size ? 1 : 0, qp = qe - qs * size, qv = val[qe], qd = dist[qe];
      if (qd > maxD) maxD = qd;
      this.place(tb, qp);
      var mover = 1 - qs, pbase = mover * size;
      for (a = 0; a < ns; a++) {
        if (ss[a] !== mover) continue;
        var u = sq[a], nc = NBC[u];
        for (var d = 0; d < nc; d++) {
          var w = NB[u * 4 + d];
          if (occ[w] !== -1) continue;
          var pe = this.movedIndex(tb, qp, a, w) + pbase;
          if (val[pe] !== DRAW) continue;
          if (qv === LOSS) { val[pe] = WIN; dist[pe] = qd + 1; queue[tail++] = pe; }
          else if (--cntr[pe] === 0) { val[pe] = LOSS; dist[pe] = qd + 1; queue[tail++] = pe; }
        }
      }
      this.unplace(tb);
      if (qd + 1 > 65000) throw new Error('距離超過 Uint16');
    }
    // 3. 最長不吃段（照佇列順序＝dist 由小到大）
    var str = new Uint16Array(total);
    for (head = 0; head < tail; head++) {
      e = queue[head];
      side = e >= size ? 1 : 0; p = e - side * size;
      this.place(tb, p);
      var r = this.bestMove(tb, p, side, val, dist, str);
      this.unplace(tb);
      if (r < 0) throw new Error('內部錯誤：' + tb.name + ' 找不到標準最佳步 e=' + e);
      var dd = dist[e];
      str[e] = r > dd ? r : dd;
    }
    tb.val = val; tb.dist = dist; tb.str = str; tb.solved = true; tb.maxDist = maxD;
    tb.solveMs = Date.now() - t0;
    if (this.log) this.log(tb.name + ' 解完：' + total + ' 項、' + tb.solveMs + ' ms');
    return tb;
  };

  // 已放好的局面（p、side）上的標準最佳步：回傳那一步之後的 str（吃光／困死＝0；沒有勝負或找不到＝−1），
  // 那一步本身留在 this.lastMove（不吃子 slot<<8|to；吃子 65536|a<<8|v）。val／dist／str 是本表的（解的途中用）
  Solver.prototype.bestMove = function (tb, p, side, val, dist, str) {
    var size = tb.size, e = p + side * size, v0 = val[e], d0 = dist[e], mv = this.mv, sq = this.sq;
    this.lastMove = -1;
    if (v0 !== WIN && v0 !== LOSS) return -1;
    if (d0 === 0) return 0;
    var n = this.gen(tb, side), want = v0 === WIN ? LOSS : WIN, obase = (1 - side) * size;
    for (var i = 0; i < n; i++) {
      var m = mv[i];
      if (m < 65536) {
        var a = m >> 8, w = m & 255;
        var qe = this.movedIndex(tb, p, a, w) + obase;
        if (val[qe] === want && dist[qe] === d0 - 1) { this.lastMove = m; return str[qe]; }
      } else if (d0 === 1) {
        var at = (m >> 8) & 255, vv = m & 255, cg = tb.children[tb.slotGroup[vv]];
        if (cg === null) { if (v0 === WIN) { this.lastMove = m; return 0; } continue; }
        var ce = this.childEntry(tb, cg, at, vv, side), cv = cg.table.val[ce];
        if (cv === want) { this.lastMove = m; return cg.table.str[ce]; }
      }
    }
    return -1;
  };

  // ------------------------------------------------------------ 給 ai.js 用（BanqiAI.egtb.add(name, bytes, maxDesc)）

  // 一張解好的表打包成每個表項 1 byte：0＝DRAW 或 INVALID；1–127＝WIN d；128＋d＝LOSS d（d＝dist）。d > 127 丟錯
  // （實測 ≤4 子最大 101）。表項的順序跟本檔一樣（e＝p＋輪到誰×size），所以 bytes.length＝tb.total＝2×size
  Solver.prototype.pack = function (tb) {
    if (!tb.solved) throw new Error('表還沒解：' + tb.name);
    var total = tb.total, val = tb.val, dist = tb.dist, out = new Uint8Array(total);
    for (var e = 0; e < total; e++) {
      var v = val[e];
      if (v !== WIN && v !== LOSS) continue;
      var d = dist[e];
      if (d > 127) throw new Error('dist 超過 127，裝不進 1 byte：' + tb.name + ' e=' + e + ' dist=' + d);
      out[e] = v === WIN ? d : 128 + d;
    }
    return out;
  };

  // 所有子孫表（吃掉若干子以後會到的表，不含自己）的最大 dist（勝負都算）；沒有子孫是 0。
  // 第一次吃子以後計數歸零，子孫表的 dist 都 ≤ drawPlies 時「WIN ⇔ 計數＋dist ≤ drawPlies」才精確（見 ai.js 的 egtb）
  Solver.prototype.maxDesc = function (tb) {
    var seen = {}, m = 0, stack = [tb];
    while (stack.length) {
      var t = stack.pop();
      for (var g = 0; g < t.children.length; g++) {
        var ch = t.children[g];
        if (!ch || seen[ch.name]) continue;
        seen[ch.name] = 1;
        if (!ch.table.solved) throw new Error('子表還沒解：' + ch.name);
        if (ch.table.maxDist > m) m = ch.table.maxDist;
        stack.push(ch.table);
      }
    }
    return m;
  };

  // ------------------------------------------------------------ 盤面字串
  // 盤面字串＝ engine.positionKey 的格式：32 個字（a1 b1 c1 d1 a2 … d8；'.' 空格、字母明子、'?' 擋格）＋輪到誰（'0' 紅、'1' 黑；
  // 也就是 colors ['r','b'] 時的 player 編號）。大寫紅、小寫黑。
  // 注意：engine.positionKey 最後一個字是 player 編號，不是顏色；先手翻出黑子時 colors 是 ['b','r']，兩者相反。
  // engine 的局面要用 boardOfState 換，不能直接拿 positionKey。

  // engine 狀態（或 publicView）→ 盤面字串：最後一個字照輪到的那一方的顏色（colors[turn]）；暗子寫成 '?'（＝擋格）
  function boardOfState(s) {
    var out = '';
    for (var i = 0; i < N; i++) { var x = s.board[i]; out += x === null || x === undefined ? '.' : x; }
    var col = s.colors && s.colors[s.turn];
    if (col !== 'r' && col !== 'b') throw new Error('顏色還沒定，沒有盤面字串');
    return out + (col === 'r' ? '0' : '1');
  }

  // 表項 → 盤面字串（第 0 方是紅）
  Solver.prototype.boardOf = function (tb, e) {
    var side = e >= tb.size ? 1 : 0, p = e - side * tb.size, ch = [];
    for (var i = 0; i < N; i++) ch.push(this.blockedMask[i] ? '?' : '.');
    if (!this.place(tb, p)) throw new Error('不合法的表項');
    for (var s = 0; s < tb.nSlots; s++) {
      var L = TYPES[tb.slotType[s]];
      ch[this.sq[s]] = tb.slotSide[s] === 0 ? L : L.toLowerCase();
    }
    this.unplace(tb);
    return ch.join('') + String(side);
  };

  // 盤面字串 → { name, swap, entry, p, side }（不解表）。'?' 要和這個解題器的擋格一致
  Solver.prototype.locate = function (board) {
    board = String(board).trim();
    if (!/^[KGMRNCPkgmrncp.?]{32}[01]$/.test(board)) throw new Error('盤面字串要是 32 格（. 空、? 擋格、字母）加輪到誰（0 紅／1 黑）：' + board);
    var red = [0, 0, 0, 0, 0, 0, 0], black = [0, 0, 0, 0, 0, 0, 0], i;
    for (i = 0; i < N; i++) {
      var c = board.charAt(i);
      if ((c === '?') !== (this.blockedMask[i] === 1)) throw new Error('盤面的 ? 和擋格設定不一致：' + squareName(i));
      if (c === '.' || c === '?') continue;
      var t = TYPES.indexOf(c.toUpperCase());
      if (c === c.toUpperCase()) red[t]++; else black[t]++;
    }
    for (t = 0; t < 7; t++) if (red[t] > MAXC[t] || black[t] > MAXC[t]) throw new Error('子數超過上限');
    var rk = sideKey(red), bk = sideKey(black);
    if (!rk || !bk) throw new Error('兩方都要至少一子（不然對局已經結束）');
    var cn = canonical(rk, bk), tb = this.describe(cn.name), stm = Number(board.charAt(32));
    // 第 0 方的子：不交換時是紅，交換時是黑
    var buf = new Int8Array(64), cnt = new Int8Array(16), p = 0;
    for (i = 0; i < N; i++) {
      c = board.charAt(i);
      if (c === '.' || c === '?') continue;
      var isRed = c === c.toUpperCase(), sd = cn.swap ? (isRed ? 1 : 0) : (isRed ? 0 : 1), ty = TYPES.indexOf(c.toUpperCase());
      for (var g = 0; g < tb.groups.length; g++) if (tb.groups[g].side === sd && tb.groups[g].type === ty) { buf[g * 5 + cnt[g]++] = i; break; }
    }
    for (g = 0; g < tb.groups.length; g++) p += rankOf(buf, g * 5, tb.groups[g].k) * tb.groups[g].stride;
    var side = cn.swap ? 1 - stm : stm;
    return { name: cn.name, swap: cn.swap, p: p, side: side, entry: p + side * tb.size, table: tb };
  };

  // 盤面字串 → { value 'WIN'|'LOSS'|'DRAW'（輪到的人的觀點）, dist, str, best: { from, to, capture }, table }
  Solver.prototype.lookup = function (board) {
    var L = this.locate(board), tb = this.get(L.name), e = L.entry, v = tb.val[e];
    var out = { value: VALUE_NAMES[v], dist: v === WIN || v === LOSS ? tb.dist[e] : null, str: v === WIN || v === LOSS ? tb.str[e] : null,
      table: tb.name, swap: L.swap, best: null };
    this.place(tb, L.p);
    var r = this.bestMove(tb, L.p, L.side, tb.val, tb.dist, tb.str), m = this.lastMove;
    if (r >= 0 && m >= 0) {
      if (m < 65536) out.best = { type: 'move', from: squareName(this.sq[m >> 8]), to: squareName(m & 255) };
      else out.best = { type: 'capture', from: squareName(this.sq[(m >> 8) & 255]), to: squareName(this.sq[m & 255]) };
    }
    this.unplace(tb);
    return out;
  };

  // 盤面字串上輪到的人的合法步（本檔的產生器；測試拿來跟 engine.js 比）：[{type:'move'|'capture', from, to}]（格子編號）
  Solver.prototype.movesOfBoard = function (board) {
    var L = this.locate(board), tb = L.table;
    if (!this.place(tb, L.p)) throw new Error('不合法的局面');
    var n = this.gen(tb, L.side), out = [];
    for (var i = 0; i < n; i++) {
      var m = this.mv[i];
      if (m < 65536) out.push({ type: 'move', from: this.sq[m >> 8], to: m & 255 });
      else out.push({ type: 'capture', from: this.sq[(m >> 8) & 255], to: this.sq[m & 255] });
    }
    this.unplace(tb);
    return out;
  };

  // ------------------------------------------------------------ 吃不到的子
  // 「靜態」定義：side 方有一子 X，對方剩下的每一子 y 都不能照規則吃 X——走步吃照子力表（CAN），
  // 炮則要有可能的炮台：盤上除了炮與 X 以外還有別的子（總子數 ≥ 3）或有擋格。子只會變少，所以現在吃不到就永遠吃不到。
  // 回傳 side 方這種子的型別字母（可能是空字串）
  Solver.prototype.uncapturable = function (tb, side) {
    var mine = tb.counts[side], theirs = tb.counts[1 - side], total = tb.nPieces[0] + tb.nPieces[1], out = '';
    var screens = total >= 3 || this.blockedCount > 0;
    for (var x = 0; x < 7; x++) {
      if (!mine[x]) continue;
      var safe = true;
      for (var y = 0; y < 7 && safe; y++) {
        if (!theirs[y]) continue;
        if (y === T_C ? screens : CAN[y * 7 + x]) safe = false;
      }
      if (safe) out += TYPES[x];
    }
    return out;
  };

  // ------------------------------------------------------------ 一張表的統計（摘要 JSON 用）
  Solver.prototype.stats = function (tb) {
    if (!tb.solved) throw new Error('表還沒解：' + tb.name);
    var size = tb.size, val = tb.val, dist = tb.dist, str = tb.str, out = { name: tb.name, pieces: tb.nSlots, size: tb.total };
    var unc = [this.uncapturable(tb, 0), this.uncapturable(tb, 1)];
    out.uncapturable = { red: unc[0], black: unc[1] };
    var NAMES = ['red', 'black'];
    for (var side = 0; side < 2; side++) {
      var c = { win: 0, draw: 0, loss: 0 }, maxW = 0, maxL = 0, hw = [], hl = [], over = [0, 0, 0, 0], TH = [30, 40, 50, 60];
      var firstMax = -1, lastMax = -1, maxStr = 0;
      // 吃不到的子還是輸：輪到的人有吃不到的子而 LOSS，或對方有吃不到的子而輪到的人 WIN
      var uLose = 0, uFirst = -1, uLast = -1;
      var ownerMoves = unc[side] !== '', ownerWaits = unc[1 - side] !== '';
      var base = side * size;
      for (var p = 0; p < size; p++) {
        var e = p + base, v = val[e];
        if (v === INVALID) continue;
        if (v === DRAW) { c.draw++; continue; }
        var d = dist[e], b = (d / 10) | 0;
        if (v === WIN) {
          c.win++;
          while (hw.length <= b) hw.push(0);
          hw[b]++;
          if (d > maxW) { maxW = d; firstMax = e; lastMax = e; } else if (d === maxW) lastMax = e;
          var s = str[e];
          if (s > maxStr) maxStr = s;
          for (var k = 0; k < 4; k++) if (s > TH[k]) over[k]++;
          if (ownerWaits) { uLose++; if (uFirst < 0) uFirst = e; uLast = e; }
        } else {
          c.loss++;
          while (hl.length <= b) hl.push(0);
          hl[b]++;
          if (d > maxL) maxL = d;
          if (ownerMoves) { uLose++; if (uFirst < 0) uFirst = e; uLast = e; }
        }
      }
      var o = { win: c.win, draw: c.draw, loss: c.loss, maxWinDist: maxW, maxLossDist: maxL, winDistHist10: hw, lossDistHist10: hl,
        maxStretch: maxStr,
        winStretchOver: { 30: ratio(over[0], c.win), 40: ratio(over[1], c.win), 50: ratio(over[2], c.win), 60: ratio(over[3], c.win) },
        winStretchOverCount: { 30: over[0], 40: over[1], 50: over[2], 60: over[3] } };
      o.longestWin = firstMax < 0 ? [] : uniq([this.boardOf(tb, firstMax), this.boardOf(tb, lastMax)]);
      if (unc[0] || unc[1]) {
        o.uncapturableOwnerLoses = uLose;
        o.uncapturableOwnerLosesExamples = uFirst < 0 ? [] : uniq([this.boardOf(tb, uFirst), this.boardOf(tb, uLast)]);
      }
      out[NAMES[side]] = o;
    }
    return out;
  };
  function ratio(a, b) { return b ? Math.round(a / b * 1e6) / 1e6 : 0; }
  function uniq(a) { return a[0] === a[1] ? [a[0]] : a; }

  // 輸贏統計（walls 用的精簡版）
  Solver.prototype.counts = function (tb) {
    var out = {};
    for (var side = 0; side < 2; side++) {
      var c = { win: 0, draw: 0, loss: 0 }, base = side * tb.size;
      for (var p = 0; p < tb.size; p++) {
        var v = tb.val[p + base];
        if (v === WIN) c.win++; else if (v === LOSS) c.loss++; else if (v === DRAW) c.draw++;
      }
      out[side ? 'black' : 'red'] = c;
    }
    return out;
  };

  return {
    N: N, TYPES: TYPES, MAXC: MAXC, WIN: WIN, LOSS: LOSS, DRAW: DRAW, INVALID: INVALID, VALUE_NAMES: VALUE_NAMES,
    CAN: CAN, Solver: Solver, canonical: canonical, parseSig: parseSig, allSignatures: allSignatures,
    parseBlocked: parseBlocked, squareName: squareName, boardOfState: boardOfState
  };
});
