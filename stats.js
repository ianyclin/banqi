/*
 * 暗棋：本機帳號與紀錄（第二步 b-2）。寫法參考五子棋的 stats.js（帳號 gomoku.profiles.v1、紀錄 gomoku.games.v1、同一個 ts 只留一筆），
 * 但不共用程式：暗棋自己一份，存在自己的鍵。
 *
 * 帳號 banqi.profiles.v1：{ v: 1, current, defaultId, list: [{ id, name, created, rating? }] }，最多 8 個；一定有一個（第一次開頁時建預設帳號）。
 *   rating（積分，rating.js）：{ classic: { r, games, badge }, chain: { r, games, badge } }，每種玩法各自；沒有這一欄或少一種玩法＝那種玩法還沒計分（起始 1000）。
 *   改名留著積分；刪帳號連同積分一起刪（跟紀錄一樣）。
 *   achievements（成就，2026-10-25）：{ 成就 id: 解鎖時間（ms） }；沒有這一欄＝一個都還沒有。不認得的 id 照樣留著。見下面「成就」那一段。
 *   帳號上不認得的欄位（之後的版本加的）讀寫時原樣留著。
 * 設定（banqi.settings.v1）是整台裝置共用的，不分帳號。
 * 紀錄 banqi.games.v1：每盤下完一筆，最多留 500 筆（最舊的先丟）。欄位：
 *   ts（開局時間，也是去重鍵：同一盤只留一筆）、at（結束時間）、pid（記在哪個帳號）、mode 'classic'|'chain'、
 *   opp 'ai'|'pvp'、level 1–7（7＝神將，2026-10-25 加；兩人同機是 null）、color 'r'|'b'|null（我的顏色；兩人同機＝下方玩家的顏色）、
 *   result 'win'|'loss'|'draw'（我的角度；兩人同機＝下方玩家的角度）、reason 'noPieces'|'noMoves'|'resign'|'drawPlies'|'repetition'、
 *   plies 步數（引擎的 ply）、drawPlies 這盤的平手步數。
 *   計分的盤（跟電腦下、認得的等級）另有 elo: { before, after, delta, opp }（賽前、賽後積分、加減、電腦的積分）；
 *   接著下時按「不要了」算輸的盤：reason 'resign'＋abandon: true（reason 不另開新值：舊版的 validGame 會把不認得的 reason 丟掉）。
 * 棋譜 banqi.recs.v1（棋局回放，2026-10-25）：{ v: 1, recs: { '<ts>': { pid, at, me, text, af? } } }，每盤下完存一份整盤的棋譜（引擎的 encodeRecord，
 *   含開局排法；下完了才存，所以蓋著的子看得到）。每個帳號只留最近 50 盤的棋譜（照 at），更早的盤紀錄照留、棋譜丟掉。
 *   me＝這個帳號是引擎的哪一位（0 先手／1 後手；兩人同機＝下方玩家）；af＝這一盤的 achFacts（存的時候算一次，回推成就不必每次重播）。
 *   不放進 banqi.games.v1 的理由：一盤的棋譜約 1–4 KB（紀錄一筆約 0.2 KB），放進去整串紀錄會大十倍以上，每次 loadGames 都要讀；
 *   v0.1.8 以前的 stats.js 不認得這個鍵、不會動它（放在紀錄裡的話：它的 validGame 只篩不重建，load／save 留得住；但它記同一個 ts 時 upsert 整筆換掉，欄位就沒了）；
 *   存滿（QuotaExceededError）時先丟最舊的棋譜，紀錄與帳號永遠比棋譜優先（writeJSON）。不認得的欄位（之後的版本加的）照樣留著。
 * 匯出／匯入（2026-10-25）：exportText／importText，備份檔的樣子與合併規則見下面「匯出、匯入」那一段與 README「匯出／匯入」。
 * 搬家（2026-12-12）：devEnvelope／devParse／devWrite／devMerge／devEncode／devDecode，整台裝置的紀錄（含設定、沒下完的盤）、整台覆蓋或合併；見最下面「搬家」那一段。
 * 這裡全是純函式＋localStorage 的讀寫，不碰 DOM。
 */
