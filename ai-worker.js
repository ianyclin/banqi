/*
 * 暗棋：電腦對手的 Worker（第三步 b）。畫面（app.js）每輪到電腦就送一個
 *   { type: 'think', id, view, level, seed, mode, nodes? }
 * view 只有引擎的 publicView（沒有暗子身分）；這裡也只把它交給 BanqiAI.think。
 * 回送：{ type: 'progress', id, depth, nodes, ms }（每算完一層）、{ type: 'move', id, move, depth, nodes, ms, reason }，出錯時 { type: 'error', id, message }。
 * 啟動時先送一次 { type: 'hello', version: BANQI_WORKER_VERSION }（沒有 id）。
 * 取消＝畫面直接 terminate 這個 Worker（認輸、回首頁、新局）。
 * 殘局庫（實驗旗標 ?exp=egtb，見 app.js 的 EGW；沒開旗標時下面這些都不會發生）：
 *   think 多帶 features（例如 { egtb: true }）時照樣交給 BanqiAI.think；features.egtb 開著時，think 之前先 BanqiAI.egtb.clear()，
 *   再把「這個局面該有（wanted，預設的 egMaxP 4／egMaxEntries／egLook 5）、而且手上已經有」的表註冊進去（表還沒到就照常想，不等），
 *   回送的 move 多一個 eg: { probes, hits, tables }（這次思考的探測、查到次數與註冊了幾張表）。
 *   收 { type: 'table', name, bytes, maxDesc }（egtb-worker.js 解好、app.js 轉來的）存起來：名稱 → bytes、maxDesc，總量超過 EG_LIMIT
 *   就丟最久沒用（收到或註冊）的；{ type: 'reset' } 清空（app.js 換盤時本來就 terminate 這個 Worker，所以平常用不到）。
 * 單一檔案版（file://、artifact）：app.js 把 engine.js、ai.js、這個檔的原始碼接成一個 Blob 開 Worker，這時 BanqiAI 已經在了，不用 importScripts。
 */
/* global importScripts, BanqiAI */
// 版本號：載入網址的 ?v=（app.js 用 vurl('ai-worker.js') 開）一路帶給 engine.js、ai.js；Blob 版（單一檔案）的網址是 blob:，VQ 是空字串
var VQ = (/[?&]v=([^&#]*)/.exec(self.location.href) || [])[1];
VQ = VQ ? '?v=' + VQ : '';
var BANQI_WORKER_VERSION = 'v0.2.11'; // 發布時 release.py 改成和 BANQI_VERSION 一樣
if (typeof BanqiAI === 'undefined') importScripts('engine.js' + VQ, 'ai.js' + VQ);
// 有新版本（照五子棋 ai-worker.js 的 hello）：一啟動就把自己的版本號告訴頁面（app.js 的 seenVersion 和自己的 BANQI_VERSION 比）。hello 沒有 id，舊版頁面的 onMessage 照 id 比對會略過它。
// 只有沒有 service worker 時（開發站台、還沒裝好 SW）它才可能先知道有新版：頁面開著時換了檔，之後才開的 Worker 拿到新檔。
// 發布版有 sw.js（cache-first）：這個檔由接手頁面的 SW 從它的快取給，跟 SW 同一版，所以發布版是 sw.js 那一條（app.js 的 watchSW）先知道
self.postMessage({ type: 'hello', version: BANQI_WORKER_VERSION });
// 殘局庫的表：EG_HAVE[名稱]＝{ bytes, maxDesc, use }（use 越大越近用到）、EG_BYTES＝總量
var EG_LIMIT = 24 * 1024 * 1024, EG_HAVE = {}, EG_BYTES = 0, EG_USE = 0;
function egStore(name, bytes, maxDesc) {
  if (typeof name !== 'string' || !(bytes instanceof Uint8Array) || typeof maxDesc !== 'number') return;
  if (EG_HAVE[name]) EG_BYTES -= EG_HAVE[name].bytes.length;
  EG_HAVE[name] = { bytes: bytes, maxDesc: maxDesc, use: ++EG_USE };
  EG_BYTES += bytes.length;
  while (EG_BYTES > EG_LIMIT) {
    var old = null;
    for (var n in EG_HAVE) if (old === null || EG_HAVE[n].use < EG_HAVE[old].use) old = n;
    EG_BYTES -= EG_HAVE[old].bytes.length;
    delete EG_HAVE[old];
  }
}
function egForget() { EG_HAVE = {}; EG_BYTES = 0; }
// think 之前：清掉註冊表，再註冊這個局面該有、手上有的表。回註冊了幾張
function egPrepare(view) {
  var AI = BanqiAI, P = AI.DEFAULT_PARAMS, n = 0;
  AI.egtb.clear();
  var want = AI.egtb.wanted(view, { maxP: P.egMaxP, maxEntries: P.egMaxEntries, look: P.egLook });
  for (var i = 0; i < want.length; i++) {
    var h = EG_HAVE[want[i]];
    if (!h) continue;
    AI.egtb.add(want[i], h.bytes, h.maxDesc);
    h.use = ++EG_USE; n++;
  }
  return n;
}
self.onmessage = function (e) {
  var d = e.data || {};
  if (d.type === 'table') { egStore(d.name, d.bytes, d.maxDesc); return; }
  if (d.type === 'reset') { egForget(); return; }
  if (d.type !== 'think') return;
  try {
    var opts = {
      level: d.level, seed: d.seed, mode: d.mode,
      onProgress: function (p) { self.postMessage({ type: 'progress', id: d.id, depth: p.depth, nodes: p.nodes, ms: p.ms }); }
    };
    if (d.nodes !== undefined) opts.nodes = d.nodes; // 只有測試小門會傳（把 L6 的節點預算調小）
    var eg = d.features && d.features.egtb, nt = 0;
    if (d.features) opts.features = d.features; // 實驗旗標（app.js 的 EXP）才會傳
    if (eg) { nt = egPrepare(d.view); BanqiAI._internal.egStats(true); }
    var r = BanqiAI.think(d.view, opts);
    var out = { type: 'move', id: d.id, move: r.move, depth: r.depth, nodes: r.nodes, ms: r.ms, reason: r.reason };
    if (eg) { var st = BanqiAI._internal.egStats(true); out.eg = { probes: st.probes, hits: st.hits, tables: nt }; }
    self.postMessage(out);
  } catch (err) {
    self.postMessage({ type: 'error', id: d.id, message: String(err && err.message || err) });
  }
};
