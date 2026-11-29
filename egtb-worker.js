/*
 * 暗棋：殘局庫的 Worker（實驗旗標 ?exp=egtb 才開；見 app.js 的 EGW）。專門在背景解明子殘局表，跟電腦對手的 Worker（ai-worker.js）分開，
 * 所以解表永遠不擋 AI 思考。這裡不想棋、不留表：解好、打包就整份送出去（transfer），自己只記得「這一盤送過哪些」。
 *
 * 收：
 *   { type: 'want', view, cfg: { maxP, maxEntries, look }, game }
 *       view＝publicView。用這裡自己那份 BanqiAI.egtb.wanted 列表——這個 Worker 從來不 add，註冊表永遠是空的，
 *       所以列出來的就是「這個局面、這組設定該有的全部表」（含子表；照子數、名稱由小到大）。
 *       這一盤還沒送過的照順序排進待解清單（取代上一份清單裡還沒開始解的；正在解的那一張照樣解完、送出）。
 *       一次解一張，每張之間讓出（setTimeout 0），新的 want／reset 插得進來。
 *   { type: 'reset' }（新對局）：清掉「送過哪些」、待解清單與解題器裡的表（之後要用會重解）。
 * 送：
 *   { type: 'table', name, bytes, maxDesc, game }（bytes＝Solver.pack 的 Uint8Array，buffer 用 transfer 送走；game＝當時那份 want 的 game，
 *   app.js 用它丟掉換盤前就解好、換盤後才到的表）；解表出錯時 { type: 'error', name, message }（那一張不再試）。
 *
 * 記憶體：解題器解一張 4 子表時暫時要 ~5 bytes × 表項（GC-mc 約 10 MB）；送出以後就丟掉解題器裡 ≥4 子的表（3 子以下的留著，
 * 解別的 4 子表時當子表用，不重解）。
 *
 * node 測試：test.js 在 vm 裡載這個檔（假的 self、importScripts、setTimeout、postMessage）；核心是 egService（不碰 self）。
 */
/* global importScripts, BanqiAI, BanqiEGTB */
// 版本號：載入網址的 ?v=（app.js 用 vurl('egtb-worker.js') 開）一路帶給 engine.js、ai.js、egtb.js
var VQ = (/[?&]v=([^&#]*)/.exec(self.location.href) || [])[1];
VQ = VQ ? '?v=' + VQ : '';

// X＝BanqiEGTB、AI＝BanqiAI（註冊表要是空的）、post(msg, transfer)、defer(fn)＝之後再叫 fn（讓出給新的訊息）
function egService(X, AI, post, defer) {
  var solver = new X.Solver({}), sent = {}, queue = [], game = null, scheduled = false;
  function kick() {
    if (scheduled || !queue.length) return;
    scheduled = true;
    defer(step);
  }
  function step() {
    scheduled = false;
    var name = queue.shift();
    if (name !== undefined) { // 清單裡只有還沒送過的（want 濾過）
      sent[name] = true; // 出錯也記著：同一張不再試
      var msg = null;
      try {
        var tb = solver.get(name), bytes = solver.pack(tb);
        msg = { type: 'table', name: name, bytes: bytes, maxDesc: solver.maxDesc(tb), game: game };
      } catch (err) {
        post({ type: 'error', name: name, message: String(err && err.message || err) });
      }
      for (var n in solver.tables) { var t = solver.tables[n]; if (t.solved && t.nSlots >= 4) solver.drop(n); }
      if (msg) post(msg, [msg.bytes.buffer]);
    }
    kick();
  }
  function want(view, cfg, g) {
    game = g === undefined ? null : g;
    var list = AI.egtb.wanted(view, cfg || {}), q = [];
    for (var i = 0; i < list.length; i++) if (!sent[list[i]]) q.push(list[i]);
    queue = q;
    kick();
  }
  function reset() {
    sent = {}; queue = [];
    solver = new X.Solver({});
  }
  return {
    onMessage: function (d) {
      d = d || {};
      if (d.type === 'want') want(d.view, d.cfg, d.game);
      else if (d.type === 'reset') reset();
    },
    // 測試用
    pending: function () { return queue.slice(); },
    sentNames: function () { return Object.keys(sent); }
  };
}

if (typeof BanqiEGTB === 'undefined') importScripts('engine.js' + VQ, 'ai.js' + VQ, 'egtb.js' + VQ);
var EG_SERVICE = egService(BanqiEGTB, BanqiAI, function (m, tr) { self.postMessage(m, tr || []); }, function (fn) { setTimeout(fn, 0); });
self.onmessage = function (e) { EG_SERVICE.onMessage(e.data); };
