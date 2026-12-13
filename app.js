/*
 * 暗棋：畫面（第二步 a：可玩原型；第三步 b：接上電腦對手）。對手是「兩人同機」或「電腦」（ai.js，等級 1–7，在 Worker 裡算；7＝神將）。
 * 結構：一個 G（對局狀態）＋幾支 render 函式；文字一律 t()（i18n.js）。第二步 b 要加的帳號、紀錄、分享都還沒有。
 * 第二步 b-1（作者 2026-10-24 定稿）：兩套主題（木與紙／漆器與墨，各有深淺）與設定頁、狀態列移到棋盤下、兩欄一次只顯示「被吃」或「沒翻」。
 * 規則全部交給 engine.js（BanqiEngine）：畫面只問 legalMoves、只用 applyMove 走，不自己判斷能不能吃。
 * 公平：電腦只拿 publicView(state)（沒有暗子身分）；開局排法只在終局後才從棋譜讀出來攤開。
 */
(function () {
  'use strict';
  var E = window.BanqiEngine, I18N = window.I18N, t = I18N.t, AIX = window.BanqiAI, GS = window.BanqiStats, RT = window.BanqiRating;
  var SND = window.BanqiSound || { play: function () { return false; }, setEnabled: function () {} }; // 音效（sound.js）；沒載到就不出聲
  var MUS = window.BanqiMusic || { setEnabled: function () {}, setStyle: function () {}, duck: function () { return false; } }; // 背景音樂（music.js）；沒載到、曲目是空的就不出聲
  function vurl(p) { return typeof window.vurl === 'function' ? window.vurl(p) : p; } // 帶版本號的網址（index.html 的 vurl；單一檔案版沒有就照舊）
  var TEST = window.BANQI_RELEASE !== true && /[?&]test=1(?:&|$)/.test(location.search);
  // 搬家（2026-12-12；見下面「搬家」那一段）：搬家網址帶來的紀錄 #import=<payload>。index.html 的第一支 script 已經讀出來放在 BANQI_HASH_IMPORT、
  // 從網址拿掉了（history.replaceState；比任何別的 script 都早，見 index.html 開頭）；沒有那一支（單一檔案版、測試）才在這裡讀、拿掉。
  // 不留在網址列、上一頁、書籤、之後分享出去的網址裡。# 後面那一段（fragment）瀏覽器本來就不會送給伺服器——網站主機的紀錄裡也沒有，只在這台裝置上。
  // null＝網址沒有 #import=
  var HASH_IMPORT = typeof window.BANQI_HASH_IMPORT === 'string' ? window.BANQI_HASH_IMPORT : takeHashImport();
  function takeHashImport() {
    var h = String(location.hash || '');
    if (h.indexOf('#import=') !== 0) return null;
    try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
    return h.slice('#import='.length);
  }
  // 搬家版（只給 github.io 的最後一版：tools/release.py --moved-to 網址 在 dist/ 的 index.html 改 BANQI_MOVED_TO）：新網址，不是搬家版＝null。
  // 只收 https、以 / 結尾、不是這個網域（免得轉回自己）
  var MOVED_TO = movedTarget(window.BANQI_MOVED_TO);
  function movedTarget(u) {
    if (typeof u !== 'string' || !/^https:\/\/[^\s#?"'<>\\]+\/$/.test(u)) return null;
    try { var x = new URL(u); return x.origin === location.origin ? null : x.href; } catch (e) { return null; }
  }
  var HIDDEN = E.HIDDEN;

  function $(id) { return document.getElementById(id); }
  // 認輸鈕（作者 2026-10-24）：兩人同機時上下兩條各有一顆，按自己那顆＝自己認輸（不管輪到誰）；跟電腦下只有下面那條有。
  // 上面那條的右端還有設定與眼睛。renderSide 重畫那條時這兩組按鈕留在原地（不拿下來，焦點不會跑掉）
  var RESIGNS = { bottom: document.getElementById('resignBtn'), top: document.getElementById('resignTopBtn') };
  var SIDE_BTNS = { top: document.getElementById('topBtns'), bottom: document.getElementById('botBtns') };

  // ------------------------------------------------------------ 對局狀態
  var G = {
    page: 'start',
    setup: { mode: 'classic', opponent: 'pvp', drawPlies: 60, first: 'me', noChase: false },
    state: null,      // 引擎狀態（含暗子身分，只留在記憶體裡）
    me: 0,            // 畫面下方是哪一位（0 先手、1 後手）
    bot: null,        // 電腦是哪一位；兩人同機是 null
    botRng: null,
    sel: null,        // 選中的格子
    path: [],         // 這一步（含連吃）走過的格子
    last: [],         // 上一步走過的格子
    shown: null,
    level: 3,         // 電腦的等級（1–7，ai.js 的 LEVELS）
    thinking: null,   // 電腦在想：{ nodes, depth }（畫在電腦那條）
    aiLog: [],        // 測試用：電腦每一步（只在 ?test=1 時記）
    egLog: [],        // 測試用：轉給 AI Worker 的殘局表（實驗旗標 egtb；只在 ?test=1 時記）
    pid: null,        // 這盤記在哪個帳號（開局時的帳號；接著下時照存的）
    gameTs: 0,        // 開局時間＝紀錄的 ts（去重鍵）
    recAt: null,      // 這個視窗自己記的那一筆紀錄的 at（另一個視窗結束同一盤時分得出來）
    live: false,      // 這盤正在下（會存「接著下」）      // 暫時顯示的棋盤（攻擊暗子：先翻開給你看，再吃）；null＝照 state.board
    busy: false,      // 動畫或電腦在想、在走：不收點擊
    queue: [],        // 攻擊暗子翻開那一下（已經輪到人）點的格子：那一下過了照順序點
    gen: 0,           // 換盤、回首頁時加一，舊的計時器就不會再動
    over: null,       // 結果 { winner, reason }
    revealed: false,  // 終局攤開了沒
    layout: null,     // 開局排法（只在終局後從棋譜讀出來）
    land: false,      // 棋盤橫放（8×4）
    cell: 0,          // 現在的格子大小（px）
    colw: 0,          // 左右兩欄的寬（px）
    intel: true,      // 左右兩欄顯示中；眼睛鈕切換，記在 banqi.settings.v1
    colMode: 'cap',   // 兩欄現在顯示哪一種：'cap' 被吃、'hid' 沒翻。開網頁時＝設定的「欄位預設」；點欄頭兩欄一起換，不記下來
    // 上下兩條各自擠的程度（layoutBoard／remeasureBars 量）：1＝「輪到」小標放到名字下面那一行、2＝名字換短的、
    // 3＝緊湊（間距、顏色標記、設定與眼睛變小）、4＝「吃了 n」收起來（兩欄的被吃還看得到）
    barLevel: { top: 0, bottom: 0 },
    record: null,     // 終局的棋譜（引擎的 encodeRecord；認輸時 app 自己補 [Result]）
    set: null,        // 設定（readSettings()）
    back: null,       // 設定頁按「返回」回到哪一頁
    repWarn: false,   // 狀態列的「再重複一次就平手」現在顯示中（剛出現時讀屏念一次）
    drawWarn: 0,      // 狀態列的「再 n 步沒吃沒翻就平手」現在的 n（0＝沒有顯示；剛出現、到 3 時讀屏各念一次）
    drawSaid: ''      // 倒數上一次放進 #srLive 的那句（不見的時候還是這句就清掉）
  };

  // 時間（毫秒）。測試可以用 __banqiApp.setSpeed(0.05) 調快。
  // later 只用在攻擊暗子時翻開的子停在原地多久、分出勝負後多久出結果卡：都乘設定的動畫速度（「無」也留 1/4，翻出來的子還看得到）
  var MS = { bot: 600, attack: 450, toast: 1800, end: 700, resignGuard: 400 };
  var speed = 1;
  function later(ms, fn) {
    var gen = G.gen;
    return setTimeout(function () { if (gen === G.gen) fn(); }, ms * speed * Math.max(ANIM[G.set.anim], 0.25));
  }

  // ------------------------------------------------------------ 設定（作者 2026-10-24）：全部記在 banqi.settings.v1（語言由 i18n.js 記在同一個鍵的 lang）
  var SETTINGS_KEY = 'banqi.settings.v1';
  // level＝上次選的電腦等級（開始頁；預設 3 初級）
  // noChase＝禁止長捉（規格 8.5；'on'／'off'，預設關）：跟 drawPlies 一樣是開局設定，下一盤才用
  // danger＝危險提醒（'on'／'off'，預設關（作者 2026-10-26）；見 dangerSquares）。設定只存使用者自己點過的那幾項（saveSettings 只寫 patch），
  // 所以從來沒點過的人換預設以後也跟著變成關；點過「開」的人照舊是開
  // music＝背景音樂（'on'／'off'，預設開；music.js，曲目是空的時候開著也不出聲）
  // musicStyle＝音樂風格（作者 2026-10-27：'chinese' 中國風（預設）／'acoustic' 木吉他／'all' 全部；music.js 的 setStyle，只在這個風格的曲子裡輪流放）
  // readSize＝閱讀頁（規則、技巧、教學、關於）的字體大小（作者 2026-12-12）：'std' 標準（＝原來的大小）／'big' 大／'huge' 特大；
  // 放在 <html data-read>，style.css 的 --rk 只用在閱讀頁的字上（對局頁、開始頁不跟著變）
  var DEFAULTS = { theme: 'wood', scheme: 'auto', font: 'kai', colDefault: 'cap', drawPlies: 60, noChase: 'off', anim: 'mid', level: 3, sound: 'on', danger: 'off', music: 'on', musicStyle: 'chinese', readSize: 'std' };
  // level 的選項照 ai.js 的 LEVELS（開始頁的等級滑桿也是；加一級時這裡不用改）
  var CHOICES = { theme: ['wood', 'lacquer'], scheme: ['auto', 'light', 'dark'], colDefault: ['cap', 'hid'], drawPlies: [30, 40, 50, 60], noChase: ['off', 'on'], anim: ['slow', 'mid', 'fast', 'none'], sound: ['on', 'off'], danger: ['on', 'off'], music: ['on', 'off'],
    musicStyle: ['chinese', 'acoustic', 'all'], readSize: ['std', 'big', 'huge'], level: AIX.LEVELS.map(function (l) { return l.id; }) };
  // 動畫速度：CSS 的 --anim（所有 transition／animation 的秒數乘它）
  var ANIM = { slow: 1.6, mid: 1, fast: 0.5, none: 0 };
  // 棋子字體：設定頁的選項就是這張表（id 記在設定裡；label 是 i18n 的鍵；stack 放進 CSS 的 --font-piece；weight 放進 --piece-wt；
  // family＝內嵌字型的名字，@font-face 寫在 style.css 最前面，檔案在 fonts/，見 fonts/README.md：每個檔只切了棋子用的 14 個字）。
  // 要加字型：fonts/ 放 woff2、style.css 加一條 @font-face、這裡加一項、i18n.js 加 label 的鍵。隸書／行草這次沒有授權與字數都過的，所以沒有
  var FONTS = [
    { id: 'kai', label: 'font.kai', family: 'Banqi Kai TC', stack: '"Banqi Kai TC", "Kaiti TC", "BiauKai", "Noto Serif TC", "Songti TC", "PingFang TC", serif', weight: 700 },
    { id: 'twkai', label: 'font.twkai', family: 'Banqi TW-Kai', stack: '"Banqi TW-Kai", "Kaiti TC", "BiauKai", "Noto Serif TC", "Songti TC", "PingFang TC", serif', weight: 700 },
    { id: 'song', label: 'font.song', family: 'Banqi Noto Serif', stack: '"Banqi Noto Serif", "Songti TC", "Noto Serif TC", serif', weight: 600 },
    { id: 'hei', label: 'font.hei', family: null, stack: '-apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif', weight: 600 }
  ];
  function fontById(id) {
    for (var i = 0; i < FONTS.length; i++) if (FONTS[i].id === id) return FONTS[i];
    return null;
  }
  function loadSettings() {
    try { var o = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); return settingsOk(o) ? o : {}; } catch (e) { return {}; }
  }
  // 存著的設定收不收：要是物件（不是陣列）；不是＝整個當成沒設定。每一項不認得的值由 readSettings 換回預設（不擋）。搬家的匯入檢查也用這一支
  function settingsOk(o) {
    return !!o && typeof o === 'object' && !Array.isArray(o);
  }
  function saveSettings(patch) {
    var o = loadSettings();
    Object.keys(patch).forEach(function (k) { o[k] = patch[k]; });
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(o)); } catch (e) { /* 存不了就算了 */ }
  }
  // 讀設定：每一項不認得的值都換回預設
  function readSettings() {
    var o = loadSettings(), out = {};
    Object.keys(DEFAULTS).forEach(function (k) {
      var v = o[k];
      var ok = k === 'font' ? !!fontById(v) : CHOICES[k].indexOf(v) >= 0;
      out[k] = ok ? v : DEFAULTS[k];
    });
    return out;
  }
  var MQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  // 外觀、深淺、棋子字體、動畫速度：放到 <html> 上，馬上生效
  function applyLook() {
    var r = document.documentElement, s = G.set, f = fontById(s.font);
    r.setAttribute('data-theme', s.theme);
    r.setAttribute('data-scheme', s.scheme === 'auto' ? (MQ && MQ.matches ? 'dark' : 'light') : s.scheme);
    r.style.setProperty('--font-piece', f.stack);
    r.style.setProperty('--piece-wt', String(f.weight));
    r.style.setProperty('--anim', String(ANIM[s.anim]));
    r.setAttribute('data-read', s.readSize);
    var tc = document.querySelector('meta[name="theme-color"]');
    if (tc) tc.setAttribute('content', getComputedStyle(document.body).backgroundColor);
  }

  // ------------------------------------------------------------ 電腦對手（第三步 b）：ai.js 在 Worker（ai-worker.js）裡算，畫面只送 publicView（沒有暗子身分）。
  // 一般網頁：new Worker('ai-worker.js')（裡面 importScripts engine.js、ai.js）；單一檔案版：inline 時放了 window.BANQI_WORKER_SRC（三支原始碼），接成 Blob 開。
  // new Worker 丟錯（例如 file:// 不給開）或 Worker 載入失敗、算到一半出錯：改在主執行緒算（會卡畫面一下，但棋下得下去）。
  // 取消＝terminate（認輸、回首頁、新局）；下一次要算時再開一個。
  // 事件只理「目前這一個」Worker 的：還在載入（importScripts）時被 terminate 的舊 Worker，Chromium 之後還會送一個 error 事件，
  // 那不是載入失敗，不能因此以後都在主執行緒算。terminate 以前也先拆掉處理函式（dropWorker）
  function dropWorker(w) {
    w.onmessage = null;
    w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); }; // 晚到的 error 吞掉，不當成頁面上的錯誤
    try { w.terminate(); } catch (e) { /* ignore */ }
  }
  var AI = {
    worker: null, broken: false, id: 0, pending: null,
    test: { nodes: {} }, // 測試小門：把某一級的節點預算調小（{ 6: 3000 }）
    make: function () {
      if (this.worker || this.broken) return this.worker;
      var me = this, src = window.BANQI_WORKER_SRC, w;
      try {
        w = src ? new Worker(URL.createObjectURL(new Blob(src, { type: 'text/javascript' }))) : new Worker(vurl('ai-worker.js'));
      } catch (e) { this.broken = true; this.worker = null; EGW.idle(); return null; } // 以後在主執行緒算、不查表：殘局庫的 Worker 不用再解
      this.worker = w;
      w.onmessage = function (e) { if (me.worker === w) me.onMessage(e.data || {}); };
      w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); if (me.worker === w) me.fail(); };
      EGW.resync(); // 實驗旗標 egtb：對局中途重開的 Worker 是空的，這一盤轉過的表重新要一次（沒有旗標、還沒轉過表時什麼都不做）
      return this.worker;
    },
    // main＝在主執行緒算（Worker 用不了）：節點預算最多到第 6 級的（神將 100 萬會卡畫面好幾秒、開場字卡也會停住），其他照舊
    opts: function (level, seed, mode, main) {
      var o = { level: level, seed: seed, mode: mode };
      if (EXP.egtb && level === SJ_LEVEL) o.features = { egtb: true }; // 實驗旗標 ?exp=egtb：神將查殘局庫（沒有旗標時 o 跟原來一樣）
      if (this.test.nodes[level] !== undefined) o.nodes = this.test.nodes[level];
      else if (main && levelInfo(level).nodes > levelInfo(6).nodes) o.nodes = levelInfo(6).nodes;
      return o;
    },
    think: function (view, level, seed, onProgress, onMove) {
      this.pending = { id: ++this.id, view: view, level: level, seed: seed, onProgress: onProgress, onMove: onMove };
      var w = this.make();
      if (!w) { this.runMain(); return; }
      var o = this.opts(level, seed, view.mode), msg = { type: 'think', id: this.pending.id, view: view, level: o.level, seed: o.seed, mode: o.mode };
      if (o.nodes !== undefined) msg.nodes = o.nodes;
      if (o.features) msg.features = o.features;
      w.postMessage(msg);
    },
    // 殘局庫的表（EGW 轉來的）：交給 Worker 存（transfer，主執行緒不留）。Worker 用不了（在主執行緒算）就丟掉
    table: function (d) {
      var w = this.make();
      if (!w) return;
      w.postMessage({ type: 'table', name: d.name, bytes: d.bytes, maxDesc: d.maxDesc }, [d.bytes.buffer]);
    },
    onMessage: function (d) {
      if (d.type === 'hello') { seenVersion('worker', d.version); return; } // Worker 啟動時回報的版本號（有新版本）；沒有 id
      var p = this.pending;
      if (!p || d.id !== p.id) return; // 取消以後才到的舊回覆
      if (d.type === 'progress') { p.onProgress(d); return; }
      if (d.type === 'move') { this.pending = null; p.onMove(d); return; }
      if (d.type === 'error') { console.error('電腦對手出錯：' + d.message); this.fail(); }
    },
    // Worker 用不了：關掉、以後都在主執行緒算，這一步也在主執行緒重算
    fail: function () {
      if (this.worker) dropWorker(this.worker);
      this.worker = null; this.broken = true;
      EGW.idle(); // 以後在主執行緒算、不查表：殘局庫的 Worker 不用再解，晚到的表也丟掉
      this.runMain();
    },
    runMain: function () {
      var p = this.pending, me = this;
      if (!p) return;
      setTimeout(function () {
        if (me.pending !== p) return;
        me.pending = null;
        var r;
        try { r = AIX.think(p.view, me.opts(p.level, p.seed, p.view.mode, true)); }
        catch (e) { console.error('電腦對手出錯：' + e.message); var ms = E.legalMoves(p.view); r = { move: ms[0], depth: 0, nodes: 0, ms: 0, reason: 'error' }; }
        p.onMove(r);
      }, 0);
    },
    cancel: function () {
      this.pending = null;
      if (this.worker) { dropWorker(this.worker); this.worker = null; }
    }
  };
  function levelInfo(id) {
    for (var i = 0; i < AIX.LEVELS.length; i++) if (AIX.LEVELS[i].id === id) return AIX.LEVELS[i];
    return AIX.LEVELS[0];
  }

  // ------------------------------------------------------------ 實驗旗標（2026-11-27）：網址帶 ?exp=egtb，或 banqi.settings.v1 的 exp 是 'egtb'
  // （兩處都可以用逗號寫好幾個）。現在只有 egtb：神將（第 7 級）思考時多帶 features: { egtb: true }，背景另開 egtb-worker.js 解殘局表。
  // 沒有旗標時這一段什麼都不做：不開 egtb-worker.js、不載 egtb.js、送給 ai-worker.js 的訊息跟原來一樣
  var EXP = (function () {
    var o = {}, m = /[?&]exp=([^&#]*)/.exec(location.search), list = [];
    if (m) { try { list = list.concat(decodeURIComponent(m[1]).split(',')); } catch (e) { /* 壞掉的網址：不理 */ } }
    var st = loadSettings().exp;
    if (typeof st === 'string') list = list.concat(st.split(','));
    list.forEach(function (k) { if (k === 'egtb') o.egtb = true; });
    return o;
  })();
  // 殘局庫的背景 Worker（egtb-worker.js）。只當轉送站：每走完一手（next）把公開局面送去（want），它解好的表轉給 AI 的 Worker（AI.table），
  // 主執行緒不留副本。條件（旗標開著、經典、禁止長捉關、對手是查殘局庫的那一級、AI 在 Worker 裡算）不成立就不建立。
  // game：每盤加一（這一盤不再要表時也加一，見 idle），want 帶著、表照當時的 want 帶回來；換盤後才到的上一盤的表丟掉。出錯就不再用（棋照下，只是不查表）
  var EGW = {
    worker: null, broken: false, game: 0,
    fed: -1, // 最後一次把表轉給 AI 的 Worker 時的 game（見 resync）
    on: function () {
      var s = G.state, f = AI.opts(G.level).features, eg = !!(f && f.egtb) || !!levelInfo(G.level).features.egtb; // 這一級查不查殘局庫
      return !!(EXP.egtb && s && G.bot !== null && s.mode === 'classic' && !s.noChase && eg && !AI.broken && !window.BANQI_WORKER_SRC && !this.broken);
    },
    make: function () {
      if (this.worker || this.broken) return this.worker;
      var me = this, w;
      try { w = new Worker(vurl('egtb-worker.js')); } catch (e) { this.broken = true; this.worker = null; return null; }
      this.worker = w;
      w.onmessage = function (e) { if (me.worker === w) me.onMessage(e.data || {}); }; // 只理目前這一個（同 AI.make）
      w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); if (me.worker === w) me.stop(); };
      return w;
    },
    want: function () {
      if (!this.on()) return;
      var w = this.make();
      if (!w) return;
      var P = AIX.DEFAULT_PARAMS;
      w.postMessage({ type: 'want', view: E.publicView(G.state), cfg: { maxP: P.egMaxP, maxEntries: P.egMaxEntries, look: P.egLook }, game: this.game });
    },
    onMessage: function (d) {
      if (d.type === 'error') { console.error('殘局庫出錯：' + d.name + '：' + d.message); return; }
      if (d.type !== 'table' || d.game !== this.game || !(d.bytes instanceof Uint8Array)) return;
      if (TEST) G.egLog.push({ name: d.name, size: d.bytes.length, maxDesc: d.maxDesc, at: Date.now() });
      // 轉完才記（記的是轉以前的 game）：這一盤第一張表把 AI 的 Worker 開出來時 fed 還不是這一盤的，不重新同步；
      // AI.table 開出新的 Worker、重新同步換了 game 時，這一張也不算新的 game 轉過的
      var g = this.game;
      AI.table(d);
      this.fed = g;
    },
    // AI 的 Worker 在對局中途重開（以後的悔棋、取消思考會走到；AI.make 每開一個新的就叫這裡）：新的 Worker 是空的，egtb-worker 記得這一盤送過哪些、
    // 不重送，主執行緒也沒留副本——所以這一盤已經轉過表（fed＝game）時重新同步：game 加一（還在路上的舊表丟掉）、reset、照目前局面再 want 一次。
    // 開局、接著下（newGame 換過 game、還沒轉過表）、這一盤第一張表把 AI 的 Worker 開出來時 fed 都不是這一盤的，不會重解
    resync: function () {
      if (this.fed !== this.game || !this.on() || G.state.result) return;
      this.idle();
      this.want();
    },
    // 新的一盤（開局、接著下）：上一盤的表作廢，Worker 清快取
    newGame: function () {
      this.game++;
      if (this.worker) this.worker.postMessage({ type: 'reset' });
    },
    // 這一盤不再要表（終局、認輸、回首頁、別的視窗接手、AI 改在主執行緒算）：game 加一（晚到的表對不上、丟掉，不會再把 AI 的 Worker 開出來），
    // Worker 清掉待解清單、不再解。沒有 Worker（沒有旗標、條件不成立）時只是 game 加一
    idle: function () {
      this.game++;
      if (this.worker) this.worker.postMessage({ type: 'reset' });
    },
    stop: function () {
      if (this.worker) dropWorker(this.worker);
      this.worker = null; this.broken = true;
    }
  };

  // ------------------------------------------------------------ 小工具
  function isHuman(p) { return G.bot === null || p !== G.bot; }
  function colorOf(p) { return E.colorOf(p); }
  function isLetter(x) { return typeof x === 'string' && x !== HIDDEN; }
  function rc(sq) { return { c: sq % E.COLS, r: Math.floor(sq / E.COLS) }; }

  function sideName(p) {
    if (G.bot !== null) return p === G.bot ? t('side.bot') : t('side.you');
    var c = G.state.colors[p];
    if (c) return t(c === 'r' ? 'color.rSide' : 'color.bSide');
    return p === G.me ? t('side.bottom') : t('side.top');
  }
  function barName(p) {
    if (G.bot !== null) return p === G.bot ? t('side.bot') : t('side.you');
    return p === G.me ? t('side.bottom') : t('side.top');
  }
  function barKey(p) { return p === G.me ? 'bottom' : 'top'; }
  // 上下兩條上的名字：擠到 level 2（例如英文 320 寬、認輸按了一次）用短的（Bottom／Top）
  function barLabel(p) {
    if (G.barLevel[barKey(p)] >= 2 && G.bot === null) return t(p === G.me ? 'side.bottomShort' : 'side.topShort');
    return barName(p);
  }
  function pieceName(p) { return I18N.pieceName(p, E.NAMES); }

  function findMove(moves, from, to) {
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      if (m.from === from && m.to === to) return m;
    }
    return null;
  }

  // 炮跳吃的炮台：from 和 to 之間唯一的那個子
  function screenOf(b, from, to) {
    var a = rc(from), z = rc(to), dc = Math.sign(z.c - a.c), dr = Math.sign(z.r - a.r);
    var c = a.c + dc, r = a.r + dr;
    while (c !== z.c || r !== z.r) {
      var sq = r * E.COLS + c;
      if (b[sq] !== null) return sq;
      c += dc; r += dr;
    }
    return null;
  }

  // 選中的子能去哪裡：{ sq: 't-move'|'t-cap'|'t-atk' }，炮台另外記
  function targets() {
    var out = { to: {}, screens: {} };
    if (G.sel === null || G.shown || G.over) return out;
    var s = G.state, moves = E.legalMoves(s), isCannon = E.typeOf(s.board[G.sel]) === 'C';
    moves.forEach(function (m) {
      if (m.from !== G.sel) return;
      out.to[m.to] = m.type === 'move' ? 't-move' : m.type === 'capture' ? 't-cap' : 't-atk';
      if (isCannon && m.type !== 'move') {
        var sc = screenOf(s.board, m.from, m.to);
        if (sc !== null) out.screens[sc] = true;
      }
    });
    return out;
  }

  // 危險提醒（作者 2026-10-25）：輪到人（兩人同機＝輪到的那一位）時，標出自己會被對方下一步吃掉的明子（引擎的 threatened：只算看得到的子、連吃只算第一下）。
  // 設定關掉、跟高手（L6）神將（L7）下（同五子棋的 noHintTier）、連吃中、攻擊暗子翻開那一下、分出勝負以後都不標。每個盤面只算一次（G.state 換了才重算）
  var NO_HINT_LEVEL = 6;
  function dangerSquares() {
    var s = G.state;
    if (!s || G.set.danger !== 'on' || (G.bot !== null && G.level >= NO_HINT_LEVEL)) return [];
    if (G.over || s.result || s.chain || G.shown || !isHuman(s.turn)) return [];
    if (G.dangerOf !== s) { G.dangerOf = s; G.danger = E.threatened(s); }
    return G.danger;
  }

  // ------------------------------------------------------------ 棋盤
  var cells = [];
  // 每一格的記號（設計稿 A／B 同一套形狀，顏色看主題）：吃子圈（底下一圈淡色墊著）、攻擊暗子虛線圈、走到空格的點、上一步的四個角。顯示哪個由格子的 class 決定
  var MARKS = '<svg class="mk" viewBox="0 0 54 54" aria-hidden="true" focusable="false"><circle class="u" cx="27" cy="27" r="24.5"/><circle class="cap" cx="27" cy="27" r="24.5"/>' +
    '<circle class="atk" cx="27" cy="27" r="24.5"/><circle class="mv" cx="27" cy="27" r="5.5"/><path class="lst" d="M4 12V4h8M42 4h8v8M50 42v8h-8M12 50H4v-8"/></svg>';

  function buildBoard() {
    var board = $('board');
    for (var sq = 0; sq < E.N; sq++) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'cell';
      b.setAttribute('data-sq', String(sq));
      b.innerHTML = '<span class="pc"><span class="disc"><span class="back"></span><span class="face"><span class="ch"></span></span></span></span>' + MARKS;
      b._disc = b.querySelector('.disc');
      b._ch = b.querySelector('.ch');
      b._x = undefined;
      b.addEventListener('click', onCellClick);
      board.appendChild(b);
      cells.push(b);
    }
    placeCells();
  }

  // 直式：a1 在左下、d8 在右上（4 欄 8 列）。橫放：1 列在左、8 列在右，a 欄在上（順時針轉 90°）
  function placeCells() {
    cells.forEach(function (b, sq) {
      var p = rc(sq);
      if (G.land) {
        b.style.gridColumn = String(p.r + 1); b.style.gridRow = String(p.c + 1);
        b.classList.toggle('edge-r', p.r === E.ROWS - 1); b.classList.toggle('edge-b', p.c === E.COLS - 1);
      } else {
        b.style.gridColumn = String(p.c + 1); b.style.gridRow = String(E.ROWS - p.r);
        b.classList.toggle('edge-r', p.c === E.COLS - 1); b.classList.toggle('edge-b', p.r === 0);
      }
    });
  }

  // 依可用的寬與高算格子大小（作者 2026-10-24：手機上棋盤和面板要在一個畫面裡、不捲動）。
  // 做法：量 main 現在的總高（含安全區內距、上下兩條、狀態列、面板、間距、棋盤內距），扣掉格子本身的高度＝其他東西的高度；
  // 畫面高度減掉它，再除以列數；寬度扣掉左右兩欄（顯示時）再除以欄數。直式最大 80、橫放最大 96。不到 44 時先換緊湊版（html.tight），還不到 44 就照放得下的大小縮。
  // 2026-12-12 起對局頁整頁不捲（lockPage）：原本最小 42（橫放 568×320 會多出 18px 要捲），改成跟攤開以後一樣最小 28。
  // 568×320、780×300、直式 360×400 量過整頁在一個畫面裡；更矮的（568×270）格子到 28 還是放不下，下面那條的認輸鈕超出畫面下緣 9px（鎖著捲不到）
  // 攤開以後（終局、不會再點棋盤）：狀態列收起來，格子可以小到 28。矮的畫面（例如 568×270、780×300、直式 360×440 以下）格子到 28 時結果條還是會壓到棋盤下面幾列：
  // 攤開時整頁鎖拿掉（reveal 的 lockPage(false)、showPage 看 G.revealed），reveal 再把頁面往上捲，讓整個棋盤露在結果條上面；開新局、接著下再鎖回
  var MIN_CELL = 44, LAST_CELL = 28, LAST_CELL_REVEALED = 28;
  function fitCell(cols, rows, land) {
    var game = $('game'), main = document.querySelector('main'), cs = getComputedStyle(main);
    var cur = parseFloat(game.style.getPropertyValue('--cell')) || 64;
    var bpad = parseFloat(getComputedStyle(document.querySelector('.board-wrap')).paddingLeft) || 0;
    var hgap = parseFloat(getComputedStyle(document.querySelector('.board-row')).columnGap) || 0;
    G.bpad = bpad; G.hgap = hgap;
    var availW = main.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0) - bpad * 2;
    if (G.intel) availW -= 2 * G.colw + 2 * hgap;
    var fixed = main.getBoundingClientRect().height - rows * cur;
    var availH = window.innerHeight - fixed;
    return Math.floor(Math.min(availW / cols, availH / rows, land ? 96 : 80));
  }

  // 量字寬不排版（canvas）：欄頭放不放得下用這個算，每走一步重畫兩欄時不用再量版面
  var mctx = null, BODY_FONT = null;
  function textW(str, font) {
    if (!mctx) mctx = document.createElement('canvas').getContext('2d');
    mctx.font = font;
    return mctx.measureText(str).width;
  }
  function colName(p, short) {
    var k = G.bot !== null ? (p === G.bot ? 'intel.opp' : 'intel.me') : (p === G.me ? 'intel.bottom' : 'intel.top');
    return t(short ? k + 'Short' : k);
  }
  // 兩欄欄頭的版式（兩欄用同一套，欄頭一樣高，兩欄的列才對得齊）：
  //   narrow＝「被吃｜沒翻」並排放不下 → 上下疊；narrowWho＝顏色標記＋名字放不下 → 標記在上、名字在下；
  //   short[id]＝名字自己一行還放不下 → 用短的（英文 Opponent → Opp.）；nmScale[id]＝短的也放不下 → 字縮小（最後手段）
  function colHeadFlags() {
    if (!BODY_FONT) BODY_FONT = getComputedStyle(document.body).fontFamily;
    var headW = G.colw - 6, cg = { narrow: false, narrowWho: false, short: {}, nmScale: {}, split: false, md: 24, stk: 4 };
    var seg = '700 10.5px ' + BODY_FONT, nmf = '700 11.5px ' + BODY_FONT;
    cg.narrow = textW(t('intel.legendCap'), seg) + textW(t('intel.legendHid'), seg) + 12 > headW;
    [['colOpp', 1 - G.me], ['colMe', G.me]].forEach(function (pr) {
      var w = textW(colName(pr[1], false), nmf);
      if (16 + 3 + w > headW) cg.narrowWho = true;
      if (w > headW) {
        cg.short[pr[0]] = true;
        var ws = textW(colName(pr[1], true), nmf);
        if (ws > headW) cg.nmScale[pr[0]] = Math.max(0.6, headW / ws);
      }
    });
    return cg;
  }
  // 小棋子直徑與一疊的位移：w＝放得下的寬、rowH＝一列的高。5 個疊起來（直徑＋4×位移）一定放得進那一列
  function fitStack(w, rowH) {
    var md = Math.min(24, Math.floor(w * 0.48), Math.floor(w - 18));
    md = Math.max(12, Math.min(md, Math.floor(rowH - 10)));
    var stk = Math.max(1, Math.min(4, Math.floor((rowH - 2 - md) / 4)));
    return { md: md, stk: stk };
  }

  // 作者要求的效能寫法：先寫完所有的 CSS 變數與 class，再一次讀，再寫——每次最多三次強制排版（緊湊版四次），每走一步重畫不排版。
  // 實測（2026-10-24，Chrome 無頭、新開一盤、200 次平均）：改之前 375×812 7.7 ms／次、強制排版 5 次，844×390 7.2 ms、3 次；
  // 改之後 375×812 6.7–7.7 ms、4 次（英文要多量一次上下兩條；中文連吃中 3 次），844×390 10.0–10.5 ms、3 次（兩欄排成兩小欄、上下兩條多畫一次，比較慢）。
  // 每走一步的整個重畫：0.2–0.4 ms、0 次強制排版（b01 的 P 段）。視窗大小改了用 requestAnimationFrame 合併成一次。
  function layoutBoard() {
    if (G.page !== 'game') return;
    var game = $('game'), root = document.documentElement, main = document.querySelector('main');
    var revealed = document.body.classList.contains('end-revealed');
    // 讀（一）：畫面寬高、攤開後結果條的高
    var W = root.clientWidth, H = window.innerHeight;
    var card = revealed ? document.querySelector('.end-overlay.revealed .end-card') : null;
    // 結果條底下還有安全區（iPhone 的 34）：留的高度＝畫面底到結果條頂端
    var cardH = card ? Math.ceil(H - card.getBoundingClientRect().top) : 0;
    var land = W > H || W >= 700;
    var cols = land ? E.ROWS : E.COLS, rows = land ? E.COLS : E.ROWS;
    // 寫
    if (land !== G.land) { G.land = land; placeCells(); }
    $('board').classList.toggle('land', land);
    game.style.setProperty('--cols', String(cols));
    game.style.setProperty('--rows', String(rows));
    // 左右兩欄的寬（被吃要放得下一疊小棋子＋×N）：320 寬 46、375 寬 54、400–429 寬 58（設計稿 375 寬是 58），430 以上慢慢加寬到 76
    G.colw = W < 360 ? 46 : W < 400 ? 54 : W < 430 ? 58 : Math.min(76, 60 + Math.floor((W - 430) / 20));
    game.style.setProperty('--colw', G.colw + 'px');
    // 攤開以後：結果條固定在底下，main 的下內距留出它的高度
    main.style.paddingBottom = card ? (cardH + 8) + 'px' : '';
    root.classList.remove('tight');
    game.style.marginTop = '0px';
    // 先把格子縮到一定放得下的大小再量：上一次的格子（或預設 64）太寬時，手機瀏覽器會把整頁縮小，innerHeight 跟著變大，算出來的格子就太大
    game.style.setProperty('--cell', '36px');
    // 讀（二）（緊湊版再讀一次）
    var cell = fitCell(cols, rows, land);
    if (cell < MIN_CELL) { root.classList.add('tight'); cell = fitCell(cols, rows, land); }
    var floor = revealed ? LAST_CELL_REVEALED : LAST_CELL;
    if (cell < floor) cell = floor;
    G.cell = cell;
    // 寫：格子、上下兩條的寬（跟棋盤那一列一樣寬）、兩欄欄頭（字寬算的）、上下兩條先照最擠的情形畫（兩條都有「輪到」）
    game.style.setProperty('--cell', cell + 'px');
    game.style.setProperty('--roww', (cols * cell + 2 * G.bpad + (G.intel ? 2 * G.colw + 2 * G.hgap : 0)) + 'px');
    G.cg = G.intel && G.state ? colHeadFlags() : null;
    if (G.state) {
      G.barLevel = { top: 0, bottom: 0 }; G.measureTag = true;
      renderSide($('sideTop'), 1 - G.me); renderSide($('sideBottom'), G.me);
      // 欄頭的名字換長換短時才重畫兩欄（重畫很花時間）
      var lk = labelKeyOf(G.cg);
      if (G.cg && lk !== G.labelKey) { renderIntelCol($('colOpp'), 1 - G.me); renderIntelCol($('colMe'), G.me); }
      G.labelKey = lk;
      fitIntel();
    }
    // 讀（三）：名字有沒有被切掉、欄頭的高、整頁的高
    var cut = G.state ? barsCut() : null;
    var head = G.cg ? document.querySelector('#colMe .intel-head') : null;
    var headH = head ? head.getBoundingClientRect().height : 0;
    var mainH = main.getBoundingClientRect().height, H2 = window.innerHeight;
    // 寫：上下兩條的最後版式（太擠時「輪到」放到名字下面一行；不改高度）、兩欄的小棋子、多的高度上下平分
    if (G.state) {
      G.measureTag = false;
      settleBars(cut);
    }
    if (G.cg) {
      var inner = cell * rows + 2 * G.bpad - 2, w = G.colw - 4;
      var a = fitStack(w, (inner - headH) / 7), b2;
      // 列太矮（橫放的手機）：七種子排成兩小欄（4＋3），每一列高一點，疊得下 5 個
      if (a.md < 20) { b2 = fitStack(w / 2 - 1, (inner - headH) / 4); if (b2.md > a.md) { a = b2; G.cg.split = true; } }
      G.cg.md = a.md; G.cg.stk = a.stk;
      fitIntel();
    }
    var spare = H2 - mainH;
    if (spare > 1) game.style.marginTop = Math.floor(spare / 2) + 'px';
    fitWarns(); // 狀態列的寬、高（緊湊版）可能變了：兩個小標放不放得下再看一次
    if (G.card) placeCard(); // 神將的開場字卡開著：照新的棋盤那一列重量
  }
  // 上下兩條有沒有東西被切掉（讀版面）：名字、紅方／黑方那一行、認輸鈕的字、整條放不下。回傳 { top, bottom }
  function barsCut() {
    function one(el) {
      if (el.scrollWidth > el.clientWidth + 0.5) return true;
      return Array.prototype.some.call(el.querySelectorAll('.who b, .who small, button.resign, .took'), function (e) { return e.offsetParent !== null && e.scrollWidth > e.clientWidth + 0.5; });
    }
    return { top: one($('sideTop')), bottom: one($('sideBottom')) };
  }
  // 照最擠的情形（兩條都有「輪到」）量過一次以後定版式：被切掉的那條一級一級加（每加一級多量一次，只有很窄時才會走到）
  var MAX_BAR_LEVEL = 4;
  function settleBars(cut) {
    var lv = { top: 0, bottom: 0 };
    while (cut.top || cut.bottom) {
      var more = false;
      ['top', 'bottom'].forEach(function (k) { if (cut[k] && lv[k] < MAX_BAR_LEVEL) { lv[k]++; more = true; } });
      if (!more) break;
      G.barLevel = lv; G.measureTag = true;
      renderSide($('sideTop'), 1 - G.me); renderSide($('sideBottom'), G.me);
      cut = barsCut();
    }
    G.barLevel = lv; G.measureTag = false;
    renderSide($('sideTop'), 1 - G.me); renderSide($('sideBottom'), G.me);
  }
  function labelKeyOf(cg) { return cg ? JSON.stringify([cg.short, cg.nmScale, I18N.getLang(), G.bot, G.me]) : null; }
  // 上下兩條重量一次（原本給認輸鈕換字用；2026-12-12 認輸改成確認框以後只剩測試小門 __banqiApp.remeasureBars 在叫）
  function remeasureBars() {
    if (!G.state || G.page !== 'game') return;
    G.barLevel = { top: 0, bottom: 0 }; G.measureTag = true;
    renderSide($('sideTop'), 1 - G.me); renderSide($('sideBottom'), G.me);
    settleBars(barsCut());
  }
  // 視窗大小改了：同一個畫格裡只排一次
  var layoutQueued = false;
  function scheduleLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(function () { layoutQueued = false; layoutBoard(); });
  }

  function renderBoard() {
    var s = G.state, b = G.shown || s.board, tg = targets();
    var marks = {}, danger = {};
    dangerSquares().forEach(function (sq) { danger[sq] = true; });
    (G.path.length ? G.path : G.last).forEach(function (sq) { marks[sq] = true; });
    var markCls = G.path.length ? 'path' : 'last';
    for (var sq = 0; sq < E.N; sq++) {
      var el = cells[sq], x = b[sq], peek = false;
      var disp = x;
      if (x === HIDDEN && G.revealed && G.layout) { disp = G.layout.charAt(sq); peek = true; }
      var cls = ['cell'];
      if (el.classList.contains('edge-r')) cls.push('edge-r');
      if (el.classList.contains('edge-b')) cls.push('edge-b');
      if (el.classList.contains('shake')) cls.push('shake');
      if (disp === null) cls.push('empty');
      else if (isLetter(disp)) cls.push(colorOf(disp));
      if (peek) cls.push('peek');
      if (G.sel === sq && !G.shown) cls.push('sel');
      if (tg.to[sq]) cls.push(tg.to[sq]);
      if (tg.screens[sq]) cls.push('screen');
      if (marks[sq]) cls.push(markCls);
      if (danger[sq]) cls.push('danger');
      el.className = cls.join(' ');
      var up = isLetter(disp);
      el._ch.textContent = up ? E.NAMES[disp] : '';
      var prev = el._x;
      if (prev === HIDDEN && up) {
        el._disc.classList.add('up'); // 翻子：照 CSS 的 transition 轉過來（約 250 ms）
      } else if (el._disc.classList.contains('up') !== up) {
        el._disc.style.transition = 'none';
        el._disc.classList.toggle('up', up);
        void el._disc.offsetWidth;
        el._disc.style.transition = '';
      }
      el._x = disp;
      // 讀屏
      var name = E.squareName(sq), label;
      if (disp === null) label = t('cell.empty', { sq: name });
      else if (peek) label = t('cell.peek', { sq: name, piece: pieceName(disp) });
      else if (disp === HIDDEN) label = t('cell.hidden', { sq: name });
      else label = t('cell.piece', { sq: name, piece: pieceName(disp) });
      if (G.sel === sq && !G.shown) label += t('cell.sel');
      if (tg.to[sq] === 't-move') label += t('cell.move');
      else if (tg.to[sq] === 't-cap') label += t('cell.capture');
      else if (tg.to[sq] === 't-atk') label += t('cell.attack');
      if (tg.screens[sq]) label += t('cell.screen');
      if (marks[sq]) label += t('cell.last');
      el.setAttribute('aria-label', label);
    }
  }

  // ------------------------------------------------------------ 上下兩條、狀態、還沒翻的子
  // 小棋子（兩欄用）：col 是 null 時（顏色還沒定）用灰字
  function miniPiece(p, col) {
    var sp = document.createElement('span');
    sp.className = 'mini ' + (col ? colorOf(p) : 'u');
    sp.textContent = E.NAMES[p];
    sp.setAttribute('aria-hidden', 'true');
    return sp;
  }

  // 上下兩條（設計稿）：顏色標記、名字（下面一行寫紅方／黑方）、輪到的那條加「輪到」小標與框（兩人同機時跟著輪到的人上下換）、吃了幾個子、右端的按鈕
  function renderSide(el, p) {
    var s = G.state, col = s.colors[p], on = !G.over && !s.result && s.turn === p; // 分出勝負到結果卡出來之前：哪一條都不框
    var tagOn = on || G.measureTag; // layoutBoard 量寬度時兩條都放小標（最擠的情形）
    var btns = p === G.me ? SIDE_BTNS.bottom : SIDE_BTNS.top, lv = G.barLevel[barKey(p)];
    el.className = 'side' + (p !== G.me ? ' opp' : '') + (on ? ' active' : '');
    el.setAttribute('data-lv', String(lv));
    if (btns.parentNode !== el) el.appendChild(btns);
    while (el.firstChild !== btns) el.removeChild(el.firstChild);
    function add(node) { el.insertBefore(node, btns); return node; }
    var badge = document.createElement('span');
    badge.className = 'badge ' + (col || 'u');
    badge.textContent = col ? (col === 'r' ? E.NAMES.K : E.NAMES.k) : '?';
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', col ? t('color.' + col) : t('color.unknown'));
    add(badge);
    var who = document.createElement('span');
    who.className = 'who';
    var nm = document.createElement('b');
    nm.textContent = barLabel(p);
    var sub = document.createElement('small');
    sub.textContent = col ? t(col === 'r' ? 'color.rSide' : 'color.bSide') : t('color.unknown');
    // 電腦那條：顏色・等級；神將（第 7 級）的等級換成黑漆金字小框
    if (p === G.bot && G.level === SJ_LEVEL) sub.appendChild(sjCapBox());
    else if (p === G.bot) sub.textContent += t('side.levelSep') + t(levelInfo(G.level).name);
    who.appendChild(nm); who.appendChild(sub);
    add(who);
    if (tagOn) {
      var tag = document.createElement('i');
      tag.className = 'turn';
      // 電腦在想：小標改成「思考中…」（量寬度時也照這個比較長的字量）
      tag.textContent = p === G.bot && (G.thinking || G.measureTag) ? t('side.thinking') : t('side.turn');
      // 窄的時候（那條放不下名字＋小標＋吃了幾個＋按鈕）小標放到名字下面那一行（紅方／黑方的後面），名字才不會被切掉
      if (lv >= 1) { sub.appendChild(document.createTextNode(' ')); sub.appendChild(tag); } else add(tag);
    }
    // 吃了幾個子（只有個數；被吃的是哪些子在左右兩欄的「被吃」）
    var n = col ? s.captured.filter(function (x) { return colorOf(x) !== col; }).length : 0;
    var took = document.createElement('span');
    took.className = 'took';
    var parts = t('side.took', { n: '\u0001' }).split('\u0001');
    var num = document.createElement('b');
    num.textContent = String(n);
    took.appendChild(document.createTextNode(parts[0]));
    took.appendChild(num);
    took.appendChild(document.createTextNode(parts[1] || ''));
    took.setAttribute('aria-label', t('side.tookLabel', { name: barName(p), n: n }));
    if (lv < 4) add(took);
    // 電腦在想：那條底下一條細細的進度（已經算的節點數／這一級的節點預算）
    el.classList.toggle('thinking', !!(G.thinking && p === G.bot));
    if (G.thinking && p === G.bot) {
      var bar = document.createElement('span');
      bar.className = 'think-bar';
      bar.setAttribute('aria-hidden', 'true');
      var lvInfo = levelInfo(G.level), frac = lvInfo.nodes ? Math.min(1, G.thinking.nodes / lvInfo.nodes) : 1;
      bar.style.setProperty('--p', frac.toFixed(3));
      add(bar);
    }
  }

  function statusText() {
    var s = G.state;
    if (G.over || s.result) return t('status.over'); // 分出勝負到結果卡出來之前（G.busy）：不寫輪到誰
    if (!isHuman(s.turn)) return t('status.bot');
    if (s.chain) return t('status.chain');
    if (s.colors[0] === null) {
      if (G.bot !== null) return t('status.firstFlipYou');
      return t('status.firstFlipPvp', { name: barName(s.turn) });
    }
    if (G.bot !== null) return t('status.you', { color: t('color.' + s.colors[s.turn]) });
    return t('status.pvp', { side: sideName(s.turn) });
  }

  function renderStatus() {
    var s = G.state;
    var txt = statusText();
    if (G.bot !== null && s.colors[0] === null && s.turn === G.bot) txt = t('status.firstFlipBot');
    // 危險提醒：讀屏在輪到誰的那一句後面多念「有 n 個子有危險」（只給讀屏，畫面上的字不變）
    var dn = dangerSquares().length, dtx = dn ? t(dn === 1 ? 'status.danger1' : 'status.danger', { n: dn }) : '';
    if ($('status').textContent !== txt + (dtx ? ' ' + dtx : '')) {
      $('status').textContent = txt;
      if (dtx) { var sr = document.createElement('span'); sr.className = 'sr-only'; sr.textContent = ' ' + dtx; $('status').appendChild(sr); }
    }
    $('stopBtn').hidden = !(!G.over && !G.busy && s.chain && isHuman(s.turn));
    var said = renderRepWarn();
    renderDrawWarn(said);
    fitWarns();
  }

  // 同一盤面已出現兩次＝再一次就和（規則 8）：狀態列旁邊一個小標，不管輪到誰（人、電腦、兩人同機）。
  // 次數問引擎（連吃到一半回 0；翻子、吃子後紀錄清空）。分出勝負以後不顯示。讀屏：剛出現的那一次用 #srLive 念整句
  function renderRepWarn() {
    var s = G.state, el = $('repWarn');
    var on = !!s && !G.over && !s.result && E.repetitionCount(s) === E.REPETITION_LIMIT - 1, said = false;
    if (on) {
      var short = t('status.repWarnShort'), full = t('status.repWarn');
      if (el.textContent !== short) el.textContent = short;
      if (el.title !== full) el.title = full;
      if (!G.repWarn) { $('srLive').textContent = full; said = true; }
    } else if (G.repWarn && $('srLive').textContent === t('status.repWarn')) {
      $('srLive').textContent = ''; // 下一次出現時字有變，讀屏才會再念
    }
    el.hidden = !on;
    G.repWarn = on;
    return said; // 這一次有念：倒數同一次也要念時接在後面，不蓋掉
  }

  // 不吃不翻倒數（規則 7）：離和棋剩 n 步（1 ≤ n ≤ 10）時，狀態列旁邊一個小標「再 n 步沒吃沒翻就平手」，每走一步跟著少一。
  // 「步」＝一個人走一次（翻、走、吃，連吃整串算一步），兩人合計——跟設定的平手步數（規則 7.1 的 N、引擎的 quietPlies）同一個單位。
  // n 問引擎 pliesUntilDraw（＝ drawPlies − quietPlies；連吃到一半回 drawPlies，因為這一步一定歸零）：翻子、吃子歸零以後就不見；
  // 到 0 的那一步已經和了（s.result），跟分出勝負以後一樣不顯示。不管輪到誰（人、電腦、兩人同機）。
  // 讀屏（#srLive 念整句）：剛出現時念一次、剩 3 步時再念一次，其他每一步只換小標的字、不念（每步都念太吵）。
  // repSaid：重複的提醒這一次剛念——同一次兩句接起來念，不互相蓋掉
  var DRAW_WARN_FROM = 10, DRAW_WARN_AGAIN = 3;
  function renderDrawWarn(repSaid) {
    var s = G.state, el = $('drawWarn'), live = $('srLive');
    var n = s ? E.pliesUntilDraw(s) : 0;
    var on = !!s && !G.over && !s.result && n >= 1 && n <= DRAW_WARN_FROM;
    if (on) {
      var short = t('status.drawWarnShort', { n: n }), full = t('status.drawWarn', { n: n });
      if (el.textContent !== short) el.textContent = short;
      if (el.title !== full) el.title = full;
      if (!G.drawWarn || (n === DRAW_WARN_AGAIN && G.drawWarn !== DRAW_WARN_AGAIN)) {
        G.drawSaid = repSaid ? live.textContent + ' ' + full : full;
        live.textContent = G.drawSaid;
      }
    } else if (G.drawWarn && G.drawSaid && live.textContent === G.drawSaid) {
      live.textContent = ''; // 下一次出現時字有變，讀屏才會再念
    }
    el.hidden = !on;
    G.drawWarn = on ? n : 0;
  }

  // 兩個小標都該出現時（同一盤面第二次＋倒數）：狀態列固定高（--status-h），放得下（狀態列不溢出、狀態字最多兩行沒被切）就兩個都放；
  // 放不下只留比較急的那一個：重複的小標一出現就是「下一步就可能和」，倒數剩 n ≤ 2 才算急。
  //   n ≤ 2 → 留倒數（兩個都急時也留倒數：重複要有人走回那個盤面才和，換一步就躲開；倒數是隨便走一步不吃不翻就和，比較容易不小心走到）
  //   n ≥ 3 → 留重複（只有它急）
  // 讀屏照樣兩句都念（念不念看規則有沒有成立，不看放不放得下）。只在兩個都該出現時量版面（一次強制排版），平常每走一步重畫不量。
  // renderStatus 每次都重新判斷；視窗大小改了 layoutBoard 最後再判斷一次
  function fitWarns() {
    if (!(G.repWarn && G.drawWarn) || G.page !== 'game') return;
    var rep = $('repWarn'), dw = $('drawWarn'), row = $('statusRow'), st = $('status');
    rep.hidden = false; dw.hidden = false;
    var fit = row.scrollWidth <= row.clientWidth + 0.5 && row.scrollHeight <= row.clientHeight + 0.5 &&
      st.scrollWidth <= st.clientWidth + 0.5 && st.scrollHeight <= st.clientHeight + 0.5;
    if (fit) return;
    if (G.drawWarn <= 2) rep.hidden = true; else dw.hidden = true;
  }

  // 還沒翻的子：從公開狀態算（每種子的總數 − 盤上的明子 − 被吃的子），跟引擎的 pool 一樣
  function hiddenCounts(view) {
    var n = {};
    E.PIECE_CODES.forEach(function (p) { n[p] = E.COUNT[E.typeOf(p)]; });
    view.board.forEach(function (x) { if (isLetter(x)) n[x]--; });
    view.captured.forEach(function (x) { n[x]--; });
    return n;
  }

  // 棋盤左右兩欄（作者 2026-10-24）：左＝對方、右＝我（兩人同機：左上方、右下方）。一次只顯示一種（G.colMode）：
  //   被吃＝這一色被吃掉的子，同一種疊成一小疊（每個往上錯開 --stk）、兩個以上旁邊寫 ×N，照大小排（帥仕相俥傌炮兵）；沒有的那列是一個虛線空位
  //   沒翻＝這一色還蓋著的子：棋子＋數字，0 的那列變淡
  // 數字都從公開狀態來（pool 與 captured）。顏色還沒定時兩欄都是整副、標「?」。點欄頭兩欄一起換。隱藏時兩欄的內容整個拿掉（不只是看不見）
  function renderIntelCol(el, p) {
    el.textContent = '';
    if (!G.intel) { el.removeAttribute('aria-label'); el.removeAttribute('data-mode'); return; }
    var view = E.publicView(G.state), col = view.colors[p], mode = G.colMode;
    var name = colName(p, false), cg = G.cg || { short: {}, nmScale: {} };
    var modeName = t(mode === 'cap' ? 'col.cap' : 'col.hid'), other = t(mode === 'cap' ? 'col.hid' : 'col.cap');
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', t('intel.colLabel', { name: name, color: col ? t('color.' + col) : t('color.unknown'), mode: modeName }));
    el.setAttribute('data-color', col || 'u');
    el.setAttribute('data-mode', mode);
    var head = document.createElement('button');
    head.type = 'button';
    head.className = 'intel-head';
    head.setAttribute('aria-label', t('intel.headLabel', { name: name, mode: modeName, other: other }));
    var who = document.createElement('span');
    who.className = 'who';
    who.setAttribute('aria-hidden', 'true');
    var badge = document.createElement('span');
    badge.className = 'badge ' + (col || 'u');
    badge.textContent = col ? (col === 'r' ? E.NAMES.K : E.NAMES.k) : '?';
    who.appendChild(badge);
    var nmc = document.createElement('span');
    nmc.className = 'nm';
    nmc.textContent = cg.short[el.id] ? colName(p, true) : name;
    if (cg.nmScale[el.id]) nmc.style.fontSize = (11.5 * cg.nmScale[el.id]).toFixed(2) + 'px';
    who.appendChild(nmc);
    var seg = document.createElement('span');
    seg.className = 'seg2';
    seg.setAttribute('aria-hidden', 'true');
    var sc = document.createElement('span'); sc.className = 's-cap'; sc.textContent = t('intel.legendCap');
    var sh = document.createElement('span'); sh.className = 's-hid'; sh.textContent = t('intel.legendHid');
    seg.appendChild(sc); seg.appendChild(sh);
    head.appendChild(who); head.appendChild(seg);
    head.addEventListener('click', toggleColMode);
    el.appendChild(head);
    E.TYPES.forEach(function (T) {
      // 顏色還沒定：整副的數量（每一色都一樣），字用紅方的字、灰色
      var pc = col ? (col === 'r' ? T : T.toLowerCase()) : T;
      var pname = col ? pieceName(pc) : E.NAMES[T];
      var row = document.createElement('div');
      row.setAttribute('data-t', T);
      var n, i, mp;
      if (mode === 'hid') {
        n = col ? view.pool[pc] : E.COUNT[T];
        row.setAttribute('aria-label', t('intel.rowHid', { piece: pname, n: n }));
        mp = miniPiece(pc, col);
        var nh = document.createElement('span'); nh.className = 'n-hid'; nh.textContent = String(n); nh.setAttribute('aria-hidden', 'true');
        row.appendChild(mp); row.appendChild(nh);
      } else {
        n = col ? view.captured.filter(function (x) { return x === pc; }).length : 0;
        row.setAttribute('aria-label', t('intel.rowCap', { piece: pname, n: n }));
        if (n) {
          var st = document.createElement('span');
          st.className = 'n-cap';
          st.setAttribute('aria-hidden', 'true');
          st.style.setProperty('--n', String(n));
          for (i = 0; i < n; i++) { mp = miniPiece(pc, col); mp.style.setProperty('--k', String(i)); st.appendChild(mp); }
          row.appendChild(st);
          if (n >= 2) { var xn = document.createElement('span'); xn.className = 'xn'; xn.textContent = '×' + n; xn.setAttribute('aria-hidden', 'true'); row.appendChild(xn); }
        } else {
          var slot = document.createElement('span'); slot.className = 'slot'; slot.setAttribute('aria-hidden', 'true');
          row.appendChild(slot);
        }
      }
      row.setAttribute('data-n', String(n));
      row.className = 'intel-row' + (n ? '' : ' zero');
      el.appendChild(row);
    });
  }

  // 點欄頭：兩欄一起換「被吃」⇄「沒翻」（只記在 G.colMode，重新開網頁又從設定的「欄位預設」開始）
  function toggleColMode(e) {
    var id = e.currentTarget.parentNode.id, hadFocus = document.activeElement === e.currentTarget;
    G.colMode = G.colMode === 'cap' ? 'hid' : 'cap';
    renderIntel();
    var h = $(id).querySelector('.intel-head');
    if (hadFocus && h) h.focus({ preventScroll: true });
  }

  // 兩欄的細部尺寸：照 layoutBoard 算好的 G.cg 放 class 與 CSS 變數（只寫不讀：每走一步重畫時不會強制排版）
  function fitIntel() {
    if (!G.intel || G.page !== 'game' || !G.state || !G.cg) return;
    var cg = G.cg, game = $('game');
    [$('colOpp'), $('colMe')].forEach(function (el) {
      el.classList.toggle('narrow', cg.narrow);
      el.classList.toggle('narrow-who', cg.narrowWho);
      el.classList.toggle('split', cg.split);
    });
    game.style.setProperty('--md', cg.md + 'px');
    game.style.setProperty('--stk', cg.stk + 'px');
  }

  function renderIntel() {
    var btn = $('intelBtn');
    btn.setAttribute('aria-pressed', G.intel ? 'false' : 'true');
    btn.setAttribute('aria-label', t(G.intel ? 'intel.hide' : 'intel.show'));
    btn.title = t(G.intel ? 'intel.hide' : 'intel.show');
    document.querySelector('.board-row').classList.toggle('no-intel', !G.intel);
    $('colOpp').hidden = !G.intel;
    $('colMe').hidden = !G.intel;
    if (!G.state) return;
    renderIntelCol($('colOpp'), 1 - G.me);
    renderIntelCol($('colMe'), G.me);
    G.labelKey = G.intel ? labelKeyOf(G.cg) : null;
    fitIntel();
  }

  // 情報顯示或隱藏也記在 banqi.settings.v1（intel：shown／hidden）
  function setIntel(on) {
    G.intel = !!on;
    saveSettings({ intel: G.intel ? 'shown' : 'hidden' });
    renderIntel();
    layoutBoard();
  }

  function render() {
    if (!G.state) return;
    renderSide($('sideTop'), 1 - G.me);
    renderSide($('sideBottom'), G.me);
    renderStatus();
    renderBoard();
    renderIntel();
  }

  // ------------------------------------------------------------ 點棋盤
  function shake(sq) {
    var el = cells[sq];
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
    setTimeout(function () { el.classList.remove('shake'); }, 320);
  }

  function onCellClick(e) {
    onCell(Number(e.currentTarget.getAttribute('data-sq')));
  }

  function onCell(sq) {
    if (G.page !== 'game' || !G.state || G.over) return;
    if (G.card) return; // 神將的開場字卡開著：不收（字卡蓋在棋盤上，點到的是字卡＝跳過；這裡擋鍵盤與測試小門）
    if (G.cardEndAt && Date.now() - G.cardEndAt < CARD_GUARD_MS) return; // 字卡剛自己收起、手指還按著：放開的那一下不算
    var s = G.state;
    if (G.busy) {
      // 攻擊暗子翻開的那一下：狀態列與底下那條已經是走完的樣子（可能已經輪到人），這時點的不能丟掉，記著、那一下過了照順序點。
      // 只收畫面上和走完以後一樣的格子（攻擊成功時起點、終點會變：搖一下）。電腦在想、分出勝負等結果卡：照舊不收
      if (G.shown && !s.result && isHuman(s.turn)) {
        if (G.shown[sq] === s.board[sq]) G.queue.push(sq); else shake(sq);
      }
      return;
    }
    if (!isHuman(s.turn)) return;
    var x = s.board[sq], col = s.colors[s.turn], moves = E.legalMoves(s), m;
    if (s.chain) {
      // 連吃中：點自己這一子＝停；點目標＝接著吃；其他都不行
      if (sq === s.chain.sq) { play({ type: 'stop' }); return; }
      m = findMove(moves, s.chain.sq, sq);
      if (m) play(m); else shake(sq);
      return;
    }
    if (G.sel !== null) {
      m = findMove(moves, G.sel, sq);
      if (m) { play(m); return; }
      // 禁止長捉（規格 8.5）：被禁的那一步＝搖一下、提示，不走，選中的子留著
      if (findMove(E.forbiddenSteps(s), G.sel, sq)) { shake(sq); toast(t('toast.noChase')); return; }
      if (sq !== G.sel && isLetter(x) && colorOf(x) === col && moves.some(function (mm) { return mm.from === sq; })) { G.sel = sq; render(); return; }
      G.sel = null; render(); // 點別的地方：取消選取（蓋著的子也不會翻，要再點一次）
      return;
    }
    if (x === HIDDEN) { play({ type: 'flip', sq: sq }); return; }
    if (isLetter(x) && col && colorOf(x) === col && moves.some(function (mm) { return mm.from === sq; })) { G.sel = sq; render(); return; }
    shake(sq);
  }

  // 人走一步（翻、走、吃、攻擊、停）
  function play(m) {
    step(m, true);
  }

  // 走一步（人或電腦）。攻擊暗子時先把翻出來的子顯示在原地一下，再吃或停
  function step(m, human) {
    var before = G.state, mover = before.turn;
    var r = E.applyMove(before, m);
    if (!before.chain) G.path = [];
    if (m.type === 'flip') G.path.push(m.sq);
    else if (m.type !== 'stop') { if (!G.path.length) G.path.push(m.from); G.path.push(m.to); }
    var n = G.path.length - 1; // 音效：這一手的第幾吃（連吃一吃比一吃高）
    G.state = r.state;
    var mid = !!(r.state.chain && r.state.turn === mover);
    if (!mid) { G.last = G.path; G.path = []; }
    G.sel = mid && human ? r.state.chain.sq : null;
    var atk = null;
    r.events.forEach(function (ev) { if (ev.type === 'attack') atk = ev; });
    if (atk) {
      var b = before.board.slice();
      b[atk.to] = atk.revealed;
      G.shown = b;
      G.busy = true;
      render();
      if (!atk.success) toast(t(human ? 'toast.failed' : 'toast.failedBot', { piece: pieceName(atk.revealed) }));
      if (!atk.success) SND.play('attackFail'); // 翻開、沒吃到：這一下就看得出來
      G.queue = [];
      later(MS.attack, function () {
        G.shown = null; G.busy = false; render(); next();
        if (atk.success) SND.play('capture', { step: n }); // 攻擊成功：吃下去那一下
        // 這一下裡點的格子：照順序點；點到又不收了（又一次攻擊、輪到電腦、分出勝負）剩下的就不要了
        var q = G.queue;
        G.queue = [];
        while (q.length && !G.busy && !G.over) onCell(q.shift());
      });
      return;
    }
    render();
    SND.play(m.type, { step: n }); // 翻、走、吃（stop 不出聲）
    next();
  }

  // 走完一步之後：分出勝負、輪到電腦、或等人點
  function next() {
    var s = G.state;
    if (!s.result) saveResume(); // 每走一步就存（接著下）
    if (!s.result) EGW.want(); // 實驗旗標 egtb：局面送去背景解殘局表（條件不成立時什麼都不做）
    if (s.result) { G.busy = true; render(); later(MS.end, function () { endGame(s.result); }); return; }
    if (G.bot !== null && s.turn === G.bot) {
      G.busy = true; // 電腦在想：點棋盤沒有反應（也不搖）
      renderStatus();
      botStep();
      return;
    }
    G.busy = false;
    render();
  }

  // 電腦走一步：送 publicView 去算；最少等 max(300 ms, 600 ms × 動畫速度)（連吃一下一下走，跟以前的陪練一樣），算得比較久就照實際的時間
  var MIN_THINK = 300;
  function sameMove(a, b) { return a.type === b.type && a.sq === b.sq && a.from === b.from && a.to === b.to; }
  function botStep() {
    var gen = G.gen, t0 = Date.now(), view = E.publicView(G.state); // 電腦只看得到公開狀態
    var minMs = Math.max(MIN_THINK, MS.bot * Math.max(ANIM[G.set.anim], 0.25)) * speed;
    G.thinking = { nodes: 0, depth: 0 };
    renderSide(sideEl(G.bot), G.bot);
    AI.think(view, G.level, E.randInt(G.botRng, 0x7fffffff), function (pr) {
      if (gen !== G.gen || !G.thinking) return;
      G.thinking.nodes = pr.nodes; G.thinking.depth = pr.depth;
      renderSide(sideEl(G.bot), G.bot);
    }, function (r) {
      if (gen !== G.gen) return;
      setTimeout(function () {
        if (gen !== G.gen) return;
        function go() {
          G.thinking = null;
          var legal = E.legalMoves(G.state), m = null;
          for (var i = 0; i < legal.length; i++) if (r.move && sameMove(legal[i], r.move)) { m = legal[i]; break; }
          if (TEST) G.aiLog.push({ move: r.move, legal: !!m, chain: !!G.state.chain, at: Date.now(), ms: r.ms, depth: r.depth, nodes: r.nodes, reason: r.reason, level: G.level, card: !!G.card });
          if (TEST && r.eg) G.aiLog[G.aiLog.length - 1].eg = r.eg; // 實驗旗標 egtb：這次思考的探測、查到次數與註冊了幾張表
          if (!m) { console.error('電腦選的步不合法：' + JSON.stringify(r.move)); m = legal[0]; }
          step(m, false);
        }
        // 神將的開場字卡還開著：想好的這一步等字卡收起來才走（finishCard）
        if (G.card) G.afterCard = function () { if (gen === G.gen) go(); };
        else go();
      }, Math.max(0, minMs - (Date.now() - t0)));
    });
  }
  function sideEl(p) { return p === G.me ? $('sideBottom') : $('sideTop'); }

  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.hidden = true; }, MS.toast * Math.max(speed, 0.2));
  }

  // ------------------------------------------------------------ 開局、結束
  function startGame(o) {
    G.gen++;
    // 這盤的設定（「再來一盤」照這個開；只有測試小門會帶的 layout、seed 不留）
    G.setup = { mode: o.mode, opponent: o.opponent, drawPlies: o.drawPlies, first: o.first, level: o.level, noChase: !!o.noChase };
    var first = o.first === 'random' ? (E.randInt(E.defaultRng(), 2) === 0 ? 'me' : 'opp') : o.first;
    G.me = first === 'opp' ? 1 : 0;
    G.bot = o.opponent === 'bot' ? 1 - G.me : null;
    G.level = Number(o.level) || G.set.level;
    AI.cancel(); // 新局：上一盤還在算的丟掉
    EGW.newGame();
    G.thinking = null;
    var opts = { mode: o.mode, drawPlies: o.drawPlies, noChase: !!o.noChase }; // 禁止長捉：舊的存檔、測試小門沒帶＝關
    if (o.layout) opts.layout = o.layout; // 只有測試小門會傳
    else if (o.seed != null) opts.rng = E.makeRng(o.seed);
    G.state = E.newGame(opts);
    G.botRng = o.botSeed != null ? E.makeRng(o.botSeed) : E.defaultRng();
    G.sel = null; G.path = []; G.last = []; G.shown = null; G.busy = false;
    G.over = null; G.revealed = false; G.layout = null; G.record = null;
    if (G.live) clearResume(G.gameTs); // 上一盤還沒下完就開新的：那一盤的「接著下」丟掉
    G.gameTs = Date.now(); G.recAt = null; G.pid = me().id; G.live = true;
    dropResignAsk();
    RESIGNS.top.hidden = G.bot !== null; // 跟電腦下：上面那條沒有認輸
    $('endOverlay').hidden = true;
    $('endOverlay').classList.remove('revealed');
    document.body.classList.remove('end-revealed');
    $('toast').hidden = true;
    cells.forEach(function (el) { el._x = undefined; });
    // 神將（第 7 級）：讀屏念「對手：神將」；開場字卡（減少動態效果時不出：小框也不掃）
    stopCard();
    G.sweepAt = 0;
    saySJ();
    var from = G.page;
    showPage('game');
    if (from !== 'game') navPush('game', leaveGame); // 「再來一盤」還在對局頁：不多推一筆
    render();
    layoutBoard();
    if (isSJ()) SND.play('sjCard'); // 神將：開場一聲鐘（字卡出來那一下；減少動態效果、動畫「無」不出字卡也照響）
    if (isSJ()) MUS.duck(-10, 2); // 鐘響的時候背景音樂壓低約 10 dB、2 秒（music.js）
    if (cardWanted()) showCard();
    else sweepCap();
    next();
  }

  function endGame(res) {
    G.gen++;
    EGW.idle(); // 實驗旗標 egtb：這一盤不再解表、晚到的表丟掉
    stopCard();
    dropResignAsk(); // 認輸的確認框開著時電腦走完分出勝負：框收起來
    G.over = res;
    G.busy = false;
    G.sel = null;
    // 終局才讀開局排法（棋譜的 Layout）；對局中不放在任何看得到的地方
    // 終局的棋譜：引擎寫 [Result "<贏的那一位：first／second>" "<原因>"]；認輸也是引擎的終局（applyResign），decodeRecord 讀得回來
    var rec = E.encodeRecord(G.state);
    var m = /\[Layout "([^"]+)"\]/.exec(rec);
    G.layout = m ? m[1] : null;
    G.record = rec;
    // 記紀錄（第二步 b-2）：先清「接著下」再記；同一盤在別的視窗已經記過就不記
    G.live = false;
    clearResume(G.gameTs);
    G.lastRec = recordGame(res);
    $('toast').hidden = true;
    render();
    renderEnd();
    $('endOverlay').hidden = false;
    SND.play(res.winner === null ? 'draw' : (G.bot === null ? res.reason !== 'resign' : res.winner === G.me) ? 'win' : res.reason === 'resign' ? 'resign' : 'loss'); // 兩人同機：分出勝負＝贏的聲、認輸＝輸的聲
    $('againBtn').focus();
    if (G.lastAch.length) $('srLive').textContent = achLines().join(' '); // 讀屏：新解鎖的成就念一次
  }

  function renderEnd() {
    var res = G.over;
    if (!res) return;
    var title, reason, loser = res.winner === null ? null : 1 - res.winner;
    if (res.winner === null) title = t('end.draw');
    else if (G.bot !== null) title = res.winner === G.bot ? t('end.youLose') : t('end.youWin');
    else title = t('end.sideWins', { side: sideName(res.winner) });
    if (res.reason === 'noPieces') reason = t('end.noPieces', { loser: sideName(loser) });
    else if (res.reason === 'noMoves') reason = t('end.noMoves', { loser: sideName(loser) });
    else if (res.reason === 'resign') reason = t('end.resign', { loser: barName(loser) }); // 上方玩家認輸／下方玩家認輸（跟電腦下：你認輸）
    else if (res.reason === 'drawPlies') reason = t('end.drawPlies', { n: G.state.drawPlies });
    else reason = t('end.repetition');
    // 打贏神將：金色版的結算卡（標題放黑漆帶上：「你贏了」＋書法字「神將」＋「！」＋百萬印；英文整句金字）。輸了、平手照舊
    var sjWin = G.bot !== null && G.level === SJ_LEVEL && res.winner === G.me, h = $('endTitle');
    document.querySelector('#endOverlay .end-card').classList.toggle('sj-win', sjWin);
    if (!sjWin) h.textContent = title;
    else {
      h.textContent = '';
      var gt = function (str) { var sp = document.createElement('span'); sp.className = 'sj-t'; sp.textContent = str; return sp; };
      if (I18N.getLang() === 'en') h.appendChild(gt(t('end.sjWin', { sj: t('ai.level7') }))); // 英文整句一段字（字間的空白才不會被吃掉）
      else t('end.sjWin').split('{sj}').forEach(function (part, i) { if (i) h.appendChild(sjCal()); if (part) h.appendChild(gt(part)); });
      h.appendChild(sealSvg());
    }
    $('endReason').textContent = reason;
    var lr = G.lastRec, pr = lr ? GS.profile(lr.pid) : null;
    // 計分的盤：「積分 1087 → 1103（+16）」；這一盤讓徽章換了再一行「升上 金」／「降到 銀」
    var er = $('endRating'), el = lr && lr.elo;
    er.hidden = !el;
    er.textContent = '';
    if (el) {
      var main = document.createElement('span');
      main.className = 'er-main';
      main.textContent = t('end.rating', { from: el.before, to: el.after, d: signed(el.delta) });
      er.appendChild(main);
      var bc = G.lastBadge;
      if (bc && bc.from !== bc.to) {
        var up = RT.BADGES.map(function (b) { return b.key; }).indexOf(bc.to) > RT.BADGES.map(function (b) { return b.key; }).indexOf(bc.from);
        var bl = document.createElement('span');
        bl.className = 'er-badge ' + (up ? 'up' : 'down');
        bl.textContent = t(up ? 'end.badgeUp' : 'end.badgeDown', { badge: badgeName(bc.to) });
        er.appendChild(bl);
      }
    }
    // 這一盤新解鎖的成就：三個以內一個一行「解鎖成就：連吃三子」，超過三個併成一行「解鎖 4 個成就：…」（矮的畫面、攤開以後的寫法見 style.css .end-ach）
    var ea = $('endAch');
    ea.textContent = '';
    ea.hidden = !achLines().length;
    document.querySelector('#endOverlay .end-card').classList.toggle('has-ach', !ea.hidden);
    achLines().forEach(function (line) { ea.appendChild(cellEl('span', null, line)); });
    $('endRecord').hidden = !lr;
    if (lr) $('endRecord').textContent = t('end.recorded', { name: pr ? pr.name : '', line: recLine(lr) });
    $('endRevealNote').hidden = !G.revealed;
  }

  function reveal() {
    if (!G.over || !G.layout) return;
    G.revealed = true;
    $('endOverlay').classList.add('revealed');
    document.body.classList.add('end-revealed');
    lockPage(false); // 對局已經結束：整頁鎖拿掉（不然 html.game-lock 的 overflow hidden 底下 scrollBy 捲不動）；開新局、接著下由 showPage 鎖回
    renderEnd();
    renderBoard();
    layoutBoard(); // 面板收起、結果條佔下面的位置
    $('againBtn').focus({ preventScroll: true });
    // 結果條壓到棋盤時，把頁面往上捲，讓整個棋盤露在結果條上面
    var card = document.querySelector('.end-card').getBoundingClientRect(), bd = $('board').getBoundingClientRect();
    if (bd.bottom > card.top - 8) window.scrollBy(0, Math.min(bd.bottom - card.top + 8, bd.top));
  }

  // 認輸（2026-12-12 作者的父親：長按太難、鈕太小；原本 2026-10-24 的長按與「再按一次」拿掉了）：點一下（手指、滑鼠、鍵盤 Enter／Space、讀屏都一樣）
  // 開確認框「確定要認輸嗎？」，兩顆大鈕「繼續下棋」（預設焦點、安全的那顆）與「確定認輸」。確認框在畫面正中間、不在認輸鈕的位置：
  // 連點兩下的第二下落在框外＝繼續下棋；框開了 MS.resignGuard 毫秒內「確定認輸」不收（第二下剛好落在它上面也不算）。
  // 上一頁（Android 返回鍵）、Esc、點框外＝繼續下棋（「繼續下棋」標了 cancel，走確認框共用的那一套：上一頁由 onNavPop 按它、history 退回對局頁那一筆，
  // 留在對局頁、不走 leaveGame；確認框自己不推瀏覽紀錄）。兩人同機：按的是哪一條，就是那一條的人認輸（確認框照樣是正的，沒有轉給上方玩家）
  var resignAsk = null; // 開著的認輸確認框：{ k, el }（el＝它的「繼續下棋」鈕；確認框換成別的框時 dialogCancel 就不是它了）
  function askResign(k) {
    if (G.over || !G.state || G.page !== 'game') return;
    if (k === 'top' && G.bot !== null) return; // 跟電腦下：上面那條沒有認輸
    if (!$('dialog').hidden) return; // 已經有框開著（連點、別的確認框）
    var ask = resignAsk = { k: k, el: null }, done = function () { if (resignAsk === ask) resignAsk = null; };
    showDialog(t('game.resignAsk'), [
      { label: t('game.resignKeep'), primary: true, focus: true, cancel: true, onClick: done },
      { label: t('game.resignYes'), danger: true, guard: MS.resignGuard, onClick: function () { done(); doResign(k); } }
    ], { cls: 'resign-ask' });
    ask.el = dialogCancel;
  }
  // 確認框開著時這盤自己結束了（電腦走完分出勝負）、換盤、離開對局頁：當成繼續下棋收起來（框已經換成別的確認框時不動它）
  function dropResignAsk() {
    var ask = resignAsk;
    resignAsk = null;
    if (ask && ask.el && dialogCancel === ask.el && !$('dialog').hidden) hideDialog();
  }
  function doResign(k) {
    if (G.over || !G.state) return;
    AI.cancel(); G.thinking = null; // 電腦還在想就停掉
    EGW.idle();
    // 按的是哪一條，就是那一條的人認輸（跟電腦下只有下面那條＝你）
    var loser = k === 'bottom' ? G.me : 1 - G.me;
    G.shown = null;
    G.state = E.applyResign(G.state, loser).state; // 引擎的認輸：state.result＝{ winner, winnerColor, reason: 'resign' }
    endGame(G.state.result);
  }

  // ------------------------------------------------------------ 頁面
  function showPage(name) {
    G.page = name;
    $('start').hidden = name !== 'start';
    $('game').hidden = name !== 'game';
    $('settings').hidden = name !== 'settings';
    $('about').hidden = name !== 'about';
    $('teach').hidden = name !== 'teach'; // 教學頁（teach.js）
    $('rules').hidden = name !== 'rules'; // 規則頁、技巧頁（開始頁那一列進來）
    $('tips').hidden = name !== 'tips';
    $('records').hidden = name !== 'records';
    $('profiles').hidden = name !== 'profiles';
    $('replay').hidden = name !== 'replay'; // 棋局回放（replay.js）
    if (name !== 'replay' && window.BanqiReplay) window.BanqiReplay.stop();
    document.body.setAttribute('data-page', name);
    if (name === 'start') {
      G.gen++;
      stopCard();
      AI.cancel(); G.thinking = null;
      EGW.idle();
      $('endOverlay').hidden = true;
      document.body.classList.remove('end-revealed');
      $('toast').hidden = true;
      renderProfileBtn(); // 下完一盤回來：帳號鈕上的積分照新的
    }
    if (name !== 'game') { document.querySelector('main').style.paddingBottom = ''; dropResignAsk(); }
    lockPage(name === 'game' && !G.revealed); // 攤開整盤以後（從設定頁回來也一樣）不鎖：矮的畫面要捲得到棋盤最下面幾列
    window.scrollTo(0, 0);
  }
  // 對局頁整頁不動（2026-12-12 作者的父親：「有時候拉到棋盤，盤面會滑動」）：整頁照畫面高排好（layoutBoard），
  // html.game-lock 把捲動、橡皮筋、下拉重新整理關掉（style.css）；舊的 iOS（15 以前不認 overscroll-behavior、overflow hidden 照樣捲）再擋單指的 touchmove。
  // 擋的時候放過：兩指（縮放）、自己捲得動的那一塊（確認框的字、太長的結果卡）。離開對局頁、對局結束攤開整盤（reveal）就拿掉，別的頁照常捲
  var pageLocked = false;
  function lockPage(on) {
    document.documentElement.classList.toggle('game-lock', on);
    if (on === pageLocked) return;
    pageLocked = on;
    if (on) document.addEventListener('touchmove', noPageMove, { passive: false });
    else document.removeEventListener('touchmove', noPageMove, { passive: false });
  }
  function noPageMove(e) {
    if (e.touches && e.touches.length > 1) return;
    for (var el = e.target; el && el.nodeType === 1 && el !== document.body; el = el.parentNode) {
      var oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return;
    }
    if (e.cancelable) e.preventDefault();
  }

  // ------------------------------------------------------------ 上一頁（作者 2026-12-12）：手機的返回鍵／返回手勢、瀏覽器的上一頁＝畫面上的「返回」。
  // 從一頁打開另一頁（設定、關於、教學目錄、教學一章、規則、技巧、紀錄、回放、帳號、對局）＝history.pushState 一筆 { banqiNav, d, page }（d＝第幾層，開始頁 0），
  // NAV.stack 記著每一筆關掉時要做的事（就是畫面上「返回」原本做的那一支：焦點回到哪、教學從哪一頁進來……都照舊）。
  // 上一頁（popstate 帶回 d）＝把比 d 深的那幾筆由上往下一筆一筆關掉。畫面上的「返回」：這一頁是我們推的那一筆 → 先照樣關（畫面馬上換），再 history.back()
  // 把 history 退到同一層（popstate 回來時層數已經對了，不再關一次）；按很快連按兩頁的返回也一樣：退到對的層數為止。所以畫面上的返回和手機的返回走同一條路，不多一筆、不錯位。
  // 對局頁按上一頁＝回到開始頁、這一盤照「接著下」存好（leaveGame；不認輸、不丟），開始頁接著問要不要接著下（跟重新開網頁一樣）。開始頁按上一頁＝離開（不攔）。
  // 確認框開著時按上一頁：有標了 cancel 的那一顆（取消、單純的「好」、認輸的「繼續下棋」：按了什麼都不會改）就當按它，沒有就不理；兩種都退回原來那一筆（history.go 往前），不會替他按下會改東西的鈕。
  // 確認框自己不推瀏覽紀錄（認輸的框也是：對局頁那一筆就是它的上一頁，退回來以後留在對局頁、不走 leaveGame）。
  // 開網頁時一律從開始頁開始：這一筆 replaceState 成 d 0（不照 history.state 回到深的那一頁）。上一次載入留下的筆（banqiNav 不是這一次的）＝再往回一筆跳過，
  // 從開始頁按上一頁就是離開；往前（forward）走到已經關掉的筆＝退回來。只用 state，不動網址（#import= 由 index.html 開頭讀走、replaceState 拿掉，跟這裡無關）
  var NAV = { sid: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), stack: [], hd: 0, wait: false, timer: null, queue: [], off: false };
  function navState(d) { return { banqiNav: NAV.sid, d: d, page: G.page }; }
  function navInit() {
    try { history.replaceState(navState(0), ''); } catch (e) { NAV.off = true; return; }
    window.addEventListener('popstate', onNavPop);
  }
  function navTop() { return NAV.stack.length ? NAV.stack[NAV.stack.length - 1] : null; }
  // 打開一頁之後推一筆：close＝這一筆被上一頁或「返回」關掉時要做的事
  function navPush(page, close) {
    if (NAV.off) return;
    if (NAV.wait) { NAV.queue.push([page, close]); return; } // history 還在退：退好了再推（不然推在錯的那一筆後面）
    NAV.stack.push({ page: page, close: close });
    try { history.pushState(navState(NAV.stack.length), ''); NAV.hd = NAV.stack.length; } catch (e) { NAV.stack.pop(); }
  }
  // 我們自己叫的 history.go：popstate 回來時 wait 清掉；萬一沒回來（例如已經是第一筆），1.5 秒後照樣收尾
  // 沒回來時收尾要照 history.state 再對一次（跟 navSync 一樣讀 state）：確認框開著時上一頁連按兩下（5 ms 內），onNavPop 退回對局頁的 go(+1)
  // 會被第二下擠掉、兩個都沒走，history 停在 d 0、畫面還在對局頁（d 1），再按上一頁就離開網頁。對不上就照畫面那一層再走一次（只補一次，不會一直重試）
  function navGo(delta, again) {
    NAV.wait = true;
    clearTimeout(NAV.timer);
    NAV.timer = setTimeout(function () { navSettle(!again); }, 1500);
    try { history.go(delta); } catch (e) { navSettle(); }
  }
  function navSettle(recheck) {
    NAV.wait = false;
    clearTimeout(NAV.timer);
    NAV.timer = null;
    if (recheck && !NAV.off) {
      var cur = history.state;
      if (cur && cur.banqiNav === NAV.sid && typeof cur.d === 'number') {
        NAV.hd = cur.d;
        if (NAV.hd !== NAV.stack.length) { navGo(NAV.stack.length - NAV.hd, true); return; } // 排著的頁等這一次走完（popstate 或保險）再推
      }
    }
    var q = NAV.queue;
    NAV.queue = [];
    if (q.length && q[q.length - 1][0] === G.page) q.forEach(function (x) { navPush(x[0], x[1]); }); // 排著的那一頁已經關了：不推
  }
  // history 退到跟畫面同一層（畫面已經先關了）。現在在第幾層照 history.state 讀（不只信 NAV.hd：萬一某一次 popstate 沒等到，也不會多退、退出這個網頁）
  function navSync() {
    if (NAV.off || NAV.wait) return; // 在路上：popstate 回來時再對一次
    var cur = history.state;
    if (cur && cur.banqiNav === NAV.sid && typeof cur.d === 'number') NAV.hd = cur.d;
    if (NAV.hd > NAV.stack.length) navGo(NAV.stack.length - NAV.hd);
  }
  function navUnwind(d) {
    while (NAV.stack.length > d) {
      var top = NAV.stack.pop();
      try { top.close(); } catch (e) { console.error(e); }
    }
  }
  // 畫面上的「返回」（一章的「目錄」也是）：這一頁是我們推的那一筆 → 關掉它、history 退一筆；不是（沒有 history、推失敗）→ 直接關（fallback）
  function navBack(fallback) {
    var top = navTop();
    if (top && top.page === G.page) { NAV.stack.pop(); top.close(); navSync(); return; }
    if (NAV.queue.length && NAV.queue[NAV.queue.length - 1][0] === G.page) NAV.queue.pop(); // 這一頁還排著沒推上去：不推了，直接關
    fallback();
  }
  // 回首頁（結果卡的「回首頁」、別的視窗接手以後的「回首頁」）：畫面回到開始頁，history 一次退回 d 0（那幾筆的 close 不再做：這兩種時候盤已經結束或停了）
  function navHome() {
    NAV.stack = [];
    showPage('start');
    navSync();
  }
  function onNavPop(e) {
    var st = e.state, ours = !!st && st.banqiNav === NAV.sid, d = ours && typeof st.d === 'number' ? st.d : 0;
    var mine = NAV.wait;
    if (mine) { NAV.wait = false; clearTimeout(NAV.timer); NAV.timer = null; }
    if (st && st.banqiNav && !ours) { navUnwind(0); NAV.hd = 0; navGo(-1); return; } // 上一次載入留下的筆：到開始頁、再往回跳過
    NAV.hd = d;
    if (d < NAV.stack.length && !mine && !$('dialog').hidden) { // 確認框開著：安全的才當取消，都退回原來那一筆
      if (dialogCancel && dialogCancel.isConnected) dialogCancel.click();
      navGo(NAV.stack.length - d);
      return;
    }
    navUnwind(d);
    if (NAV.hd > NAV.stack.length) { navGo(NAV.stack.length - NAV.hd); return; } // 往前走到關掉的筆、或畫面已經先關了：退到同一層
    navSettle();
  }
  // 對局頁按上一頁：認輸的確認框收起來（確認框開著時上一頁會先當「繼續下棋」收掉、留在對局頁，走不到這裡；這裡是保險）、
  // 這一盤存好交出去（跟關掉網頁時 pagehide 存的一樣：beat 0、這個視窗不再是在下的那一個），回開始頁（showPage 拿掉 game-lock，開始頁照常捲），
  // 接著問要不要接著下（跟重新開網頁一樣；不然在開始頁按「開始」新的一盤會蓋掉它）。已經分出勝負：直接回開始頁
  function leaveGame() {
    dropResignAsk();
    var live = G.live && !G.over && !!G.state;
    if (live) { saveResume(true); G.live = false; }
    showPage('start');
    $('goBtn').focus({ preventScroll: true });
    if (live) offerResume();
  }

  // ------------------------------------------------------------ 確認框（第二步 b-2）：showDialog(msg, buttons, opts)
  // buttons＝[{ label, primary, danger, focus, cancel, guard, onClick }]
  //   cancel＝按了什麼都不會改的那一顆（取消、單純的「好」、認輸的「繼續下棋」）。手機的返回鍵／上一頁（onNavPop）、Esc、點框外＝按這一顆；
  //     沒有標 cancel 的確認框這三種都不理。確認框自己不推瀏覽紀錄（上一頁只走 NAV 那一套）
  //   guard＝框開了幾毫秒內這顆不收（點了沒反應、框也不關；認輸的「確定認輸」）
  // opts＝{ cls }：卡片多一個 class（認輸：大鈕）；別的確認框不帶
  var dialogReturn = null, dialogCancel = null, dialogAt = 0;
  function showDialog(msg, buttons, opts) {
    opts = opts || {};
    $('dialogMsg').textContent = msg;
    var box = $('dialogBtns'), focusEl = null;
    box.textContent = '';
    dialogCancel = null;
    buttons.forEach(function (b) {
      var el = document.createElement('button');
      el.type = 'button';
      el.className = (b.primary ? 'good' : 'secondary') + (b.danger ? ' danger' : '');
      el.textContent = b.label;
      el.addEventListener('click', function () {
        if (b.guard && Date.now() - dialogAt < b.guard) return;
        hideDialog(); if (b.onClick) b.onClick();
      });
      box.appendChild(el);
      if (b.focus || (b.primary && !focusEl)) focusEl = el;
      if (b.cancel) dialogCancel = el;
    });
    $('dialog').querySelector('.dialog-card').className = 'dialog-card' + (opts.cls ? ' ' + opts.cls : '');
    dialogAt = Date.now();
    dialogReturn = document.activeElement;
    $('dialog').hidden = false;
    (focusEl || box.lastChild).focus();
  }
  function hideDialog() {
    $('dialog').hidden = true;
    if (dialogReturn && dialogReturn.focus && dialogReturn.getClientRects().length) dialogReturn.focus();
    dialogReturn = null;
    dialogCancel = null;
  }
  // Esc、點框外：按標了 cancel 的那一顆（跟上一頁一樣）；沒有那一顆＝不理
  function cancelDialog() {
    var el = dialogCancel;
    if ($('dialog').hidden || !el || !el.isConnected) return false;
    el.click();
    return true;
  }
  $('dialog').addEventListener('click', function (e) { if (e.target === $('dialog')) cancelDialog(); }); // 點框外（半透明的底）
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Escape' || e.key === 'Esc') && cancelDialog()) { e.preventDefault(); e.stopPropagation(); }
  });

  // ------------------------------------------------------------ 帳號（第二步 b-2；照五子棋的帳號頁：換、加、改名、刪除要確認）
  function me() { return GS.current() || GS.profileList()[0]; }
  function renderProfileBtn() {
    var p = me(), mode = curMode(), r = ratingOf(p, mode);
    $('profileName').textContent = p ? p.name : '';
    // 「銅 1000」：徽章（含後面的空格）與分數各一個 span，標題那一列放不下時只收徽章（fitStartBar）；整段的 textContent 照舊是 profile.rating
    var full = t('profile.rating', { badge: badgeName(r.badge), rating: r.r }), num = String(r.r), at = full.lastIndexOf(num), el = $('profileRating');
    if (at < 0) at = full.length;
    el.textContent = '';
    var bs = document.createElement('span'), ns = document.createElement('span');
    bs.className = 'chip-badge'; bs.textContent = full.slice(0, at);
    ns.className = 'chip-num'; ns.textContent = full.slice(at);
    el.appendChild(bs); el.appendChild(ns);
    var lbl = t('profile.btnLabel', { name: p ? p.name : '', mode: t('mode.' + mode), badge: badgeName(r.badge), rating: r.r });
    $('profileBtn').setAttribute('aria-label', lbl);
    $('profileBtn').setAttribute('title', lbl); // 名字、徽章收起來的時候滑鼠移上去看得到
    fitStartBar();
  }
  // 開始頁標題那一列（作者 2026-10-26）：一列。左邊標題＋三個子，右邊帳號鈕、紀錄鈕、齒輪。照下面的順序試，第一個放得下的就用
  // （量真的寬度：iPhone 的字型跟測試用的不一樣、名字長短、徽章、語言、主題的標題字距都會變）：
  //   帳號鈕寫名字＋徽章＋積分、紀錄寫字 → 拿掉名字 → 紀錄換成圖示 → 拿掉徽章（只留積分）→ 收起三個子、徽章回來 → 收起三個子、只留積分。
  // 收起來的名字、徽章照樣在帳號鈕的 aria-label 與 title 裡；紀錄是圖示時字在 aria-label 與 title。每一顆點的範圍照樣 44×44 以上
  var BAR_FITS = [[1, 1, 0, 1], [0, 1, 0, 1], [0, 1, 1, 1], [0, 0, 1, 1], [0, 1, 1, 0], [0, 0, 1, 0]]; // [名字, 徽章, 紀錄是圖示, 三個子]
  function fitStartBar() {
    var bar = $('startBar'), btns = bar && bar.querySelector('.topbar-btns'), rb = $('recordsBtn'), i, f;
    if (!btns || $('start').hidden) return; // 開始頁沒開著量不到；回到開始頁時 showPage → renderProfileBtn 會再量
    for (i = 0; i < BAR_FITS.length; i++) {
      f = BAR_FITS[i];
      bar.classList.toggle('no-name', !f[0]);
      bar.classList.toggle('no-badge', !f[1]);
      bar.classList.toggle('no-logo', !f[3]);
      rb.className = f[2] ? 'icon-btn' : 'link';
      if (btns.getBoundingClientRect().right <= bar.getBoundingClientRect().right + 0.5) break;
    }
    bar.setAttribute('data-fit', String(Math.min(i, BAR_FITS.length - 1)));
  }
  var profEditing = null; // null＝沒在編；''＝新增；帳號 id＝改名
  function renderProfiles() {
    var ul = $('profList'), list = GS.profileList(), cur = me().id, games = GS.loadGames();
    ul.textContent = '';
    list.forEach(function (p) {
      var li = document.createElement('li');
      li.className = 'prof-row' + (p.id === cur ? ' current' : '');
      li.setAttribute('data-pid', p.id);
      var info = document.createElement('div');
      info.className = 'prof-info';
      var nm = document.createElement('b'); nm.className = 'prof-name'; nm.textContent = p.name;
      var sub = document.createElement('small');
      sub.textContent = t('profiles.games', { n: games.filter(function (g) { return g.pid === p.id; }).length });
      info.appendChild(nm); info.appendChild(sub);
      li.appendChild(info);
      var acts = document.createElement('div');
      acts.className = 'prof-acts';
      function btn(cls, label, fn) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = cls; b.textContent = label;
        b.addEventListener('click', fn);
        acts.appendChild(b);
        return b;
      }
      if (p.id === cur) { var tag = document.createElement('span'); tag.className = 'prof-cur'; tag.textContent = t('profiles.current'); acts.appendChild(tag); }
      else btn('good prof-use', t('profiles.use'), function () { GS.setCurrent(p.id); afterProfileChange(); $('profBack').focus(); });
      btn('secondary prof-rename', t('profiles.rename'), function () { openProfForm(p.id); });
      var del = btn('secondary danger prof-del', t('profiles.delete'), function () {
        showDialog(t('profiles.deleteAsk', { name: p.name }), [
          { label: t('profiles.cancel'), focus: true, cancel: true },
          { label: t('profiles.deleteYes'), danger: true, onClick: function () { GS.deleteProfile(p.id); afterProfileChange(); $('profBack').focus(); } }
        ]);
      });
      del.disabled = list.length <= 1;
      li.appendChild(acts);
      ul.appendChild(li);
    });
    $('profAdd').disabled = list.length >= GS.MAX_PROFILES;
    $('profNote').textContent = t('profiles.note', { max: GS.MAX_PROFILES });
  }
  function afterProfileChange() {
    renderProfileBtn();
    if (G.page === 'profiles') renderProfiles();
    if (G.page === 'records') renderRecords();
  }
  function openProfForm(id) {
    profEditing = id;
    var p = id ? GS.profile(id) : null;
    $('profFormTitle').textContent = p ? t('profiles.formRename', { name: p.name }) : t('profiles.formAdd');
    $('profNameInput').value = p ? p.name : t('profile.newName', { n: GS.profileList().length + 1 });
    $('profForm').hidden = false;
    $('profAdd').hidden = true;
    $('profNameInput').focus();
    $('profNameInput').select();
  }
  function closeProfForm() {
    profEditing = null;
    $('profForm').hidden = true;
    $('profAdd').hidden = false;
  }
  function openProfiles() { closeProfForm(); showPage('profiles'); renderProfiles(); $('profBack').focus({ preventScroll: true }); navPush('profiles', closeProfiles); }
  function closeProfiles() { closeProfForm(); showPage('start'); $('profileBtn').focus(); }

  // ------------------------------------------------------------ 紀錄（第二步 b-2；照五子棋的紀錄頁：表格、最近的盤）
  // 不認得的等級（之後的版本存的紀錄）：寫「第 n 級」，不要錯寫成入門
  function levelName(lv) { return levelPosOf(lv) === null ? t('records.levelN', { n: lv }) : t(levelInfo(lv).name); }
  function whenText(at) {
    var d = new Date(at), now = new Date(), hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    var day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (at >= day0) return t('when.today', { hm: hm });
    if (at >= day0 - 86400000) return t('when.yesterday', { hm: hm });
    return t('when.date', { m: d.getMonth() + 1, d: d.getDate(), hm: hm });
  }
  function recLine(g) {
    return t('records.line', {
      opp: g.opp === 'pvp' ? t('records.pvp') : t('records.oppAi', { level: levelName(g.level) }),
      color: g.color ? t(g.color === 'r' ? 'color.rSide' : 'color.bSide') : t('color.unknown'),
      result: t('res.' + g.result), reason: t(g.abandon ? 'reason.abandon' : 'reason.' + g.reason), n: g.plies
    });
  }
  function recordGame(res) {
    G.lastBadge = null;
    G.lastAch = [];
    if (FROZEN || !G.gameTs || !G.pid) return null; // 搬家的匯入寫好、等重新載入：不再寫（見 devFreeze）
    var ex = GS.find(G.gameTs);
    if (ex && ex.at !== G.recAt) return null; // 同一盤在別的視窗已經記過
    var rec = {
      ts: G.gameTs, at: Date.now(), pid: G.pid, mode: G.state.mode, opp: G.bot !== null ? 'ai' : 'pvp', level: G.bot !== null ? G.level : null,
      color: G.state.colors[G.me] || null, result: res.winner === null ? 'draw' : res.winner === G.me ? 'win' : 'loss',
      reason: res.reason, plies: G.state.ply, drawPlies: G.state.drawPlies
    };
    GS.achSync(rec.pid); // 成就：先靜靜補上別的視窗下完的盤讓它成立的，結算卡只寫這一盤讓它成立的
    var x = settleRec(rec, ex);
    if (!GS.upsert(rec)) return null;
    GS.saveRec(rec, G.record, G.me); // 棋局回放：整盤的棋譜另外存（stats.js 的 banqi.recs.v1，最近 50 盤）；存不下不影響紀錄
    if (x) { GS.setRating(rec.pid, rec.mode, x.entry); G.lastBadge = { from: x.badgeBefore, to: x.entry.badge }; }
    G.recAt = rec.at;
    G.lastAch = settleAch(rec, G.record, G.me);
    return rec;
  }
  // 成就（stats.js 的「成就」那一段）：跟積分同一個時候算一次，紀錄已經記好、積分已經寫回帳號以後。
  // record＝這一盤的棋譜（引擎的 encodeRecord），me＝這個帳號是哪一位；回傳這一盤新解鎖的成就 id
  function settleAch(rec, record, me) {
    var extra = {};
    GS.achFromFacts(rec, record ? GS.achFacts(record, me) : null).forEach(function (id) { extra[id] = rec.at; });
    return GS.achSync(rec.pid, extra, rec.at);
  }
  var ACH_ROWS = 3; // 結算卡：超過這麼多個成就就併成一行
  function achLines() {
    var ids = G.lastAch || [];
    if (ids.length > ACH_ROWS) return [t('end.achMany', { n: ids.length, names: ids.map(function (id) { return t('ach.' + id); }).join(t('end.achSep')) })];
    return ids.map(function (id) { return t('end.ach', { name: t('ach.' + id) }); });
  }
  // 積分（rating.js）：每盤只在第一次結束時算一次（照五子棋：同一個 ts 先前的紀錄已經有 elo 就照抄、不再算）。
  // 只有跟電腦下、認得的等級才算（兩人同機、之後的版本的等級＝rateGame 回 null）。算了就把 elo 放進 rec，回傳 rateGame 的結果（呼叫的人記好紀錄再寫回帳號）
  function settleRec(rec, prev) {
    if (prev && prev.elo) { rec.elo = prev.elo; return null; }
    var p = GS.profile(rec.pid);
    if (!p || !RT) return null;
    var x = RT.rateGame(RT.entry(p.rating, rec.mode), rec);
    if (x) rec.elo = x.elo;
    return x;
  }
  // 積分的加減寫法：+16、−16、±0
  function signed(d) { return d > 0 ? '+' + d : d < 0 ? '\u2212' + (-d) : '\u00b10'; }
  function badgeName(key) { return t('badge.' + key); }
  // 開始頁現在選的玩法（帳號鈕、等級底下那一行、幫我挑對手都看它）
  function curMode() { var el = document.querySelector('input[name="mode"]:checked'); return el && el.value === 'chain' ? 'chain' : 'classic'; }
  function ratingOf(p, mode) { return RT.entry(p && p.rating, mode); }
  function cellEl(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function renderRecords() {
    var p = me(), mode = (document.querySelector('input[name="recMode"]:checked') || {}).value || 'classic';
    $('recWho').textContent = t('records.of', { name: p.name });
    var list = GS.loadFor(p.id), sm = GS.summary(list)[mode], body = $('recBody');
    body.textContent = '';
    // 這種玩法的積分：徽章、現在的分數、計分過的盤數、最高（紀錄裡計分過的盤的最高分，至少是現在的分數；還沒計分過＝—）
    var rt = ratingOf(p, mode), pk = GS.peak(list, mode);
    body.appendChild(cellEl('p', 'rec-rating', t('records.rating', { badge: badgeName(rt.badge), rating: rt.r, n: rt.games,
      peak: rt.games || pk !== null ? Math.max(rt.r, pk === null ? rt.r : pk) : '—' })));
    if (!sm.total.n) { body.appendChild(cellEl('p', 'note rec-empty', t('records.empty'))); body.appendChild(achDetails(p)); return; }
    function pct(r) { var v = GS.winRate(r); return v === null ? '—' : Math.round(v * 100) + '%'; }
    var tb = cellEl('table', 'rec-table'), th = cellEl('tr');
    ['records.opp', 'records.n', 'records.w', 'records.d', 'records.l', 'records.rate'].forEach(function (k) { th.appendChild(cellEl('th', null, t(k))); });
    tb.appendChild(th);
    function row(label, r, cls) {
      var tr = cellEl('tr', cls);
      tr.appendChild(cellEl('th', null, label));
      [r.n, r.w, r.d, r.l].forEach(function (v) { tr.appendChild(cellEl('td', null, String(v))); });
      tr.appendChild(cellEl('td', null, pct(r)));
      tb.appendChild(tr);
    }
    // 對手那一欄只寫等級的名字（表頭已經是「對手」；手機上一列一行）
    GS.LEVELS.forEach(function (lv) { if (sm.rows[lv].n) row(levelName(lv), sm.rows[lv], 'lv' + lv); });
    if (sm.rows.other.n) row(t('records.other'), sm.rows.other, 'lv-other'); // 之後的版本加的等級（這一版不認得）
    if (sm.rows.pvp.n) row(t('records.pvp'), sm.rows.pvp, 'pvp');
    row(t('records.total'), sm.total, 'total');
    body.appendChild(tb);
    if (sm.rows.pvp.n) body.appendChild(cellEl('p', 'note', t('records.pvpNote')));
    // 結束原因、最近的盤：收起來（點開才看），手機上整頁一個畫面
    function more(key, title) {
      var d = cellEl('details', 'card rec-more');
      d.id = 'recMore-' + key;
      d.open = !!recOpen[key];
      d.addEventListener('toggle', function () { recOpen[key] = d.open; });
      d.appendChild(cellEl('summary', null, title));
      body.appendChild(d);
      return d;
    }
    var dr = more('reasons', t('records.reasonHead'));
    var tr2 = cellEl('table', 'rec-table rec-reasons'), h2 = cellEl('tr');
    h2.appendChild(cellEl('th', null, ''));
    ['records.w', 'records.d', 'records.l'].forEach(function (k) { h2.appendChild(cellEl('th', null, t(k))); });
    tr2.appendChild(h2);
    GS.REASONS.forEach(function (rk) {
      var r = sm.reasons[rk];
      if (!(r.w + r.d + r.l)) return;
      var tr = cellEl('tr', 'r-' + rk);
      tr.appendChild(cellEl('th', null, t('reason.' + rk)));
      [r.w, r.d, r.l].forEach(function (v) { tr.appendChild(cellEl('td', null, String(v))); });
      tr2.appendChild(tr);
    });
    dr.appendChild(tr2);
    var dl = more('recent', t('records.recent'));
    var ul = cellEl('ul', 'rec-recent'), hasRec = GS.recSet(p.id);
    list.filter(function (g) { return g.mode === mode; }).sort(function (a, b) { return GS.timeOf(b) - GS.timeOf(a); }).slice(0, 10).forEach(function (g) {
      var li = cellEl('li', 'res-' + g.result);
      li.appendChild(cellEl('span', 'rec-when', whenText(GS.timeOf(g))));
      li.appendChild(cellEl('span', 'rec-line', recLine(g)));
      if (g.elo && typeof g.elo.delta === 'number') li.appendChild(cellEl('span', 'rec-delta ' + (g.elo.delta > 0 ? 'up' : g.elo.delta < 0 ? 'down' : 'same'), t('records.delta', { d: signed(g.elo.delta) })));
      if (hasRec[String(g.ts)]) li.appendChild(replayBtn(g)); // 棋局回放：有棋譜的盤（最近 50 盤）才有
      ul.appendChild(li);
    });
    dl.appendChild(ul);
    body.appendChild(achDetails(p));
  }
  // 紀錄頁最下面的「成就（已解鎖 n／18）」：收起來的一塊（跟結束原因、最近的盤同一種樣子）。成就是每個帳號一份，不分玩法。
  // 解鎖的亮（名字、條件、解鎖日期 YYYY-MM-DD；天蓬元帥多一句），還沒解鎖的灰（讀屏多念「未解鎖」）
  function achDetails(p) {
    var items = GS.achList(p.id), n = items.filter(function (x) { return x.at; }).length;
    var d = cellEl('details', 'card rec-more rec-ach');
    d.id = 'recMore-ach';
    d.open = !!recOpen.ach;
    d.addEventListener('toggle', function () { recOpen.ach = d.open; });
    d.appendChild(cellEl('summary', null, t('records.ach', { n: n, all: items.length })));
    var ul = cellEl('ul', 'ach-list');
    items.forEach(function (x) {
      var li = cellEl('li', 'ach-item ' + (x.at ? 'got' : 'locked'));
      li.setAttribute('data-ach', x.id);
      var head = cellEl('div', 'ach-head');
      if (!x.at) head.appendChild(cellEl('span', 'sr-only', t('ach.lockedSr')));
      head.appendChild(cellEl('b', 'ach-name', t('ach.' + x.id)));
      if (x.at) head.appendChild(cellEl('span', 'ach-date', t('ach.on', { date: ymd(x.at) })));
      li.appendChild(head);
      li.appendChild(cellEl('span', 'ach-how', t('ach.' + x.id + '.how', { n: GS.LEVELS.length })));
      if (x.at && x.id === 'tianpeng') li.appendChild(cellEl('span', 'ach-flavor', t('ach.tianpeng.flavor')));
      ul.appendChild(li);
    });
    d.appendChild(ul);
    return d;
  }
  function ymd(at) { var d = new Date(at); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  var recOpen = { reasons: false, recent: false, ach: false };
  function openRecords() { showPage('records'); renderRecords(); $('recBack').focus({ preventScroll: true }); navPush('records', closeRecords); }
  function closeRecords() { showPage('start'); $('recordsBtn').focus(); }
  // 棋局回放（replay.js）：紀錄頁「最近的盤」的「回放」鈕；回來時焦點回到同一盤的鈕
  function replayBtn(g) {
    var b = cellEl('button', 'secondary rec-replay', t('rp.btn'));
    b.type = 'button';
    b.setAttribute('data-ts', String(g.ts));
    b.setAttribute('aria-label', t('rp.btnLabel', { when: whenText(GS.timeOf(g)), line: recLine(g) }));
    b.addEventListener('click', function () {
      var r = GS.recOf(g.ts);
      if (!r || !window.BanqiReplay.open(g, r)) toast(t('rp.bad'));
      else navPush('replay', window.BanqiReplay.back); // 回放頁的返回（replay.js 的 back：停止自動播放、回紀錄頁）
    });
    return b;
  }
  function closeReplay(ts) {
    showPage('records');
    renderRecords();
    var b = document.querySelector('#recBody .rec-replay[data-ts="' + ts + '"]');
    if (b) b.focus(); else $('recBack').focus({ preventScroll: true });
  }

  // ------------------------------------------------------------ 匯出／匯入（2026-10-25；照五子棋的 exportBtn／importBtn；存法與合併規則見 stats.js 的 exportText／importText）
  // 匯出：一個 JSON 檔 banqi-backup-YYYYMMDD.json。iOS（主畫面開的網頁下載檔案不好找）有分享檔案就先開分享表，取消＝不做；分享失敗或沒有分享＝下載
  var lastExport = null; // 測試小門：最後一次匯出的檔名與內容
  function backupName(d) { return 'banqi-backup-' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '.json'; }
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function downloadText(name, text) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportBackup() {
    var text = GS.exportText(window.BANQI_VERSION || ''), name = backupName(new Date()), file = null;
    lastExport = { name: name, text: text };
    if (isIOS() && navigator.share && navigator.canShare && typeof File === 'function') {
      try { file = new File([text], name, { type: 'application/json' }); if (!navigator.canShare({ files: [file] })) file = null; } catch (e) { file = null; }
    }
    if (!file) { downloadText(name, text); return; }
    navigator.share({ files: [file] }).catch(function (e) { if (!e || e.name !== 'AbortError') downloadText(name, text); });
  }
  // 匯入完的那一句：新增幾個帳號、幾盤紀錄、幾盤棋譜；有略過的才接「；略過 …」
  function importMsg(r) {
    if (!r.ok) return t(r.error === 'newer' ? 'io.newer' : r.error === 'bad' ? 'io.bad' : 'io.saveFail');
    var skip = [];
    if (r.skipProfiles.length) skip.push(t('io.skipProfiles', { n: r.skipProfiles.length, max: GS.MAX_PROFILES, names: r.skipProfiles.join(t('io.sep')) }));
    if (r.dup) skip.push(t('io.skipDup', { n: r.dup }));
    if (r.bad) skip.push(t('io.skipBad', { n: r.bad }));
    if (r.orphan) skip.push(t('io.skipOrphan', { n: r.orphan }));
    if (r.cap) skip.push(t('io.skipCap', { n: r.cap, max: GS.MAX_GAMES }));
    return t('io.done', { p: r.profiles, g: r.games, r: r.recs }) + (skip.length ? t('io.skip', { list: skip.join(t('io.sep')) }) : '') + t('io.end');
  }
  function importDone(r) {
    renderRecords();
    renderProfileBtn();
    if (!r.ok && r.error === 'restore') { devWriteFail(r); return r; } // 存不下、原本的也放不回去（stats.js 的 importText）：讓他把原本的紀錄存成檔案
    showDialog(importMsg(r), [{ label: t('io.ok'), primary: true, cancel: true }]);
    return r;
  }
  function importFile(f) {
    var rd = new FileReader();
    rd.onload = function () { var s = String(rd.result); if (isDevText(s)) devOffer(s); else importDone(GS.importText(s)); }; // 設定頁「匯出紀錄」的檔：走搬家的覆蓋
    rd.onerror = function () { importDone({ ok: false, error: 'bad' }); };
    rd.readAsText(f);
  }

  // ------------------------------------------------------------ 搬家：整台裝置的紀錄（設定頁「紀錄搬家」；2026-12-12。信封的樣子、帶哪些鍵見 stats.js 最下面「搬家」）
  // 匯出：「匯出紀錄」存一個檔 banqi-records-YYYYMMDD.json（iOS 有分享檔案就開分享表，跟紀錄頁的匯出一樣）；「複製成文字」放進剪貼簿。
  // 匯入：「匯入整台紀錄」選檔、或「貼上文字匯入」→ 嚴格檢查（devParse）→ 確認框列出這份有什麼 → 這台沒有戰績：「把紀錄搬進來」（整台覆蓋）；
  //   有戰績：預設「合併到這台」（devMerge），「覆蓋這台裝置上的紀錄」是次要的 → 寫（寫不進去全部放回）→ 重新載入 → 說一聲（＋加到主畫面的說明）。
  // 搬家網址的 #import=（devFromHash）跟手動匯入走同一條：同一個檢查、同一個確認框；這台已經都有了就不問（同一份舊紀錄又帶來一次）。
  // 搬家版（MOVED_TO）：開頁就說「暗棋搬家了」，帶著這台裝置的信封轉到新網址（moveAway）。
  var DEV_HASH_MAX = 1000000; // #import= 那一段最多幾個字（Chrome 網址上限 2 MB、Firefox 1 MB；超過先拿掉棋譜，見 stats.js 的 devHashPayload）
  var MOVED_MS = 1800;        // 「暗棋搬家了」至少停多久才轉走（看得到那一句）
  var lastDev = null;         // 測試小門：最後一次匯出、複製的 { name, text }
  function devChecks() { var c = {}; c[SETTINGS_KEY] = settingsOk; c[RESUME_KEY] = resumeOk; return c; }
  function devEnvelope() { return GS.devEnvelope(window.BANQI_VERSION || '', devChecks()); }
  function devFileName(d) { return 'banqi-records-' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '.json'; }
  // 這段文字是搬家的信封嗎（app 'banqi'、有 data）；紀錄頁的備份檔沒有 data
  function isDevText(s) {
    var o = null;
    try { o = JSON.parse(s); } catch (e) { return false; }
    return !!o && typeof o === 'object' && !Array.isArray(o) && o.app === 'banqi' && Object.prototype.hasOwnProperty.call(o, 'data');
  }
  // 紀錄頁的備份檔（app 'banqi'、profiles 是陣列、沒有 data）：設定頁選到這種檔就照紀錄頁的合併
  function isBackupText(s) {
    var o = null;
    try { o = JSON.parse(s); } catch (e) { return false; }
    return !!o && typeof o === 'object' && !Array.isArray(o) && o.app === 'banqi' && Array.isArray(o.profiles) && !Object.prototype.hasOwnProperty.call(o, 'data');
  }
  function devStatus(msg) { $('mvStatus').textContent = msg; }
  function saveFile(name, text) {
    var file = null;
    if (isIOS() && navigator.share && navigator.canShare && typeof File === 'function') {
      try { file = new File([text], name, { type: 'application/json' }); if (!navigator.canShare({ files: [file] })) file = null; } catch (e) { file = null; }
    }
    if (!file) { downloadText(name, text); return; }
    navigator.share({ files: [file] }).catch(function (e) { if (!e || e.name !== 'AbortError') downloadText(name, text); });
  }
  function devExport() {
    var text = JSON.stringify(devEnvelope()), name = devFileName(new Date());
    lastDev = { name: name, text: text };
    saveFile(name, text);
    devStatus('');
  }
  // 剪貼簿：navigator.clipboard（要 https、要在點按裡）；不行就用隱藏的 textarea＋execCommand('copy')；都不行就請他改存檔
  function copyText(text) {
    function legacy() {
      var ta = document.createElement('textarea'), ok = false;
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.left = '0'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { return true; }, legacy);
    return Promise.resolve(legacy());
  }
  function devCopy() {
    var text = JSON.stringify(devEnvelope());
    lastDev = { name: null, text: text };
    return copyText(text).then(function (ok) { devStatus(t(ok ? 'mv.copied' : 'mv.copyFail')); return ok; });
  }
  function devErrText(r) {
    if (r.error === 'newer') return t('mv.newer');
    if (r.error === 'key') return t('mv.badKey', { key: r.key });
    if (r.error === 'value') return t('mv.badValue', { what: t('mv.k.' + r.name) });
    if (r.error === 'empty') return t('mv.empty');
    if (r.error === 'unzip') return t('mv.unzip');
    return t('mv.bad');
  }
  // 確認框的字（2026-12-12 複審：不寫匯出的日期，改寫兩邊最後一盤的時間——搬家網址可能是很久以前的舊紀錄又帶來一次）：
  // 這份是哪一版；每個帳號的積分（超過 DEV_SUM_ROWS 個帳號併成一行，只列名字）；幾盤戰績、幾盤棋譜；有沒有沒下完的盤、設定；
  // 這份最後一盤、這台最後一盤（這台有戰績才寫）。這台有戰績：說合併與覆蓋差在哪；這台的最後一盤比這份的新：另外警告；這台有沒下完的盤：說會不會被換掉
  var DEV_SUM_ROWS = 3;
  function dateTime(ms) {
    var d = new Date(ms);
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function devSummaryText(env, s, here) {
    var L = [];
    L.push(t('mv.sumHead', { version: env.version || '?' }));
    if (s.profiles.length > DEV_SUM_ROWS) L.push(t('mv.sumProfiles', { n: s.profiles.length, names: s.profiles.map(function (p) { return p.name; }).join(t('io.sep')) }));
    else s.profiles.forEach(function (p) {
      var rs = Object.keys(p.rating).map(function (m) { return t('mv.sumRating', { mode: I18N.has('mode.' + m) ? t('mode.' + m) : m, r: Math.round(p.rating[m]) }); });
      L.push(t('mv.sumProfile', { name: p.name, ratings: rs.length ? rs.join(t('io.sep')) : t('mv.sumNoRating') }));
    });
    L.push(t('mv.sumGames', { n: s.games, r: s.recs }));
    if (s.resume) L.push(t('mv.sumResume'));
    if (s.settings) L.push(t('mv.sumSettings'));
    L.push(s.last === null ? t('mv.sumLastNone') : t('mv.sumLast', { date: dateTime(s.last) }));
    if (here.games && here.last !== null) L.push(t('mv.sumHereLast', { date: dateTime(here.last) }));
    if (here.games) L.push(t('mv.sumHere', { n: here.games }));
    if (here.last !== null && (s.last === null || here.last > s.last)) L.push(t('mv.sumNewer'));
    if (here.resume) L.push(t(here.games ? 'mv.sumResumeOver' : 'mv.sumResumeIn'));
    L.push(t(here.games ? 'mv.sumAsk' : 'mv.sumAskEmpty'));
    return L.join('\n');
  }
  // 檢查一份信封（文字或物件）；收的話出確認框。onCancel＝按「不要」或不收之後要做的事（開頁時的 #import=：接著問要不要接著下）。
  // 這台沒有戰績：「把紀錄搬進來」（整台覆蓋）。這台有戰績：預設「合併到這台」（主要鈕、焦點），「覆蓋這台裝置上的紀錄」是紅字的次要鈕。
  // fromHash（搬家網址帶來的，或上次帶來還沒選的 banqi.pendingImport）：這台有戰績、而且這份合併進來什麼都不會多
  //   （同一份舊紀錄又帶來一次）＝不問，靜靜說一聲、清掉 banqi.pendingImport。不收（讀不了）也清掉（舊網址那邊的紀錄還在）。
  //   確認框多一句「不要」＝紀錄還留在舊網址；按「不要」清掉 banqi.pendingImport，按搬進來／合併／覆蓋寫好了才清（寫不進去時見 pendingBack）。
  // 有幾個鍵讀不了（devParse 的 skipped）：確認框說一聲；覆蓋時那幾個鍵這台的不動。
  // 2026-12-12 第四輪複審：
  //   「都已經有了」＝照合併的規則試算一次、什麼都不會多（stats.js 的 devCovered；到了 500 盤上限、8 個帳號滿了也算得對）。
  //   搬家網址帶來的這一份之前回答過（banqi.importSeen 有它的指紋：搬進來、合併、覆蓋寫好了，按過「不要」，或已經都有了）＝不問、說一聲
  //   （之後刪掉的帳號不會被同一份帶回來）。
  //   帳號或戰績那一項讀不了：不給「覆蓋」（覆蓋會留下這台的帳號配那一份的戰績、或反過來，對不上），只給「合併」與「不要」，說一聲為什麼
  function devOffer(input, onCancel, fromHash) {
    var r = GS.devParse(input, devChecks());
    if (!r.ok) {
      if (fromHash) pendingClear();
      showDialog(devErrText(r), [{ label: t('io.ok'), primary: true, onClick: onCancel }]);
      return r;
    }
    var here = GS.devSummary(devEnvelope().data), fp = GS.devFingerprint(r.data);
    var quiet = !fromHash ? null : here.games > 0 && GS.devCovered(r.data) ? 'mv.covered' : seenHas(fp) ? 'mv.seen' : null;
    if (quiet) {
      r.covered = quiet === 'mv.covered';
      r.seen = quiet === 'mv.seen';
      pendingClear();
      seenAdd(fp);
      devStatus(t(quiet));
      toast(t(quiet));
      if (onCancel) onCancel();
      return r;
    }
    var text = devSummaryText(r.env, GS.devSummary(r.data), here), o = { pending: !!fromHash, keep: r.skipped.map(function (s) { return s.key; }), fp: fp };
    var partial = r.skipped.some(function (s) { return s.key === GS.PKEY || s.key === GS.GKEY; });
    if (r.skipped.length) text += '\n' + t('mv.skipped', { what: r.skipped.map(function (s) { return t('mv.k.' + s.name); }).join(t('io.sep')) });
    if (partial) text += '\n' + t('mv.partial');
    if (fromHash) text += '\n' + t('mv.cancelHash');
    var no = function () { if (fromHash) { pendingClear(); seenAdd(fp); } if (onCancel) onCancel(); };
    if (partial) {
      showDialog(text, [
        { label: t('mv.cancel'), cancel: !fromHash, onClick: no },
        { label: t('mv.merge'), primary: true, focus: true, onClick: function () { devMergeIn(r.env, onCancel, o); } }
      ]);
    } else if (here.games > 0) {
      showDialog(text, [
        { label: t('mv.cancel'), cancel: !fromHash, onClick: no },
        { label: t('mv.overwrite'), danger: true, onClick: function () { devApply(r.data, onCancel, o); } },
        { label: t('mv.merge'), primary: true, focus: true, onClick: function () { devMergeIn(r.env, onCancel, o); } }
      ]);
    } else {
      showDialog(text, [
        { label: t('mv.cancel'), cancel: !fromHash, onClick: no },
        { label: t('mv.moveIn'), primary: true, focus: true, onClick: function () { devApply(r.data, onCancel, o); } }
      ]);
    }
    return r;
  }
  // 存檔的心跳（beat）是匯出那一台的視窗的：這台沒有那個視窗，當成已經放掉（＝那邊 pagehide 時存的樣子），不然 12 秒內重新載入會當成「別的視窗正在下」不問。改的是複本
  function devNoBeat(data) {
    var r = data[RESUME_KEY];
    if (!r || typeof r !== 'object' || Array.isArray(r) || !r.beat) return data;
    data = JSON.parse(JSON.stringify(data));
    data[RESUME_KEY].beat = 0;
    return data;
  }
  // 寫進去（整台覆蓋）。寫之前先停掉「接著下」的存檔（G.live＝false、FROZEN）：重新載入時 pagehide 會把這一頁還在下的盤寫回 banqi.resume.v1，蓋掉剛匯入的。
  // 寫不進去：stats.js 已經全部放回原樣，說一聲、照原樣繼續（連放回去都不行＝devWriteFail 讓他把原本的紀錄存成檔案）。
  // o.keep＝這台不動的鍵（信封裡讀不了、略過的）；o.pending＝搬家網址帶來的：寫之前先把 banqi.pendingImport 拿掉（騰出空間），寫不進去時見 pendingBack；
  // o.fp＝這一份的指紋：寫好了記進 banqi.importSeen（seenAdd）
  var FROZEN = false; // 搬家的匯入寫好了、等重新載入：recordGame、saveResume 什麼都不寫
  function devApply(data, onCancel, o) {
    var live = G.live, held = o && o.pending ? pendingTake() : null;
    data = devNoBeat(data);
    G.live = false;
    FROZEN = true;
    var w = GS.devWrite(data, o && o.keep);
    if (!w.ok) { FROZEN = false; G.live = live; devWriteFail(w, onCancel, pendingBack(o, held, w)); return w; }
    seenAdd(o && o.fp);
    devFreeze();
    devDone({ kind: 'in' });
    return w;
  }
  // 合併（這台有戰績時的預設；stats.js 的 devMerge）：設定、存檔只補這台沒有的；這一頁正在下一盤時不補存檔，先把這一盤的心跳放掉（重新載入後才問得到接著下）
  function devMergeIn(env, onCancel, o) {
    var live = G.live, held = o && o.pending ? pendingTake() : null;
    if (live) saveResume(true);
    env = { app: env.app, format: env.format, exportedAt: env.exportedAt, version: env.version, data: devNoBeat(env.data) };
    G.live = false;
    FROZEN = true;
    var r = GS.devMerge(env, devChecks(), Date.now(), { noResume: live });
    if (!r.ok) {
      FROZEN = false; G.live = live;
      var note = pendingBack(o, held, r);
      if (r.error === 'restore') devWriteFail(r, onCancel, note);
      else showDialog(importMsg(r) + note, [{ label: t('io.ok'), primary: true, onClick: onCancel }]);
      return r;
    }
    seenAdd(o && o.fp);
    devFreeze();
    devDone({ kind: 'merge', r: r });
    return r;
  }
  // 寫好了、重新載入前：還在跑的電腦思考、動畫、計時器都作廢（G.gen、AI.cancel），之後的 recordGame、saveResume 不寫（FROZEN）
  function devFreeze() {
    FROZEN = true;
    G.gen++;
    try { AI.cancel(); } catch (e) { /* 無 */ }
    G.thinking = null;
    G.live = false;
  }
  // note＝接在後面的一句（pendingBack：帶來的那一份沒有留著）
  function devWriteFail(w, onCancel, note) {
    note = note || '';
    if (w.error !== 'restore') { showDialog(t('io.saveFail') + note, [{ label: t('io.ok'), primary: true, onClick: onCancel }]); return; }
    // 放不回去：原本的紀錄還在記憶體裡（w.original）——讓他存成一份信封（跟「匯出整台紀錄」同一種，之後匯得回來）
    var text = JSON.stringify(GS.devRawEnvelope(w.original, window.BANQI_VERSION || '')), name = devFileName(new Date()).replace('banqi-records-', 'banqi-records-original-');
    lastRestore = { name: name, text: text };
    showDialog(t('mv.restoreFail') + note, [
      { label: t('io.ok'), onClick: onCancel },
      { label: t('mv.saveOriginal'), primary: true, focus: true, onClick: function () { saveFile(name, text); devWriteFail(w, onCancel, note); } }
    ]);
  }
  // 寫不進去以後，寫之前拿掉的 banqi.pendingImport（held）怎麼辦（2026-12-12 第四輪複審）：存不下（quota）或放不回去（restore）＝不放回去
  // （最多一百萬字，放回去只會更擠），回一句話接在確認框後面：舊網址下次打開會再帶過來，也可以用檔案匯入。別的錯誤（save）照舊放回去、回 ''。
  // o.pending＝搬家網址帶來的（存不下 banqi.pendingImport 時 held 是 null，照樣說那一句）
  function pendingBack(o, held, w) {
    if (!o || !o.pending) return '';
    if (w.error === 'quota' || w.error === 'restore') return '\n' + t('mv.pendingDropped');
    pendingPut(held);
    return '';
  }
  var lastRestore = null; // 測試小門：放不回去時要給他存的 { name, text }
  // 匯入好了：記一筆（sessionStorage，重新載入後同一個分頁讀得到）再重新載入；重新載入後 devWelcome 說「搬好了」（合併的話是匯入的那一句）＋加到主畫面的說明
  var DONE_KEY = 'banqi.devDone';
  function devDone(o) {
    try { sessionStorage.setItem(DONE_KEY, JSON.stringify(o)); } catch (e) { /* 沒有 sessionStorage：重新載入後就不說了 */ }
    devReload();
  }
  function takeDevDone() {
    var o = null;
    try { o = JSON.parse(sessionStorage.getItem(DONE_KEY) || 'null'); sessionStorage.removeItem(DONE_KEY); } catch (e) { o = null; }
    return o && typeof o === 'object' && (o.kind === 'in' || (o.kind === 'merge' && o.r && o.r.ok)) ? o : null;
  }
  // 加到主畫面的說明（新網址上匯入以後）：已經是從主畫面打開的（standalone）不說；iOS 說 Safari 的分享，Android 說瀏覽器的選單，別的（電腦）不說
  function a2hsText() {
    var sa = false;
    try { sa = navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); } catch (e) { sa = false; }
    if (sa) return '';
    if (isIOS()) return t('mv.a2hsIOS');
    if (/Android/i.test(navigator.userAgent || '')) return t('mv.a2hsAndroid');
    return '';
  }
  // 合併的話（2026-12-12 複審）再說現在用的是哪個帳號（名字、這個玩法的積分、盤數）；有同名的帳號就說兩個都留著、到「帳號」頁看得到各自的盤數
  function devWelcome(o) {
    var msg = o.kind === 'merge' ? importMsg(o.r) + '\n' + devNowText() : t('mv.doneIn'), add = a2hsText();
    showDialog(msg + (add ? '\n' + add : ''), [{ label: t('io.ok'), primary: true, onClick: devNext }]);
    return msg;
  }
  function devNowText() {
    var p = me(), list = GS.profileList(), seen = {}, dup = [];
    if (!p) return '';
    var n = GS.loadGames().filter(function (g) { return g.pid === p.id; }).length;
    var L = [t('mv.nowUsing', { name: p.name, r: ratingOf(p, curMode()).r, n: n })];
    list.forEach(function (q) { if (seen[q.name] === 1) dup.push(q.name); seen[q.name] = (seen[q.name] || 0) + 1; });
    if (dup.length) L.push(t('mv.sameName', { names: dup.join(t('io.sep')) }));
    return L.join('\n');
  }
  function devReload() { location.reload(); }
  // 設定頁的匯入：選的檔、貼上的字。紀錄頁的備份檔照紀錄頁的合併；別的都當搬家的信封檢查
  function devImportText(s) {
    if (isBackupText(s)) return importDone(GS.importText(s));
    return devOffer(s);
  }
  function devImportFile(f) {
    var rd = new FileReader();
    rd.onload = function () { devImportText(String(rd.result)); };
    rd.onerror = function () { devOffer(''); };
    rd.readAsText(f);
  }
  function devPaste() {
    var s = $('mvText').value.trim();
    if (!s) { devStatus(t('mv.pasteEmpty')); $('mvText').focus(); return null; }
    devStatus('');
    return devImportText(s);
  }
  // 開頁時網址帶 #import=：解開（stats.js 的 devDecode）→ 跟手動匯入一樣（devOffer；這台有戰績而且這份的東西都已經有了＝不問）。
  // 不收、按「不要」、已經都有了：接著問要不要接著下。
  // 帶來的紀錄只在網址上一次（index.html 開頁就從網址拿掉了）：2026-12-12 複審——解得開就先存進 banqi.pendingImport（{ at, payload }；不在 DEV_KEYS、不匯出），
  //   重新載入、關掉分頁、還沒選就離開，下次開頁（stored＝從 banqi.pendingImport 讀的）照樣再問，直到他按了搬進來／合併／覆蓋（寫好了）或「不要」。
  //   存不下（儲存空間滿了）也照樣用記憶體裡的這一份問這一次。舊網址那邊每次轉過來都會再帶一次（新網址合併或已經都有了就不問）
  var PENDING_KEY = 'banqi.pendingImport';
  function pendingRead() {
    try { var o = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null'); return o && typeof o === 'object' && typeof o.payload === 'string' ? o.payload : null; } catch (e) { return null; }
  }
  function pendingSave(p) { try { localStorage.setItem(PENDING_KEY, JSON.stringify({ at: Date.now(), payload: p })); return true; } catch (e) { return false; } }
  function pendingClear() { try { localStorage.removeItem(PENDING_KEY); } catch (e) { /* 無 */ } }
  // 寫之前拿掉（回傳原本的字串）、寫不進去放回去
  function pendingTake() {
    var raw = null;
    try { raw = localStorage.getItem(PENDING_KEY); } catch (e) { return null; }
    pendingClear();
    return raw;
  }
  function pendingPut(raw) { if (raw !== null && raw !== undefined) { try { localStorage.setItem(PENDING_KEY, raw); } catch (e) { /* 放不回去：舊網址那邊還有，下次從舊網址過來會再帶 */ } } }
  // 回答過的那幾份（2026-12-12 第四輪複審）：banqi.importSeen＝最近 SEEN_MAX 份的指紋（stats.js 的 devFingerprint；字串的陣列，最新的在最後）。
  // 記的時候：搬進來、合併、覆蓋寫好了（手動匯入也記），搬家網址帶來的按了「不要」、或已經都有了。查的時候：只有搬家網址帶來的（devOffer）——
  // 舊網址每次打開都帶同一份，同一份不再問（之後刪掉的帳號不會被同一份帶回來）。不在 DEV_KEYS、不匯出；記不了（儲存空間滿了）＝下次照樣問
  var SEEN_KEY = 'banqi.importSeen', SEEN_MAX = 5;
  function seenList() {
    try { var a = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); return Array.isArray(a) ? a.filter(function (x) { return typeof x === 'string'; }) : []; } catch (e) { return []; }
  }
  function seenHas(fp) { return !!fp && seenList().indexOf(fp) >= 0; }
  function seenAdd(fp) {
    if (!fp) return;
    var a = seenList().filter(function (x) { return x !== fp; });
    a.push(fp);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(a.slice(-SEEN_MAX))); } catch (e) { /* 記不了：下次照樣問 */ }
  }
  function devFromHash(p, stored) {
    return GS.devDecode(p).then(function (d) {
      if (d.error) { if (stored) pendingClear(); showDialog(devErrText(d), [{ label: t('io.ok'), primary: true, onClick: offerResume }]); return { ok: false, error: d.error }; }
      if (!stored) pendingSave(p);
      return devOffer(d.text, offerResume, true);
    });
  }
  // 開頁（或說完「搬好了」）以後：有還沒選的 banqi.pendingImport 就再問一次，沒有就問要不要接著下
  function devNext() {
    var p = pendingRead();
    if (p !== null) return devFromHash(p, true);
    return offerResume();
  }
  // 搬家版：蓋住整頁說「暗棋搬家了」，包好這台裝置的信封（devHashPayload：太長先拿掉棋譜、再長就不帶），清掉這個網域上暗棋的 SW 與快取，
  // 停一下（MOVED_MS）就轉到新網址（location.replace：這一頁從上一頁的清單裡換掉，新網址按上一頁不會回到這裡又被轉走）。「前往新網址」也用 replace。
  // 沒有紀錄＝不帶 #import=。有紀錄＝每一次（自動轉、「前往新網址」）都帶著整份紀錄（2026-12-12 複審：原本帶過一次就不再帶，新網址那一次沒選完
  //   ——重新載入、按「不要」、關掉分頁——紀錄就再也過不去；新網址那邊合併、或都已經有了就不問，帶幾次都不會重複、不會蓋掉）。
  //   帶著整份紀錄轉走的那一刻記一筆 banqi.movedAt（{ at, games 盤數, last 最後一盤的時間 }；不是使用者的紀錄，不匯出）：只用來決定卡上的字
  //   （盤數與最後一盤都沒變＝「這台的紀錄 某時 已經帶過去了」），不用來決定帶不帶。
  // 不自動轉走的時候（2026-12-12 複審）：iPhone／iPad 主畫面的圖示（navigator.standalone：那裡的紀錄跟 Safari 分開，先請他匯出，列步驟、「匯出整台紀錄」放在最上面）、
  //   紀錄太多帶不過去（請他先匯出）、棋譜拿掉了才帶得過去（說一聲、請他要棋譜就先匯出）、從新網址按上一頁回到這裡（performance 的 navigation type 是 back_forward：
  //   不然上一頁一按又被轉回去，出不了這個網站）、他在這一頁點了任何地方或按了鍵（字換成「請按下面的「前往新網址」」）
  var movedUrl = null; // 測試小門：自動轉去的網址
  var MOVED_MARK = 'banqi.movedAt';
  function readMovedMark() {
    try { var o = JSON.parse(localStorage.getItem(MOVED_MARK) || 'null'); return o && typeof o === 'object' && typeof o.at === 'number' ? o : null; } catch (e) { return null; }
  }
  function navType() {
    try { var n = performance.getEntriesByType('navigation')[0]; return n && n.type ? n.type : ''; } catch (e) { return ''; }
  }
  function moveAway() {
    var t0 = Date.now(), link = $('movedLink'), box = $('moved'), stay = false, held = false, full = null, dropped = false, linkUrl = MOVED_TO, ready = false, pending = false;
    var env = devEnvelope(), has = Object.keys(env.data).length > 0, sum = GS.devSummary(env.data);
    var mark = has ? readMovedMark() : null, sent = !!mark && mark.games === sum.games && mark.last === sum.last;
    var standalone = navigator.standalone === true, back = navType() === 'back_forward';
    function msg(k) { $('movedMsg').textContent = t(k, { url: MOVED_TO, date: mark ? dateTime(mark.at) : '' }); }
    function hold() { if (stay) return; stay = true; if (held) msg('moved.bodyHeld'); }
    // 轉走（一律 replace）。帶著整份紀錄（不是拿掉棋譜的那一份）時先記 banqi.movedAt
    function go(u) {
      if (full && u === full && !dropped) { try { localStorage.setItem(MOVED_MARK, JSON.stringify({ at: Date.now(), games: sum.games, last: sum.last })); } catch (e) { /* 記不了：下次照樣帶 */ } }
      location.replace(u);
    }
    document.title = t('moved.title');
    $('movedTitle').textContent = t('moved.title');
    $('movedHint').textContent = t('moved.hint');
    $('movedExport').textContent = t('mv.export');
    $('movedExport').addEventListener('click', function () { hold(); devExport(); });
    box.addEventListener('pointerdown', hold);
    box.addEventListener('keydown', hold);
    link.textContent = t('moved.go');
    link.href = MOVED_TO;
    link.addEventListener('click', function (e) { if (e && e.preventDefault) e.preventDefault(); hold(); if (ready) go(linkUrl); else pending = true; }); // 紀錄還在包：包好再走
    msg(standalone ? 'moved.bodyStandalone' : sent ? 'moved.bodySent' : has ? 'moved.body' : 'moved.bodyEmpty');
    if (standalone) {
      stay = true;
      var ol = $('movedSteps');
      ol.textContent = '';
      ['moved.step1', 'moved.step2', 'moved.step3'].forEach(function (k) { var li = document.createElement('li'); li.textContent = t(k, { url: MOVED_TO }); ol.appendChild(li); });
      ol.hidden = false;
      var row = $('movedExportRow'), goRow = link.parentNode;
      if (row && goRow && goRow.parentNode) goRow.parentNode.insertBefore(row, goRow); // 「匯出整台紀錄」放到「前往新網址」上面
      $('movedExport').className = 'good';
    }
    document.querySelector('main').hidden = true;
    box.hidden = false;
    (standalone ? $('movedExport') : link).focus();
    return GS.devHashPayload(env, DEV_HASH_MAX).then(null, function () { return null; }).then(function (p) {
      full = p ? MOVED_TO + '#import=' + p.payload : null;
      dropped = !!(p && p.dropped && p.dropped.length);
      // 自動轉與「前往新網址」：一律帶著帶得過去的那一份（拿掉棋譜的那一份也是）；帶不過去（太長、沒有紀錄）＝不帶
      movedUrl = full || MOVED_TO;
      linkUrl = movedUrl;
      link.href = linkUrl;
      if (standalone) { /* 不自動轉；步驟上面已經列好 */ }
      else if (has && !p) { stay = true; msg('moved.bodyBig'); }
      else if (dropped) { stay = true; msg('moved.bodyDropped'); }
      else {
        held = true; // 自動轉的情況：他點了這一頁、或是按上一頁回來的，字換成「請按下面的「前往新網址」」
        if (back) stay = true;
        if (stay) msg('moved.bodyHeld');
      }
      ready = true;
      return Promise.race([moveCleanup(), wait(1500)]);
    }).then(function () { return wait(Math.max(0, MOVED_MS - (Date.now() - t0))); }).then(function () {
      if (pending) go(linkUrl); // 包好以前就按了「前往新網址」
      else if (!stay) go(movedUrl);
      return movedUrl;
    });
  }
  function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  // 舊網址上暗棋的 service worker 登出、banqi- 開頭的快取刪掉（主畫面上裝著的舊 App 才不會一直拿快取裡的舊版）。
  // github.io 上還有別的 App（五子棋）：只動範圍在這個資料夾底下的註冊、banqi- 開頭的快取
  function moveCleanup() {
    var jobs = [], here = location.href.split('#')[0].split('?')[0].replace(/[^/]*$/, '');
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) {
        return Promise.all(rs.filter(function (r) { return r.scope.indexOf(here) === 0; }).map(function (r) { return r.unregister(); }));
      }));
    }
    if (window.caches && caches.keys) {
      jobs.push(caches.keys().then(function (ks) {
        return Promise.all(ks.filter(function (k) { return k.indexOf('banqi-') === 0; }).map(function (k) { return caches.delete(k); }));
      }));
    }
    return Promise.all(jobs).then(null, function () { return null; });
  }

  // ------------------------------------------------------------ 接著下（第二步 b-2；照五子棋的 gomoku.resume.v1）
  // 下到一半的盤每走一步就整盤存在 banqi.resume.v1（這台裝置一份），網頁被收掉前（pagehide）、切到背景時再存一次。
  // 要接著下一定要有開局排法（暗子是什麼），所以存的是引擎的棋譜（encodeRecord：Layout＋每一步，連吃中最後有 +）——
  //   稍微打亂（XOR＋base64，不是加密，只是不讓人一眼看出排法），只在 localStorage，不放進 DOM；接著下以後電腦照樣只拿 publicView。
  // 兩個視窗：存檔帶這個視窗的 tab 與心跳 beat（每 4 秒；pagehide／切到背景時放掉＝0）。開網頁時存檔的心跳還新（12 秒內）、又是別的視窗的
  //   ＝那個視窗還在下，不問。另一個視窗接手（存檔的 tab 變了）或已經結束（紀錄裡同一個 ts 的 at 不是這裡記的）：這裡停下來、跟你說一聲（五子棋 recAt 的做法）。
  var RESUME_KEY = 'banqi.resume.v1', TAB_ID = 't' + Date.now().toString(36) + Math.floor(Math.random() * 1e9).toString(36);
  var BEAT_MS = 4000, STALE_MS = 12000, OBK = 'banqi-resume-v1';
  function ob(str) {
    var out = '';
    for (var i = 0; i < str.length; i++) out += String.fromCharCode(str.charCodeAt(i) ^ OBK.charCodeAt(i % OBK.length));
    return btoa(out);
  }
  function unob(b64) {
    var raw = atob(b64), out = '';
    for (var i = 0; i < raw.length; i++) out += String.fromCharCode(raw.charCodeAt(i) ^ OBK.charCodeAt(i % OBK.length));
    return out;
  }
  function readResumeRaw() {
    try { var o = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null'); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (e) { return null; }
  }
  function clearResume(ts) {
    var cur = readResumeRaw();
    if (ts != null && cur && cur.ts !== ts) return; // 存的是別的盤（另一個視窗在下）：不動
    try { localStorage.removeItem(RESUME_KEY); } catch (e) { /* 無 */ }
  }
  // claim＝接著下的那一刻：把存檔認領成這個視窗的（不看存檔原本是哪個視窗的）
  function saveResume(release, claim) {
    if (FROZEN || !G.live || !G.state || G.over) return; // FROZEN：搬家的匯入寫好、等重新載入（pagehide 不能把這一頁的盤寫回去）
    if (!G.state.history.length && !G.state.chain) { clearResume(G.gameTs); return; } // 還沒走第一步：沒東西好接
    var cur = readResumeRaw();
    if (!claim && cur && cur.ts === G.gameTs && cur.tab !== TAB_ID) { stopHere('resume.taken'); return; }
    var now = Date.now(), su = {};
    Object.keys(G.setup).forEach(function (k) { su[k] = G.setup[k]; });
    var o = { v: 1, ts: G.gameTs, at: now, beat: release ? 0 : now, tab: TAB_ID, recAt: G.recAt, pid: G.pid, setup: su,
      me: G.me, bot: G.bot, level: G.level, last: G.last.slice(), x: ob(E.encodeRecord(G.state)) };
    try { localStorage.setItem(RESUME_KEY, JSON.stringify(o)); } catch (e) { /* 存不下就算了 */ }
  }
  // 讀存檔：壞掉、版本不對、帳號刪了、等級不對、棋譜重下不起來、已經分出勝負＝靜靜丟掉。另一個視窗正在下＝{ busy: true }（不問、不丟）
  function readResume() {
    var o = readResumeRaw();
    if (!o) return null;
    // 之後的版本存的、這一版不認得的等級（例如 8）：不問接著下，也不刪（換回新版還接得下去）
    if (resumeLater(o)) return null;
    var st = resumeState(o, GS.profile);
    if (!st) { clearResume(); return null; }
    if (o.tab !== TAB_ID && o.beat && Date.now() - o.beat < STALE_MS) return { busy: true };
    return { o: o, state: st };
  }
  function resumeLater(o) {
    return o.bot !== null && o.bot !== undefined && GS.validLevel(o.level) && levelPosOf(o.level) === null;
  }
  // 存檔接得下去嗎（readResume 與搬家的匯入檢查共用）：重下好的引擎狀態；版本不對、帳號不在（hasProfile）、等級不對、棋譜重下不起來、已經分出勝負＝null
  function resumeState(o, hasProfile) {
    var ok = o.v === 1 && typeof o.ts === 'number' && typeof o.x === 'string' && hasProfile(o.pid) && (o.me === 0 || o.me === 1) &&
      (o.bot === null || o.bot === 1 - o.me) && (o.bot === null || levelPosOf(o.level) !== null) && o.setup && typeof o.setup === 'object'; // 等級照 ai.js 的 LEVELS（加一級不用改這裡）
    var st = null;
    if (ok) { try { st = E.decodeRecord(unob(o.x)); } catch (e) { st = null; } }
    return st && !st.result ? st : null;
  }
  // 搬家的匯入檢查：readResumeRaw 收的樣子（物件），而且 readResume 不會把它當壞掉丟掉（之後的版本的等級：留著；接得下去：收）
  function resumeOk(o, info) {
    return !!o && typeof o === 'object' && !Array.isArray(o) && (resumeLater(o) || !!resumeState(o, info.hasProfile));
  }
  function offerResume() {
    var r = readResume();
    if (!r || r.busy) return false;
    var o = r.o, pr = GS.profile(o.pid), other = pr && pr.id !== me().id;
    var who = o.bot !== null ? t('records.oppAi', { level: levelName(o.level) }) : t('records.pvp');
    var p = { who: who, mode: t(r.state.mode === 'chain' ? 'mode.chain' : 'mode.classic'), n: r.state.ply, when: whenText(o.at), name: other ? pr.name : '' };
    var lose = abandonIsLoss(r);
    showDialog(t(other ? 'resume.askOther' : 'resume.ask', p) + (lose ? ' ' + t('resume.lossNote') : ''), [
      { label: t(lose ? 'resume.noLoss' : 'resume.no'), onClick: function () { if (lose) abandonResume(r); clearResume(o.ts); } },
      { label: t('resume.yes'), primary: true, onClick: function () { resumeGame(r); } }
    ]);
    return true;
  }
  // 放棄（照五子棋規格 2.7「放棄這盤」：跟電腦下、下到一定程度才放棄＝算輸、照一般輸棋算分）。
  // 暗棋只有接著下的「不要了」放棄得了下到一半的盤；門檻是雙方都至少走過一步（棋譜裡兩位都有）。兩人同機不管走幾步都不記
  function abandonIsLoss(r) {
    var o = r.o, h = r.state.history || [];
    if (o.bot === null || o.bot === undefined) return false;
    return h.some(function (x) { return x.p === o.me; }) && h.some(function (x) { return x.p === o.bot; });
  }
  // 記成輸（reason 'resign'＋abandon，見 stats.js），照一般輸棋算分一次；同一盤先前已經有紀錄（別的視窗記過）就不再記
  function abandonResume(r) {
    var o = r.o, st = r.state;
    if (GS.find(o.ts)) return null;
    var rec = { ts: o.ts, at: Date.now(), pid: o.pid, mode: st.mode, opp: 'ai', level: o.level, color: st.colors[o.me] || null,
      result: 'loss', reason: 'resign', abandon: true, plies: st.ply, drawPlies: st.drawPlies };
    GS.achSync(rec.pid);
    var x = settleRec(rec, null);
    if (!GS.upsert(rec)) return null;
    if (x) GS.setRating(rec.pid, rec.mode, x.entry);
    var rtxt = null;
    try { rtxt = E.encodeRecord(st); } catch (e) { rtxt = null; }
    if (rtxt) GS.saveRec(rec, rtxt, o.me); // 棋局回放：放棄的盤也存到放棄時的那一步
    settleAch(rec, rtxt, o.me); // 放棄算輸：照輸棋看（沒有結算卡，解鎖的靜靜記下）
    renderProfileBtn();
    return rec;
  }
  function resumeGame(r) {
    var o = r.o;
    G.gen++;
    AI.cancel(); G.thinking = null;
    EGW.newGame();
    ['mode', 'opponent', 'first'].forEach(function (k) { if (o.setup[k] != null) check(k, o.setup[k]); });
    if (o.setup.level != null) setLevelUI(Number(o.setup.level)); // 等級滑桿也停到這一盤的等級（不寫進設定）
    readSetup(); // 開始頁的等級卡、「我」按鈕的字跟著剛勾的那一項（回首頁才看得到）；readSetup 不存設定、不改 G.set
    G.setup = o.setup; // 這一盤的設定照存檔（readSetup 讀到的平手步數是開始頁現在的，不是這一盤的）
    G.me = o.me; G.bot = o.bot; G.level = o.bot !== null ? o.level : G.set.level;
    G.state = r.state;
    G.botRng = E.defaultRng();
    G.sel = G.state.chain && isHuman(G.state.turn) ? G.state.chain.sq : null;
    G.path = G.state.chain ? [G.state.chain.sq] : [];
    G.last = Array.isArray(o.last) ? o.last.filter(function (q) { return q === (q | 0) && q >= 0 && q < E.N; }) : [];
    G.shown = null; G.busy = false; G.over = null; G.revealed = false; G.layout = null; G.record = null; G.lastRec = null;
    G.gameTs = o.ts; G.recAt = typeof o.recAt === 'number' ? o.recAt : null; G.pid = o.pid; G.live = true;
    dropResignAsk();
    RESIGNS.top.hidden = G.bot !== null;
    $('endOverlay').hidden = true;
    $('endOverlay').classList.remove('revealed');
    document.body.classList.remove('end-revealed');
    cells.forEach(function (el) { el._x = undefined; });
    stopCard(); // 接著下的盤不出神將的開場字卡（不是新開的一盤）；小框開局掃一次
    G.sweepAt = 0;
    $('sjSay').textContent = '';
    var from = G.page;
    showPage('game');
    if (from !== 'game') navPush('game', leaveGame);
    render();
    layoutBoard();
    sweepCap();
    saveResume(false, true); // 這個視窗接手（存檔的 tab 換成這裡）
    next();
  }
  // 另一個視窗接手或結束了這盤：這裡停下來
  function stopHere(key) {
    if (!G.live) return;
    G.live = false;
    G.gen++;
    stopCard();
    AI.cancel(); G.thinking = null;
    EGW.idle();
    G.busy = true; // 棋盤不能再點
    if (G.page === 'game') render();
    showDialog(t(key), [{ label: t('resume.toHome'), primary: true, onClick: navHome }]);
  }
  window.addEventListener('storage', function (e) {
    if (!G.live) return;
    if (e.key === RESUME_KEY || e.key === null) {
      var cur = readResumeRaw();
      if (cur && cur.ts === G.gameTs && cur.tab !== TAB_ID) stopHere('resume.taken');
    }
    if (e.key === GS.GKEY || e.key === null) {
      var ex = GS.find(G.gameTs);
      if (ex && ex.at !== G.recAt) stopHere('resume.endedElsewhere');
    }
  });
  window.addEventListener('pagehide', function () { saveResume(true); });
  document.addEventListener('visibilitychange', function () { saveResume(document.visibilityState === 'hidden'); });
  setInterval(function () { if (G.live && document.visibilityState === 'visible') saveResume(); }, BEAT_MS);

  // ------------------------------------------------------------ 設定頁：開始頁與對局頁都進得來；對局頁進來時對局照走（電腦照想、照下、計時器不停），回去時原封不動
  function openSettings(e) {
    var push = G.page !== 'settings';
    if (push) G.back = G.page;
    G.backBtn = e && e.currentTarget ? e.currentTarget.id : null;
    syncSettingsForm();
    showPage('settings');
    $('setBack').focus({ preventScroll: true });
    if (push) navPush('settings', closeSettings);
  }
  function closeSettings() {
    if (G.back === 'game' && G.state) {
      showPage('game');
      render(); renderEnd(); layoutBoard();
    } else showPage('start');
    var b = G.backBtn && $(G.backBtn);
    if (b && b.getClientRects().length) b.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------ 關於頁（照五子棋的關於頁）：設定頁最下面的「關於」進來，返回回到設定頁（設定頁的返回照舊回到原來那一頁）
  // 數字不寫死在字裡：版本＝BANQI_VERSION；七個等級＝ai.js 的 LEVELS（深度、節點預算）；積分＝rating.js（起始分、K、盤數、徽章門檻、降級緩衝）
  var ANCHOR_LEVEL = 4; // rating.js 檔頭：電腦各級的積分以第 4 級為錨（經典、連吃都是同一個分數）
  function nodesText(n) {
    return t('about.nodesFmt', { w: n / 10000, n: String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',') });
  }
  function renderAbout() {
    $('aboutVersion').textContent = t('settings.version', { v: window.BANQI_VERSION || '' });
    $('aboutBackup').textContent = t('about.backup', { records: t('start.records'), 'export': t('io.export'), settings: t('settings.title'), devExport: t('mv.export') });
    var ol = $('aboutLevels');
    ol.textContent = '';
    AIX.LEVELS.forEach(function (l) {
      var li = document.createElement('li'), b = document.createElement('b');
      b.textContent = t(l.name);
      li.appendChild(b);
      li.appendChild(document.createTextNode(t('about.lvSep') + t('about.lv' + l.id, { depth: l.depth, nodes: nodesText(l.nodes) })));
      ol.appendChild(li);
    });
    $('aboutPoints').textContent = t('about.points', { start: RT.START, games: RT.PROVISIONAL_GAMES, kNew: RT.kFactor(0), kNormal: RT.kFactor(RT.PROVISIONAL_GAMES),
      anchorLevel: t(levelInfo(ANCHOR_LEVEL).name), anchor: RT.aiRating('classic', ANCHOR_LEVEL) });
    var badges = RT.BADGES.map(function (b, i) {
      return i === 0 ? t('about.badgeLow', { name: t('badge.' + b.key), n: RT.BADGES[1].min }) : t('about.badgeAt', { name: t('badge.' + b.key), n: b.min });
    });
    $('aboutBadges').textContent = t('about.badges', { badges: badges.join(t('about.listSep')), buffer: RT.DEMOTE_BUFFER });
  }
  function openAbout() {
    renderAbout();
    showPage('about');
    $('aboutBack').focus({ preventScroll: true });
    navPush('about', closeAbout);
  }
  function closeAbout() {
    showPage('settings');
    $('aboutBtn').focus();
  }

  // ------------------------------------------------------------ 教學頁（2026-12-11；teach.js）：設定頁「教學」進來（2026-12-12 起開始頁那一列的「教學」也進得來）。目錄與一章同一頁換著顯示；
  // 返回：看一章時回目錄（焦點回到那一章的鈕）、看目錄時回進來的那一頁（G.teachFrom：開始頁或設定頁，焦點回到進來的那一顆鈕）。內容只有中文（英文介面多一行 teach.zhOnly）。
  // 示意圖照對局頁棋盤的樣子（.board-wrap、.board、.cell、.disc），格子小一點、不能點；兩套主題的樣子直接沿用
  var TEACH = window.BanqiTeach || null;
  var TEACH_CELL = 40;
  // cp 炮位：借對局頁連吃玩法「攻擊暗子」的紅虛線圈（t-atk）；sc 炮台：借對局頁的點點圈（screen）
  var TEACH_MARK_CLS = { q: 'tq', f: 'tf', mv: 't-move', last: 'last', cp: 't-atk', sc: 'screen' };
  function teachDiagram(d) {
    var fig = document.createElement('figure');
    fig.className = 'tfig';
    var wrap = document.createElement('div');
    wrap.className = 'board-wrap';
    var board = document.createElement('div');
    board.className = 'board tboard';
    board.setAttribute('aria-hidden', 'true'); // 圖說（figcaption）已經用字講了圖在畫什麼
    var top = d.rows[0], bot = d.rows[1];
    board.style.setProperty('--cell', TEACH_CELL + 'px');
    board.style.setProperty('--cols', String(E.COLS));
    board.style.setProperty('--rows', String(top - bot + 1));
    var html = '';
    for (var r = top; r >= bot; r--) {
      for (var c = 0; c < E.COLS; c++) {
        var name = 'abcd'.charAt(c) + r, v = d.cells[name], cls = ['cell'];
        if (v === '.') cls.push('empty');
        else if (v) cls.push(E.colorOf(v));
        if (c === E.COLS - 1) cls.push('edge-r');
        if (r === bot) cls.push('edge-b');
        if (d.marks && d.marks[name]) cls.push(TEACH_MARK_CLS[d.marks[name]]);
        var up = v && v !== '.';
        html += '<span class="' + cls.join(' ') + '"><span class="pc"><span class="disc' + (up ? ' up' : '') + '"><span class="back"></span><span class="face"><span class="ch">' +
          (up ? E.NAMES[v] : '') + '</span></span></span></span>' + MARKS + '</span>';
      }
    }
    board.innerHTML = html;
    wrap.appendChild(board);
    fig.appendChild(wrap);
    var cap = document.createElement('figcaption');
    cap.textContent = TEACH.plain(d.caption);
    fig.appendChild(cap);
    return fig;
  }
  function renderTeachToc() {
    var box = $('teachToc');
    box.textContent = '';
    var card = document.createElement('div');
    card.className = 'card';
    var h = document.createElement('h2');
    h.textContent = t('teach.toc');
    card.appendChild(h);
    var intro = document.createElement('p');
    intro.className = 'note teach-intro';
    intro.textContent = t('teach.intro');
    card.appendChild(intro);
    var ol = document.createElement('ol');
    ol.className = 'teach-toc';
    (TEACH ? TEACH.CHAPTERS : []).forEach(function (ch) {
      var li = document.createElement('li');
      if (ch.ready && TEACH.LESSONS[ch.id]) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'teach-ch';
        b.id = 'teachCh-' + ch.id;
        b.textContent = t('teach.ch.' + ch.id);
        b.addEventListener('click', function () { openTeachChapter(ch.id); });
        li.appendChild(b);
      } else {
        li.className = 'soon';
        var s = document.createElement('span');
        s.textContent = t('teach.ch.' + ch.id);
        var tag = document.createElement('small');
        tag.textContent = t('teach.soon');
        li.appendChild(s);
        li.appendChild(tag);
      }
      ol.appendChild(li);
    });
    card.appendChild(ol);
    box.appendChild(card);
  }
  // 教學的粗體（2026-12-12 作者：「教學的重點請粗體」）：teach.js 文字裡的 **…** 畫成 <strong>，切法在 TEACH.bold（[[ ]] 換成字以後依 ** 切，落單的 ** 照字面顯示）。
  // 只用 createElement＋textContent，不用 innerHTML。nw：表格的格子，只在「，」後面換行——每一段包成 span.nw，strong 放在 span 裡面（粗體跨過「，」就拆成兩個 strong）
  function teachText(el, s, nw) {
    var sp = null;
    TEACH.bold(s).forEach(function (seg) {
      var parts = nw ? seg.t.split('，') : [seg.t];
      parts.forEach(function (part, k) {
        var txt = part + (k < parts.length - 1 ? '，' : ''), host = el;
        if (!txt) return;
        if (nw) {
          if (!sp) { sp = document.createElement('span'); sp.className = 'nw'; el.appendChild(sp); }
          host = sp;
        }
        if (seg.b) { var st = document.createElement('strong'); st.textContent = txt; host.appendChild(st); }
        else host.appendChild(document.createTextNode(txt));
        if (k < parts.length - 1) sp = null; // 「，」後面開新的一段
      });
    });
    return el;
  }
  function renderTeachChapter(id) {
    var L = TEACH.LESSONS[id], body = $('teachBody');
    body.textContent = '';
    var h = document.createElement('h2');
    h.className = 'teach-h';
    h.textContent = I18N.DICT['zh-TW']['teach.ch.' + id]; // 內容只有中文：章名也用中文
    body.appendChild(h);
    L.blocks.forEach(function (b) {
      var el;
      if (b.h) { el = document.createElement('h3'); el.textContent = TEACH.plain(b.h); }
      else if (b.p) el = teachText(document.createElement('p'), b.p);
      else if (b.note) { el = document.createElement('p'); el.className = 'note'; teachText(el, b.note); }
      else if (b.ul) {
        el = document.createElement('ul');
        b.ul.forEach(function (x) { el.appendChild(teachText(document.createElement('li'), x)); });
      } else if (b.fig) el = teachDiagram(TEACH.DIAGRAMS[b.fig]);
      else if (b.table) {
        el = document.createElement('table');
        el.className = 'teach-table';
        var tr = document.createElement('tr');
        // 表頭也不拆字（320 寬時「你的」不會拆成兩行）；2026-12-13 起表頭帶括號（「會吃掉它的（危險）」），放不下時只在「（」前面換行
        b.table.head.forEach(function (x) {
          var th = document.createElement('th');
          th.scope = 'col';
          x.split(/(?=（)/).forEach(function (part) { var sp = document.createElement('span'); sp.className = 'nw'; teachText(sp, part); th.appendChild(sp); });
          tr.appendChild(th);
        });
        el.appendChild(tr);
        b.table.rows.forEach(function (row) {
          var r = document.createElement('tr');
          row.forEach(function (x, i) {
            var c = document.createElement(i === 0 ? 'th' : 'td');
            if (i === 0) c.scope = 'row';
            // 「3/31，約 10%」：放得下一行；窄的畫面（320 寬）只在「，」後面換行，數字不會拆開（teachText 的 nw：每段一個 span.nw）
            teachText(c, x, true);
            r.appendChild(c);
          });
          el.appendChild(r);
        });
        // 字放大到特大時 320 寬可能放不下：表格在自己的框裡橫捲，不撐寬整頁（.teach-table-wrap）
        var tw = document.createElement('div');
        tw.className = 'teach-table-wrap';
        tw.appendChild(el);
        el = tw;
      }
      if (el) body.appendChild(el);
    });
    if (L.credits && L.credits.length) {
      var cr = document.createElement('section');
      cr.className = 'teach-credits';
      var ch = document.createElement('h3');
      ch.textContent = t('teach.creditsTitle');
      var note = document.createElement('p');
      note.className = 'note';
      note.textContent = t('teach.creditsNote');
      var ul = document.createElement('ul');
      L.credits.forEach(function (x) { var li = document.createElement('li'); li.textContent = x; ul.appendChild(li); });
      cr.appendChild(ch); cr.appendChild(note); cr.appendChild(ul);
      // 標題與說明跟著介面語言（英文介面時不是中文），名單本身是中文
      if (I18N.getLang() === 'en') { ch.lang = 'en'; note.lang = 'en'; }
      body.appendChild(cr);
    }
  }
  function showTeachView(chapterId) {
    G.teachCh = chapterId || null;
    $('teachTocBtn').hidden = !chapterId; // 閱讀列的「目錄」只在看一章時有
    $('teachLang').hidden = I18N.getLang() !== 'en';
    $('teachToc').hidden = !!chapterId;
    $('teachBody').hidden = !chapterId;
    window.scrollTo(0, 0);
  }
  function openTeach() {
    G.teachFrom = G.page === 'start' ? 'start' : 'settings'; // 開始頁那一列的「教學」或設定頁的「教學」：返回回到進來的那一頁
    renderTeachToc();
    showPage('teach');
    showTeachView(null);
    $('teachBack').focus({ preventScroll: true });
    navPush('teach', closeTeach);
  }
  // 一章也推一筆：一章 → 上一頁 → 目錄 → 上一頁 → 進來的那一頁（closeTeach 看 G.teachCh 決定回目錄還是回去）
  function openTeachChapter(id) {
    var push = !G.teachCh;
    renderTeachChapter(id);
    showTeachView(id);
    $('teachBack').focus({ preventScroll: true });
    if (push) navPush('teach', closeTeach);
  }
  function closeTeach() {
    if (G.teachCh) {
      var was = G.teachCh;
      showTeachView(null);
      var b = $('teachCh-' + was);
      if (b) b.focus({ preventScroll: true });
      return;
    }
    if (G.teachFrom === 'start') {
      showPage('start');
      $('teachHomeBtn').focus({ preventScroll: true });
      return;
    }
    showPage('settings');
    $('teachBtn').focus();
  }

  // ------------------------------------------------------------ 有新版本（照五子棋的 updateBox）：別的地方回報的版本號和這一頁的 BANQI_VERSION 不一樣時，頁首出一條膠囊，點了重新整理（不自動重整，對局才不會不見）。
  // 回報的地方兩個：sw.js（發布版：新的 SW 裝好、或接手了這一頁；cache-first，所以發布版靠這一條知道有新版）；
  // ai-worker.js 啟動時的 hello（沒有 SW 的時候，例如開發站台：頁面開著時換了檔，之後才開的 Worker 拿到新檔。發布版的 Worker 檔由接手的 SW 從它的快取給，跟 SW 同一版，hello 不會比 SW 先知道）。
  // 版本號不一樣：出；之後又有回報、而且＝這一頁的版本號：收起來。沒給版本號（舊版的 Worker 沒有 hello）、空字串、頁面沒有版本號：都不動。src 只是記下來給測試看。
  // 膠囊在 main 的最上面、跟著版面走（不浮在別的東西上面，不會擋到任何一顆鈕），出現、收起都改了版面的高：發一次 resize，對局頁、回放頁重算格子
  var versionLog = [];
  function seenVersion(src, v) {
    var mine = window.BANQI_VERSION || '', known = typeof v === 'string' && v !== '' && mine !== '', diff = known && v !== mine, box = $('updateBox');
    versionLog.push({ src: src, v: v, diff: diff });
    if (known && box.hidden !== !diff) {
      box.hidden = !diff;
      window.dispatchEvent(new Event('resize'));
    }
    return diff;
  }
  // sw.js（只在發布版註冊，見 index.html 最後）：問它的版本號（postMessage { type: 'version' }，它從 MessageChannel 回 { type: 'version', version }）。
  // 問的時機：開頁時接手這一頁的那一個、新的 SW 接手（controllerchange；第一次裝好時也會有一次，版本號一樣就不出）、有一個裝好在等（waiting）
  function watchSW() {
    var sw = navigator.serviceWorker;
    if (window.BANQI_RELEASE !== true || !sw) return;
    function ask(w) {
      if (!w || typeof MessageChannel !== 'function') return;
      try {
        var ch = new MessageChannel();
        ch.port1.onmessage = function (e) { var d = e.data || {}; if (d.type === 'version') seenVersion('sw', d.version); };
        w.postMessage({ type: 'version' }, [ch.port2]);
      } catch (e) { /* 問不到就算了 */ }
    }
    sw.addEventListener('controllerchange', function () { ask(sw.controller); });
    ask(sw.controller);
    if (!sw.getRegistration) return;
    sw.getRegistration().then(function (reg) {
      if (!reg) return;
      if (reg.waiting && sw.controller) ask(reg.waiting);
      reg.addEventListener('updatefound', function () {
        var w = reg.installing;
        if (w) w.addEventListener('statechange', function () { if (w.state === 'installed' && sw.controller) ask(w); });
      });
    }, function () { /* 無 */ });
  }

  // 設定頁的棋子字體選項：照 FONTS 表產生（每一項的字樣用它自己的字型）
  function buildFontSeg() {
    var seg = $('fontSeg');
    seg.textContent = '';
    FONTS.forEach(function (f) {
      var lab = document.createElement('label');
      var inp = document.createElement('input');
      inp.type = 'radio'; inp.name = 'font'; inp.value = f.id;
      var sp = document.createElement('span');
      var b = document.createElement('b');
      b.setAttribute('data-i18n', f.label);
      b.textContent = t(f.label);
      var sample = document.createElement('span');
      sample.className = 'sample';
      sample.setAttribute('aria-hidden', 'true');
      sample.textContent = E.NAMES.K + E.NAMES.R + E.NAMES.k + E.NAMES.c;
      sample.style.fontFamily = f.stack;
      sample.style.fontWeight = String(f.weight);
      sp.appendChild(b); sp.appendChild(sample);
      lab.appendChild(inp); lab.appendChild(sp);
      seg.appendChild(lab);
    });
  }

  function check(name, value) {
    var el = document.querySelector('input[name="' + name + '"][value="' + value + '"]');
    if (el) el.checked = true;
  }
  function syncSettingsForm() {
    var s = G.set;
    check('theme', s.theme); check('scheme', s.scheme); check('font', s.font); check('colDefault', s.colDefault);
    check('setDrawPlies', s.drawPlies); check('noChase', s.noChase); check('danger', s.danger); check('anim', s.anim); check('lang', I18N.getLang());
    check('sound', s.sound); check('music', s.music); check('musicStyle', s.musicStyle);
  }

  // 改一項設定：記下來、馬上套用
  function setSetting(k, v) {
    G.set[k] = v;
    var patch = {};
    patch[k] = v;
    saveSettings(patch);
    if (k === 'theme' || k === 'scheme' || k === 'font' || k === 'anim' || k === 'readSize') applyLook();
    else if (k === 'colDefault') { G.colMode = v; renderIntel(); }
    else if (k === 'drawPlies') { check('drawPlies', v); check('setDrawPlies', v); readSetup(); } // 開始頁那一組和這裡是同一個設定；這一盤不變，下一盤才用
    else if (k === 'noChase') readSetup(); // 禁止長捉：這一盤不變，下一盤才用（開始頁的規則說明跟著）
    else if (k === 'sound') SND.setEnabled(v === 'on');
    else if (k === 'music') MUS.setEnabled(v === 'on');
    else if (k === 'musicStyle') MUS.setStyle(v);
  }
  function onSettingInput(e) {
    var el = e.target, v = el.value;
    if (el.name === 'lang') { I18N.setLang(v); applyLang(); return; }
    if (el.name === 'setDrawPlies') { setSetting('drawPlies', Number(v)); return; }
    setSetting(el.name, v);
  }

  function readSetup() {
    function val(name) { var el = document.querySelector('input[name="' + name + '"]:checked'); return el ? el.value : null; }
    G.setup = { mode: val('mode'), opponent: val('opponent'), drawPlies: Number(val('drawPlies')), first: val('first'), level: levelIdAt(Number($('lvlRange').value)) || G.set.level,
      noChase: G.set.noChase === 'on' };
    $('firstMe').textContent = t(G.setup.opponent === 'pvp' ? 'first.mePvp' : 'first.me'); // 兩人同機：「我（下方）」
    $('levelCard').hidden = G.setup.opponent !== 'bot'; // 等級只在選電腦時出現
    fillRules(G.setup);
    renderProfileBtn(); renderLevelNote(); // 積分是每種玩法各自的：換玩法時帳號鈕上的分數、等級底下的「對手 N 分」跟著換
  }
  // 規則頁裡跟著設定的兩條：平手步數的數字、禁止長捉（開著時規則裡才有這一條）。readSetup 每次都填；打開規則頁時 openRules 先 readSetup 再填一次
  function fillRules(s) {
    $('rulesDraw').textContent = t('rules.draw', { n: s.drawPlies });
    $('rulesNoChase').hidden = !s.noChase;
  }

  // ------------------------------------------------------------ 閱讀列（作者 2026-12-12）：規則、技巧、教學（目錄與一章）、關於四頁最上面一條，捲動時黏在頂端（style.css 的 .read-bar）：
  // 返回、（看一章時）目錄、字體大小三顆（標準／大／特大，aria-pressed）。字體大小記在設定的 readSize，四頁的三顆一起換。
  // 換大小時，畫面最上面（閱讀列底下）那一段字留在原來的位置（不然字一放大，正在讀的那一段就被推到下面去）
  function syncReadSize() {
    document.querySelectorAll('.read-size button[data-rs]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-rs') === G.set.readSize)); });
  }
  function setReadSize(v) {
    if (CHOICES.readSize.indexOf(v) < 0) return;
    var page = $(G.page), bar = page && page.querySelector('.read-bar'), anchor = null, top = 0;
    if (bar && window.scrollY > 0) {
      var y = bar.getBoundingClientRect().bottom + 4, el = document.elementFromPoint(Math.round(window.innerWidth / 2), Math.round(y));
      if (el && page.contains(el) && !bar.contains(el)) { anchor = el; top = el.getBoundingClientRect().top; }
    }
    setSetting('readSize', v);
    syncReadSize();
    if (anchor) window.scrollBy(0, anchor.getBoundingClientRect().top - top);
  }

  // ------------------------------------------------------------ 規則頁、技巧頁（作者 2026-12-12）：開始頁那一列「規則｜技巧｜教學」的前兩顆進來，返回回到開始頁、焦點回到那一顆鈕。
  // 打開時焦點放在頁首的標題（h1 tabindex=-1），讀屏先念這一頁是什麼
  function openRules() {
    readSetup(); // 現在開始頁、設定頁的設定 → 規則裡的平手步數、禁止長捉
    showPage('rules');
    $('rulesTitle').focus({ preventScroll: true });
    navPush('rules', closeRules);
  }
  function closeRules() {
    showPage('start');
    $('rulesBtn').focus({ preventScroll: true });
  }
  function openTips() {
    showPage('tips');
    $('tipsTitle').focus({ preventScroll: true });
    navPush('tips', closeTips);
  }
  function closeTips() {
    showPage('start');
    $('tipsBtn').focus({ preventScroll: true });
  }

  // ------------------------------------------------------------ 開始頁的等級滑桿（作者 2026-10-25）
  // 一格一個等級，格數＝AIX.LEVELS 的長度（加一級時滑桿、readResume、CHOICES 都不用改；stats.js 的 LEVELS 寫死，要一起改，test.js 核對兩邊一樣）。
  // range 的值＝第幾格（1 起），對到 LEVELS[值 - 1].id。
  // 鍵盤：原生 range 自己處理（左右／上下／Home／End），值改了送 input。
  // 手指、滑鼠、筆：range 不收（CSS pointer-events: none），由 #lvl 接。#lvl 是 touch-action: pan-y，往上下滑由瀏覽器捲頁面（會送 pointercancel，什麼都不換）。
  //   按在圓子上（中心左右各 LVL_GRAB 內）、往左右拖過 LVL_DRAG＝拖：停到手指底下那一格；
  //   按下到放開都沒動超過 LVL_TAP＝點：選那一格（整條分成等寬的 n 段，格下的名字就在那一段裡）；
  //   其他（往上下拖、按在別處往左右拖）都不換
  var LVL_GRAB = 22, LVL_DRAG = 6, LVL_TAP = 8;
  var lvlDrag = null;
  function levelPosOf(id) {
    for (var i = 0; i < AIX.LEVELS.length; i++) if (AIX.LEVELS[i].id === id) return i + 1;
    return null;
  }
  function levelIdAt(pos) { var lv = AIX.LEVELS[pos - 1]; return lv ? lv.id : null; }
  function levelPosAt(x) {
    var r = $('lvl').getBoundingClientRect(), n = AIX.LEVELS.length;
    return Math.max(1, Math.min(n, Math.floor((x - r.left) / r.width * n) + 1));
  }
  function levelThumbX() {
    var r = $('lvl').getBoundingClientRect();
    return r.left + (Number($('lvlRange').value) - 0.5) / AIX.LEVELS.length * r.width;
  }
  // 照 range 現在的值畫：上面的大字、圓子與填色的位置（CSS 的 --p）、選到的那一格、讀屏念的 aria-valuetext
  function renderLevel() {
    var pos = Number($('lvlRange').value), id = levelIdAt(pos), name = t(levelInfo(id).name), sj = id === SJ_LEVEL, lang = I18N.getLang();
    $('lvlRange').setAttribute('aria-valuetext', name);
    // 神將：上面的大字換成黑漆書法字牌＋小金點（英文：金字），底下一行小字；最後一格的小牌照語言重做（只在語言換了才重做）
    var nm = $('lvlName'), key = sj ? 'sj|' + lang : '';
    if (nm.getAttribute('data-key') !== key || !sj) {
      nm.setAttribute('data-key', key);
      if (sj) {
        nm.textContent = '';
        var plq = document.createElement('span'), star = document.createElement('i');
        plq.className = 'sj-plq'; star.className = 'sj-star'; star.setAttribute('aria-hidden', 'true');
        plq.appendChild(sjName()); plq.appendChild(star);
        nm.appendChild(plq);
      } else nm.textContent = name;
    }
    renderLevelNote();
    $('lvl').classList.toggle('sj-on', sj);
    $('lvlStops').querySelectorAll('.lvl-stop.sj').forEach(function (el) {
      if (el.getAttribute('data-lang') === lang) return;
      el.setAttribute('data-lang', lang);
      el.textContent = '';
      var pill = document.createElement('span');
      pill.className = 'sj-pill';
      pill.appendChild(sjName());
      el.appendChild(pill);
    });
    if (sj && lang !== 'en') sjInk.warm(); // 開場字卡的地盤圖先用空檔算好
    $('lvl').style.setProperty('--p', String(pos - 1));
    $('lvl').classList.toggle('dots', t('start.levelTicks') === 'dots');
    $('lvlStops').querySelectorAll('.lvl-stop').forEach(function (el, i) { el.classList.toggle('on', i + 1 === pos); });
    $('lvlTicks').querySelectorAll('.lvl-tick').forEach(function (el, i) { el.classList.toggle('on', i + 1 <= pos); });
  }
  // 大字底下那一行：「對手 N 分」（現在選的玩法）；神將再接「· 每步推演百萬局面…」。
  // 看不見的那一份（#lvlNoteGhost）一直放神將那一句，兩份疊在同一格，這一行的高度一直一樣
  function renderLevelNote() {
    var id = levelIdAt(Number($('lvlRange').value)), mode = curMode();
    var opp = function (lv) { var r = RT.aiRating(mode, lv); return r === null ? '' : t('start.oppRating', { n: r }); };
    var sjLine = t('start.noteJoin', { a: opp(SJ_LEVEL), b: t('start.sjNote') });
    $('lvlNoteText').textContent = id === SJ_LEVEL ? sjLine : opp(id);
    $('lvlNoteGhost').textContent = sjLine;
  }
  // 幫我挑對手：照這個帳號在現在選的玩法的積分（rating.js 的 recommendLevel），滑桿停到那一級（跟使用者自己換一樣記下來）；讀屏念挑了哪一級
  function recommend() {
    var mode = curMode(), mine = ratingOf(me(), mode).r;
    var lv = RT.recommendLevel(mine, mode, AIX.LEVELS.map(function (l) { return l.id; })), pos = levelPosOf(lv);
    if (pos === null) return;
    pickLevel(pos);
    $('srLive').textContent = t('start.recDone', { level: t(levelInfo(lv).name), opp: RT.aiRating(mode, lv), mine: mine });
  }
  // 程式放的（開頁讀設定、接著下）：只畫，不記
  function setLevelUI(id) {
    var pos = levelPosOf(id);
    if (pos === null) return;
    $('lvlRange').value = String(pos);
    renderLevel();
  }
  // 使用者換的：畫、記住上次的等級、開始頁的 G.setup 跟著
  function pickLevel(pos) {
    var r = $('lvlRange');
    if (Number(r.value) === pos) return;
    r.value = String(pos);
    renderLevel();
    setSetting('level', levelIdAt(pos));
    readSetup();
  }
  function buildLevelSlider() {
    var n = AIX.LEVELS.length, box = $('lvl'), ticks = $('lvlTicks'), stops = $('lvlStops'), range = $('lvlRange');
    range.max = String(n);
    box.style.setProperty('--n', String(n));
    ticks.textContent = ''; stops.textContent = '';
    AIX.LEVELS.forEach(function (lv) {
      var k = document.createElement('span'); k.className = 'lvl-tick' + (lv.id === SJ_LEVEL ? ' sj' : ''); ticks.appendChild(k);
      var s = document.createElement('span'); s.className = 'lvl-stop';
      if (lv.id === SJ_LEVEL) s.className += ' sj'; // 神將那一格：黑漆金字小牌（renderLevel 照語言放）
      else s.setAttribute('data-i18n', lv.name);
      stops.appendChild(s);
    });
    range.addEventListener('input', function () {
      renderLevel();
      setSetting('level', levelIdAt(Number(range.value)));
      readSetup();
    });
    function end() { lvlDrag = null; box.classList.remove('dragging'); }
    box.addEventListener('pointerdown', function (e) {
      if (lvlDrag || (e.pointerType === 'mouse' && e.button !== 0)) return;
      var tr = $('lvlTrack').getBoundingClientRect();
      var thumb = e.clientY >= tr.top && e.clientY <= tr.bottom && Math.abs(e.clientX - levelThumbX()) <= LVL_GRAB;
      lvlDrag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, thumb: thumb, moved: false, dragging: false };
      if (e.pointerType === 'mouse') e.preventDefault(); // 滑鼠拖的時候不要選到字
    });
    box.addEventListener('pointermove', function (e) {
      var d = lvlDrag;
      if (!d || e.pointerId !== d.id) return;
      var dx = e.clientX - d.x0, dy = e.clientY - d.y0;
      if (Math.abs(dx) > LVL_TAP || Math.abs(dy) > LVL_TAP) d.moved = true;
      if (!d.dragging && d.thumb && Math.abs(dx) >= LVL_DRAG && Math.abs(dx) > Math.abs(dy)) {
        d.dragging = true;
        box.classList.add('dragging');
        try { box.setPointerCapture(e.pointerId); } catch (er) { /* 滑鼠拖出去也跟著 */ }
        range.focus({ preventScroll: true });
      }
      if (d.dragging) pickLevel(levelPosAt(e.clientX));
    });
    box.addEventListener('pointerup', function (e) {
      var d = lvlDrag;
      if (!d || e.pointerId !== d.id) return;
      if (!d.dragging && !d.moved) { range.focus({ preventScroll: true }); pickLevel(levelPosAt(e.clientX)); }
      end();
    });
    box.addEventListener('pointercancel', function (e) { if (lvlDrag && e.pointerId === lvlDrag.id) end(); });
  }

  // ------------------------------------------------------------ 神將（第 7 級，作者 2026-10-25；照設計稿 shenjiang-ui 第 4 版）
  // 書法字「神將」與印章「百萬」是 Yuji Syuku 的外框（index.html 開頭的 .sj-sprite：#sj-S 神、#sj-J 將、#sj-B 百、#sj-W 萬），金色漸層 #sjGold、飛白 #sjFb。
  // 英文介面不畫中文書法字：「Divine General」用宋體粗字＋金色漸層（.sj-t）；印章照樣是百萬。
  // 用在：開始頁滑桿的最後一格與上面的大字（renderLevel）、對局上方電腦那條的小框（renderSide）、開場字卡（showCard）、打贏的結算卡（renderEnd）
  var SJ_LEVEL = 7, SVG_NS = 'http://www.w3.org/2000/svg';
  var RM = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function motionOK() { return G.set.anim !== 'none' && !(RM && RM.matches); } // 系統的減少動態效果、設定的動畫「無」：不出字卡、小框不掃光
  function isSJ() { return G.bot !== null && G.level === SJ_LEVEL; }
  function svgEl(tag, attrs) {
    var e = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  // 書法字「神將」：一個 svg、兩個 <use>（金色漸層、飛白寫在屬性上）；讀屏與 textContent 是 <title> 的「神將」
  function sjCal() {
    var svg = svgEl('svg', { 'class': 'sj-cal', viewBox: '0 0 2000 1000', role: 'img', focusable: 'false' });
    var ti = svgEl('title'); ti.textContent = t('ai.level7');
    var g = svgEl('g', { fill: 'url(#sjGold)', mask: 'url(#sjFb)' });
    g.appendChild(svgEl('use', { href: '#sj-S' }));
    g.appendChild(svgEl('use', { href: '#sj-J', x: '1000' }));
    svg.appendChild(ti); svg.appendChild(g);
    return svg;
  }
  // 「神將」的字樣：中文＝書法字、英文＝金字
  function sjName() {
    if (I18N.getLang() !== 'en') return sjCal();
    var b = document.createElement('span'); b.className = 'sj-t'; b.textContent = t('ai.level7'); // span：上方那條的 .who b 有自己的字級
    return b;
  }
  // 印章「百萬」（朱文，作者 2026-10-25 改：原本是白文＝紅底白字）：字是朱色、外面一圈朱色細框（手刻的樣子，邊稍微不平），裡面不塗底（透明）。
  // 直式長方（寬：高＝0.56：1），「百」在上、「萬」在下。字型照舊是 Yuji Syuku 的 #sj-B／#sj-W；字另外描一圈同色的細邊，小尺寸時筆畫才不會太細。
  // 顏色 --seal（style.css）：印章一律落在黑漆／暗幕上（開場字卡的暗幕、結算卡的黑漆標題帶），用比較亮的朱色才看得清楚。裝飾用，讀屏不念
  var SEAL_FRAME = 'M30 33L182 27L381 34L528 29L535 300L528 642L532 969L380 976L171 967L27 972L23 650L32 322Z';
  function sealSvg() {
    var svg = svgEl('svg', { 'class': 'sj-seal', viewBox: '0 0 560 1000', 'aria-hidden': 'true', focusable: 'false' });
    svg.appendChild(svgEl('path', { 'class': 'sj-seal-frame', d: SEAL_FRAME, fill: 'none', style: 'stroke: var(--seal)', 'stroke-width': '30', 'stroke-linejoin': 'round' }));
    var g = svgEl('g', { 'class': 'sj-seal-ink', style: 'fill: var(--seal); stroke: var(--seal)', 'stroke-width': '14', 'stroke-linejoin': 'round' });
    g.appendChild(svgEl('use', { href: '#sj-B', transform: 'translate(55 48) scale(.45)' }));
    g.appendChild(svgEl('use', { href: '#sj-W', transform: 'translate(55 502) scale(.45)' }));
    svg.appendChild(g);
    return svg;
  }

  // 書法字一筆一筆寫出來（開場字卡，中文）：照設計稿 v4 的 SJInkEngine（神 9 筆、將 11 筆；筆畫中線照 Yuji 的字形手寫，座標同 #sj-S／#sj-J 的 1000×1000 格子）。
  // 每一筆有自己的「地盤」：字裡的每一點歸給「中線刷得到它（距離 ≤ 半寬）的最早那一筆」，都刷不到的歸給最近的那一筆——全部寫完＝整個字，一筆只露出自己那一塊。
  // 寫一筆時：沿中線畫到目前位置的粗筆刷（寬 × REVEAL）∩ 這一筆的地盤，再 source-in 疊上整張金字（金色漸層＋飛白），寫完的筆整塊地盤都顯示；之後一道光（source-atop）。
  // 地盤圖跟螢幕大小無關（每個字 OWN_R × OWN_R，畫的時候縮放；字的外框往外多算 1.5 格，邊緣才不會被縮放吃掉——最後一定 source-in 整張字，多出來的不會露出來）：
  // 第一次要用時算（約 60–120 ms）。開始頁停在神將時先用空檔（requestIdleCallback）一小段一小段算好，開場字卡就不會卡一下。
  // canvas 或 Path2D 不能用、或畫的時候出錯：字卡加 .ink-static，改成整個字淡入（index.html 的 .sj-static）。
  var SJ_INK = [
    [ // 神（9 筆：礻 4＋申 5；Yuji 的礻是點、橫撇、豎、點）
      [{ w: 80, p: [272, 100, 340, 112, 385, 150, 362, 212] }],
      [{ w: 74, p: [96, 285, 200, 290, 300, 280, 380, 266, 470, 290] }, { w: 70, p: [470, 290, 420, 336, 350, 410, 270, 500, 180, 595, 100, 660, 48, 700] }],
      [{ w: 66, p: [298, 430, 306, 520, 310, 640, 310, 760, 308, 890] }],
      [{ w: 66, p: [350, 470, 395, 520, 425, 565, 448, 612] }],
      [{ w: 70, p: [418, 378, 470, 395, 492, 450, 498, 530, 500, 612] }],
      [{ w: 66, p: [470, 345, 560, 322, 660, 318, 760, 315, 860, 318, 925, 352] }, { w: 74, p: [925, 352, 868, 385, 846, 470, 834, 560, 822, 645] }],
      [{ w: 56, p: [532, 474, 640, 466, 766, 486] }],
      [{ w: 62, p: [476, 608, 520, 638, 620, 630, 720, 622, 792, 628] }],
      [{ w: 78, p: [598, 82, 655, 140, 655, 260, 652, 420, 650, 600, 652, 780, 652, 925] }]
    ],
    [ // 將（11 筆：爿 4＋夕與點 4＋寸 3；照 KanjiVG 的日本筆順，爿 先寫右邊長豎）
      [{ w: 76, p: [292, 126, 340, 160, 356, 280, 356, 480, 352, 680, 346, 862] }],
      [{ w: 72, p: [160, 195, 216, 238, 214, 330, 196, 384] }, { w: 70, p: [130, 392, 180, 420, 250, 405, 326, 396] }],
      [{ w: 74, p: [108, 535, 200, 545, 318, 535] }],
      [{ w: 68, p: [226, 560, 222, 660, 190, 770, 142, 852] }],
      [{ w: 72, p: [536, 138, 548, 196, 480, 262, 410, 330] }],
      [{ w: 62, p: [570, 142, 680, 178, 780, 196, 850, 228] }, { w: 70, p: [850, 228, 770, 290, 690, 370, 600, 440, 520, 486, 450, 500, 392, 506] }],
      [{ w: 66, p: [512, 300, 580, 318, 640, 372, 700, 428, 752, 492] }],
      [{ w: 60, p: [488, 348, 515, 395, 536, 442] }],
      [{ w: 78, p: [404, 556, 600, 546, 800, 550, 896, 562] }],
      [{ w: 72, p: [668, 432, 682, 540, 690, 660, 690, 790, 662, 852] }, { w: 66, p: [662, 852, 600, 830, 528, 762] }],
      [{ w: 76, p: [482, 626, 540, 668, 596, 716] }]
    ]
  ];
  // 時間（毫秒，從字卡開始算）：W0–W1 寫字（每一筆＝FIX＋照中線長度分剩下的，兩個字中間停 GAP）；GL0–GL1 掃光。整張字卡 CARD_MS（style.css 的 .sj-card 動畫同一套時間）
  var CARD_MS = 2000, SJ_T = { W0: 250, W1: 1500, GAP: 60, FIX: 14, GL0: 1520, GL1: 1790 };
  var sjInk = (function () {
    var REVEAL = 1.7, OWN_R = 360;
    var cv = $('sjInk'), card = $('sjCard'), ok = false, plan = null, full = null, px = 0, raf = 0, t0 = 0, last = -1, safety = null, tmp = null;
    var own = null, job = null, idle = null, failNext = false;
    try { ok = typeof Path2D === 'function' && !!cv.getContext && !!cv.getContext('2d') && !!new Path2D('M0 0L1 1'); } catch (e) { ok = false; }
    function sample(p) {
      var pts = [], out, i, k;
      for (i = 0; i < p.length; i += 2) pts.push([p[i], p[i + 1]]);
      out = [pts[0]];
      for (i = 0; i < pts.length - 1; i++) {
        var a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
        var n = Math.max(1, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / 6));
        for (k = 1; k <= n; k++) {
          var u = k / n, u2 = u * u, u3 = u2 * u, q = [0, 0];
          for (var j = 0; j < 2; j++) q[j] = 0.5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u3);
          out.push(q);
        }
      }
      return out;
    }
    function makePlan() {
      var list = [], total = 0;
      SJ_INK.forEach(function (ch, ci) {
        ch.forEach(function (st, si) {
          var segs = st.map(function (s) {
            var q = sample(s.p), L = [0];
            for (var i = 1; i < q.length; i++) L.push(L[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
            return { w: s.w, q: q, L: L, len: L[L.length - 1] };
          });
          var len = segs.reduce(function (a, s) { return a + s.len; }, 0);
          list.push({ ch: ci, k: si, segs: segs, len: len }); total += len;
        });
      });
      var ms = SJ_T.W1 - SJ_T.W0 - SJ_T.GAP - SJ_T.FIX * list.length, at = SJ_T.W0;
      list.forEach(function (s, i) {
        if (i > 0 && s.ch !== list[i - 1].ch) at += SJ_T.GAP;
        s.t0 = at; at += SJ_T.FIX + ms * s.len / total; s.t1 = at;
      });
      return list;
    }
    // 地盤：一個字一個工作（ci），一列一列算（y），算完的列寫進 idx（每一點歸給第幾筆，-1＝不在字裡）；兩個字都算完才做成每一筆一張 canvas
    function startJob() {
      if (!plan) plan = makePlan();
      job = { ci: 0, y: 0, R: OWN_R, chars: [], outs: [[], []], bc: 0 };
      prepChar();
    }
    function prepChar() {
      var R = job.R, ci = job.ci, g = document.createElement('canvas'); g.width = g.height = R;
      var gx = g.getContext('2d', { willReadFrequently: true }), path = new Path2D($(ci ? 'sj-J' : 'sj-S').getAttribute('d'));
      gx.setTransform(R / 1000, 0, 0, R / 1000, 0, 0); gx.fill(path);
      gx.lineWidth = 3 * 1000 / R; gx.lineJoin = 'round'; gx.stroke(path); // 往外多算 1.5 格
      var S = plan.filter(function (s) { return s.ch === ci; });
      job.cur = { gd: gx.getImageData(0, 0, R, R).data, idx: new Int8Array(R * R), n: S.length,
        pts: S.map(function (s) { var a = []; s.segs.forEach(function (sg) { var h = sg.w / 2; sg.q.forEach(function (q) { a.push(q[0], q[1], h); }); }); return a; }) };
    }
    function rows(until) {
      var R = job.R, sc = 1000 / R, c = job.cur;
      while (job.ci < 2) {
        for (; job.y < R; job.y++) {
          var y = job.y;
          for (var x = 0; x < R; x++) {
            var i = y * R + x;
            if (c.gd[i * 4 + 3] < 1) { c.idx[i] = -1; continue; }
            var X = (x + 0.5) * sc, Y = (y + 0.5) * sc, own2 = 0, best = 1e9;
            for (var k = 0; k < c.pts.length; k++) {
              var a = c.pts[k], m = 1e9;
              for (var j = 0; j < a.length; j += 3) { var dx = a[j] - X, dy = a[j + 1] - Y, d = Math.sqrt(dx * dx + dy * dy) - a[j + 2]; if (d < m) m = d; }
              if (m <= 0) { own2 = k; break; }
              if (m < best) { best = m; own2 = k; }
            }
            c.idx[i] = own2;
          }
          if (until && until()) { job.y++; return false; }
        }
        job.chars.push(c); job.ci++; job.y = 0;
        if (job.ci < 2) { prepChar(); c = job.cur; } // 換下一個字（同一次呼叫裡接著算，要換成那個字的資料）
      }
      // 每一筆一張 canvas（一筆一筆做：空檔裡算的時候每做完一張就看一下時間）
      for (; job.bc < 2; job.bc++) {
        var c2 = job.chars[job.bc], outs = job.outs[job.bc];
        while (outs.length < c2.n) {
          var k2 = outs.length, cvs = document.createElement('canvas'); cvs.width = cvs.height = R;
          var x2 = cvs.getContext('2d'), im = x2.createImageData(R, R);
          for (var i2 = 0; i2 < c2.idx.length; i2++) if (c2.idx[i2] === k2) im.data[i2 * 4 + 3] = 255;
          x2.putImageData(im, 0, 0); outs.push(cvs);
          if (until && until()) return false;
        }
      }
      own = job.outs;
      job = null;
      return true;
    }
    function owners() {
      if (own) return own;
      cancelIdle();
      if (!job) startJob();
      rows(null);
      return own;
    }
    function cancelIdle() {
      if (idle === null) return;
      if (window.cancelIdleCallback && typeof idle === 'number' && idle > 0) cancelIdleCallback(idle); else clearTimeout(-idle);
      idle = null;
    }
    // 開始頁停在神將（中文）：用空檔先把地盤算好（每一小段最多約 8 毫秒）
    function warm() {
      if (!ok || own || idle !== null) return;
      function step(dl) {
        idle = null;
        try {
          if (!job) startJob();
          var tEnd = performance.now() + 8;
          var done = rows(function () { return performance.now() > tEnd || (dl && dl.timeRemaining ? dl.timeRemaining() < 2 : false); });
          if (!done) sched();
        } catch (e) { job = null; ok = false; }
      }
      function sched() { idle = window.requestIdleCallback ? requestIdleCallback(step, { timeout: 500 }) : -setTimeout(step, 16); }
      sched();
    }
    function ease(u) { return 0.5 * u + 0.5 * u * u * (3 - 2 * u); }
    // 整張金字：每個字自己的金色漸層（＝#sjGold：字的上下範圍 8%→92%），再用 destination-out 刷掉飛白（照 #sjFbP 的線；大字時濃度乘 0.55）
    var GLYPH_H = [866, 768];
    function makeFull() {
      var c = document.createElement('canvas'), x;
      c.width = px; c.height = px / 2; x = c.getContext('2d');
      x.setTransform(px / 2000, 0, 0, px / 2000, 0, 0);
      ['sj-S', 'sj-J'].forEach(function (id, i) {
        var h = GLYPH_H[i], gr = x.createLinearGradient(0, 500 - h / 2, 0, 500 + h / 2);
        gr.addColorStop(0.08, '#f2d27a'); gr.addColorStop(0.92, '#c9a44a');
        x.save(); x.translate(i * 1000, 0); x.fillStyle = gr; x.fill(new Path2D($(id).getAttribute('d'))); x.restore();
      });
      try {
        var lines = [].map.call(document.querySelectorAll('#sjFbP path'), function (e) {
          return { y: +/M0 ([\d.]+)/.exec(e.getAttribute('d'))[1], w: +e.getAttribute('stroke-width'), op: +e.getAttribute('stroke-opacity'),
            dash: e.getAttribute('stroke-dasharray').split(/[\s,]+/).map(Number), off: +e.getAttribute('stroke-dashoffset') };
        });
        x.globalCompositeOperation = 'destination-out'; x.rotate(-9 * Math.PI / 180); x.lineCap = 'round';
        for (var ti = -1; ti <= 1; ti++) for (var tj = -1; tj <= 4; tj++) lines.forEach(function (l) {
          x.setLineDash(l.dash); x.lineDashOffset = l.off; x.lineWidth = l.w; x.strokeStyle = 'rgba(0,0,0,' + (l.op * 0.55) + ')';
          x.beginPath(); x.moveTo(ti * 2000, tj * 420 + l.y); x.lineTo(ti * 2000 + 2000, tj * 420 + l.y); x.stroke();
        });
      } catch (e) { /* 飛白畫不出來就只有金字 */ }
      return c;
    }
    // 寫到 ms 為止的遮罩（照 SJInkEngine.drawMask；地盤圖從 OWN_R 縮放到這一張的大小）
    function drawMask(x, ms) {
      var r = px / 2, s = px / 2000, o2 = owners();
      plan.forEach(function (st) {
        if (ms <= st.t0) return;
        var o = o2[st.ch][st.k];
        if (ms >= st.t1) { x.drawImage(o, st.ch * r, 0, r, r); return; }
        var left = st.len * ease((ms - st.t0) / (st.t1 - st.t0)), tc = tmp.getContext('2d');
        tc.setTransform(1, 0, 0, 1, 0, 0); tc.globalCompositeOperation = 'source-over'; tc.clearRect(0, 0, r, r);
        tc.setTransform(s, 0, 0, s, 0, 0); tc.strokeStyle = '#000'; tc.lineCap = 'round'; tc.lineJoin = 'round';
        for (var i = 0; i < st.segs.length && left > 0.5; i++) {
          var g = st.segs[i], q = g.q, L = g.L, upto = Math.min(left, g.len), j;
          tc.lineWidth = g.w * REVEAL; tc.beginPath(); tc.moveTo(q[0][0], q[0][1]);
          for (j = 1; j < q.length && L[j] <= upto; j++) tc.lineTo(q[j][0], q[j][1]);
          if (j < q.length && upto > L[j - 1]) { var f = (upto - L[j - 1]) / (L[j] - L[j - 1]); tc.lineTo(q[j - 1][0] + f * (q[j][0] - q[j - 1][0]), q[j - 1][1] + f * (q[j][1] - q[j - 1][1])); }
          tc.stroke(); left -= g.len;
        }
        tc.setTransform(1, 0, 0, 1, 0, 0); tc.globalCompositeOperation = 'destination-in'; tc.drawImage(o, 0, 0, r, r); tc.globalCompositeOperation = 'source-over';
        x.drawImage(tmp, st.ch * r, 0);
      });
    }
    function draw(ms) {
      if (failNext) { failNext = false; throw new Error('ink test failure'); }
      if (!px || !full) return;
      var x = cv.getContext('2d'), s = px / 2000;
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.clearRect(0, 0, cv.width, cv.height);
      if (ms >= SJ_T.W1) x.drawImage(full, 0, 0);
      else {
        drawMask(x, ms);
        x.globalCompositeOperation = 'source-in'; x.drawImage(full, 0, 0);
      }
      if (ms > SJ_T.GL0 && ms < SJ_T.GL1) { // 一道光掃過字（只落在字上）
        var u = (ms - SJ_T.GL0) / (SJ_T.GL1 - SJ_T.GL0), cx = (-400 + u * 2800) * s;
        x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-atop';
        var sg = x.createLinearGradient(cx - 260 * s, 0, cx + 260 * s, px * 0.18);
        sg.addColorStop(0, 'rgba(255,246,220,0)'); sg.addColorStop(0.5, 'rgba(255,246,220,.9)'); sg.addColorStop(1, 'rgba(255,246,220,0)');
        x.fillStyle = sg; x.fillRect(0, 0, cv.width, cv.height);
      }
      x.globalCompositeOperation = 'source-over';
      last = ms;
    }
    function toStatic() { stopLoop(); card.classList.add('ink-static'); }
    function safe(ms) { try { draw(ms); return true; } catch (e) { toStatic(); return false; } }
    function stopLoop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (safety) clearTimeout(safety);
      safety = null;
    }
    function tick() {
      raf = 0;
      var ms = performance.now() - t0;
      if (!safe(Math.min(ms, SJ_T.GL1))) return;
      if (ms < SJ_T.GL1) raf = requestAnimationFrame(tick);
    }
    return {
      // 字的框寬（CSS px）：大小變了才重設解析度、重畫整張金字（播放中就馬上重畫目前這一幀）
      size: function (w) {
        if (!ok) return;
        try {
          var d = Math.min(3, window.devicePixelRatio || 1), p = Math.max(4, Math.round(w * d / 2) * 2);
          if (p === px && full) return;
          px = p; cv.width = p; cv.height = p / 2;
          if (!tmp) tmp = document.createElement('canvas');
          tmp.width = tmp.height = p / 2;
          full = makeFull();
          if (last >= 0) safe(last);
        } catch (e) { ok = false; toStatic(); }
      },
      start: function () {
        stopLoop();
        last = -1;
        card.classList.toggle('ink-static', !ok);
        if (!ok) return;
        try { if (!plan) plan = makePlan(); owners(); } catch (e) { toStatic(); return; }
        t0 = performance.now();
        if (!safe(0)) return;
        raf = requestAnimationFrame(tick);
        // requestAnimationFrame 慢下來或停了（分頁在背景）：寫字的時間到了還沒寫完就直接畫完整的字
        safety = setTimeout(function () { safety = null; if (last < SJ_T.W1) safe(SJ_T.W1); }, SJ_T.W1 + 40);
      },
      stop: function () { stopLoop(); },
      warm: warm,
      // 測試用：停在第 ms 毫秒那一幀、讀狀態、下一幀故意出錯、丟掉算好的地盤
      seek: function (ms) { stopLoop(); if (ok) { if (!plan) plan = makePlan(); safe(ms); } },
      state: function () { return { ok: ok, own: !!own, job: !!job, idle: idle !== null, last: last, running: !!raf, w: cv.width, h: cv.height, px: px }; },
      failNext: function () { failNext = true; },
      reset: function () { cancelIdle(); own = null; job = null; }
    };
  })();

  // 開場字卡（每一盤跟神將下的開始時；「再來一盤」也出；接著下的盤不出）：疊在棋盤那一列上 2.0 秒，長度固定（不跟動畫速度的慢／快）。
  // 字卡開著時：人不能下（onCell 不收）；電腦先走時照樣開始想（神將一步要想幾秒，字卡的 2 秒先用掉），想好了也等字卡收起來才走（G.afterCard）。
  // 點一下（字卡上）、Esc／Enter／空白鍵跳過。減少動態效果（系統）或動畫「無」：不出字卡，小框也不掃光
  // 跳過字卡以後 CARD_GUARD_MS 內點棋盤不算（點兩下：第一下跳過、第二下不能翻子）；字卡出來 CARD_GUARD_MS 內點字卡、按鍵也不算跳過（「再來一盤」點兩下或按兩下 Enter，第二下不能跳過新的字卡）
  var CARD_GUARD_MS = 500, cardDown = {}, swallowKey = null;
  var CARD_KEYS = { Escape: 1, Enter: 1, ' ': 1, Spacebar: 1 };
  function cardWanted() { return isSJ() && motionOK(); }
  function placeCard() {
    var card = $('sjCard'), row = document.querySelector('.board-row').getBoundingClientRect(), en = I18N.getLang() === 'en';
    var W = Math.round(Math.min(row.width * 0.76, row.height * 1.45, 760));
    card.style.setProperty('--W', W + 'px');
    card.style.setProperty('--S2', Math.round(Math.min(row.height * 1.02, row.width * 1.1)) + 'px');
    // 印章（直式，高 ss、寬 0.56 ss）：中文蓋在「將」右下角空著的地方（將的格子 x 0.74–1、y 0.62 以下沒有筆畫＝字框的 x 0.87–1 W、y 0.31–0.5 W）；英文蓋在字的右下方。
    // 剪影照棋盤那一列的寬算大小時（直的手機：列高 ≥ 列寬的 1.08 倍）那一角剛好是馬的胸口邊緣，印章壓在邊上很亂：改蓋在將的右下方、字框底下一點（照 9 種尺寸量過，印章整個在剪影外、不壓到字）
    var ss = Math.round(W * 0.2), tall = row.height * 1.02 >= row.width * 1.1;
    card.style.setProperty('--ss', ss + 'px');
    card.style.setProperty('--sw', Math.round(ss * 0.56) + 'px');
    card.style.setProperty('--sx', Math.round(en ? W * 0.9 : W * 0.94) + 'px');
    card.style.setProperty('--sy', Math.round(en ? W * 0.25 + W * 0.118 * 0.62 + ss * 0.55 : W * (tall ? 0.64 : 0.43)) + 'px');
    if (!en) sjInk.size(W);
  }
  function showCard() {
    var card = $('sjCard'), en = I18N.getLang() === 'en';
    G.card = true;
    card.className = 'sj-card' + (en ? ' en' : '') + (document.querySelector('#sjSil path') ? ' sil-on' : '');
    card.querySelector('.bname').textContent = '';
    if (en) { // 英文：金字＋掃光那一層（同一行字疊在上面，只落在字上）
      var b = document.createElement('b'), a = document.createElement('span'), sw = document.createElement('span');
      a.className = 'sj-t'; a.textContent = t('ai.level7');
      sw.className = 'sj-t sw'; sw.textContent = t('ai.level7'); sw.setAttribute('aria-hidden', 'true');
      b.appendChild(a); b.appendChild(sw);
      card.querySelector('.bname').appendChild(b);
    }
    card.hidden = false;
    placeCard();
    void card.offsetWidth; // 重新觸發動畫（再來一盤）
    card.classList.add('run');
    if (!en) sjInk.start();
    G.cardN = (G.cardN || 0) + 1;
    G.cardAt = Date.now();
    G.cardTimer = setTimeout(function () { finishCard('timer'); }, CARD_MS);
  }
  // 收起字卡、不開始下（換盤、回首頁、認輸、分出勝負）
  function stopCard() {
    clearTimeout(G.cardTimer);
    G.cardTimer = null;
    G.afterCard = null;
    var card = $('sjCard');
    card.hidden = true;
    card.classList.remove('run');
    sjInk.stop();
    G.card = false;
  }
  // 字卡跑完或跳過：開始下——小框掃一次金光；電腦已經想好的那一步現在才走。
  // how：'skip'＝點一下或按鍵跳過（之後 CARD_GUARD_MS 內點棋盤不算：點兩下的第二下、Enter 的那一下）；'timer'＝自己收起（手指還按在字卡上才擋）
  function finishCard(how) {
    if (!G.card) return;
    var after = G.afterCard;
    stopCard();
    G.cardEndAt = how === 'skip' || cardPressed() ? Date.now() : 0;
    sweepCap();
    if (G.page === 'game') render();
    if (after) after();
  }
  function cardPressed() { for (var k in cardDown) return true; return false; }
  $('sjCard').querySelector('.seal-at').appendChild(sealSvg());
  function cardFresh() { return Date.now() - (G.cardAt || 0) < CARD_GUARD_MS; }
  $('sjCard').addEventListener('click', function () { if (!cardFresh()) finishCard('skip'); });
  $('sjCard').addEventListener('pointerdown', function (e) { cardDown[e.pointerId] = 1; });
  ['pointerup', 'pointercancel'].forEach(function (n) { window.addEventListener(n, function (e) { delete cardDown[e.pointerId]; }, true); });
  // 鍵盤：只在對局頁（設定頁開著時字卡照樣跑，Enter 照樣給設定頁用）。跳過以後那個鍵按著不放的連發（e.repeat）一律吞掉，放開才算完
  document.addEventListener('keydown', function (e) {
    if (!CARD_KEYS[e.key]) return;
    if (e.repeat && (swallowKey || (G.card && G.page === 'game'))) { e.preventDefault(); e.stopPropagation(); return; }
    if (!G.card || G.page !== 'game') return;
    e.preventDefault();
    if (cardFresh()) return; // 字卡剛出來（「再來一盤」按兩下 Enter 的第二下）：不算跳過
    swallowKey = e.key;
    finishCard('skip');
  }, true);
  document.addEventListener('keyup', function (e) { if (swallowKey && (e.key === swallowKey || CARD_KEYS[e.key])) swallowKey = null; }, true);
  window.addEventListener('blur', function () { swallowKey = null; });
  // 上方那條的神將小框掃一次金光（字卡收起時；沒有字卡時開局就掃）。renderSide 每次重畫都會重做小框：記下開始的時間，重做時接著掃剩下的
  var SWEEP_MS = 900;
  function sweepCap() {
    if (!isSJ() || !motionOK()) return;
    G.sweepAt = Date.now();
    G.sweepN = (G.sweepN || 0) + 1;
    var cap = document.querySelector('#game .sj-capbox');
    if (cap) { cap.classList.remove('sweep'); cap.style.removeProperty('--sd'); void cap.offsetWidth; cap.classList.add('sweep'); }
  }
  function sjCapBox() {
    var cap = document.createElement('span');
    cap.className = 'sj-capbox';
    cap.setAttribute('role', 'img');
    cap.setAttribute('aria-label', t('ai.level7'));
    var nm = sjName();
    if (nm.tagName.toLowerCase() === 'svg') nm.setAttribute('aria-hidden', 'true');
    cap.appendChild(nm);
    var dt = G.sweepAt ? Date.now() - G.sweepAt : SWEEP_MS;
    if (dt < SWEEP_MS && motionOK()) { cap.classList.add('sweep'); cap.style.setProperty('--sd', (-dt) + 'ms'); }
    return cap;
  }
  // 讀屏：每一盤跟神將下的開始時念一次「對手：神將」（字卡給眼睛看；沒有字卡時也念）。先清空、下一刻再寫，「再來一盤」同一句也會再念
  function saySJ() {
    var el = $('sjSay'), gen = G.gen;
    el.textContent = '';
    if (!isSJ()) return;
    setTimeout(function () { if (gen === G.gen) { el.textContent = t('sj.say'); G.sayN = (G.sayN || 0) + 1; } }, 50);
  }

  function applyLang() {
    if (G.card) finishCard('skip'); // 神將的開場字卡開著時換語言：字卡當成跳過（字卡上的字是照開始時的語言畫的）
    I18N.apply();
    document.documentElement.lang = I18N.getLang() === 'en' ? 'en' : 'zh-Hant';
    document.title = t('app.title');
    renderLevel();
    $('verLine').textContent = t('settings.version', { v: window.BANQI_VERSION || '' });
    renderAbout();
    readSetup();
    check('lang', I18N.getLang());
    if (G.state && G.page === 'game') { render(); renderEnd(); layoutBoard(); }
    else if (G.state) { render(); renderEnd(); }
    renderProfileBtn();
    if (G.page === 'records') renderRecords();
    if (G.page === 'profiles') renderProfiles();
    if (G.page === 'replay') window.BanqiReplay.render();
  }

  function init() {
    if (MOVED_TO) { moveAway(); return; } // 搬家版：不建帳號、不開棋盤，直接帶著紀錄轉到新網址
    navInit(); // 上一頁（手機的返回鍵）：這一筆＝開始頁 d 0
    G.set = readSettings();
    SND.setEnabled(G.set.sound === 'on');
    MUS.setStyle(G.set.musicStyle);
    MUS.setEnabled(G.set.music === 'on');
    GS.initProfiles(t('profile.defaultName')); // 第一次開：建預設帳號（名字用現在的語言）
    GS.profileList().forEach(function (p) { GS.achSync(p.id); }); // 成就：照現有的紀錄回推（開新版第一次開頁、別的視窗下完的盤），不出結算卡那一行
    G.colMode = G.set.colDefault;
    // 棋局回放（replay.js）：換頁、時間與等級的寫法、返回紀錄頁由這裡給
    window.BanqiReplay.init({ showPage: showPage, back: closeReplay, navBack: navBack, whenText: whenText, levelName: levelName, timeOf: GS.timeOf,
      colMode: function () { return G.colMode; } });
    applyLook();
    if (MQ) {
      var onScheme = function () { if (G.set.scheme === 'auto') applyLook(); };
      if (MQ.addEventListener) MQ.addEventListener('change', onScheme); else if (MQ.addListener) MQ.addListener(onScheme);
    }
    buildFontSeg();
    buildBoard();
    check('drawPlies', G.set.drawPlies);
    buildLevelSlider();
    setLevelUI(G.set.level);
    applyLang();
    syncSettingsForm();
    document.querySelectorAll('#start input[type="radio"]').forEach(function (el) {
      el.addEventListener('change', function () {
        if (el.name === 'drawPlies') setSetting('drawPlies', Number(el.value));
        else readSetup();
      });
    });
    document.querySelectorAll('#settings input[type="radio"]').forEach(function (el) { el.addEventListener('change', onSettingInput); });
    $('setBtnStart').addEventListener('click', openSettings);
    $('setBtnGame').addEventListener('click', openSettings);
    $('setBack').addEventListener('click', function () { navBack(closeSettings); });
    $('aboutBtn').addEventListener('click', openAbout);
    $('aboutBack').addEventListener('click', function () { navBack(closeAbout); });
    $('teachBtn').addEventListener('click', openTeach);
    $('teachBack').addEventListener('click', function () { navBack(closeTeach); });
    $('teachTocBtn').addEventListener('click', function () { navBack(closeTeach); }); // 一章的「目錄」：一章的上一頁就是目錄
    // 開始頁那一列：規則｜技巧｜教學（教學跟設定頁的「教學」是同一頁，openTeach 記下從哪一頁進來）
    $('rulesBtn').addEventListener('click', openRules);
    $('rulesBack').addEventListener('click', function () { navBack(closeRules); });
    $('tipsBtn').addEventListener('click', openTips);
    $('tipsBack').addEventListener('click', function () { navBack(closeTips); });
    $('teachHomeBtn').addEventListener('click', openTeach);
    // 閱讀列的字體大小（四頁各一組，一起換）
    document.querySelectorAll('.read-size button[data-rs]').forEach(function (b) {
      b.addEventListener('click', function () { setReadSize(b.getAttribute('data-rs')); });
    });
    syncReadSize();
    $('updatePill').addEventListener('click', function () { location.reload(); });
    watchSW();
    $('goBtn').addEventListener('click', function () { readSetup(); startGame(G.setup); });
    $('recBtn').addEventListener('click', recommend);
    $('stopBtn').addEventListener('click', function () {
      var s = G.state;
      if (G.over || G.busy || !s || !s.chain || !isHuman(s.turn)) return;
      play({ type: 'stop' });
    });
    // 認輸：點一下開確認框（手指、滑鼠、鍵盤、讀屏都是 click）
    ['bottom', 'top'].forEach(function (k) {
      RESIGNS[k].addEventListener('click', function () { askResign(k); });
    });
    G.intel = loadSettings().intel !== 'hidden';
    renderIntel();
    $('intelBtn').addEventListener('click', function () { setIntel(!G.intel); });
    $('revealBtn').addEventListener('click', reveal);
    $('againBtn').addEventListener('click', function () { startGame(G.setup); });
    $('homeBtn').addEventListener('click', navHome);
    window.addEventListener('resize', scheduleLayout);
    window.addEventListener('orientationchange', scheduleLayout);
    window.addEventListener('resize', fitStartBar); // 開始頁標題那一列：寬度變了重新挑放得下的樣子
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitStartBar); // 字型載好以後字寬會變
    // 帳號、紀錄（第二步 b-2）
    $('profileBtn').addEventListener('click', openProfiles);
    $('recordsBtn').addEventListener('click', openRecords);
    $('recBack').addEventListener('click', function () { navBack(closeRecords); });
    $('profBack').addEventListener('click', function () { navBack(closeProfiles); });
    document.querySelectorAll('input[name="recMode"]').forEach(function (el) { el.addEventListener('change', renderRecords); });
    $('exportBtn').addEventListener('click', exportBackup);
    $('importBtn').addEventListener('click', function () { $('importFile').value = ''; $('importFile').click(); });
    $('importFile').addEventListener('change', function () { var f = this.files && this.files[0]; if (f) importFile(f); });
    // 搬家（設定頁「紀錄搬家」）
    $('mvExport').addEventListener('click', devExport);
    $('mvCopy').addEventListener('click', devCopy);
    $('mvImport').addEventListener('click', function () { $('mvFile').value = ''; $('mvFile').click(); });
    $('mvFile').addEventListener('change', function () { var f = this.files && this.files[0]; if (f) devImportFile(f); });
    $('mvPasteGo').addEventListener('click', devPaste);
    $('profAdd').addEventListener('click', function () { openProfForm(''); });
    $('profCancel').addEventListener('click', function () { closeProfForm(); $('profAdd').focus(); });
    $('profForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var name = $('profNameInput').value;
      if (profEditing) GS.renameProfile(profEditing, name);
      else { var p = GS.addProfile(name || t('profile.newName', { n: GS.profileList().length + 1 })); if (p) GS.setCurrent(p.id); } // 新增後直接切過去（五子棋也是）
      closeProfForm();
      afterProfileChange();
      $('profAdd').focus();
    });
    renderProfileBtn();
    var done = takeDevDone(); // 剛匯入整台紀錄、重新載入回來：說一聲（＋加到主畫面的說明），按好再問接著下
    if (HASH_IMPORT !== null) devFromHash(HASH_IMPORT); // 搬家網址帶來的紀錄：先問要不要搬進來／合併（不要＝接著問要不要接著下）
    else if (done) devWelcome(done);
    else devNext(); // 上次帶來還沒選的紀錄（banqi.pendingImport）：再問一次；沒有就問上一盤要不要接著下
  }

  init();

  // 測試用的小門：只在網址帶 ?test=1、而且 index.html 的 BANQI_RELEASE 不是 true 時掛上
  if (TEST) {
    window.__banqiApp = {
      G: G, E: E, AI: AI, MS: MS, EGW: EGW, EXP: EXP,
      start: function (o) { var s = {}; Object.keys(G.setup).forEach(function (k) { s[k] = G.setup[k]; }); Object.keys(o || {}).forEach(function (k) { s[k] = o[k]; }); startGame(s); },
      tap: onCell,
      setSpeed: function (f) { speed = f; },
      layoutBoard: layoutBoard,
      hiddenCounts: function () { return hiddenCounts(E.publicView(G.state)); },
      setIntel: setIntel,
      FONTS: FONTS,
      GS: GS, RT: RT, RESUME_KEY: RESUME_KEY, TAB_ID: TAB_ID, saveResume: function () { saveResume(); }, readResume: function () { var r = readResume(); return r ? (r.busy ? 'busy' : r.o.ts) : null; },
      remeasureBars: remeasureBars,
      render: render,
      DEFAULTS: DEFAULTS,
      SND: SND,
      MUS: MUS,
      fitStartBar: fitStartBar, BAR_FITS: BAR_FITS,
      dangerSquares: dangerSquares,
      // 上一頁：現在幾層、每一層是哪一頁、history 那一筆的層數、是不是還在退
      nav: function () { return { d: NAV.stack.length, pages: NAV.stack.map(function (x) { return x.page; }), hd: NAV.hd, wait: NAV.wait, state: history.state, sid: NAV.sid }; },
      // 關於頁、有新版本：假裝某個地方回報了版本號 v（回傳有沒有出膠囊）、看過的版本號
      renderAbout: renderAbout, seenVersion: seenVersion, versionLog: function () { return versionLog.slice(); },
      // 匯出／匯入：最後一次匯出的 { name, text }、匯入一段文字（跟選檔案一樣跑完、出那一句）
      lastExport: function () { return lastExport; }, exportBackup: exportBackup, importText: function (text) { return importDone(GS.importText(text)); }, importMsg: importMsg,
      // 搬家：信封、匯出／複製（最後一次的 { name, text }）、匯入一段文字（設定頁的匯入）、網址的 #import=、搬家版要轉去的網址
      dev: { envelope: devEnvelope, exportFile: devExport, copy: devCopy, last: function () { return lastDev; }, importText: devImportText, fromHash: devFromHash,
        summaryText: devSummaryText, movedUrl: function () { return movedUrl; }, hashImport: function () { return HASH_IMPORT; }, MOVED_TO: MOVED_TO,
        frozen: function () { return FROZEN; }, lastRestore: function () { return lastRestore; }, a2hsText: a2hsText },
      // 神將（第 7 級）：開場字卡的狀態、書法字寫到哪一幀、跳過
      sjInk: sjInk, finishCard: function () { finishCard('timer'); }, CARD_MS: CARD_MS, endGame: endGame, // endGame：測試假裝電腦認輸（打贏神將的結算卡）
      cardState: function () { var c = $('sjCard'); return { card: !!G.card, hidden: c.hidden, run: c.classList.contains('run'), en: c.classList.contains('en'), n: G.cardN || 0,
        timer: !!G.cardTimer, after: !!G.afterCard, sweepN: G.sweepN || 0, sayN: G.sayN || 0 }; }
    };
  }
})();