(function (root) {
  'use strict';
  var PKEY = 'banqi.profiles.v1', GKEY = 'banqi.games.v1', RKEY = 'banqi.recs.v1', MAX_RECS = 50;
  var MAX_PROFILES = 8, MAX_GAMES = 500, NAME_MAX = 12;
  var MODES = ['classic', 'chain'], LEVELS = [1, 2, 3, 4, 5, 6, 7]; // ＝ ai.js 的 LEVELS 的 id（test.js 核對）
  var REASONS = ['noPieces', 'noMoves', 'resign', 'drawPlies', 'repetition'];

  function readJSON(key, dflt) {
    try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v === null ? dflt : v; } catch (e) { return dflt; }
  }
  // 存滿（QuotaExceededError）時：紀錄與帳號優先——先丟最舊的一份棋譜（banqi.recs.v1）再存一次，丟到存得下或棋譜丟光為止
  function writeJSON(key, v) {
    var s = JSON.stringify(v);
    for (;;) {
      try { localStorage.setItem(key, s); return true; } catch (e) {
        if (key === RKEY || !isQuota(e) || !shedRec()) return false;
      }
    }
  }
  function newId() { return 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36); }
  function cleanName(s, fallback) {
    var n = String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
    return n || fallback;
  }

  // ---------------------------------------------------------- 帳號
  function validProfile(p) { return p && typeof p === 'object' && typeof p.id === 'string' && p.id && typeof p.name === 'string'; }
  // 積分欄：每種玩法一份 { r 有限的數, games 非負整數（不對＝0）, badge 字串或 null }；r 不對的那一份丟掉（＝還沒計分）。
  // 不認得的玩法鍵（之後的版本加的）照樣留著，不丟。一份都沒有＝undefined（帳號上不放這一欄）
  function cleanRating(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
    var out = {}, n = 0;
    Object.keys(x).forEach(function (m) {
      var e = x[m];
      if (!e || typeof e !== 'object' || typeof e.r !== 'number' || !isFinite(e.r)) return;
      out[m] = { r: e.r, games: typeof e.games === 'number' && e.games >= 0 && e.games % 1 === 0 ? e.games : 0, badge: typeof e.badge === 'string' ? e.badge : null };
      n++;
    });
    return n ? out : undefined;
  }
  // 成就欄 { 成就 id: 解鎖時間（ms） }：時間是正的有限數的才留；不認得的 id（之後的版本加的成就）照樣留著，不丟。一個都沒有＝undefined
  function cleanAchievements(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return undefined;
    var out = {}, n = 0;
    Object.keys(x).forEach(function (id) {
      var v = x[id];
      if (typeof v !== 'number' || !isFinite(v) || v <= 0) return;
      out[id] = v;
      n++;
    });
    return n ? out : undefined;
  }
  // 讀帳號：認得的欄位（id、name、created、rating、achievements）照規則清；不認得的欄位（之後的版本加的）原樣留著——
  // v0.1.7 以前的這支只留認得的欄位，舊版的分頁一寫回去，新版加的欄位就沒了（v0.1.7 對 achievements 就是這樣，已經改不了）
  function cleanProfile(p) {
    var q = { id: p.id, name: cleanName(p.name, '?'), created: typeof p.created === 'number' ? p.created : 0 }, rt = cleanRating(p.rating), ac = cleanAchievements(p.achievements);
    Object.keys(p).forEach(function (k) { if (!Object.prototype.hasOwnProperty.call(q, k) && k !== 'rating' && k !== 'achievements' && k !== '__proto__') q[k] = p[k]; });
    if (rt) q.rating = rt;
    if (ac) q.achievements = ac;
    return q;
  }
  function readProfiles() { return cleanProfiles(readJSON(PKEY, null)); }
  // 存著的帳號（banqi.profiles.v1 parse 好的值）→ 清好的樣子；整個不能用（不是物件、沒有 list、一個能用的帳號都沒有）＝null。
  // readProfiles 與搬家的匯入檢查（devParse）共用；會改到傳進來的物件
  function cleanProfiles(st) {
    if (!st || typeof st !== 'object' || Array.isArray(st) || !Array.isArray(st.list)) return null;
    st.list = st.list.filter(validProfile).map(cleanProfile);
    if (!st.list.length) return null;
    if (!st.list.some(function (p) { return p.id === st.current; })) st.current = st.list[0].id;
    if (!st.list.some(function (p) { return p.id === st.defaultId; })) st.defaultId = st.list[0].id;
    st.v = 1;
    return st;
  }
  // 開頁時呼叫一次：還沒有帳號（或存的壞掉）就建一個預設帳號
  function initProfiles(defaultName) {
    var st = readProfiles();
    if (st) return st;
    var p = { id: newId(), name: cleanName(defaultName, 'Player'), created: Date.now() };
    st = { v: 1, current: p.id, defaultId: p.id, list: [p] };
    writeJSON(PKEY, st);
    return st;
  }
  function profileList() { var st = readProfiles(); return st ? st.list : []; }
  function profile(id) {
    var l = profileList();
    for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
    return null;
  }
  function current() { var st = readProfiles(); return st ? profile(st.current) : null; }
  function setCurrent(id) {
    var st = readProfiles();
    if (!st || !st.list.some(function (p) { return p.id === id; })) return false;
    st.current = id;
    return writeJSON(PKEY, st);
  }
  function addProfile(name) {
    var st = readProfiles();
    if (!st || st.list.length >= MAX_PROFILES) return null;
    var p = { id: newId(), name: cleanName(name, 'Player ' + (st.list.length + 1)), created: Date.now() };
    st.list.push(p);
    writeJSON(PKEY, st);
    return p;
  }
  function renameProfile(id, name) {
    var st = readProfiles();
    if (!st) return null;
    var hit = null;
    st.list.forEach(function (p) { if (p.id === id) { p.name = cleanName(name, p.name); hit = p; } });
    if (hit) writeJSON(PKEY, st);
    return hit;
  }
  // 寫回一種玩法的積分（rating.js 的 rateGame 給的 entry）；別的玩法那一份不動
  function setRating(id, mode, ent) {
    var st = readProfiles();
    if (!st || !ent || typeof ent.r !== 'number' || !isFinite(ent.r)) return false;
    var hit = false;
    st.list.forEach(function (p) {
      if (p.id !== id) return;
      p.rating = p.rating || {};
      p.rating[mode] = { r: ent.r, games: ent.games, badge: ent.badge };
      hit = true;
    });
    return hit && writeJSON(PKEY, st);
  }
  // 刪帳號：連同他的紀錄與棋譜（積分在帳號上，跟著帳號一起沒了）。最後一個不能刪
  function deleteProfile(id) {
    var st = readProfiles();
    if (!st || st.list.length <= 1 || !st.list.some(function (p) { return p.id === id; })) return false;
    saveGames(loadGames().filter(function (g) { return g.pid !== id; }));
    dropRecsOf(id);
    st.list = st.list.filter(function (p) { return p.id !== id; });
    if (st.current === id) st.current = st.list[0].id;
    if (st.defaultId === id) st.defaultId = st.list[0].id;
    return writeJSON(PKEY, st);
  }

  // ---------------------------------------------------------- 紀錄
  // 等級：認得的（LEVELS）照常；不認得的正整數（之後的版本加的等級，例如 8）也留著，不丟、不改寫——舊版把新等級的紀錄丟掉再整串寫回去，
  // 紀錄就沒了（v0.1.4 的 stats.js 對第 7 級就是這樣，已經改不了）。這種紀錄在統計表裡算在「其他」那一列（summary 的 rows.other）
  function validLevel(lv) { return typeof lv === 'number' && lv > 0 && lv % 1 === 0 && lv < 1000; }
  function validGame(g) {
    return g && typeof g === 'object' && typeof g.ts === 'number' && isFinite(g.ts) && typeof g.pid === 'string' &&
      MODES.indexOf(g.mode) >= 0 && (g.opp === 'ai' || g.opp === 'pvp') && (g.opp === 'pvp' || validLevel(g.level)) &&
      (g.result === 'win' || g.result === 'loss' || g.result === 'draw') && REASONS.indexOf(g.reason) >= 0;
  }
  function timeOf(g) { return typeof g.at === 'number' ? g.at : g.ts; }
  function loadGames() {
    var a = readJSON(GKEY, []);
    return Array.isArray(a) ? a.filter(validGame) : [];
  }
  // 照時間排好、只留最近 MAX_GAMES 盤（最舊的先丟）
  function capGames(list) {
    list.sort(function (a, b) { return timeOf(a) - timeOf(b) || a.ts - b.ts; });
    return list.length > MAX_GAMES ? list.slice(list.length - MAX_GAMES) : list;
  }
  function saveGames(list) {
    return writeJSON(GKEY, capGames(list));
  }
  // 同一盤（同一個 ts）再記一次就取代
  function upsert(rec) {
    if (!validGame(rec)) return false;
    var list = loadGames().filter(function (g) { return g.ts !== rec.ts; });
    list.push(rec);
    return saveGames(list);
  }
  function find(ts) {
    var l = loadGames();
    for (var i = 0; i < l.length; i++) if (l[i].ts === ts) return l[i];
    return null;
  }
  function loadFor(pid) { return loadGames().filter(function (g) { return g.pid === pid; }); }

  // ---------------------------------------------------------- 棋譜（棋局回放，2026-10-25；存法見檔頭）
  function isQuota(e) {
    return !!e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014);
  }
  function validRec(r) {
    return !!r && typeof r === 'object' && !Array.isArray(r) && typeof r.text === 'string' && r.text !== '' && typeof r.pid === 'string' &&
      typeof r.at === 'number' && isFinite(r.at) && (r.me === 0 || r.me === 1);
  }
  // 讀棋譜：不對的那一份丟掉；認得的與不認得的欄位（之後的版本加的）都原樣留著
  function readRecStore() {
    var st = readJSON(RKEY, null);
    if (!st || typeof st !== 'object' || Array.isArray(st)) st = { v: 1, recs: {} };
    if (!st.recs || typeof st.recs !== 'object' || Array.isArray(st.recs)) st.recs = {};
    Object.keys(st.recs).forEach(function (k) { if (!validRec(st.recs[k])) delete st.recs[k]; });
    st.v = 1;
    return st;
  }
  function oldestFirst(st) {
    return Object.keys(st.recs).sort(function (a, b) { return st.recs[a].at - st.recs[b].at || Number(a) - Number(b); });
  }
  // 存棋譜：存滿時先丟最舊的一份再存，丟到存得下為止（最後可能連這一盤的也丟掉）。keep＝這次要存的那一盤的 ts：回傳它有沒有存到
  function putRecs(st, keep) {
    for (;;) {
      try { localStorage.setItem(RKEY, JSON.stringify(st)); return keep == null || Object.prototype.hasOwnProperty.call(st.recs, String(keep)); } catch (e) {
        if (!isQuota(e)) return false;
        var ks = oldestFirst(st);
        if (!ks.length) return false;
        delete st.recs[ks[0]];
      }
    }
  }
  // 存滿時給紀錄與帳號讓位置：丟最舊的一份棋譜。回傳有沒有讓出位置（沒有棋譜可以丟＝false）
  function shedRec() {
    var raw = null;
    try { raw = localStorage.getItem(RKEY); } catch (e) { raw = null; }
    if (raw === null) return false;
    var st = readRecStore(), ks = oldestFirst(st);
    if (ks.length) delete st.recs[ks[0]];
    try {
      if (ks.length > 1) localStorage.setItem(RKEY, JSON.stringify(st));
      else localStorage.removeItem(RKEY);
    } catch (e) { try { localStorage.removeItem(RKEY); } catch (e2) { return false; } }
    return true;
  }
  // 每個帳號只留最近 MAX_RECS 盤（照 at）；紀錄裡已經沒有那一盤（或帳號對不上，例如舊版刪了帳號）的棋譜丟掉
  // games＝拿來對的紀錄（省略＝存著的；匯入時是合併好、還沒寫進去的那一份）
  function pruneRecs(st, games) {
    var owner = {}, byPid = {};
    (games || loadGames()).forEach(function (g) { owner[String(g.ts)] = g.pid; });
    Object.keys(st.recs).forEach(function (k) {
      var r = st.recs[k];
      if (owner[k] !== r.pid) { delete st.recs[k]; return; }
      (byPid[r.pid] = byPid[r.pid] || []).push(k);
    });
    Object.keys(byPid).forEach(function (pid) {
      byPid[pid].sort(function (a, b) { return st.recs[b].at - st.recs[a].at || Number(b) - Number(a); })
        .slice(MAX_RECS).forEach(function (k) { delete st.recs[k]; });
    });
  }
  // 這一盤下完：存整盤的棋譜（g＝已經記好的紀錄；text＝引擎的 encodeRecord；me＝這個帳號是哪一位）。同一個 ts 再存就取代。回傳有沒有存到
  function saveRec(g, text, me) {
    if (!validGame(g) || typeof text !== 'string' || !text || (me !== 0 && me !== 1)) return false;
    var st = readRecStore(), ent = { pid: g.pid, at: timeOf(g), me: me, text: text }, af = achFacts(text, me);
    if (af) ent.af = af;
    st.recs[String(g.ts)] = ent;
    pruneRecs(st);
    return putRecs(st, g.ts);
  }
  // 一盤的棋譜：{ ts, pid, at, me, text } 或 null
  function recOf(ts) {
    var r = readRecStore().recs[String(ts)];
    return r ? { ts: Number(ts), pid: r.pid, at: r.at, me: r.me, text: r.text } : null;
  }
  // 這個帳號有棋譜的盤：{ ts: true }（紀錄頁一次讀完）
  function recSet(pid) {
    var st = readRecStore(), out = {};
    Object.keys(st.recs).forEach(function (k) { if (st.recs[k].pid === pid) out[k] = true; });
    return out;
  }
  function dropRecsOf(pid) {
    var st = readRecStore(), n = 0;
    Object.keys(st.recs).forEach(function (k) { if (st.recs[k].pid === pid) { delete st.recs[k]; n++; } });
    if (n) putRecs(st, null);
  }

  // 統計：每種玩法一份；opp 一列一個（電腦 1–7、不認得的等級合成一列 other、兩人同機），每列 n／w／d／l；結束原因每一種的 w／d／l
  function summary(list) {
    var out = {};
    MODES.forEach(function (m) {
      var rows = {}, reasons = {}, tot = { n: 0, w: 0, d: 0, l: 0 };
      LEVELS.forEach(function (lv) { rows[lv] = { n: 0, w: 0, d: 0, l: 0 }; });
      rows.pvp = { n: 0, w: 0, d: 0, l: 0 };
      rows.other = { n: 0, w: 0, d: 0, l: 0 };
      REASONS.forEach(function (r) { reasons[r] = { w: 0, d: 0, l: 0 }; });
      list.forEach(function (g) {
        if (g.mode !== m) return;
        var row = rows[g.opp === 'pvp' ? 'pvp' : LEVELS.indexOf(g.level) >= 0 ? g.level : 'other'], k = g.result === 'win' ? 'w' : g.result === 'loss' ? 'l' : 'd';
        row.n++; row[k]++; tot.n++; tot[k]++;
        reasons[g.reason][k]++;
      });
      out[m] = { rows: rows, total: tot, reasons: reasons };
    });
    return out;
  }
  // 這些紀錄裡這種玩法計分過的盤最高到幾分（elo.after 的最大值）；沒有計分過的盤＝null。
  // 紀錄最多留 500 盤，更早的盤丟掉以後就不算在裡面（紀錄頁另外拿現在的積分比，見 app.js renderRecords）
  function peak(list, mode) {
    var best = null;
    list.forEach(function (g) {
      if (g.mode !== mode || !g.elo || typeof g.elo.after !== 'number' || !isFinite(g.elo.after)) return;
      if (best === null || g.elo.after > best) best = g.elo.after;
    });
    return best;
  }
  // 勝率＝贏的盤數／總盤數（照五子棋 stats.js 的 rate：w／n，和棋不算贏）；0 盤是 null
  function winRate(r) { return r.n ? r.w / r.n : null; }

  // ---------------------------------------------------------- 成就（2026-10-25；照五子棋 stats.js 的成就改的，不共用程式）
  // 每盤下完、跟積分同一個時候算一次（app.js recordGame、接著下的「不要了」abandonResume）。順序＝紀錄頁的順序。
  // 只看跟電腦下的盤；唯一的例外是 pvp（同機對決）。放棄（接著下按「不要了」）算輸，照輸棋看。
  // 兩種來源：
  //   1. 對局紀錄（banqi.games.v1）＋帳號的積分：achDerive。紀錄裡有的就回推得出來（開新版第一次開頁時靜靜補，日期用那一盤的）。
  //   2. 這一盤的每一步（棋譜）：achFacts＋achFromFacts（連吃幾子、誰吃了帥、落後過幾子、被吃幾子）。
  //      紀錄裡沒有存棋譜，所以這幾個（chain_3、chain_5、pawn_king、cannon_king、comeback、flawless）原本回推不了，從成就那一版開始下的盤才算；
  //      棋局回放那一批起每盤另外存棋譜（banqi.recs.v1，最近 50 盤），有棋譜的盤也回推得出來（achFromRecs）。
  var ACH = ['first_game', 'first_win', 'games_100', 'chain_3', 'chain_5', 'pawn_king', 'cannon_king', 'no_moves', 'comeback', 'flawless',
    'beat_l6', 'beat_l7', 'tianpeng', 'all_levels', 'streak_3', 'badge_gold', 'badge_master', 'pvp'];
  var ACH_FLOOR = Date.UTC(2020, 0, 1);
  var STREAK_MIN_LEVEL = 4, STREAK_N = 3, GAMES_N = 100, TIANPENG_N = 10, TIANPENG_LEVEL = 7, COMEBACK_N = 5, FLAWLESS_MAX = 3, CHAIN_A = 3, CHAIN_B = 5;
  function saneAt(v) { return typeof v === 'number' && isFinite(v) && v >= ACH_FLOOR; }
  function byTime(a, b) { return timeOf(a) - timeOf(b) || a.ts - b.ts; }
  function rated(g) { return !!(g.elo && typeof g.elo.after === 'number' && isFinite(g.elo.after)); }
  // 徽章的先後（rating.js 的 BADGES；瀏覽器下 rating.js 先載）。認不得＝-1
  function badgeRank(key) {
    var B = root.BanqiRating && root.BanqiRating.BADGES;
    if (!B) return -1;
    for (var i = 0; i < B.length; i++) if (B[i].key === key) return i;
    return -1;
  }
  function badgeMin(key) { var B = root.BanqiRating && root.BanqiRating.BADGES, i = badgeRank(key); return i < 0 ? null : B[i].min; }

  // 從紀錄與帳號回推：{ 成就 id: 成立的時間（ms） }，不成立的不在裡面。list＝這個帳號的紀錄（別的帳號的會濾掉）。
  // opts：{ levels 等級 id 的清單（一路過關要全贏過；省略＝LEVELS，跟 ai.js 的 LEVELS 一樣）, now 只看得到現在的徽章時用的時間 }
  function achDerive(list, prof, opts) {
    opts = opts || {};
    var levels = opts.levels || LEVELS, now = typeof opts.now === 'number' ? opts.now : Date.now(), out = {};
    function set(id, at) { if (!(id in out)) out[id] = at; }
    var pid = prof ? prof.id : null;
    var mine = (list || []).filter(function (g) { return validGame(g) && (pid === null || g.pid === pid); }).sort(byTime);
    var nAi = 0, n7 = 0, run = 0, beat = {}, gold = badgeMin('gold'), master = badgeMin('master');
    mine.forEach(function (g) {
      var at = timeOf(g);
      if (g.opp === 'pvp') { set('pvp', at); return; } // 兩人同機只算同機對決
      nAi++;
      set('first_game', at);
      if (nAi === GAMES_N) set('games_100', at);
      if (g.result === 'win') {
        set('first_win', at);
        if (g.reason === 'noMoves') set('no_moves', at); // 規則 6.2：對方沒有步可以走（不是子被吃光 noPieces）
        if (g.level === 6) set('beat_l6', at);
        if (g.level === TIANPENG_LEVEL) { set('beat_l7', at); if (++n7 === TIANPENG_N) set('tianpeng', at); }
        if (levels.indexOf(g.level) >= 0 && !beat[g.level]) {
          beat[g.level] = true;
          if (levels.every(function (lv) { return beat[lv]; })) set('all_levels', at);
        }
      }
      // 三連勝：只看計分的盤（有 elo）；中級（4）以上贏＋1，輸、和、放棄歸零；4 以下的不加也不斷
      if (rated(g) && g.level >= STREAK_MIN_LEVEL) {
        run = g.result === 'win' ? run + 1 : 0;
        if (run >= STREAK_N) set('streak_3', at);
      }
      // 徽章：升級是立刻的（rating.js badgeAfter），所以賽後積分到了那一級的下限＝那一盤升上去
      if (rated(g)) {
        if (gold !== null && g.elo.after >= gold) set('badge_gold', at);
        if (master !== null && g.elo.after >= master) set('badge_master', at);
      }
    });
    // 現在帳號上的徽章（紀錄只留最近 500 盤，更早升上去的盤可能已經丟了）：日期不明，用 now
    var rt = prof && prof.rating;
    if (rt && typeof rt === 'object') Object.keys(rt).forEach(function (m) {
      var b = rt[m] && typeof rt[m] === 'object' ? badgeRank(rt[m].badge) : -1;
      if (b >= 0 && b >= badgeRank('gold')) set('badge_gold', now);
      if (b >= 0 && b >= badgeRank('master')) set('badge_master', now);
    });
    return out;
  }

  // 這一盤每一步的事實（引擎重播棋譜，decodeRecord 的 onMove）。me＝這個帳號的那一位（引擎的 0 先手／1 後手）。
  // 回傳 { chain 一手最多吃幾子, pawnKing 兵吃了帥, cannonKing 炮吃了帥, trail 最多落後幾子, lost 被吃幾子, color 我的顏色 }；棋譜讀不了＝null。
  //   「吃」＝走步吃、炮跳吃、攻擊暗子成功（翻開的是對方的子、而且吃得了）；攻擊暗子失敗不算。一手＝一個人走一次，連吃整串算一手（規則 12）。
  //   炮攻擊暗子（連吃玩法）也是炮跳吃。帥＝對方的帥／將（K／k）。
  //   落後：每一手走完（雙方都算）看公開的被吃子數：我還在的子＝16 − 我被吃的，暗子顏色看得出來（照被吃的數就知道）；
  //   落後幾子＝我被吃的 − 對方被吃的。顏色還沒定（第一手翻之前）不算落後。
  function achFacts(text, me) {
    var E = root.BanqiEngine;
    if (!E || typeof text !== 'string' || (me !== 0 && me !== 1)) return null;
    var f = { chain: 0, pawnKing: false, cannonKing: false, trail: 0, lost: 0, color: null };
    function lostOf(cap, col) { var n = 0; for (var i = 0; i < cap.length; i++) if (E.colorOf(cap[i]) === col) n++; return n; }
    var s;
    try {
      s = E.decodeRecord(text, function (mv) {
        if (mv.player === me) {
          var n = 0;
          mv.events.forEach(function (ev) {
            var x = ev.type === 'capture' ? ev.captured : ev.type === 'attack' && ev.success ? ev.revealed : null;
            if (!x) return;
            n++;
            if (E.typeOf(x) === 'K' && E.typeOf(ev.piece) === 'P') f.pawnKing = true;
            if (E.typeOf(x) === 'K' && E.typeOf(ev.piece) === 'C') f.cannonKing = true;
          });
          if (n > f.chain) f.chain = n;
        }
        var col = mv.state.colors[me];
        if (col) {
          var d = lostOf(mv.state.captured, col) - lostOf(mv.state.captured, col === 'r' ? 'b' : 'r');
          if (d > f.trail) f.trail = d;
        }
      });
    } catch (e) { return null; }
    f.color = s.colors[me] || null;
    f.lost = f.color ? lostOf(s.captured, f.color) : 0;
    return f;
  }
  // 這一盤的事實 → 成立的成就 id（照 ACH 的順序）。rec＝這一盤的紀錄（opp、result）；兩人同機一個都不算
  function achFromFacts(rec, f) {
    if (!rec || rec.opp !== 'ai' || !f) return [];
    var win = rec.result === 'win', out = [];
    if (f.chain >= CHAIN_A) out.push('chain_3');
    if (f.chain >= CHAIN_B) out.push('chain_5');
    if (f.pawnKing) out.push('pawn_king');
    if (f.cannonKing) out.push('cannon_king');
    if (win && f.trail >= COMEBACK_N) out.push('comeback');
    if (win && f.lost <= FLAWLESS_MAX) out.push('flawless');
    return out;
  }

  // 要每一步的成就（achFacts）從存著的棋譜回推（棋局回放那一批起，每盤存棋譜；只有最近 50 盤有）：{ 成就 id: 那一盤的時間 }，日期取最早成立的那一盤。
  // 這幾個都已經解鎖了就不讀。每一份棋譜的 achFacts 存在 af（存的時候算好）；沒有或不對的才重播，算完寫回去（寫不進去就算了，下次再算）
  var ACH_FACTS = ['chain_3', 'chain_5', 'pawn_king', 'cannon_king', 'comeback', 'flawless'];
  function validFacts(f) {
    return !!f && typeof f === 'object' && typeof f.chain === 'number' && typeof f.trail === 'number' && typeof f.lost === 'number' &&
      typeof f.pawnKing === 'boolean' && typeof f.cannonKing === 'boolean';
  }
  function achFromRecs(list, pid, got) {
    got = got || {};
    var out = {};
    if (ACH_FACTS.every(function (id) { return got[id]; })) return out;
    var st = readRecStore(), fixed = false;
    (list || []).filter(function (g) { return validGame(g) && g.pid === pid && g.opp === 'ai'; }).sort(byTime).forEach(function (g) {
      var r = st.recs[String(g.ts)];
      if (!r || r.pid !== pid) return;
      var f = validFacts(r.af) ? r.af : null;
      if (!f) { f = achFacts(r.text, r.me); if (!f) return; r.af = f; fixed = true; }
      achFromFacts(g, f).forEach(function (id) { if (!(id in out)) out[id] = timeOf(g); });
    });
    if (fixed) { try { localStorage.setItem(RKEY, JSON.stringify(st)); } catch (e) { /* 存不下就算了 */ } }
    return out;
  }

  // 照現在的紀錄（＋這一盤的 extra：{ 成就 id: 時間 }）補上新成立的成就，寫回帳號；回傳這次新加的 id（照 ACH 的順序）。
  // 已經有的不動（不會重複解鎖、日期不改）；拿到的不會拿掉（紀錄被刪、超過 500 盤丟掉也一樣）。
  function achSync(pid, extra, now) {
    now = typeof now === 'number' ? now : Date.now();
    var st = readProfiles();
    if (!st) return [];
    var p = null;
    st.list.forEach(function (x) { if (x.id === pid) p = x; });
    if (!p) return [];
    var mine = loadFor(pid), d = achDerive(mine, p, { now: now }), rx = achFromRecs(mine, pid, p.achievements);
    Object.keys(rx).forEach(function (id) { if (!(id in d)) d[id] = rx[id]; });
    Object.keys(extra || {}).forEach(function (id) { if (!(id in d)) d[id] = extra[id]; });
    var got = p.achievements || {}, fresh = [];
    ACH.forEach(function (id) {
      if (got[id] || !(id in d)) return;
      got[id] = saneAt(d[id]) ? d[id] : now;
      fresh.push(id);
    });
    if (fresh.length) { p.achievements = got; writeJSON(PKEY, st); }
    return fresh;
  }
  // 紀錄頁用：[{ id, at 解鎖時間或 null }]，照 ACH 的順序（不認得的 id 不列）
  function achList(pid) {
    var p = profile(pid), got = p && p.achievements ? p.achievements : {};
    return ACH.map(function (id) { return { id: id, at: got[id] || null }; });
  }

  // ---------------------------------------------------------- 匯出、匯入（2026-10-25；照五子棋 stats.js 的 exportText／importText 改的，不共用程式）
  // 備份檔：{ app: 'banqi', format: 1, exported ISO 時間, version 網頁的版本號, profiles 帳號清單（含積分、成就、不認得的欄位）,
  //   games 全部的紀錄, recs 全部的棋譜（banqi.recs.v1 的 recs：{ '<ts>': { pid, at, me, text, af? } }） }。設定、接著下的存檔不帶。
  var BACKUP_FORMAT = 1;
  function exportData(version, now) {
    var st = readProfiles();
    return { app: 'banqi', format: BACKUP_FORMAT, exported: new Date(typeof now === 'number' ? now : Date.now()).toISOString(),
      version: typeof version === 'string' ? version : '', profiles: st ? st.list : [], games: loadGames(), recs: readRecStore().recs };
  }
  function exportText(version, now) { return JSON.stringify(exportData(version, now)); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  // 同一個帳號兩邊都有：一種玩法的積分取計分盤數多的那一份；一樣多取最高分高的（最高＝這一邊紀錄裡計分過的盤的最高，至少是現在的分數）；再一樣取本機的
  function pickRating(a, b, gamesA, gamesB, mode) {
    if (!a) return b;
    if (!b || a.games > b.games) return a;
    if (b.games > a.games) return b;
    var pa = peak(gamesA, mode), pb = peak(gamesB, mode);
    pa = pa === null ? a.r : Math.max(a.r, pa); pb = pb === null ? b.r : Math.max(b.r, pb);
    return pb > pa ? b : a;
  }
  // 匯入（合併，不刪本機的任何東西）。text＝備份檔的內容。回傳
  //   { ok: false, error: 'bad'（不是暗棋的備份檔、讀不了）| 'newer'（新版的備份格式）| 'quota'（存不下）| 'save'（別的原因寫不進去）}：本機的資料一點都沒動；
  //   { ok: true, profiles 新加的帳號數, merged 合併到本機已有帳號的數, games 新加的紀錄, recs 新加的棋譜,
  //     skipProfiles [超過 8 個帳號沒加的名字], dup 本機已經有的盤, bad 看不懂的紀錄, orphan 帳號沒匯入的盤, cap 超過 500 盤丟掉的較舊的盤 }。
  // 帳號：同一個 id＝同一個帳號——名字、建立時間照本機；積分每種玩法照 pickRating；成就取聯集、同一個取早的時間；本機沒有的欄位（之後的版本加的）補上。
  //   本機沒有的帳號照檔案的順序加，加到 8 個為止。
  // 紀錄：同一個 ts 只留一筆（本機有的照本機）；合併後照時間只留最近 500 盤。棋譜：同一個 ts 本機有的照本機；紀錄裡沒有的盤丟掉、每個帳號只留最近 50 盤。
  // 先在記憶體裡合併好，三個鍵都寫成功才算數；寫到一半存不下（或任何一個寫不進去）就把三個鍵都放回原樣。寫完每個帳號靜靜補一次成就（achSync）。
  function importText(text, now) {
    now = typeof now === 'number' ? now : Date.now();
    var data;
    try { data = JSON.parse(String(text)); } catch (e) { return { ok: false, error: 'bad' }; }
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.app !== 'banqi') return { ok: false, error: 'bad' };
    if (typeof data.format === 'number' && data.format % 1 === 0 && data.format > BACKUP_FORMAT) return { ok: false, error: 'newer' };
    if (data.format !== BACKUP_FORMAT || !Array.isArray(data.profiles) || !Array.isArray(data.games) ||
      (data.recs != null && (typeof data.recs !== 'object' || Array.isArray(data.recs)))) return { ok: false, error: 'bad' };
    var raw = {};
    [PKEY, GKEY, RKEY].forEach(function (k) { try { raw[k] = localStorage.getItem(k); } catch (e) { raw[k] = null; } });
    var plan = mergePlan(data);
    if (!plan) return { ok: false, error: 'bad' }; // 本機沒有帳號、檔案裡也沒有能用的帳號（實際上開頁就一定有一個）
    var st = plan.st, games = plan.games, rs = plan.rs, res = plan.res;
    // 寫：三個都成功才算數
    try {
      localStorage.setItem(GKEY, JSON.stringify(games));
      localStorage.setItem(RKEY, JSON.stringify(rs));
      localStorage.setItem(PKEY, JSON.stringify(st));
    } catch (e) {
      // 放回原樣：已經改掉的鍵先都刪掉、再放回原本的（跟 devWrite 一樣；一邊放回一邊留著剛寫進去的大的新值，可能放不下）。
      // 2026-12-12 起搬家網址的合併也走這裡，所以一起改。
      // 放回去也失敗（2026-12-12 複審：原本吞掉錯誤、照樣說「原本的資料都沒動」）：跟 devWrite 一樣回 'restore'＋原本的字串，app.js 讓他存成檔案
      var cause = isQuota(e) ? 'quota' : 'save', lost = false;
      var same = function (k) { try { return localStorage.getItem(k) === raw[k]; } catch (e2) { return false; } };
      var redo = [PKEY, GKEY, RKEY].filter(function (k) { return !same(k); });
      redo.forEach(function (k) { try { localStorage.removeItem(k); } catch (e2) { lost = true; } });
      redo.forEach(function (k) {
        if (raw[k] === null) return;
        try { localStorage.setItem(k, raw[k]); } catch (e2) { lost = true; }
      });
      if (!lost) [PKEY, GKEY, RKEY].forEach(function (k) { if (!same(k)) lost = true; });
      if (lost) return { ok: false, error: 'restore', cause: cause, original: devOriginal(raw) };
      return { ok: false, error: cause };
    }
    st.list.forEach(function (p) { achSync(p.id, null, now); });
    return res;
  }
  // 「保存原本的紀錄」那份檔要是整台的（2026-12-12 第四輪複審）：importText 只動帳號、紀錄、棋譜，放不回去時只給這三個的話，
  // 那份檔之後用「覆蓋」匯回來會把設定、語言、沒下完的盤刪掉（devWrite 刪信封裡沒有的鍵）。別的 DEV_KEYS 這時還是原本的值，照現在存著的補上
  function devOriginal(raw) {
    var all = {};
    DEV_KEYS.forEach(function (s) {
      if (own(raw, s.key)) { all[s.key] = raw[s.key]; return; }
      try { all[s.key] = localStorage.getItem(s.key); } catch (e) { all[s.key] = null; }
    });
    return all;
  }
  // importText 的合併，全部算在記憶體裡、不寫（data＝檢查過格式的備份檔）。回傳 { st 合併後的帳號, games 合併後的紀錄, rs 合併後的棋譜, res importText 的結果 }，
  // 本機沒有帳號、檔案裡也沒有能用的帳號＝null。devCovered 拿它試算「合併進來會不會多什麼」（2026-12-12 第四輪複審）
  function mergePlan(data) {
    var st = readProfiles() || { v: 1, current: null, defaultId: null, list: [] };
    var local = loadGames(), inGames = data.games.filter(validGame);
    var res = { ok: true, profiles: 0, merged: 0, games: 0, recs: 0, skipProfiles: [], dup: 0, bad: data.games.length - inGames.length, orphan: 0, cap: 0 };
    var byId = {};
    st.list.forEach(function (p) { byId[p.id] = p; });
    data.profiles.forEach(function (p0) {
      if (!validProfile(p0)) return;
      var p = cleanProfile(p0), q = byId[p.id];
      if (!q) {
        if (st.list.length >= MAX_PROFILES) { res.skipProfiles.push(p.name); return; }
        st.list.push(p); byId[p.id] = p; res.profiles++;
        return;
      }
      var mineG = local.filter(function (g) { return g.pid === q.id; }), theirG = inGames.filter(function (g) { return g.pid === q.id; });
      if (p.rating) {
        var rt = q.rating || {};
        Object.keys(p.rating).forEach(function (m) { if (m !== '__proto__') rt[m] = pickRating(own(rt, m) ? rt[m] : null, p.rating[m], mineG, theirG, m); });
        q.rating = rt;
      }
      if (p.achievements) {
        var ac = q.achievements || {};
        Object.keys(p.achievements).forEach(function (id) { if (id !== '__proto__' && (!own(ac, id) || p.achievements[id] < ac[id])) ac[id] = p.achievements[id]; });
        q.achievements = ac;
      }
      Object.keys(p).forEach(function (k) { if (!own(q, k)) q[k] = p[k]; });
      res.merged++;
    });
    if (!st.list.length) return null;
    if (!st.current || !byId[st.current]) st.current = st.list[0].id;
    if (!st.defaultId || !byId[st.defaultId]) st.defaultId = st.list[0].id;
    // 紀錄
    var have = {}, fresh = {}, games = local.slice();
    local.forEach(function (g) { have[g.ts] = true; });
    inGames.forEach(function (g) {
      if (!byId[g.pid]) { res.orphan++; return; }
      if (have[g.ts]) { res.dup++; return; }
      have[g.ts] = true; fresh[g.ts] = true;
      games.push(g);
    });
    var before = games.length;
    games = capGames(games);
    res.cap = before - games.length;
    games.forEach(function (g) { if (fresh[g.ts]) res.games++; });
    // 棋譜
    var rs = readRecStore(), inRecs = data.recs || {}, freshR = {};
    Object.keys(inRecs).forEach(function (k) {
      if (!/^\d+$/.test(k) || own(rs.recs, k) || !validRec(inRecs[k])) return;
      rs.recs[k] = inRecs[k]; freshR[k] = true;
    });
    pruneRecs(rs, games);
    Object.keys(rs.recs).forEach(function (k) { if (freshR[k]) res.recs++; });
    return { st: st, games: games, rs: rs, res: res };
  }

  // ---------------------------------------------------------- 搬家：整台裝置的紀錄（2026-12-12）
  // 網站從 github.io 搬到自己的網域：localStorage 照網域（origin）分開，換了網址就是空的。這裡把這台裝置上「使用者的紀錄」包成一個信封，
  // 設定頁的「匯出紀錄」「複製成文字」「匯入紀錄」與搬家網址的 #import=（app.js）都用它：
  //   { app: 'banqi', format: 1, exportedAt ISO 時間, version 網頁的版本號, data: { 鍵: 值 } }
  // 跟上面紀錄頁的「匯出、匯入」不一樣：那個只帶帳號、紀錄、棋譜，匯入是合併；這個帶 DEV_KEYS 的每一個鍵，匯入是整台覆蓋（devWrite）
  // 或合併（devMerge：這台已經有戰績時的預設，跑的是紀錄頁的合併，再補上這台沒有的設定與存檔）。
  // 兩種檔都是 app 'banqi'、format 1：有 data（物件）的是這一種，有 profiles／games（陣列）的是紀錄頁那一種。
  // 不帶的：快取（sw.js 的 banqi-<版本號>、banqi-music：網站的檔與曲子，不是使用者的紀錄；新網址自己會再抓），
  //   同一個網域上別的 App 的鍵（github.io 上的五子棋 gomoku.*）。沒有 sessionStorage、IndexedDB。
  // 隱私：data 裡只有 localStorage 原本存著的東西（JSON 的鍵放 JSON.parse 後的值，banqi.lang 是原本的字串），不加別的。
  // 不是使用者的紀錄、不放進 DEV_KEYS 的鍵：banqi.movedAt（搬家版在舊網址記「什麼時候帶走了幾盤」，app.js 的 moveAway；只在舊網址上、只給搬家版自己看）、
  // banqi.pendingImport（新網址上帶來了還沒選的那一份）、banqi.importSeen（新網址上回答過的那幾份的指紋，devFingerprint；app.js）。
  // **要在 DEV_KEYS 加一個鍵，一定要把 DEV_FORMAT 加 1**：舊版的 devParse 看到不認得的鍵會整份不收（'key'），format 變大它才會說「請先更新」；
  // 新版要照樣收 format 1 的信封（少那個鍵＝那個鍵沒有）。README「紀錄搬家」也寫了這一條
  var DEV_FORMAT = 1;
  var DEV_KEYS = [
    { key: 'banqi.settings.v1', json: true, name: 'settings' }, // 設定（app.js 的 SETTINGS_KEY；檢查由 app.js 給）
    { key: 'banqi.lang', json: false, name: 'lang' },           // 第二步 a 的語言（i18n.js 的 LKEY：設定裡沒有 lang 時才讀）
    { key: PKEY, json: true, name: 'profiles' },                 // 帳號（含積分、成就）
    { key: GKEY, json: true, name: 'games' },                    // 每盤的紀錄（戰績）
    { key: RKEY, json: true, name: 'recs' },                     // 棋譜（棋局回放）
    { key: 'banqi.resume.v1', json: true, name: 'resume' }      // 沒下完的盤（app.js 的 RESUME_KEY；檢查由 app.js 給）。要對帳號，所以排在帳號後面
  ];
  function plainObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  // 每個鍵：程式平常讀它的時候收不收（整個丟掉、整個換成預設的＝不收）。陣列、清單裡個別看不懂的那幾筆，平常讀的時候就是靜靜略過，這裡也照樣不擋。
  // 設定與沒下完的盤的檢查在 app.js（readSettings 的 loadSettings、readResume），由呼叫的人用 check 傳進來：{ 鍵: function (值, info) }；
  // info.hasProfile(id)＝這份 data 裡有沒有這個帳號（存檔要對帳號）。沒有檢查的鍵一律不收
  var DEV_CHECK = {};
  DEV_CHECK['banqi.lang'] = function (v) { return v === 'zh-TW' || v === 'en'; }; // ＝ i18n.js 的 detect 認得的兩個值
  DEV_CHECK[PKEY] = function (v) { return !!cleanProfiles(clone(v)); };           // readProfiles
  DEV_CHECK[GKEY] = function (v) { return Array.isArray(v); };                     // loadGames：不是陣列＝整串當成空的
  DEV_CHECK[RKEY] = function (v) { return plainObj(v) && plainObj(v.recs); };      // readRecStore：不是物件、recs 不是物件＝當成空的
  function devInfo(data) {
    var ids = {}, st = own(data, PKEY) && plainObj(data[PKEY]) ? cleanProfiles(clone(data[PKEY])) : null;
    if (st) st.list.forEach(function (p) { ids[p.id] = true; });
    return { hasProfile: function (id) { return typeof id === 'string' && own(ids, id); } };
  }
  function devOk(key, v, data, check) {
    var fn = own(DEV_CHECK, key) ? DEV_CHECK[key] : check && own(check, key) ? check[key] : null;
    if (typeof fn !== 'function') return false;
    try { return !!fn(v, devInfo(data)); } catch (e) { return false; }
  }
  // 這台裝置的信封。讀不了的、程式平常讀的時候也不收的鍵不放（放了，對面也匯不進去）；一個鍵都沒有＝data 是空的
  function devEnvelope(version, check, now) {
    var data = {};
    DEV_KEYS.forEach(function (s) {
      var raw = null;
      try { raw = localStorage.getItem(s.key); } catch (e) { raw = null; }
      if (raw === null || raw === undefined) return;
      var v = raw;
      if (s.json) { try { v = JSON.parse(raw); } catch (e) { return; } }
      data[s.key] = v;
      if (!devOk(s.key, v, data, check)) delete data[s.key];
    });
    return { app: 'banqi', format: DEV_FORMAT, exportedAt: new Date(typeof now === 'number' ? now : Date.now()).toISOString(),
      version: typeof version === 'string' ? version : '', data: data };
  }
  // 收到的信封（文字或 parse 好的物件）。回傳 { ok: true, env, data, skipped } 或 { ok: false, error, key?, name? }：
  //   'bad' 不是這種信封（讀不了、app 不對、欄位少了或多了、型別不對）；'newer' format 比這一版新（1 到 DEV_FORMAT 都收：舊版做的照收，少的鍵＝沒有）；
  //   'key' data 裡有不認得的鍵（key）；'empty' data 是空的；
  //   'value' 每一個鍵的值都是程式平常讀的時候不收的（key、name＝第一個的 DEV_KEYS 的 name）。
  // 2026-12-12 複審：只有幾個鍵不收的時候不再整份不收——那幾個略過（skipped：[{ key, name }]，確認框說一聲），data 只留收的鍵、env.data 也換成它
  // （「保存原本的紀錄」那份檔是原本存著的值，可能有一個鍵原本就壞了；整份不收的話，好的那幾個也匯不回來）。覆蓋時略過的鍵這台的不動（devWrite 的 keep）
  function devParse(input, check) {
    var env = input, bad = { ok: false, error: 'bad' };
    if (typeof input === 'string') { try { env = JSON.parse(input); } catch (e) { return bad; } }
    if (!plainObj(env) || env.app !== 'banqi') return bad;
    if (typeof env.format === 'number' && env.format % 1 === 0 && env.format > DEV_FORMAT) return { ok: false, error: 'newer' };
    if (typeof env.format !== 'number' || env.format % 1 !== 0 || env.format < 1 || Object.keys(env).sort().join(',') !== 'app,data,exportedAt,format,version' ||
      typeof env.exportedAt !== 'string' || isNaN(Date.parse(env.exportedAt)) || typeof env.version !== 'string' || !plainObj(env.data)) return bad;
    var data = env.data, ks = Object.keys(data), known = {}, keep = {}, skipped = [];
    DEV_KEYS.forEach(function (s) { known[s.key] = s; });
    for (var i = 0; i < ks.length; i++) if (!own(known, ks[i])) return { ok: false, error: 'key', key: ks[i] };
    if (!ks.length) return { ok: false, error: 'empty' };
    for (var j = 0; j < DEV_KEYS.length; j++) {
      var s = DEV_KEYS[j];
      if (!own(data, s.key)) continue;
      if ((!s.json && typeof data[s.key] !== 'string') || !devOk(s.key, data[s.key], data, check)) skipped.push({ key: s.key, name: s.name });
      else keep[s.key] = data[s.key];
    }
    if (!Object.keys(keep).length) return { ok: false, error: 'value', key: skipped[0].key, name: skipped[0].name };
    if (skipped.length) env = { app: env.app, format: env.format, exportedAt: env.exportedAt, version: env.version, data: keep };
    return { ok: true, env: env, data: skipped.length ? keep : data, skipped: skipped };
  }
  // 整台覆蓋：DEV_KEYS 每一個鍵，data 裡有的寫進去、沒有的刪掉（留著的話，對不上帳號的紀錄、存檔會混在一起）。
  // 先把原本的字串留在記憶體裡；任何一個寫不進去就全部放回原樣：先把 DEV_KEYS 裡已經改掉的鍵都刪掉、再一個一個放回原本有的（還是原本那個值的鍵不動）
  // （一邊放回一邊還留著剛寫進去的新值的話，新的大、舊的也大，加起來可能放不下——2026-12-12 複審抓到的：放回戰績時存不下，戰績就沒了）。
  // 回傳 { ok: true } 或 { ok: false, error: 'quota'|'save' }；連放回去都失敗（理論上不會：原本就放得下）＝{ ok: false, error: 'restore', cause: 'quota'|'save',
  //   original: { 鍵: 原本的字串 } }——呼叫的人要讓他把原本的紀錄存成檔案（app.js 的「保存原本的紀錄」，devRawEnvelope 包成信封）。
  // keep＝[鍵]：這幾個鍵這台的不動（devParse 略過的鍵：信封裡那一項讀不了，不拿來蓋掉這台的；2026-12-12 複審）
  function devWrite(data, keep) {
    var raw = {};
    DEV_KEYS.forEach(function (s) { try { raw[s.key] = localStorage.getItem(s.key); } catch (e) { raw[s.key] = null; } });
    try {
      DEV_KEYS.forEach(function (s) {
        if (keep && keep.indexOf(s.key) >= 0) return;
        if (own(data, s.key)) localStorage.setItem(s.key, s.json ? JSON.stringify(data[s.key]) : String(data[s.key]));
        else localStorage.removeItem(s.key);
      });
    } catch (e) {
      // 還是原本的那個值的鍵（還沒寫到、或寫的時候就失敗了）不動；別的先全部刪掉、再放回原本的
      var cause = isQuota(e) ? 'quota' : 'save', lost = false;
      var same = function (k) { try { return localStorage.getItem(k) === raw[k]; } catch (e5) { return false; } };
      var redo = DEV_KEYS.filter(function (s) { return !same(s.key); });
      redo.forEach(function (s) { try { localStorage.removeItem(s.key); } catch (e2) { lost = true; } });
      redo.forEach(function (s) {
        if (raw[s.key] === null) return;
        try { localStorage.setItem(s.key, raw[s.key]); } catch (e3) { lost = true; }
      });
      if (!lost) DEV_KEYS.forEach(function (s) { if (!same(s.key)) lost = true; });
      if (lost) return { ok: false, error: 'restore', cause: cause, original: raw };
      return { ok: false, error: cause };
    }
    return { ok: true };
  }
  // devWrite 放不回去時給的原本的字串（{ 鍵: 字串或 null }）→ 一份信封（跟「匯出整台紀錄」同一種，之後匯得回來）。
  // JSON 的鍵 parse 不了的（原本就壞掉、程式平常也讀不到）不放。值照原本存著的放、不另外檢查：其中一個鍵過不了 devOk 也匯得回來
  // （devParse 略過那一個鍵、確認框說一聲，別的照收；2026-12-12 複審）
  function devRawEnvelope(raw, version, now) {
    var data = {};
    DEV_KEYS.forEach(function (s) {
      var v = raw && own(raw, s.key) ? raw[s.key] : null;
      if (typeof v !== 'string') return;
      if (s.json) { try { v = JSON.parse(v); } catch (e) { return; } }
      data[s.key] = v;
    });
    return { app: 'banqi', format: DEV_FORMAT, exportedAt: new Date(typeof now === 'number' ? now : Date.now()).toISOString(),
      version: typeof version === 'string' ? version : '', data: data };
  }
  // 合併（2026-12-12 複審：這台已經有戰績時的預設）：信封換成紀錄頁備份檔的樣子，跑紀錄頁的合併（importText：帳號照 id、紀錄照 ts 取聯集，不刪這台的東西）；
  // 設定、舊的語言鍵、沒下完的盤只在這台還沒有的時候補上（這台的照舊）。存檔要對得上合併後的帳號（check[存檔] 拿 hasProfile＝這台合併後的帳號）；
  // opts.noResume＝不補存檔（這一頁正在下一盤）。回傳 importText 的結果，ok 時多 filled：[補上的鍵的 name]、
  // switched：現在用的帳號換成了帶進來的同名帳號（盤數比較多）的 id，沒換＝null（devPreferRicher）
  function devToBackup(env) {
    var d = env && plainObj(env.data) ? env.data : {}, st = own(d, PKEY) && plainObj(d[PKEY]) ? cleanProfiles(clone(d[PKEY])) : null;
    return { app: 'banqi', format: BACKUP_FORMAT, exported: env && env.exportedAt, version: env && typeof env.version === 'string' ? env.version : '',
      profiles: st ? st.list : [], games: Array.isArray(d[GKEY]) ? d[GKEY] : [],
      recs: plainObj(d[RKEY]) && plainObj(d[RKEY].recs) ? d[RKEY].recs : {} };
  }
  var DEV_FILL = ['banqi.settings.v1', 'banqi.lang', 'banqi.resume.v1'];
  // 合併以後的同名帳號（2026-12-12 複審）：新網址先開過一次就有一個自己建的「玩家」（幾盤），舊網址帶來的「玩家」（id 不同）是另一個帳號——
  // 兩個都留著（不自動併、不刪），但現在用的帳號的盤數比帶進來的同名帳號少的話，改用帶進來的那一個（盤數最多的）；不然看起來像積分不見了，
  // 他可能刪錯（刪帳號會連紀錄一起刪）。ids＝這一次合併新加進來的帳號 id（2026-12-12 第四輪複審：原本是帶進來的全部帳號，
  // 他換回自己的帳號以後，舊網址每帶來一次、按一次合併，就又被換回盤數多的那一個）。回傳換過去的 id，沒換＝null
  function devPreferRicher(ids) {
    var cur = current();
    if (!cur) return null;
    var games = loadGames(), count = function (id) { return games.filter(function (g) { return g.pid === id; }).length; };
    var best = null, most = count(cur.id);
    ids.forEach(function (id) {
      var p = profile(id);
      if (!p || p.id === cur.id || p.name !== cur.name) return;
      var n = count(p.id);
      if (n > most) { best = p; most = n; }
    });
    return best && setCurrent(best.id) ? best.id : null;
  }
  function devMerge(env, check, now, opts) {
    var had = {};
    profileList().forEach(function (p) { had[p.id] = true; });
    var bk = devToBackup(env), r = importText(JSON.stringify(bk), now);
    if (!r.ok) return r;
    r.switched = devPreferRicher(bk.profiles.map(function (p) { return p.id; }).filter(function (id) { return !own(had, id); }));
    var d = env.data, info = { hasProfile: function (id) { return typeof id === 'string' && !!profile(id); } };
    r.filled = [];
    DEV_KEYS.forEach(function (s) {
      if (DEV_FILL.indexOf(s.key) < 0 || !own(d, s.key)) return;
      if (s.key === 'banqi.resume.v1' && opts && opts.noResume) return;
      var cur = null;
      try { cur = localStorage.getItem(s.key); } catch (e) { return; }
      if (cur !== null) return;
      var fn = own(DEV_CHECK, s.key) ? DEV_CHECK[s.key] : check && own(check, s.key) ? check[s.key] : null, ok = false;
      try { ok = typeof fn === 'function' && !!fn(d[s.key], info); } catch (e) { ok = false; }
      if (!ok) return;
      try { localStorage.setItem(s.key, s.json ? JSON.stringify(d[s.key]) : String(d[s.key])); r.filled.push(s.name); } catch (e) { /* 存不下：這一項不補 */ }
    });
    return r;
  }
  // 這份信封合併進來會不會多什麼（搬家網址又帶來一次舊的紀錄：不會多＝不用再問）。2026-12-12 第四輪複審：原本只比每一盤的 ts 與每個帳號的 id，
  // 到了 500 盤上限（新網址把最舊的丟了）、8 個帳號滿了（帶來的帳號本來就加不進來）的人每次打開舊圖示都被問一次。
  // 現在照合併的規則在記憶體裡試算一次（mergePlan，不寫）：新加的帳號、新加的盤（照 500 盤上限截過以後）、新加的棋譜都是 0＝covered。
  // 帳號上的積分、成就，與設定、語言、存檔不算（舊網址帶來的是比較舊的那一份）。刪過的帳號試算會加回來＝不是 covered（app.js 另外記處理過的那幾份，banqi.importSeen）
  function devCovered(data) {
    var plan = mergePlan(devToBackup({ data: plainObj(data) ? data : {} }));
    return !!plan && !plan.res.profiles && !plan.res.games && !plan.res.recs;
  }
  // 一份信封的 data 的指紋（app.js 的 banqi.importSeen 用：同一份紀錄回答過就不再問）：JSON 字串的 53 位元雜湊（cyrb53），寫成 36 進位。
  // 不看 exportedAt（舊網址每次打開都重包一次，時間不同、紀錄一樣）
  function devFingerprint(data) {
    var s = JSON.stringify(plainObj(data) ? data : {}), h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 's' + s.length.toString(36) + '-' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }
  // 確認框用的摘要：{ profiles: [{ name, rating: { 玩法: 分數 } }], games 盤數, recs 棋譜數, resume 有沒有沒下完的盤, settings 有沒有設定,
  //   last 最後一盤結束的時間（沒有盤＝null） }。數的是程式平常讀得到的（看不懂的那幾筆不算）
  function devSummary(data) {
    data = data || {};
    var out = { profiles: [], games: 0, recs: 0, resume: own(data, 'banqi.resume.v1'), settings: own(data, 'banqi.settings.v1'), last: null };
    var st = own(data, PKEY) && plainObj(data[PKEY]) ? cleanProfiles(clone(data[PKEY])) : null;
    if (st) st.list.forEach(function (p) {
      var rt = {};
      if (p.rating) MODES.concat(Object.keys(p.rating)).forEach(function (m) { if (own(p.rating, m) && !own(rt, m)) rt[m] = p.rating[m].r; });
      out.profiles.push({ name: p.name, rating: rt });
    });
    if (Array.isArray(data[GKEY])) data[GKEY].forEach(function (g) {
      if (!validGame(g)) return;
      out.games++;
      if (out.last === null || timeOf(g) > out.last) out.last = timeOf(g);
    });
    if (plainObj(data[RKEY]) && plainObj(data[RKEY].recs)) out.recs = Object.keys(data[RKEY].recs).filter(function (k) { return validRec(data[RKEY].recs[k]); }).length;
    return out;
  }

  // 搬家網址的 #import= 那一段：信封 → JSON → UTF-8 →（有 CompressionStream、而且壓了比較小）gzip → base64url（沒有補位的 =）。
  // 解的一邊看開頭兩個位元組：1f 8b＝gzip（要 DecompressionStream），不然就是 JSON 的 UTF-8（JSON 一定是 { 開頭）。
  // 搬家時兩邊是同一台裝置的同一個瀏覽器，舊網址壓得了、新網址就解得了。
  var DEV_UNZIP_MAX = 16 * 1024 * 1024; // 解開最多 16 MB（localStorage 一個網域大約 5 MB；擋惡意的小網址解出超大的東西）
  function b64u(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str)) throw new Error('b64');
    var s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4)), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  // bytes 流過一個 TransformStream（壓縮或解壓縮），超過 max 個位元組就丟錯
  function pump(bytes, ts, max) {
    var rd = new Blob([bytes]).stream().pipeThrough(ts).getReader(), parts = [], n = 0;
    function step() {
      return rd.read().then(function (r) {
        if (r.done) {
          var out = new Uint8Array(n), o = 0;
          parts.forEach(function (p) { out.set(p, o); o += p.length; });
          return out;
        }
        n += r.value.length;
        if (max && n > max) {
          try { var c = rd.cancel(); if (c && c.then) c.then(null, function () { /* 無 */ }); } catch (e) { /* 無 */ }
          throw new Error('big');
        }
        parts.push(r.value);
        return step();
      });
    }
    return step();
  }
  // 信封 → 網址的那一段（Promise）。gzip＝true／false 強制壓或不壓（測試用）；省略＝有 CompressionStream 而且比較小才壓
  function devEncode(env, gzip) {
    var plain = new TextEncoder().encode(JSON.stringify(env));
    if (gzip === false || typeof CompressionStream !== 'function') return Promise.resolve(b64u(plain));
    return pump(plain, new CompressionStream('gzip')).then(function (z) {
      return b64u(gzip === true || z.length < plain.length ? z : plain);
    }, function () { return b64u(plain); });
  }
  // 網址的那一段 → { text } 或 { error: 'bad'（不是 base64url、不是 UTF-8、解壓縮失敗、太大）| 'unzip'（壓縮過，這個瀏覽器沒有 DecompressionStream） }。
  // 只解出文字；收不收由 devParse 決定（跟手動匯入一樣）
  function devDecode(payload) {
    var bytes;
    try { bytes = unb64u(payload); } catch (e) { return Promise.resolve({ error: 'bad' }); }
    var gz = bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (gz && typeof DecompressionStream !== 'function') return Promise.resolve({ error: 'unzip' });
    var p = gz ? pump(bytes, new DecompressionStream('gzip'), DEV_UNZIP_MAX) : Promise.resolve(bytes);
    return p.then(function (b) {
      if (b.length > DEV_UNZIP_MAX) return { error: 'bad' };
      return { text: new TextDecoder('utf-8', { fatal: true }).decode(b) };
    }).then(null, function () { return { error: 'bad' }; });
  }
  // 搬家版轉到新網址時用：網址的那一段不超過 max 個字。太長先拿掉棋譜（banqi.recs.v1；帳號、積分、戰績、設定、存檔照帶），
  // 還是太長＝不帶（null，新網址那邊用「匯出紀錄」的檔案）。回傳 Promise：{ payload, dropped: [拿掉的鍵] } 或 null（data 是空的、太長）
  function devHashPayload(env, max) {
    if (!env || !plainObj(env.data) || !Object.keys(env.data).length) return Promise.resolve(null);
    return devEncode(env).then(function (p) {
      if (p.length <= max) return { payload: p, dropped: [] };
      if (!own(env.data, RKEY)) return null;
      var lite = clone(env);
      delete lite.data[RKEY];
      if (!Object.keys(lite.data).length) return null;
      return devEncode(lite).then(function (q) { return q.length <= max ? { payload: q, dropped: [RKEY] } : null; });
    });
  }

  root.BanqiStats = {
    DEV_FORMAT: DEV_FORMAT, DEV_KEYS: DEV_KEYS, devEnvelope: devEnvelope, devParse: devParse, devWrite: devWrite, devSummary: devSummary,
    devEncode: devEncode, devDecode: devDecode, devHashPayload: devHashPayload, cleanProfiles: cleanProfiles,
    devRawEnvelope: devRawEnvelope, devToBackup: devToBackup, devMerge: devMerge, devCovered: devCovered, devFingerprint: devFingerprint,
    exportData: exportData, exportText: exportText, importText: importText, BACKUP_FORMAT: BACKUP_FORMAT, MAX_GAMES: MAX_GAMES,
    PKEY: PKEY, GKEY: GKEY, RKEY: RKEY, MAX_RECS: MAX_RECS, saveRec: saveRec, recOf: recOf, recSet: recSet, MAX_PROFILES: MAX_PROFILES, NAME_MAX: NAME_MAX, MODES: MODES, LEVELS: LEVELS, REASONS: REASONS,
    initProfiles: initProfiles, profileList: profileList, profile: profile, current: current, setCurrent: setCurrent,
    addProfile: addProfile, renameProfile: renameProfile, deleteProfile: deleteProfile, setRating: setRating,
    loadGames: loadGames, loadFor: loadFor, upsert: upsert, find: find, validGame: validGame, validLevel: validLevel,
    summary: summary, winRate: winRate, timeOf: timeOf, peak: peak,
    ACH: ACH, cleanAchievements: cleanAchievements, achDerive: achDerive, achFacts: achFacts, achFromFacts: achFromFacts, achSync: achSync, achList: achList
  };
})(typeof self !== 'undefined' ? self : this);
