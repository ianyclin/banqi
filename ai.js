/*
 * 暗棋：電腦對手（設計見 README「電腦對手」一節；規則照 docs/rules-spec.md，規則引擎 engine.js 是權威）
 *
 * 只看公開資訊：think／choose 只讀 publicView 的公開欄位（board、pool、captured、colors、turn、chain、
 * quietPlies、drawPlies、seen、mode、result、noChase）。傳進完整狀態也一樣只讀這些欄位；暗子的真實身分這個檔案碰不到。
 * 禁止長捉（規格 8.5，選項）：根節點照引擎的 forbiddenSteps 拿掉被禁的走子；搜尋裡面不管這條（近似；置換表不存跟歷史有關的禁手效果）。
 *
 * 搜尋：Expectiminimax。決策節點用 αβ（negamax、fail-soft）；機會節點（翻子；連吃玩法的攻擊暗子）用 Star1
 * （Ballard 1983；照 Hsu 的 TCG 講義的寫法：每個結果的視窗 (A, B)、上下界 m／M），結果是袋子裡每一種子、權重是個數。
 * 連吃的接著吃是普通的決策節點（同一方再走）；每一下扣一層，stop 是一步但不扣（收手）。
 * 迭代加深，預算用「節點數」（每走一步＝一個節點），所以強度跟機器快慢無關；另有牆鐘時間上限只當保險。
 * 置換表的鍵：公開盤面＋未翻子袋＋輪到哪一色＋連吃中的那一格（子樹碰得到不吃不翻上限的影響時再加計數）。重複盤面、不吃不翻計數照引擎判。
 *
 * 評估（全部在參數表與功能開關後面，可以調、可以拿掉）：
 *   天敵數子力：子的價值＝top × ratio^n，n＝還活著（含未翻開）、能走步吃它的敵方子數＋cannonPred × 敵方活著的炮數
 *   （炮能跳吃任何子，算「部分天敵」）。炮自己也照這樣算（天敵＝帥仕相俥傌＋部分的炮；兵吃不了炮），用自己的 top／ratio。
 *   沒有暗子時看「吃不掉的子」：一方有一個子是對方剩下的子都吃不了的，他就不會被吃光——另一方最多和棋（評估壓在和棋值以下但仍照子力分高低，見 drawSquash）。
 *   位置項：機動性、被困、炮線、帥（將）的安全、翻子風險；沒有靜態搜尋的等級另加「吊著的子」（輪到的人最好的一吃）。
 *   帥被追（genDanger）：敵兵離帥多近、是不是沿著空線過來，乘上帥被困的程度（安全退路少、在角落或邊上；旁邊的暗子算半條退路）。
 *   和棋：領先時和棋算負分（contempt）；沒有暗子時領先看的是「誰有吃不掉的子」，不是子力差。
 *   接近不吃不翻上限時把評估往和棋值拉（逼領先的一方去吃、去翻）。
 *   第 7 級神將自帶幾個參數（chaseHid、chaseW；2026-11-29 起另有帥的 top 2000、genDanger 30、kingSafety 240；
 *   2026-12-11 起換成「擬合參數」：top 的六格、ratio、炮的三項、位置項、chaseW、chaseKing、fcRisk、contempt 都自帶），見 LEVELS。
 *   六個知識開關（2026-11，每一級都關，等梯度量過；2026-11-27 起第 7 級神將開 chase、flipCannon，見 LEVELS）：cannonAtk 炮控線、flipCannon 炮口／反炮口、flipEdge 口訣翻法（只在根節點）、
 *   chase 追殺距離、protect 生根、tradeAhead 領先換子。關著時每一項都不算（黃金檔測試驗逐位元相同）。
 *   另三個（2026-11-27，也都關）：lock 安全著數／關廁所（凍住的子、閒著、沒閒著可走）、guard 顧暗子（對方翻我守著的暗格）、central 殘局佔中路。
 *   殘局精確知識（2026-11-27，也都關）：uFloor 吃不到的子在暗子期也算；egtb 沒有暗子、≤4 子時查明子殘局庫（表由呼叫端解好餵進來，
 *   BanqiAI.egtb.add；這個檔不解表、不碰 egtb.js）；stepSafe 只剩炮吃得到時給部分底線（開著時 uFloor 也開）；
 *   stuckExt 沒有暗子、快沒步可走時多搜一層。lastPred（也關）：對方已經沒有任何能走步吃它的子時，天敵數子力另外加價。
 *
 * 純 ES5（同 engine.js），UMD：瀏覽器／Worker 下先載 engine.js 再載這個檔，掛到 self.BanqiAI；node 用 require('./ai.js')。
 */
(function (root, factory) {
  var isNode = typeof module === 'object' && module && module.exports;
  var E = isNode ? require('./engine.js') : root.BanqiEngine;
  var A = factory(E);
  if (isNode) module.exports = A;
  else root.BanqiAI = A;
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  // ------------------------------------------------------------ 常數與表

  var N = 32, HID = 15;
  var K_FLIP = 5, K_MOVE = 1, K_CAPTURE = 2, K_ATTACK = 3, K_STOP = 4; // 步的編碼：種類 | 起點<<3 | 終點<<8；0 不是任何一步
  var T_K = 0, T_G = 1, T_M = 2, T_R = 3, T_N = 4, T_C = 5, T_P = 6;
  var R_NONE = 0, R_LOSS = 1, R_WIN = 2, R_DRAW = 3; // 對「輪到的人」而言
  var WIN = 100000, VMIN = -WIN, VMAX = WIN, EVAL_CAP = 60000, MATE_ZONE = WIN - 1000;
  var INF = Infinity;
  var MAXPLY = 160, MAXM = 160;

  // 子的內部代號：0 空、1–7 紅 K G M R N C P、8–14 黑、15 暗子
  var COL = new Int8Array(16), TYP = new Int8Array(16), CODE_OF = {}, COUNT_OF = new Int8Array(16);
  COL[0] = COL[HID] = -1; TYP[0] = TYP[HID] = -1;
  E.TYPES.forEach(function (t, i) {
    CODE_OF[t] = 1 + i; CODE_OF[t.toLowerCase()] = 8 + i;
    COL[1 + i] = 0; COL[8 + i] = 1; TYP[1 + i] = i; TYP[8 + i] = i;
    COUNT_OF[1 + i] = COUNT_OF[8 + i] = E.COUNT[t];
  });
  // CAN[a*7+t]：a 型的子能不能走步吃 t 型的子（照引擎的 canStepCapture，不看顏色）
  var CAN = new Int8Array(49);
  for (var ia = 0; ia < 7; ia++) for (var it = 0; it < 7; it++) CAN[ia * 7 + it] = E.canStepCapture(E.TYPES[ia], E.TYPES[it]) ? 1 : 0;
  // PRED[t]：能走步吃 t 的子型（炮不能走步吃，自然不在裡面）＝「天敵」；炮另外以 cannonPred 的權重算成每一種子的部分天敵
  var PRED = [];
  for (it = 0; it < 7; it++) { var pl = []; for (ia = 0; ia < 7; ia++) if (CAN[ia * 7 + it]) pl.push(ia); PRED.push(pl); }

  // 鄰格與射線（跟引擎同一套幾何：a1=0、d1=3、a2=4；不跨邊）
  var NBS = new Int8Array(N * 4), NBC = new Int8Array(N);
  var RAYBUF = [], RAYS = new Int16Array(N * 4), RAYL = new Int8Array(N * 4);
  // RAYM[sq*4+d]：同一條射線上的格子（位元）。方向 0（往上一列，＋4）、2（往右，＋1）格號遞增，1、3 遞減（cannonTarget 用）
  var RAYM = new Int32Array(N * 4);
  (function () {
    var DIRS = [[0, 1], [0, -1], [1, 0], [-1, 0]];
    for (var i = 0; i < N; i++) {
      var c0 = i % 4, r0 = (i - c0) / 4;
      var nb = E.NEIGHBORS[i];
      NBC[i] = nb.length;
      for (var k = 0; k < nb.length; k++) NBS[i * 4 + k] = nb[k];
      for (var d = 0; d < 4; d++) {
        RAYS[i * 4 + d] = RAYBUF.length;
        var c = c0 + DIRS[d][0], r = r0 + DIRS[d][1], len = 0;
        while (c >= 0 && c < 4 && r >= 0 && r < 8) { RAYBUF.push(r * 4 + c); RAYM[i * 4 + d] |= 1 << (r * 4 + c); len++; c += DIRS[d][0]; r += DIRS[d][1]; }
        RAYL[i * 4 + d] = len;
      }
    }
    RAYBUF = new Int8Array(RAYBUF);
  })();
  function dist(a, b) { return Math.abs((a % 4) - (b % 4)) + Math.abs(((a / 4) | 0) - ((b / 4) | 0)); }

  // Zobrist（固定種子，跟對局的亂數無關）
  var zr = E.makeRng(0x5eed1234);
  function zi() { return zr() | 0; }
  var Z1 = new Int32Array(N * 16), Z2 = new Int32Array(N * 16);
  for (var zk = 0; zk < N * 16; zk++) { if (zk % 16 === 0) { Z1[zk] = 0; Z2[zk] = 0; } else { Z1[zk] = zi(); Z2[zk] = zi(); } }
  var ZS1 = zi(), ZS2 = zi();
  var ZB1 = new Int32Array(16 * 6), ZB2 = new Int32Array(16 * 6);
  for (zk = 0; zk < 16 * 6; zk++) { ZB1[zk] = zi(); ZB2[zk] = zi(); }
  var ZC1 = new Int32Array(N + 1), ZC2 = new Int32Array(N + 1);
  for (zk = 0; zk <= N; zk++) { ZC1[zk] = zk ? zi() : 0; ZC2[zk] = zk ? zi() : 0; }
  var ZQ1 = new Int32Array(256), ZQ2 = new Int32Array(256); // 不吃不翻計數（只在它會影響值的時候進鍵）
  for (zk = 0; zk < 256; zk++) { ZQ1[zk] = zi(); ZQ2[zk] = zi(); }

  // ------------------------------------------------------------ 參數表與功能開關

  var DEFAULT_PARAMS = {
    top: [1000, 1000, 1000, 1000, 1000, 0, 1000], // 天敵數模型的 top（K G M R N C P；炮用 cannonTop）
    ratio: 0.8,          // 每多一個活著的天敵，價值乘這個數
    cannonPred: 0.5,     // 敵方每一門活著的炮算幾個天敵（炮能跳吃任何子，但要有炮台、要對上線）
    cannonTop: 750,      // 炮的 top：炮的天敵（帥仕相俥傌＋部分的炮）全死時的價值
    cannonRatio: 0.9,    // 炮每多一個活著的天敵乘這個數（全滿 n＝10：750 × 0.9^10 ≈ 262，高於俥的 168；Misty 的教訓：炮不能低估）
    mobility: 4,         // 每一個能走的空格
    trapped: 0.4,        // 被威脅又沒有安全退路的子，扣它價值的這個比例
    cannonLine: 20,      // 炮現在能跳吃的每一個目標
    kingSafety: 80,      // 帥（將）沒有退路時，附近每一個敵兵
    genDanger: 10,       // 帥被追：Σ敵兵（距離 1／2／3／4 記 4／3／2／1，沿空線再 ×1.5）×（0.5＋被困＋角邊）× 這個數
    flipRisk: 0.5,       // 明子旁的暗格翻出它的天敵的期望損失
    hanging: 0.7,        // 輪到的人現在最好的一吃（扣掉被吃回）的這個比例（沒有靜態搜尋的等級用）
    contempt: 150,       // 和棋對領先方的扣分上限
    contemptFrac: 0.25,  // 和棋扣分＝子力差 × 這個比例（不超過 contempt）
    npWindow: 20,        // 不吃不翻剩這麼多手以內，評估往和棋值拉
    flipMinDepth: 3,     // 翻子門檻：非根節點剩餘深度不到這個數就不展開翻子（當作「可以等一手」，值見 passQ）
    flipTopK: 6,         // 非根節點最多展開幾個翻子（照啟發分數）
    qMaxDepth: 12,       // 靜態搜尋最多幾層
    // 六個知識開關（2026-11；每一級都關，等梯度量過才開——2026-11-27 起神將開 chase、flipCannon；見 README「知識開關」）
    cannonCtl: 2,        // cannonAtk：炮控制的空格（隔一個子之後到下一個子之前），每格
    fcHit: 1.0,          // flipCannon：翻出自己的炮正好隔一子對著敵方明子（× 那子的價值 × 袋子裡自己的炮的比例 × fcFlee／fcStuck；敵炮不加，見 flipCannonScore）
    fcOwn: 1.0,          // flipCannon：隔一子對著自己的明子的暗格，翻出敵炮就輪到對方、馬上吃掉那子（扣 × 那子的價值 × 袋子裡敵炮的比例）
    fcMouth: 0.5,        // flipCannon：自己的炮正對著的暗格（× 袋子裡敵炮以外的敵子的價值和／暗子數）
    fcRisk: 0.25,        // flipCannon：明子隔一子對著暗格，翻出敵炮的期望損失
    edgeW: 0.5,          // flipEdge：根節點翻子的偏好（口訣）乘這個數
    edgeKing: 3.0,       // flipEdge：袋子裡還有敵兵時，翻帥（將）旁邊的損失乘這個數（2 的話袋子全滿時帥旁還是正的 ＋3.55，要 2.087 以上才變負）
    edgeGain: 1.0,       // flipEdge：翻的那一格旁邊沒有空格（翻出的子走不掉）時，「得」乘這個數
    edgeFlee: 0.3,       // flipEdge：翻的那一格旁邊有空格時「得」乘這個數（翻完輪到對方，翻出的獵物可以走開）
    chaseHid: 12,        // chase：暗子剩這麼多以下才算追殺距離
    chaseW: 0.06,        // chase：獵物價值 ×（貼近度）× 這個數
    chaseKing: 1.5,      // chase：追兵的一方帥（將）已經翻開時，兵的價值乘這個數
    protectW: 5,         // protect：旁邊有自己明子的非兵明子，每個
    tradeW: 0.3          // tradeAhead：子力差 ×（1 ＋ 這個數 ×（32 − 活著的子）／32）
  };

  var FEATURE_KEYS = ['mobility', 'trapped', 'cannonLine', 'kingSafety', 'genDanger', 'flipRisk', 'hanging', 'contempt',
    'noProgress', 'tt', 'quiesce', 'flipGate', 'passQ', 'star1', 'history',
    'cannonAtk', 'flipCannon', 'flipEdge', 'chase', 'protect', 'tradeAhead'];

  var BASE_FEATURES = {
    mobility: true, trapped: true, cannonLine: true, kingSafety: true, genDanger: false, flipRisk: true, hanging: true,
    contempt: true, noProgress: false, tt: false, quiesce: false, flipGate: false, passQ: false, star1: true, history: true,
    cannonAtk: false, flipCannon: false, flipEdge: false, chase: false, protect: false, tradeAhead: false
  };
  function feats(over) {
    var f = {}, k;
    for (k in BASE_FEATURES) f[k] = BASE_FEATURES[k];
    for (k in over) f[k] = over[k];
    return f;
  }
  // 搜尋的實驗開關（2026-11-27；第 1–6 級都關（神將開 squash、star2），關著時搜尋跟原來一模一樣）：
  //   squash  勝率尺度：葉子的值換成 0.95·s／(|s|＋sqK)，勝負 ±(1 − ply·2⁻¹⁷)，機會節點的界變成 ±1（Star1 剪得動）
  //   star2   Star2 探測：機會節點先對每個結果只搜一步，拿到上界；加權和 ≤ α 就直接剪，否則把上界交給 Star1
  //   killer  每層兩個殺手步（不吃不翻的走子；排在吃子之後、history 之前）
  //   pvs     決策節點的 PVS：第一步全視窗，之後空視窗，fail high 再在 (α, β) 重搜
  // flipMax／flipGap：一條路上（根以下）最多展開幾個翻子、兩個展開的翻子之間至少隔幾層（只在 flipGate 開著的地方有用）
  FEATURE_KEYS.push('squash', 'star2', 'killer', 'pvs');
  DEFAULT_PARAMS.sqK = 1500;   // 勝率尺度的 K（s＝K 時是 0.475）
  DEFAULT_PARAMS.flipMax = 99; // 99＝不限
  DEFAULT_PARAMS.flipGap = 0;  // 0＝不限
  // 知識開關 lock（安全著數／關廁所，2026-11-27；每一級都關，等梯度量過）。safeQuiet(X)＝X 旁邊的空格裡，
  // 走過去不會被敵方明子走步吃（cannonAtk 開著時也不在敵炮線上）的格數（positional 主迴圈的 safe）：
  //   凍住：有空格、safeQuiet＝0、現在沒被威脅（被威脅的歸 trapped）的非兵明子，扣 lockW × VAL；
  //   閒著：暗子 ≤ tempoHid 時，tempoW ×（min(T 我, tempoCap) − min(T 敵, tempoCap)），T＝一方明子的 safeQuiet 總和；
  //   沒閒著可走：同上條件下輪到的人 T＝0、又沒有子可吃（不在連吃中），扣 zugW
  FEATURE_KEYS.push('lock');
  DEFAULT_PARAMS.lockW = 0.15;
  DEFAULT_PARAMS.tempoHid = 0;
  DEFAULT_PARAMS.tempoW = 6;
  DEFAULT_PARAMS.tempoCap = 3;
  DEFAULT_PARAMS.zugW = 60;
  // 知識開關 guard（顧暗子，2026-11-27；每一級都關）：c 的明子貼著暗格 h（或 h 是 c 的明炮的目標）時，對方翻 h 翻出 c 吃得了的子，
  // 接著是 c 走、馬上吃掉。cover_c＝Σ 暗格 h Σ 袋子裡對方的子型 t（t 在 c 守 h 的子型裡）BAG × VAL／HIDN；
  // 評估加 guardW ×（cover 我 − cover 敵），只在 0 ＜ 暗子 ≤ guardHid 時
  FEATURE_KEYS.push('guard');
  DEFAULT_PARAMS.guardW = 0.2;
  DEFAULT_PARAMS.guardHid = 32;
  // flipCannon 的炮口（fcMouth，2026-11-27）：翻完是對方先走，翻出的敵子能側走離開炮線、或吃掉翻的那一格旁邊自己的明子，就跑掉了——
  // 那一種子的獎乘 fcFlee；走不掉（旁邊沒有不在炮線上的空格、也吃不了旁邊自己的明子）乘 fcStuck
  DEFAULT_PARAMS.fcStuck = 1.0;
  DEFAULT_PARAMS.fcFlee = 0.3;
  // 知識開關 central（殘局佔中路／壓邊，2026-11-27；每一級都關）：每個非兵、非炮的明子算（盤上鄰格數 − 3）——中間 ＋1、邊上 0、角落 −1；
  // 暗子 ≤ centralHid 時加 centralW ×（我的和 − 對方的和）
  FEATURE_KEYS.push('central');
  DEFAULT_PARAMS.centralW = 8;
  DEFAULT_PARAMS.centralHid = 0;
  // 殘局精確知識（2026-11-27；每一級都關，等梯度量過）：
  //   uFloor  吃不到的子在暗子期也算：「有對方吃不到的子就不會被吃光」是定理（子只會因被吃而減少；有暗子就能翻，不會被困），
  //           所以 robustSide／drawSquash／drawValue 在暗子期也照用（關著時只在沒有暗子時用）
  FEATURE_KEYS.push('uFloor');
  //   egtb    沒有暗子、盤上 ≤ egMaxP 子時查明子殘局庫（經典、禁止長捉關）。表由呼叫端（梯度、測試、基準工具）用 egtb.js 解好、
  //           Solver.pack 打包後用 BanqiAI.egtb.add(name, bytes, maxDesc) 餵進來；這個檔不解表。值見 egValue：
  //           勝負而且 dist ≤ 剩下的不吃不翻手數時 ±(WIN − (ply ＋ egBase ＋ dist ＋ egGap·(盤上子數 − 2)))——egGap 讓「吃子進小表」
  //           永遠排在同一張表裡任何不吃的步前面（只看 dist 的話會繞圈走成重複和）；和、或 dist 超過剩下的手數：
  //           和棋值 ＋ egTie·(評估 − 和棋值)（夾在 ±egTieMax），理論勝負那一方再 ±egSlow
  FEATURE_KEYS.push('egtb');
  DEFAULT_PARAMS.egBase = 100;          // 查表的勝負分從 WIN − ply 再少這麼多（加 dist、子數項）
  DEFAULT_PARAMS.egGap = 128;           // 每多一子少這麼多（要大於最大的 dist 127）
  DEFAULT_PARAMS.egTie = 0.02;          // 和局：評估離和棋值的這個比例
  DEFAULT_PARAMS.egTieMax = 30;         // 和局：上面那一項最多這麼多
  DEFAULT_PARAMS.egSlow = 10;           // 理論勝負但 dist 超過剩下的不吃不翻手數（會和）：勝方 ＋、敗方 −
  DEFAULT_PARAMS.egMaxP = 4;            // 盤上最多幾子才查（5：5 子表只收表項 ≤ egMaxEntries、子孫 dist ≤ drawPlies 的，實際只有 PPPP-x）
  DEFAULT_PARAMS.egMaxEntries = 2400000; // 表項（2 × 局面數）超過這個數的表不查
  //   stepSafe 只剩炮吃得到時給部分底線：Ds[c]＝c 方活著的每一型（含暗子、含炮型）裡，「對方活著的走步天敵數」的最小值；
  //           Dc[c]＝盤上活子 ≥3 時對方的活炮數（否則 0）；對方只剩一門孤炮時 Ds＝Dc＝0。Ds＋Dc＝0 就是 hasSafePiece。
  //           權重 w[c]＝1（Ds＋Dc＝0）、ssC^Dc（Ds＝0、Dc ≥ 1）、0（其他）；評估換到紅方觀點 x，先紅後黑
  //           x ＋＝ w紅·(drawSquash(x, +1, d) − x)、x ＋＝ w黑·(drawSquash(x, −1, d) − x)（d＝和棋值，同 drawValue；兩方都是 1 時不動）。
  //           兩個遞增函數的凸組合，所以單調；權重只有 0／1 時跟原來的 robustSide＋drawSquash 逐位元相同。開著時 uFloor 一定開
  FEATURE_KEYS.push('stepSafe');
  DEFAULT_PARAMS.ssC = 0.7;
  //   stuckExt 快沒步可走時多搜一層：沒有暗子、不在連吃中、合法步 ≤ stuckMoves，而且這條路上加深不到 stuckMax 次的內部節點 depth＋1
  //           （規則 6.2 輪到時沒有合法步就輸；困死常在地平線外一兩層）。加深在置換表之前決定（鍵、存的深度都用加深後的 depth）
  FEATURE_KEYS.push('stuckExt');
  DEFAULT_PARAMS.stuckMoves = 2;
  DEFAULT_PARAMS.stuckMax = 2;
  // egtb 的呼叫端用：活著的子（含暗子）≤ egLook 時 BanqiAI.egtb.wanted 才列表（跟 egMaxP 脫鉤；egMaxP 4 時跟原來的 egMaxP＋1 一樣）。
  // 搜尋本身不看這個參數
  DEFAULT_PARAMS.egLook = 5;
  // 知識開關 lastPred（沒有走步天敵的子加價，2026-11-27；每一級都關）：天敵數子力從「剩 1 個走步天敵」到「剩 0 個」只漲 1／ratio 倍，
  // 分不出「對方已經沒有任何能走步吃它的子」這一步。開著時 PV 表另加 lpS × tp × max(0, lpN − eb)²／lpN²（tp＝炮用 cannonTop、
  // 其他用 top[t]；e＝n＋cannonPred × c）：lpAll＝0 只加 n＝0 的（eb＝max(e, 0.5)：敵炮 0、1 門時一樣），lpAll＝1 每個都加（eb＝e）。
  // 預設下 n＝0、敵炮 0 或 1 門加 0.5625 × tp，2 門加 0.25 × tp
  FEATURE_KEYS.push('lastPred');
  DEFAULT_PARAMS.lpS = 1;
  DEFAULT_PARAMS.lpN = 2;
  DEFAULT_PARAMS.lpAll = 0;
  // 翻子門檻的兩個實驗開關（2026-12-11；每一級都關，關著時搜尋逐位元不變；見 README「搜尋開關」）：
  //   noS3        剩餘深度 ≥ flipMinDepth、翻子多於 flipTopK 個的樹內節點：第 flipTopK＋1 個起直接略過，不放「等一手」候選。
  //               只在這個節點已經展開過至少一個真翻子時才拿掉；一個都沒展開（剩餘深度 < flipMinDepth、flipTopK ≤ 0、flipMax／flipGap
  //               擋下）照舊放等一手。Star2 的 probeChild 同一條規則（它只看子節點排第一的那一步，那一步被擋時一定還沒展開過翻子，
  //               所以照舊）
  //   passSearch  等一手改成「減深搜尋」整套（三件一起，不是單一變數）：(1) 換對方走、用 search(depth − 1 − passR) 求值（≤ 0 層就是
  //               靜態搜尋）；(2) 等一手期間不吃不翻計數照真翻子歸零、重複盤面的起點照真翻子設在這一手（推一筆盤面紀錄），結束後還原；
  //               (3) 不准連續等：經由等一手進來的節點（PASS_AT）要放等一手時改用舊的 passValue（passQ 關時 evaluate），不再遞迴。
  //               等一手本身不呼叫 make，不算節點。probeChild 同樣套用
  FEATURE_KEYS.push('noS3', 'passSearch');
  DEFAULT_PARAMS.passR = 0; // passSearch：等一手的子樹比真步再少搜幾層（0＝跟真步一樣減一層；要是 ≥ 0 的整數）

  // 分級（第一版，之後用自我對弈調）。name 是 i18n 的鍵（3b 接畫面時加到 i18n.js）
  var LEVELS = [
    { id: 1, name: 'ai.level1', algo: 'random', depth: 0, nodes: 0, features: {} },
    { id: 2, name: 'ai.level2', algo: 'search', depth: 1, nodes: 4000, features: feats({ contempt: false }) },
    { id: 3, name: 'ai.level3', algo: 'search', depth: 2, nodes: 6000, features: feats({ noProgress: true }) },
    { id: 4, name: 'ai.level4', algo: 'search', depth: 4, nodes: 20000, features: feats({ noProgress: true }) },
    { id: 5, name: 'ai.level5', algo: 'search', depth: 6, nodes: 150000, features: feats({ noProgress: true }) },
    { id: 6, name: 'ai.level6', algo: 'search', depth: 64, nodes: 300000,
      features: feats({ tt: true, quiesce: true, flipGate: true, passQ: true, noProgress: true, genDanger: true, hanging: false }) }
  ];
  // 第 7 級「神將」（作者 2026-10-25）：演算法、深度、所有功能開關都從第 6 級抄，節點預算 100 萬。
  // 2026-11-27 起另開 chase、flipCannon、squash、star2 四個開關，並自帶參數 chaseHid 32、chaseW 0.12（經典、連吃同一套）。
  // 2026-11-29 起再自帶 top 的帥 2000（其餘照 DEFAULT_PARAMS）、genDanger 30、kingSafety 240：原本開局時帥的子價（約 210）比仕、相還低，
  // 不珍惜自己的帥、也不去獵對方的帥。
  // 2026-12-11 起換成「擬合參數」（依據見 README「分級」）：top 的六格（炮那一格照舊 0，炮用 cannonTop）、ratio、cannonPred、cannonTop、
  // cannonRatio、mobility、trapped、cannonLine、kingSafety、genDanger、flipRisk、chaseW、chaseKing、fcRisk、contempt、contemptFrac；
  // chaseHid 32 與開關、節點預算照舊。
  // 等級的 params 是「等級自帶的參數」：configure 的順序是 DEFAULT_PARAMS ← 等級的 params ← 呼叫時的 opts.params（明寫的贏；
  // top 整個陣列換掉，不是逐格合併）；第 1–6 級沒有自帶參數。
  // 舊神將（tools/aispec.js 的寫法）：2026-11-29 那一版＝7:topK=2000,topG=1000,topM=1000,topR=1000,topN=1000,topP=1000,
  // p.ratio=0.8,p.cannonPred=0.5,p.cannonTop=750,p.cannonRatio=0.9,p.mobility=4,p.trapped=0.4,p.cannonLine=20,p.kingSafety=240,
  // p.genDanger=30,p.flipRisk=0.5,p.chaseW=0.12,p.chaseKing=1.5,p.fcRisk=0.25,p.contempt=150,p.contemptFrac=0.25；
  // 2026-11-27 那一版＝同一串再把 topK 改 1000、p.kingSafety 改 80、p.genDanger 改 10；
  // 2026-10-25 那一版＝6:nodes=1000000（或 7 再明寫四個開關為關、加上 2026-11-27 那一串）。
  // 不做背景預先思考（ponder）：量過沒有變強
  var L7F = feats(LEVELS[5].features);
  L7F.chase = true; L7F.flipCannon = true; L7F.squash = true; L7F.star2 = true;
  LEVELS.push({ id: 7, name: 'ai.level7', algo: LEVELS[5].algo, depth: LEVELS[5].depth, nodes: 1000000, features: L7F,
    params: { chaseHid: 32, chaseW: 0.4394, top: [3897, 2578, 1881, 1146, 1247, 0, 1372], genDanger: 68.07, kingSafety: 60,
      ratio: 0.6925, cannonPred: 0.2058, cannonTop: 1442, cannonRatio: 0.905, mobility: 16, trapped: 0.6182, cannonLine: 80,
      flipRisk: 0.125, chaseKing: 1.031, fcRisk: 0.0625, contempt: 357.9, contemptFrac: 1 } });
  var DEFAULT_TIME_LIMIT = 10000; // 毫秒；只是保險，正常由節點預算決定

  // ------------------------------------------------------------ 搜尋狀態（模組內共用；一次只跑一個搜尋）

  var B = new Int8Array(N), BAG = new Int8Array(16), ALIVE = new Int8Array(16), ALIVE_COL = new Int8Array(2);
  // OCC：有子的格子（位元；暗子也算）＝B[sq] ≠ 0。setup 算、setSq 跟著改、unmake 從 S_OCC 放回（unmake 直接寫 B，不經過 setSq）
  var OCC = 0;
  // PCM[色]：那一色的明子在哪些格（位元）；暗子＝OCC 去掉兩色明子。跟 OCC 同樣由 setup 算、setSq 改、unmake 從 S_PCM 放回
  var PCM = new Int32Array(2);
  var HIDN = 0, STM = 0, UNDEC = 0, CHAIN = -1, QUIET = 0, DRAWP = 60, MODE_CHAIN = false, RESULT = 0;
  var H1 = 0, H2 = 0, BH1 = 0, BH2 = 0;
  var REP1 = new Int32Array(1024), REP2 = new Int32Array(1024), REPLEN = 0, REPBASE = 0;
  var GEN_ALL = false; // true：連必敗的攻擊暗子也產生（只拿來跟引擎核對）

  // 走一步的復原紀錄
  var SP = 0, SMAX = MAXPLY + 64;
  var S_M = new Int32Array(SMAX), S_OC = new Int8Array(SMAX), S_X = new Int8Array(SMAX);
  var S_QUIET = new Int16Array(SMAX), S_CHAIN = new Int8Array(SMAX), S_STM = new Int8Array(SMAX), S_UNDEC = new Int8Array(SMAX);
  var S_H1 = new Int32Array(SMAX), S_H2 = new Int32Array(SMAX), S_BH1 = new Int32Array(SMAX), S_BH2 = new Int32Array(SMAX);
  var S_REPLEN = new Int16Array(SMAX), S_REPBASE = new Int16Array(SMAX), S_RES = new Int8Array(SMAX);
  // 子力版本號（加速用，值不變）：VAL、PB、MAT 只由 ALIVE、BAG、PV 決定。MAT_VER＝現在這組 ALIVE／BAG 的號碼——setup 從 0 起，
  // make 遇到翻子、吃子、攻擊暗子（改了 ALIVE 或 BAG）換一個沒用過的新號、舊號存進 S_MV，unmake 放回舊號；VAL_VER＝VAL 是照哪一號算的
  // （setup、configure 設 −1 作廢）。兩者相等時 computeVal 不必重算。只有 setup、make、unmake 改 ALIVE／BAG，只有 configure 改 PV
  var MAT_VER = 0, MAT_NEXT = 0, VAL_VER = -1, S_MV = new Float64Array(SMAX);
  var S_OCC = new Int32Array(SMAX), S_PCM = new Int32Array(SMAX * 2);
  // 檢查模式（只給測試開：_internal.debug(true)；預設關，關著時只多幾個布林判斷）：版本號命中時照樣重算、逐位元比對 VAL／PB／MAT；
  // 每個節點核對占用位元與 cannonTarget（dbgNode）；flipCannon 跳過的項核對是 ±0（dbgFc）；翻子門檻下省掉 flipScore 的排序
  // 跟原本的排序比對（dbgGate）。不一致就丟錯。
  // DBG_CNT：各項核對過的次數（測試看有沒有真的比到；見 debugMode）
  var DBG = false, DBG_CNT = [0, 0, 0, 0];

  var MV = new Int32Array(MAXPLY * MAXM), SC = new Float64Array(MAXPLY * MAXM);
  var HIST = new Float64Array(N * N);

  // 評估用
  // PV[(t*17 + n)*3 + c]：t 型的子、n 個走步天敵、c 門敵炮活著時的價值（configure 填）
  var VAL = new Float64Array(16), MAT = new Float64Array(2), PB = new Float64Array(16), PV = new Float64Array(7 * 17 * 3);
  var ACC_MOB = new Float64Array(2), ACC_TRAP = new Float64Array(2), ACC_CL = new Float64Array(2), ACC_FR = new Float64Array(2), ACC_KS = new Float64Array(2);
  var KSQ = new Int8Array(2), KEMP = new Int8Array(2);

  // 設定（configure 填）
  var F_MOB, F_TRAP, F_CL, F_KS, F_GD, F_FR, F_HANG, F_CONT, F_NP, F_TT, F_Q, F_GATE, F_PASSQ, F_STAR1, F_HIST, F_POS;
  var P_TOP = new Float64Array(7), P_MOB, P_TRAP, P_CL, P_KS, P_GD, P_FR, P_HANG, P_CONT, P_CF, P_NPW, P_FMD, P_FTOPK, P_QMAX;
  // 六個知識開關（預設全關）；P_KBON＝1／ratio − 1：天敵數模型裡死一個敵兵，自己的帥（將）漲的比例
  var F_CATK, F_FC, F_EDGE, F_CHASE, F_PROT, F_TRADE, F_KN, F_KNT; // F_KN：positional 每個子要叫 knPiece 的四個（cannonAtk、flipCannon、chase、protect）有沒有開；F_KNT：再加 lock、guard、central（knReset／knTerms）
  var P_FCSTUCK = 1, P_FCFLEE = 0.3, F_CENT = false, P_CENTW = 8, P_CENTHID = 0;
  var F_UF = false; // uFloor（見 FEATURE_KEYS.push('uFloor') 那一段）
  // egtb（見 FEATURE_KEYS.push('egtb') 那一段）。EG_ON：這次思考查不查（setup 算）；EG_ST：探測次數、查到的次數、
  // 查到而且 ply ≥ 2、計數 ≠ 0 的次數（置換表的鍵沒有計數，這種探測不該發生；測試斷言 0）。累計到 _internal.egStats(true) 歸零
  var F_EGTB = false, EG_ON = false, P_EGBASE = 100, P_EGGAP = 128, P_EGTIE = 0.02, P_EGTIEMAX = 30, P_EGSLOW = 10, P_EGMAXP = 4, P_EGMAXENT = 2400000;
  var EG_ST = [0, 0, 0];
  var F_SS = false, P_SSC = 0.7; // stepSafe（見 FEATURE_KEYS.push('stepSafe') 那一段）
  // stuckExt（見 FEATURE_KEYS.push('stuckExt') 那一段）：EXT_AT[ply]＝根到這一層的路上加深了幾次
  var F_STUCK = false, P_STUCKM = 2, P_STUCKMAX = 2, EXT_AT = new Int8Array(MAXPLY);
  var P_CCTL, P_FCHIT, P_FCOWN, P_FCMOUTH, P_FCRISK, P_EDGEW, P_EDGEK, P_EDGEG, P_EDGEF, P_CHHID, P_CHW, P_CHK, P_PROTW, P_TRADEW, P_KBON;
  // 搜尋的實驗開關（見 FEATURE_KEYS.push 那一段）。SQ_PLY：勝率尺度下每一層勝負分少多少——用 2⁻¹⁷ 不用 1e-5，
  // 這樣 1 − ply·SQ_PLY 加減 ply·SQ_PLY（置換表的層數調整）都是精確的，跟原尺度的整數一樣不會有捨入
  var F_SQ = false, F_STAR2 = false, F_KILL = false, F_PVS = false, P_SQK = 1500, P_FMAX = 99, P_FGAP = 0, FLIP_TRACK = false;
  var SQ_PLY = 1 / 131072, SQ_EPS = 1e-9, MATE_STEP = 1, ROOT_MATE_SQ = 0.999; // ROOT_MATE_SQ：think 根節點「算到勝負」就停的門檻（勝率尺度）
  var KIL = new Int32Array(MAXPLY * 2);                                            // 每層兩個殺手步
  var FL_CNT = 0, FL_LAST = -1000;                                                  // 這條路上（根以下）展開了幾個翻子、最後一個在第幾層
  // noS3／passSearch（見 FEATURE_KEYS.push('noS3', 'passSearch') 那一段）。PASS_AT[ply]＝1：這一層的節點是經由等一手進來的（只在
  // passSearch 的遞迴期間設，出來就放回 0）。FX_ST：累計 [樹內（根以下）展開的翻子數、passSearch 遞迴次數、連續等改用 passValue 的次數、
  // noS3 略過的節點數]，只在那幾條路上加一（量測用；_internal.flipStats 讀）
  var F_NOS3 = false, F_PSRCH = false, P_PASSR = 0, PASS_AT = new Int8Array(MAXPLY), FX_ST = [0, 0, 0, 0];
  var LO_BUF = new Float64Array(MAXPLY * 16), HI_BUF = new Float64Array(MAXPLY * 16); // Star2：每個結果的下界／上界
  var LAST_ROOT = [], LAST_SCORES = [];                                             // 最後一次 think 根節點的排序與分數（測試用）
  // lock（見 FEATURE_KEYS.push('lock') 那一段）：LK_FRZ 凍住的非兵子價值和、LK_T 閒著總數（每色）、LK_SQ／LK_N 凍住的格子（含兵，測試用）、LK_ZUG 有沒有扣 zugW
  var F_LOCK = false, P_LOCKW = 0.15, P_TEMPOHID = 0, P_TEMPOW = 6, P_TEMPOCAP = 3, P_ZUGW = 60;
  var LK_FRZ = new Float64Array(2), LK_T = new Int32Array(2), LK_SQ = new Int8Array(N), LK_N = 0, LK_ZUG = false;
  // guard（見 FEATURE_KEYS.push('guard') 那一段）；GD_COV：最後一次算的 cover（每色，測試用）
  var F_GUARD = false, P_GUARDW = 0.2, P_GUARDHID = 32, GD_COV = new Float64Array(2);
  var GD_B = new Float64Array(14), GD_BM = new Int32Array(2);

  // 預算
  var NODES = 0, LIMIT = 0, HARD_LIMIT = 0, DEADLINE = 0, STOPPED = false, STOP_REASON = '', COMPLETED = 0, SHOULD_STOP = null;

  // 置換表（2^18 格；用 AGE 分代，每次思考換一代，所以每一步的結果跟之前的思考無關）
  var TT_BITS = 18, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  var TK1 = null, TK2, TV, TD, TF, TM, TA, AGE = 0;
  var TT_EXACT = 1, TT_LOWER = 2, TT_UPPER = 3;
  function ensureTT() {
    if (TK1) return;
    TK1 = new Int32Array(TT_SIZE); TK2 = new Int32Array(TT_SIZE); TV = new Float64Array(TT_SIZE);
    TD = new Int8Array(TT_SIZE); TF = new Int8Array(TT_SIZE); TM = new Int32Array(TT_SIZE); TA = new Int32Array(TT_SIZE);
  }

  function now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }

  // ------------------------------------------------------------ 從公開資訊建內部局面

  function hashSquares(codes, stm) {
    var h1 = 0, h2 = 0;
    for (var i = 0; i < N; i++) { h1 ^= Z1[i * 16 + codes[i]]; h2 ^= Z2[i * 16 + codes[i]]; }
    if (stm) { h1 ^= ZS1; h2 ^= ZS2; }
    return [h1, h2];
  }
  function codeOfCell(x) { return x === null || x === undefined ? 0 : x === E.HIDDEN ? HID : CODE_OF[x]; }
  function colorIndex(c) { return c === 'b' ? 1 : 0; }

  function setup(view) {
    var i, c;
    for (i = 0; i < N; i++) B[i] = codeOfCell(view.board[i]);
    OCC = 0; PCM[0] = PCM[1] = 0;
    for (i = 0; i < N; i++) if (B[i] !== 0) { OCC |= 1 << i; if (B[i] !== HID) PCM[COL[B[i]]] |= 1 << i; }
    HIDN = 0;
    for (i = 0; i < N; i++) if (B[i] === HID) HIDN++;
    for (c = 0; c < 16; c++) { BAG[c] = 0; ALIVE[c] = COUNT_OF[c]; }
    for (var p in view.pool) if (CODE_OF[p]) BAG[CODE_OF[p]] = view.pool[p];
    for (i = 0; i < view.captured.length; i++) ALIVE[CODE_OF[view.captured[i]]]--;
    ALIVE_COL[0] = ALIVE_COL[1] = 0;
    for (c = 1; c <= 14; c++) ALIVE_COL[COL[c]] += ALIVE[c];
    UNDEC = view.colors[0] === null ? 1 : 0;
    STM = UNDEC ? 0 : colorIndex(view.colors[view.turn]);
    CHAIN = view.chain ? view.chain.sq : -1;
    QUIET = view.quietPlies; DRAWP = view.drawPlies; MODE_CHAIN = view.mode === 'chain';
    EG_ON = F_EGTB && !MODE_CHAIN && !view.noChase && EG_N > 0 && egAnyFull(); // 沒有一張子表齊的表：當成沒有表
    Q_T = F_NP ? Math.min(DRAWP - 1, DRAWP - P_NPW) : DRAWP - 1; // 計數到 DRAWP 和；noProgress 開著時超過 DRAWP − npWindow 就往和棋拉
    var h = hashSquares(B, STM); H1 = h[0]; H2 = h[1];
    BH1 = 0; BH2 = 0;
    for (c = 1; c <= 14; c++) { BH1 ^= ZB1[c * 6 + BAG[c]]; BH2 ^= ZB2[c * 6 + BAG[c]]; }
    // 盤面紀錄：引擎的鍵是 32 個字＋輪到哪一位（0／1）；這裡換成同一個盤面的雜湊（輪到的那一色）
    REPLEN = 0; REPBASE = 0;
    var seen = view.seen || [], cells = new Int8Array(N);
    for (var s = 0; s < seen.length; s++) {
      var key = seen[s];
      for (i = 0; i < N; i++) { var ch = key.charAt(i); cells[i] = ch === '.' ? 0 : ch === E.HIDDEN ? HID : CODE_OF[ch]; }
      var d = Number(key.charAt(N));
      var stm = UNDEC ? 0 : colorIndex(view.colors[d]);
      var hh = hashSquares(cells, stm);
      REP1[REPLEN] = hh[0]; REP2[REPLEN] = hh[1]; REPLEN++;
    }
    RESULT = R_NONE; SP = 0;
    MAT_VER = 0; MAT_NEXT = 0; VAL_VER = -1;
  }

  // ------------------------------------------------------------ 合法步（跟引擎同規則；另寫一份是為了快，測試逐步核對兩份一致）

  function setSq(sq, v) {
    var o = B[sq];
    H1 ^= Z1[sq * 16 + o] ^ Z1[sq * 16 + v];
    H2 ^= Z2[sq * 16 + o] ^ Z2[sq * 16 + v];
    B[sq] = v;
    OCC = v !== 0 ? OCC | (1 << sq) : OCC & ~(1 << sq);
    if (o !== 0 && o !== HID) PCM[COL[o]] &= ~(1 << sq);
    if (v !== 0 && v !== HID) PCM[COL[v]] |= 1 << sq;
  }
  function bagDec(c) {
    var n = BAG[c];
    BH1 ^= ZB1[c * 6 + n] ^ ZB1[c * 6 + n - 1];
    BH2 ^= ZB2[c * 6 + n] ^ ZB2[c * 6 + n - 1];
    BAG[c] = n - 1; HIDN--;
  }

  // 攻擊暗子有沒有可能成功：袋子裡有沒有這個子吃得了的敵子（炮：任何敵子）
  function attackCanWin(a) {
    var col = COL[a], at = TYP[a], base = col === 0 ? 8 : 1;
    for (var t = 0; t < 7; t++) if (BAG[base + t] > 0 && (at === T_C || CAN[at * 7 + t])) return true;
    return false;
  }

  // 從 sq 出發的吃子（與連吃玩法的攻擊暗子）寫進 MV[n…]；回傳新的 n
  function genFrom(sq, n, withAttacks) {
    var a = B[sq], at = TYP[a], col = COL[a], to, t, k;
    var atk = withAttacks && MODE_CHAIN && (GEN_ALL || attackCanWin(a));
    if (at === T_C) {
      for (var d = 0; d < 4; d++) {
        to = cannonTarget(sq, d); // 占用位元算的，跟原本逐格走的同一格（見 cannonTarget）
        if (to < 0) continue;
        t = B[to];
        if (t === HID) { if (atk) MV[n++] = K_ATTACK | (sq << 3) | (to << 8); }
        else if (COL[t] !== col) MV[n++] = K_CAPTURE | (sq << 3) | (to << 8);
      }
      return n;
    }
    var nb = sq * 4, cnt = NBC[sq];
    for (k = 0; k < cnt; k++) {
      to = NBS[nb + k]; t = B[to];
      if (t === 0) continue;
      if (t === HID) { if (atk) MV[n++] = K_ATTACK | (sq << 3) | (to << 8); }
      else if (COL[t] !== col && CAN[at * 7 + TYP[t]]) MV[n++] = K_CAPTURE | (sq << 3) | (to << 8);
    }
    return n;
  }

  // 連吃還能不能繼續（引擎 afterCapture 的判法：吃子或攻擊暗子都算目標，含必敗的攻擊）
  function hasTargetFrom(sq) {
    var a = B[sq], at = TYP[a], col = COL[a], to, t, k;
    if (at === T_C) {
      for (var d = 0; d < 4; d++) {
        var j = RAYS[sq * 4 + d], e = j + RAYL[sq * 4 + d];
        while (j < e && B[RAYBUF[j]] === 0) j++;
        j++;
        while (j < e && B[RAYBUF[j]] === 0) j++;
        if (j >= e) continue;
        t = B[RAYBUF[j]];
        if (t === HID || COL[t] !== col) return true;
      }
      return false;
    }
    var nb = sq * 4, cnt = NBC[sq];
    for (k = 0; k < cnt; k++) {
      to = NBS[nb + k]; t = B[to];
      if (t === 0) continue;
      if (t === HID) return true;
      if (COL[t] !== col && CAN[at * 7 + TYP[t]]) return true;
    }
    return false;
  }

  // qOnly：只要吃子（靜態搜尋用；連吃中另加 stop）
  // 暗格、輪到的那一色的明子都照位元集合（PCM、OCC）由格號小到大走，產生的順序跟逐格掃 0…31 一樣
  function genMoves(n, qOnly) {
    var i, k, nb, cnt, m, low;
    if (CHAIN >= 0) {
      n = genFrom(CHAIN, n, !qOnly);
      MV[n++] = K_STOP;
      return n;
    }
    if (!qOnly) for (m = OCC & ~(PCM[0] | PCM[1]); m !== 0; m ^= low) { low = m & -m; MV[n++] = K_FLIP | ((31 - Math.clz32(low)) << 8); }
    if (UNDEC) return n;
    for (m = PCM[STM]; m !== 0; m ^= low) {
      low = m & -m; i = 31 - Math.clz32(low);
      if (!qOnly) {
        nb = i * 4; cnt = NBC[i];
        for (k = 0; k < cnt; k++) if (B[NBS[nb + k]] === 0) MV[n++] = K_MOVE | (i << 3) | (NBS[nb + k] << 8);
      }
      n = genFrom(i, n, !qOnly);
    }
    return n;
  }

  function hasAnyMove() {
    if (HIDN > 0) return true;
    for (var i = 0; i < N; i++) {
      var a = B[i];
      if (a === 0 || a === HID || COL[a] !== STM) continue;
      var nb = i * 4, cnt = NBC[i];
      for (var k = 0; k < cnt; k++) if (B[NBS[nb + k]] === 0) return true;
      if (hasTargetFrom(i)) return true;
    }
    return false;
  }

  // 一手結束、換人之後判勝負（引擎 computeResult 的順序：先輸、再和）
  function computeResult() {
    if (ALIVE_COL[STM] === 0) return R_LOSS;
    if (ALIVE_COL[STM ^ 1] === 0) return R_WIN;
    if (HIDN === 0 && !hasAnyMove()) return R_LOSS;
    if (QUIET >= DRAWP) return R_DRAW;
    var c = 0;
    for (var i = REPBASE; i < REPLEN; i++) if (REP1[i] === H1 && REP2[i] === H2) c++;
    if (c >= 3) return R_DRAW;
    return R_NONE;
  }

  function endMove(irrev) {
    CHAIN = -1;
    if (irrev) { QUIET = 0; REPBASE = REPLEN; } else QUIET++;
    STM ^= 1; H1 ^= ZS1; H2 ^= ZS2;
    REP1[REPLEN] = H1; REP2[REPLEN] = H2; REPLEN++;
    RESULT = computeResult();
  }

  function afterCapture(sq) {
    if (MODE_CHAIN && ALIVE_COL[STM ^ 1] > 0 && hasTargetFrom(sq)) { CHAIN = sq; RESULT = R_NONE; }
    else endMove(1);
  }

  function checkLimits() {
    if (SHOULD_STOP && SHOULD_STOP()) { STOPPED = true; STOP_REASON = 'cancel'; return; }
    if (NODES >= LIMIT && (COMPLETED >= 1 || NODES >= HARD_LIMIT)) { STOPPED = true; STOP_REASON = 'nodes'; return; }
    if (now() > DEADLINE) { STOPPED = true; STOP_REASON = 'time'; }
  }

  // 走一步；oc 是機會節點的結果（翻出的子）
  function make(m, oc) {
    var sp = SP++;
    S_M[sp] = m; S_OC[sp] = oc; S_QUIET[sp] = QUIET; S_CHAIN[sp] = CHAIN; S_STM[sp] = STM; S_UNDEC[sp] = UNDEC;
    S_H1[sp] = H1; S_H2[sp] = H2; S_BH1[sp] = BH1; S_BH2[sp] = BH2; S_REPLEN[sp] = REPLEN; S_REPBASE[sp] = REPBASE; S_RES[sp] = RESULT;
    S_MV[sp] = MAT_VER; S_OCC[sp] = OCC; S_PCM[2 * sp] = PCM[0]; S_PCM[2 * sp + 1] = PCM[1];
    NODES++;
    if ((NODES & 1023) === 0 || NODES === LIMIT) checkLimits();
    var k = m & 7, from = (m >> 3) & 31, to = (m >> 8) & 31, a, x;
    if (k !== K_MOVE && k !== K_STOP) MAT_VER = ++MAT_NEXT; // 翻子、吃子、攻擊暗子：ALIVE 或 BAG 會變
    if (k === K_FLIP) {
      setSq(to, oc); bagDec(oc);
      if (UNDEC) { UNDEC = 0; if (COL[oc] !== STM) { STM = COL[oc]; H1 ^= ZS1; H2 ^= ZS2; } }
      endMove(1);
    } else if (k === K_MOVE) {
      a = B[from]; setSq(from, 0); setSq(to, a); endMove(0);
    } else if (k === K_CAPTURE) {
      a = B[from]; x = B[to]; S_X[sp] = x;
      setSq(from, 0); setSq(to, a); ALIVE[x]--; ALIVE_COL[COL[x]]--;
      afterCapture(to);
    } else if (k === K_ATTACK) {
      a = B[from]; bagDec(oc);
      if (COL[oc] !== COL[a] && (TYP[a] === T_C || CAN[TYP[a] * 7 + TYP[oc]])) {
        S_X[sp] = 1; setSq(from, 0); setSq(to, a); ALIVE[oc]--; ALIVE_COL[COL[oc]]--;
        afterCapture(to);
      } else {
        S_X[sp] = 0; setSq(to, oc); endMove(1);
      }
    } else {
      endMove(1);
    }
  }

  function unmake() {
    var sp = --SP, m = S_M[sp], oc = S_OC[sp], k = m & 7, from = (m >> 3) & 31, to = (m >> 8) & 31, x;
    if (k === K_FLIP) { B[to] = HID; BAG[oc]++; HIDN++; }
    else if (k === K_MOVE) { B[from] = B[to]; B[to] = 0; }
    else if (k === K_CAPTURE) { x = S_X[sp]; B[from] = B[to]; B[to] = x; ALIVE[x]++; ALIVE_COL[COL[x]]++; }
    else if (k === K_ATTACK) {
      if (S_X[sp]) { B[from] = B[to]; ALIVE[oc]++; ALIVE_COL[COL[oc]]++; }
      B[to] = HID; BAG[oc]++; HIDN++;
    }
    QUIET = S_QUIET[sp]; CHAIN = S_CHAIN[sp]; STM = S_STM[sp]; UNDEC = S_UNDEC[sp];
    H1 = S_H1[sp]; H2 = S_H2[sp]; BH1 = S_BH1[sp]; BH2 = S_BH2[sp]; REPLEN = S_REPLEN[sp]; REPBASE = S_REPBASE[sp]; RESULT = S_RES[sp];
    MAT_VER = S_MV[sp]; OCC = S_OCC[sp]; PCM[0] = S_PCM[2 * sp]; PCM[1] = S_PCM[2 * sp + 1];
  }

  // ------------------------------------------------------------ 評估

  // 天敵數子力：VAL[每種子]、MAT[每色]、PB[每種子]＝袋子裡它的敵方（走步）天敵個數。
  // 版本號沒變（ALIVE、BAG、PV 都跟上次算的時候一樣）就不重算（見 MAT_VER）
  function computeVal() {
    if (VAL_VER === MAT_VER) { if (DBG) dbgVal(); return; }
    VAL_VER = MAT_VER;
    calcVal();
  }
  var DBG_VAL = new Float64Array(16), DBG_PB = new Float64Array(16), DBG_MAT = new Float64Array(2);
  function dbgVal() {
    var i;
    DBG_CNT[0]++;
    for (i = 0; i < 16; i++) { DBG_VAL[i] = VAL[i]; DBG_PB[i] = PB[i]; }
    DBG_MAT[0] = MAT[0]; DBG_MAT[1] = MAT[1];
    calcVal();
    for (i = 0; i < 16; i++) if (!sameNum(DBG_VAL[i], VAL[i]) || !sameNum(DBG_PB[i], PB[i])) throw new Error('檢查模式：版本號命中但 VAL／PB 不同（代號 ' + i + '）');
    if (!sameNum(DBG_MAT[0], MAT[0]) || !sameNum(DBG_MAT[1], MAT[1])) throw new Error('檢查模式：版本號命中但 MAT 不同');
  }
  // 逐位元相同（分得出 0 與 −0；NaN 跟 NaN 算相同）
  function sameNum(a, b) { return a === b ? (a !== 0 || 1 / a === 1 / b) : (a !== a && b !== b); }
  function calcVal() {
    for (var col = 0; col < 2; col++) {
      var eb = col === 0 ? 8 : 1, mat = 0, ec = ALIVE[eb + T_C];
      for (var t = 0; t < 7; t++) {
        var code = 1 + col * 7 + t, preds = PRED[t], n = 0, nb = 0, v;
        for (var j = 0; j < preds.length; j++) { n += ALIVE[eb + preds[j]]; nb += BAG[eb + preds[j]]; }
        v = PV[(t * 17 + n) * 3 + ec];
        VAL[code] = v; PB[code] = nb;
        mat += ALIVE[code] * v;
      }
      MAT[col] = mat;
    }
  }

  // 炮從 sq 往 d 方向：炮台（第一個子，暗子也算）之後的第一個子的格子，沒有回 −1。
  // 用占用位元（OCC）：射線上有子的格子裡，格號遞增的方向取最低的兩個、遞減的方向取最高的兩個，第二個就是目標
  // （跟原本沿 RAYBUF 逐格走的寫法同一個格子；檢查模式在每個節點把 128 條射線都用逐格的寫法再算一次比對，見 dbgNode）
  function cannonTarget(sq, d) {
    var m = OCC & RAYM[sq * 4 + d];
    if ((d & 1) === 0) { m &= m - 1; return m === 0 ? -1 : 31 - Math.clz32(m & -m); }
    if (m === 0) return -1;
    m ^= 1 << (31 - Math.clz32(m));
    return m === 0 ? -1 : 31 - Math.clz32(m);
  }
  // 檢查模式（search、qsearch 每個節點進來時）：OCC、PCM 跟盤面一致；每一格每個方向的 cannonTarget 跟原本逐格走的寫法一樣
  function dbgNode() {
    var o = 0, i, d;
    for (i = 0; i < N; i++) if (B[i] !== 0) o |= 1 << i;
    if (o !== OCC) throw new Error('檢查模式：占用位元 ' + (OCC >>> 0).toString(2) + ' 跟盤面 ' + (o >>> 0).toString(2) + ' 不一致');
    var p0 = 0, p1 = 0;
    for (i = 0; i < N; i++) if (B[i] !== 0 && B[i] !== HID) { if (COL[B[i]]) p1 |= 1 << i; else p0 |= 1 << i; }
    if (p0 !== PCM[0] || p1 !== PCM[1]) throw new Error('檢查模式：明子位元跟盤面不一致');
    for (i = 0; i < N; i++) for (d = 0; d < 4; d++) {
      var j = RAYS[i * 4 + d], e = j + RAYL[i * 4 + d];
      while (j < e && B[RAYBUF[j]] === 0) j++;
      j++;
      while (j < e && B[RAYBUF[j]] === 0) j++;
      var r0 = j >= e ? -1 : RAYBUF[j], r = cannonTarget(i, d);
      if (r0 !== r) throw new Error('檢查模式：cannonTarget(' + i + ', ' + d + ') 位元算的 ' + r + '，逐格走的 ' + r0);
    }
    DBG_CNT[1]++;
  }

  // ATK[col*32+n]：col 色的明子裡，貼著 n 的那些能走步吃哪些子型（位元：1<<子型）
  var ATK = new Int32Array(64), CANMASK = new Int32Array(7), PREDMASK = new Int32Array(7); // PREDMASK[t]：能走步吃 t 的子型（位元）
  for (ia = 0; ia < 7; ia++) for (it = 0; it < 7; it++) if (CAN[ia * 7 + it]) { CANMASK[ia] |= 1 << it; PREDMASK[it] |= 1 << ia; }

  // a、b 在同一列或同一欄，中間全是空格（相鄰也算）
  function openLine(a, b) {
    var ca = a % 4, cb = b % 4, step;
    if (ca === cb) step = 4; else if (((a / 4) | 0) === ((b / 4) | 0)) step = 1; else return false;
    if (a > b) { var tmp = a; a = b; b = tmp; }
    for (var x = a + step; x < b; x += step) if (B[x] !== 0) return false;
    return true;
  }
  // 帥（將）被追的程度（c 色的帥；要先算好 ATK、KSQ）
  function genDanger(c) {
    var k = KSQ[c];
    if (k < 0) return 0;
    var ep = c === 0 ? 14 : 7, eb = (c ^ 1) * 32, room = 0, nb = k * 4, cnt = NBC[k], j, x;
    for (j = 0; j < cnt; j++) {
      x = B[NBS[nb + j]];
      if (x === 0) { if (!(ATK[eb + NBS[nb + j]] & 1) && !(F_CATK && coveredFor(eb + NBS[nb + j], k))) room += 1; } // 1＝1 << T_K：沒有敵子能吃到那一格的帥
      else if (x === HID) room += 0.5;                                 // 暗子：翻開以後可能讓出退路
    }
    var tight = room >= 2 ? 0 : 2 - room, edge = (4 - cnt) * 0.5, thr = 0;
    for (var sq = 0; sq < N; sq++) {
      if (B[sq] !== ep) continue;
      var d = dist(sq, k), w = d <= 1 ? 4 : d === 2 ? 3 : d === 3 ? 2 : d === 4 ? 1 : 0;
      if (w && openLine(sq, k)) w *= 1.5;
      thr += w;
    }
    return thr * (0.5 + tight + edge);
  }

  // 知識開關用的累計：COV[色]＝炮控制的空格（位元）、ACC_FCR＝明子隔一子對著暗格（翻出敵炮的期望損失）、ACC_PROT＝生根的子數
  var COV = new Int32Array(2), ACC_FCR = new Float64Array(2), ACC_PROT = new Float64Array(2);
  var PV_FIN = false; // PV 的每一格 ×4 都是有限數（configure 算；knPiece 的跳過要用）
  var A3_OK = false;  // 被翻子門檻整個擋下的節點可以不算翻子的啟發分數（configure 算；見 scoreMoves 的 gate）
  function popcnt(x) { var c = 0; while (x !== 0) { x &= x - 1; c++; } return c; }

  // chase（追殺距離）：c 色的追兵（明子、不含炮）對另一色的獵物（明子；genDanger 開著時不含帥，帥被追另有那一項）。
  // A 壓制 B＝A 吃得了 B、B 吃不了 A。每一個被壓制的獵物：最近的壓制者距離 d1、次近 d2（曼哈頓距離），
  // 貼近度 prox(d)＝max(0, 6 − d)／5，分數＝chaseW × 賞金 ×（prox(d1)＋0.5 × prox(d2)）。
  // 賞金＝獵物的價值；獵物是兵時另加「c 的帥活著時，死一個敵兵帥漲的價值」VAL[帥] ×（1／ratio − 1），c 的帥已經翻開時兵的賞金整個再 × chaseKing。
  // 要先算好 KSQ 與 CH_PM（positional 的主迴圈）。
  // 寫法（2026-11-27 加速；值逐位元跟原來的「逐格找追兵、逐格找獵物、內層算 dist」相同，tools/equiv.js 對照過）：
  //   CH_PM[子的代號]＝那種子在哪些格（位元；chase 開著時 positional 的第一個迴圈順便填、knReset 歸零）；
  //   CH_SQ[t]＝壓制 t 型的追兵的格子（照子型的大小關係寫死，載入時跟 CAN 核對，見下面）；
  //   獵物照格子編號由小到大累加（跟原來同一個加總順序與算式）；d1、d2 從距離 1 往外用環（CH_RING）找，到 5 為止——
  //   距離 6 以上的貼近度是 0，有壓制者但都在 6 以外時記 d1＝6（跟原來算出同一個值）；貼近度查表（CH_PROX，同一個算式先算好）。
  var CH_PM = new Int32Array(16), CH_SQ = new Int32Array(7), CH_RING = new Int32Array(N * 6), CH_PROX = new Float64Array(100);
  for (var cx = 0; cx < 100; cx++) CH_PROX[cx] = cx < 6 ? (6 - cx) / 5 : 0;
  for (var cp = 0; cp < N; cp++) for (var cq = 0; cq < N; cq++) { var cd = dist(cp, cq); if (cd >= 1 && cd <= 5) CH_RING[cp * 6 + cd] |= 1 << cq; }
  // chaseScore 把「誰壓制誰」照子型展開寫死了：壓制帥的是兵；壓制仕的是帥；相：帥仕；俥：帥仕相；傌：帥仕相俥；炮：帥仕相俥傌；兵：仕相俥傌。
  // 這裡在載入時拿 chaseScore 自己組出來的 CH_SQ 跟 CAN（引擎的 canStepCapture）核對，規則或組法改錯了就丟錯，不會悄悄算錯：
  // 兩色 × 每一種追兵 at（炮不當追兵）各單獨擺一個在 5 號格，CH_SQ[bt] 要正好是「at 壓制 bt」（CAN[at*7+bt] && !CAN[bt*7+at]）時
  // 那一格、否則 0（6 × 7＝42 對）；六種一起擺在 0、1、2、3、4、6 號格時，CH_SQ[bt] 要是壓制 bt 的那幾格合起來。
  // 獵物一個都不擺（prey＝0，不進迴圈）；P_CHW 暫時給 0，算完照原樣還回去，CH_PM 歸零
  (function () {
    var sw = P_CHW, c, at, bt, sup;
    P_CHW = 0;
    for (c = 0; c < 2; c++) {
      var cb = c * 7 + 1;
      for (var k = 0; k < 16; k++) CH_PM[k] = 0;
      for (at = 0; at < 7; at++) {
        if (at === T_C) continue;
        CH_PM[cb + at] = 1 << 5;
        chaseScore(c);
        for (bt = 0; bt < 7; bt++) {
          sup = CAN[at * 7 + bt] && !CAN[bt * 7 + at];
          if (CH_SQ[bt] !== (sup ? 1 << 5 : 0)) throw new Error('chase 的壓制表跟 canStepCapture 不一致：' + E.TYPES[at] + ' 對 ' + E.TYPES[bt]);
        }
        CH_PM[cb + at] = 0;
      }
      for (at = 0; at < 7; at++) if (at !== T_C) CH_PM[cb + at] = 1 << at;
      chaseScore(c);
      for (bt = 0; bt < 7; bt++) {
        sup = 0;
        for (at = 0; at < 7; at++) if (at !== T_C && CAN[at * 7 + bt] && !CAN[bt * 7 + at]) sup |= 1 << at;
        if (CH_SQ[bt] !== sup) throw new Error('chase 的壓制表跟 canStepCapture 不一致（六種一起）：' + E.TYPES[bt]);
      }
    }
    for (var k2 = 0; k2 < 16; k2++) CH_PM[k2] = 0;
    P_CHW = sw;
  })();
  function chaseDiff(me) { return chaseScore(me) - chaseScore(me ^ 1); }
  function chaseScore(c) {
    var cb = c * 7 + 1, pk = CH_PM[cb], pg = CH_PM[cb + 1], pm = CH_PM[cb + 2], pr = CH_PM[cb + 3], pn = CH_PM[cb + 4], pp = CH_PM[cb + 6];
    if (!(pk | pg | pm | pr | pn | pp)) return 0; // 沒有炮以外的明子
    var ob = (c ^ 1) * 7 + 1, kc = cb + T_K, kb = ALIVE[kc] > 0 ? VAL[kc] * P_KBON : 0, s = 0, m, low;
    var sm = pk | pg, sr = sm | pm, sn = sr | pr, sc = sn | pn, sp = pg | pm | pr | pn;
    CH_SQ[T_K] = pp; CH_SQ[T_G] = pk; CH_SQ[T_M] = sm; CH_SQ[T_R] = sr; CH_SQ[T_N] = sn; CH_SQ[T_C] = sc; CH_SQ[T_P] = sp;
    var prey = (pp && !F_GD ? CH_PM[ob + T_K] : 0) | (pk ? CH_PM[ob + T_G] : 0) | (sm ? CH_PM[ob + T_M] : 0) | (sr ? CH_PM[ob + T_R] : 0) |
      (sn ? CH_PM[ob + T_N] : 0) | (sc ? CH_PM[ob + T_C] : 0) | (sp ? CH_PM[ob + T_P] : 0);
    for (m = prey; m; m ^= low) {
      low = m & -m;
      var p = 31 - Math.clz32(low), b = B[p], bt = TYP[b], S = CH_SQ[bt], rb = p * 6, d1 = 99, d2 = 99;
      for (var d = 1; d <= 5; d++) {
        var x = S & CH_RING[rb + d];
        if (x) {
          if (d1 === 99) { d1 = d; if (x & (x - 1)) { d2 = d; break; } } else { d2 = d; break; }
        }
      }
      if (d1 === 99) d1 = 6;
      var bo = VAL[b];
      if (bt === T_P) { bo += kb; if (KSQ[c] >= 0) bo *= P_CHK; }
      s += bo * (CH_PROX[d1] + 0.5 * CH_PROX[d2]);
    }
    return P_CHW * s;
  }

  // cannonAtk：c 色的明炮在 sq，每個方向炮台（第一個子，暗子也算）之後、下一個子之前的空格算「被吃得到」，
  // 但要從「要走過去的那個子」看（只影響被困與帥被追的退路；控制格數 COV 不分）：
  //   炮台就是那個子自己時，它往前走一格炮線就斷了——這一段對站在炮台的子不算（CVX 記炮台那一格）；
  //   那個子正是炮現在的目標（炮台之後第一個子）時，它往後走進下一個子之前的空格還在炮口下——那一段只對它算（CVO 記目標那一格）。
  // CVX[c*32+x]：−1 沒蓋到；0–31＝蓋到、只有站在那一格的子不算；32＝對每個子都算（兩條炮線各自排除不同的格子，合起來就是每個子都算）。
  // CVO[c*32+x]：位元 p＝只對站在 p 的子算。（這幾個知識開關的本體另寫成函式，關著時 positional／flipScore 的大小不變——
  // 函式變大會讓 V8 不內聯，關著也變慢。例外：chase 的格子收集（CH_PM[a] |= 1 << sq，一行、關著時只多一個 F_CHASE 判斷）
  // 直接放在 positional 的第一個迴圈，是 2026-11-27 量過 chase 關著的基準沒有變慢才放的：每手 2 萬節點 27.16 → 27.02 ms、
  // 100 萬節點 1134 → 1160 ms（中位數，雜訊內；見 commit 0f00c97）。再加別的就要另外量）
  var CVX = new Int8Array(64), CVO = new Int32Array(64);
  function resetCover() { for (var k = 0; k < 64; k++) { CVX[k] = -1; CVO[k] = 0; } }
  function coverCannon(sq, c) {
    var cb = c * 32;
    for (var d = 0; d < 4; d++) {
      var j = RAYS[sq * 4 + d], e = j + RAYL[sq * 4 + d];
      while (j < e && B[RAYBUF[j]] === 0) j++;
      if (j >= e) continue;
      var scr = RAYBUF[j];
      for (j++; j < e && B[RAYBUF[j]] === 0; j++) {
        var x = RAYBUF[j], i = cb + x, o = CVX[i];
        CVX[i] = o < 0 || o === scr ? scr : 32;
        COV[c] |= 1 << x;
      }
      if (j >= e) continue;
      var tg = RAYBUF[j], y = B[tg];
      if (y === HID || COL[y] === c) continue;
      for (j++; j < e && B[RAYBUF[j]] === 0; j++) CVO[cb + RAYBUF[j]] |= 1 << tg;
    }
  }
  // 站在 p 的子走到 i 那一格（i＝敵色*32＋格子）會不會被敵炮吃到
  function coveredFor(i, p) { var o = CVX[i]; return (o >= 0 && o !== p) || (CVO[i] & (1 << p)) !== 0; }
  // positional 主迴圈裡每一個明子（col 色、t 型、價值 v，在 sq）：
  //   protect（生根）：非兵、旁邊有自己的明子 → 算一個；
  //   flipCannon 的靜態風險：隔一子對著暗格的方向數 × v × 袋子裡敵炮的比例
  function knPiece(sq, col, t, v) {
    if (F_PROT && t !== T_P) {
      for (var k = 0, nb = sq * 4, cnt = NBC[sq]; k < cnt; k++) {
        var x = B[NBS[nb + k]];
        if (x !== 0 && x !== HID && COL[x] === col) { ACC_PROT[col]++; break; }
      }
    }
    // 袋子裡沒有敵炮時這一項加的是 v·nl·0／HIDN＝±0：ACC_FCR 從 +0 起、只做加法，永遠不是 −0，加 ±0 不改它的任何一個位元，
    // 所以整段跳過（PV_FIN：子的價值 ×4 都是有限數，v·nl·0 才是 ±0 而不是 NaN；不成立時照原樣算）
    if (F_FC && HIDN && (BAG[(col ^ 1) * 7 + 1 + T_C] !== 0 || !PV_FIN)) {
      var nl = 0;
      for (var d = 0; d < 4; d++) { var y = cannonTarget(sq, d); if (y >= 0 && B[y] === HID) nl++; }
      if (nl) ACC_FCR[col] += v * nl * BAG[(col ^ 1) * 7 + 1 + T_C] / HIDN;
    } else if (DBG && F_FC && HIDN) dbgFc(sq, col, v);
  }
  // 檢查模式：跳過的那一項照原樣算，加上去要跟沒加一模一樣
  function dbgFc(sq, col, v) {
    var nl = 0;
    for (var d = 0; d < 4; d++) { var y = cannonTarget(sq, d); if (y >= 0 && B[y] === HID) nl++; }
    if (nl && !sameNum(ACC_FCR[col] + v * nl * BAG[(col ^ 1) * 7 + 1 + T_C] / HIDN, ACC_FCR[col])) throw new Error('檢查模式：flipCannon 跳過的一項不是 ±0');
    DBG_CNT[2]++;
  }
  // 知識開關的累計歸零（positional 開頭）
  function knReset() {
    COV[0] = COV[1] = ACC_FCR[0] = ACC_FCR[1] = ACC_PROT[0] = ACC_PROT[1] = 0;
    if (F_CHASE) for (var k = 1; k < 15; k++) CH_PM[k] = 0;
    if (F_LOCK) { LK_FRZ[0] = LK_FRZ[1] = LK_T[0] = LK_T[1] = 0; LK_N = 0; LK_ZUG = false; }
  }
  // 知識開關在 positional 的總和（從 me 看；要先跑完 positional 的主迴圈）
  function knTerms(me) {
    var op = me ^ 1, s = 0;
    if (F_LOCK) s += lockTerms(me);
    if (F_GUARD && HIDN && HIDN <= P_GUARDHID) s += guardTerms(me);
    if (F_CENT && HIDN <= P_CENTHID) s += centralTerms(me);
    if (F_CATK) s += P_CCTL * (popcnt(COV[me]) - popcnt(COV[op]));
    if (F_FC) s -= P_FCRISK * (ACC_FCR[me] - ACC_FCR[op]);
    if (F_CHASE && HIDN <= P_CHHID) s += chaseDiff(me);
    if (F_PROT) s += P_PROTW * (ACC_PROT[me] - ACC_PROT[op]);
    return s;
  }

  // lock：凍住的子（有空格、safeQuiet＝0、沒被威脅）；兵卒只列格子不扣
  function lockFrozen(sq, col, t, v) { LK_SQ[LK_N++] = sq; if (t !== T_P) LK_FRZ[col] += v; }
  // c 色現在有沒有子可吃（走步吃敵方明子、炮跳吃敵方明子；要先算好 ATK）。只在 T＝0 時才算
  function hasCaptureFor(c) {
    var cb = c * 32;
    for (var sq = 0; sq < N; sq++) {
      var a = B[sq];
      if (a === 0 || a === HID) continue;
      if (COL[a] !== c) { if (ATK[cb + sq] & (1 << TYP[a])) return true; continue; }
      if (TYP[a] !== T_C) continue;
      for (var d = 0; d < 4; d++) { var y = cannonTarget(sq, d); if (y >= 0 && B[y] !== HID && COL[B[y]] !== c) return true; }
    }
    return false;
  }
  // lock 在 positional 的總和（從 me 看；me 是輪到的人）
  function lockTerms(me) {
    var op = me ^ 1, s = -P_LOCKW * (LK_FRZ[me] - LK_FRZ[op]);
    if (HIDN <= P_TEMPOHID) {
      var tm = LK_T[me] < P_TEMPOCAP ? LK_T[me] : P_TEMPOCAP, to = LK_T[op] < P_TEMPOCAP ? LK_T[op] : P_TEMPOCAP;
      s += P_TEMPOW * (tm - to);
      if (LK_T[me] === 0 && CHAIN < 0 && !hasCaptureFor(me)) { s -= P_ZUGW; LK_ZUG = true; }
    }
    return s;
  }

  // central：Σ 非兵、非炮的明子（鄰格數 − 3），從 me 看相減
  function centralTerms(me) {
    var c = 0;
    for (var sq = 0; sq < N; sq++) {
      var a = B[sq];
      if (a === 0 || a === HID || TYP[a] === T_P || TYP[a] === T_C) continue;
      c += COL[a] === me ? NBC[sq] - 3 : 3 - NBC[sq];
    }
    return P_CENTW * c;
  }

  // guard：c 守暗格 h 的子型＝貼著 h 的 c 明子能走步吃的（ATK[c*32＋h]，暗格也有填）＋ h 是 c 的明炮的目標時全部七種。
  // GD_B[c*7＋t]＝袋子裡對方 t 型的 BAG × VAL，GD_BM[c] 是袋子裡有的子型（位元）
  function guardTerms(me) {
    var c, h, t, m, low, mo0 = 0, mo1 = 0, tot0 = 0, tot1 = 0, cov0 = 0, cov1 = 0;
    for (c = 0; c < 2; c++) {
      var ob = (c ^ 1) * 7 + 1, bm = 0, tot = 0;
      for (t = 0; t < 7; t++) { var b = BAG[ob + t] > 0 ? BAG[ob + t] * VAL[ob + t] : 0; GD_B[c * 7 + t] = b; if (b) { bm |= 1 << t; tot += b; } }
      GD_BM[c] = bm;
      if (c) tot1 = tot; else tot0 = tot;
    }
    for (var sq = 0; sq < N; sq++) {
      var a = B[sq];
      if (a === 0 || a === HID || TYP[a] !== T_C) continue;
      var cc = COL[a];
      for (var d = 0; d < 4; d++) { h = cannonTarget(sq, d); if (h >= 0 && B[h] === HID) { if (cc) mo1 |= 1 << h; else mo0 |= 1 << h; } }
    }
    for (h = 0; h < N; h++) {
      if (B[h] !== HID) continue;
      if (mo0 & (1 << h)) cov0 += tot0;
      else for (m = ATK[h] & GD_BM[0]; m; m ^= low) { low = m & -m; cov0 += GD_B[31 - Math.clz32(low)]; }
      if (mo1 & (1 << h)) cov1 += tot1;
      else for (m = ATK[32 + h] & GD_BM[1]; m; m ^= low) { low = m & -m; cov1 += GD_B[7 + 31 - Math.clz32(low)]; }
    }
    GD_COV[0] = cov0 / HIDN; GD_COV[1] = cov1 / HIDN;
    return P_GUARDW * (GD_COV[me] - GD_COV[me ^ 1]);
  }

  function positional(me) {
    var hang = 0, sq, k, n, a, x;
    ACC_MOB[0] = ACC_MOB[1] = ACC_TRAP[0] = ACC_TRAP[1] = ACC_CL[0] = ACC_CL[1] = ACC_FR[0] = ACC_FR[1] = ACC_KS[0] = ACC_KS[1] = 0;
    if (F_KNT) knReset();
    KSQ[0] = KSQ[1] = -1;
    ATK.fill(0);
    if (F_CATK) resetCover();
    for (sq = 0; sq < N; sq++) {
      a = B[sq];
      if (a === 0 || a === HID) continue;
      var mask = CANMASK[TYP[a]], ab = COL[a] * 32, nb0 = sq * 4, cnt0 = NBC[sq];
      if (mask) for (k = 0; k < cnt0; k++) ATK[ab + NBS[nb0 + k]] |= mask;
      if (F_CATK && TYP[a] === T_C) coverCannon(sq, COL[a]);
      if (F_CHASE) CH_PM[a] |= 1 << sq; // chase：每一種子的格子（knReset 歸零，chaseScore 用；直接放在這裡是量過的，見 CVO 那段註解）
    }
    for (sq = 0; sq < N; sq++) {
      a = B[sq];
      if (a === 0 || a === HID) continue;
      var col = COL[a], t = TYP[a], v = VAL[a], nb = sq * 4, cnt = NBC[sq], bit = 1 << t, eb = (col ^ 1) * 32;
      var emp = 0, safe = 0, hid = 0, thr = 0;
      for (k = 0; k < cnt; k++) {
        n = NBS[nb + k]; x = B[n];
        if (x === 0) { emp++; if (!(ATK[eb + n] & bit) && !(F_CATK && coveredFor(eb + n, sq))) safe++; }
        else if (x === HID) hid++;
        else if (COL[x] !== col) {
          if (CAN[TYP[x] * 7 + t]) thr = 1;
          if (F_HANG && col === me && CAN[t * 7 + TYP[x]]) {
            var g = VAL[x] - ((ATK[eb + n] & bit) ? v : 0);
            if (g > hang) hang = g;
          }
        }
      }
      ACC_MOB[col] += emp;
      if (thr && safe === 0) ACC_TRAP[col] += v;
      if (hid && HIDN) ACC_FR[col] += v * hid * PB[a] / HIDN;
      if (F_KN) knPiece(sq, col, t, v);
      if (F_LOCK) { LK_T[col] += safe; if (emp && !safe && !thr) lockFrozen(sq, col, t, v); }
      if (t === T_C && (F_CL || F_HANG)) {
        for (var d = 0; d < 4; d++) {
          var to = cannonTarget(sq, d);
          if (to < 0) continue;
          var y = B[to];
          if (y === HID || COL[y] === col) continue;
          ACC_CL[col]++;
          if (F_HANG && col === me) {
            var g2 = VAL[y] - ((ATK[eb + to] & bit) ? v : 0);
            if (g2 > hang) hang = g2;
          }
        }
      }
      if (t === T_K) { KSQ[col] = sq; KEMP[col] = emp; }
    }
    if (F_KS) {
      for (var c = 0; c < 2; c++) {
        if (KSQ[c] < 0 || KEMP[c] > 1) continue;
        var ep = c === 0 ? 14 : 7; // 敵兵
        for (sq = 0; sq < N; sq++) if (B[sq] === ep && dist(sq, KSQ[c]) <= 2) ACC_KS[c]++;
      }
    }
    var op = me ^ 1, s = 0;
    if (F_GD) s -= P_GD * (genDanger(me) - genDanger(op));
    if (F_MOB) s += P_MOB * (ACC_MOB[me] - ACC_MOB[op]);
    if (F_TRAP) s -= P_TRAP * (ACC_TRAP[me] - ACC_TRAP[op]);
    if (F_CL) s += P_CL * (ACC_CL[me] - ACC_CL[op]);
    if (F_KS) s -= P_KS * (ACC_KS[me] - ACC_KS[op]);
    if (F_FR) s -= P_FR * (ACC_FR[me] - ACC_FR[op]);
    if (F_HANG) s += P_HANG * hang;
    if (F_KNT) s += knTerms(me);
    return s;
  }

  // 沒有暗子時：col 有沒有一個子是對方剩下的子全都吃不了的（走步照 CAN；炮能跳吃任何子，但盤上要有第三個子當炮台）。
  // 對方只剩一門炮時 col 也吃不光：炮最多吃到 col 剩一子，最後一子沒有炮台可跳。
  // 有的話 col 不會被吃光，但不等於不會輸：規則 6.2 輪到時沒有合法步就輸，所以 col 還是可能被困死。
  // 這裡不算困死；搜尋在深度 1 就看得到「沒步可走」，只有地平線外的葉子會估錯。
  // 例：吃不掉的炮對兵卒，兵卒那一方唯一贏的路就是把炮困住。
  function hasSafePiece(col) {
    var mb = col === 0 ? 1 : 8, eb = col === 0 ? 8 : 1, cannonOk = ALIVE_COL[0] + ALIVE_COL[1] >= 3;
    if (ALIVE_COL[col ^ 1] === 1 && ALIVE[eb + T_C] === 1) return ALIVE_COL[col] > 0;
    if (ALIVE[eb + T_C] && cannonOk) return false; // 對方有能用的炮：每一種子都吃得到（下面的迴圈結果一樣，只是早退）
    for (var t = 0; t < 7; t++) {
      if (!ALIVE[mb + t]) continue;
      var safe = true;
      for (var y = 0; y < 7 && safe; y++) if (ALIVE[eb + y] && (y === T_C ? cannonOk : CAN[y * 7 + t])) safe = false;
      if (safe) return true;
    }
    return false;
  }
  // 吃不掉的子：+1＝輪到的人有、對方沒有（對方吃不光我）；−1 反過來；0＝都有、都沒有、或還有暗子（uFloor 開著時暗子期也照算）
  function robustSide() {
    if (HIDN && !F_UF) return 0;
    var a = hasSafePiece(STM), b = hasSafePiece(STM ^ 1);
    return a === b ? 0 : a ? 1 : -1;
  }

  // stepSafe：c 方底線的權重（見 FEATURE_KEYS.push('stepSafe') 那一段）
  function ssWeight(c) {
    var eb = c === 0 ? 8 : 1, mb = c === 0 ? 1 : 8;
    if (ALIVE_COL[c ^ 1] === 1 && ALIVE[eb + T_C] === 1) return ALIVE_COL[c] > 0 ? 1 : 0; // 對方只剩孤炮：吃不光我
    for (var t = 0; t < 7; t++) {
      if (!ALIVE[mb + t]) continue;
      var preds = PRED[t], n = 0;
      for (var j = 0; j < preds.length && !n; j++) n += ALIVE[eb + preds[j]];
      if (!n) {
        var dc = ALIVE_COL[0] + ALIVE_COL[1] >= 3 ? ALIVE[eb + T_C] : 0;
        return dc ? Math.pow(P_SSC, dc) : 1;
      }
    }
    return 0;
  }
  function stepSquash(s) {
    var wr = ssWeight(0), wb = ssWeight(1);
    if ((!wr && !wb) || (wr === 1 && wb === 1)) return s;
    var sg = STM ? -1 : 1, x = s * sg, d = drawValue() * sg;
    if (wr === 1) x = drawSquash(x, 1, d); else if (wr) x += wr * (drawSquash(x, 1, d) - x);
    if (wb === 1) x = drawSquash(x, -1, d); else if (wb) x += wb * (drawSquash(x, -1, d) - x);
    return x * sg;
  }

  function drawValue() {
    if (!F_CONT) return 0;
    var r = robustSide();
    if (r > 0) return -P_CONT;  // 我不會輸（不會被吃光）：和棋對我不好
    if (r < 0) return P_CONT;   // 我吃不光對方：和棋對我好
    computeVal();
    var md = MAT[STM] - MAT[STM ^ 1];
    if (md > 0) return -Math.min(P_CONT, md * P_CF);
    if (md < 0) return Math.min(P_CONT, -md * P_CF);
    return 0;
  }

  // 吃不光對方的一方最多和棋：把評估壓到和棋值的那一側（r＜0 嚴格低於 dv，r＞0 嚴格高於 dv）。
  // 不是硬封頂：硬封頂讓封頂那一方每個局面都是 dv，就不在乎子力、會送子。
  // 離 dv 還有 δ＝SQUASH_D 以上的分數不動；超過門檻 x 的部分壓成 dv − δ²／(x＋δ)（r＞0 鏡像）：
  // x＝0 時是 dv − δ、斜率 1（門檻兩邊連續、斜率也連續），之後嚴格遞增、永遠到不了 dv。
  // 所以真的和棋（值正好是 dv）還是比任何沒結束的葉子好，但子力多的葉子仍然比子力少的高。
  // 用有理式不用指數：斜率 δ²／(x＋δ)² 只隨 x 平方變小。封頂方最大的子力領先約 7800（相相俥俥傌傌＋五兵 對 一個士：
  // 兵相俥傌都吃不了士），x 約 8000 時離 dv 還有約 11、斜率約 1.3e-3（差 100 分子力還差約 0.13 分、差一格機動約 5e-3）；
  // 指數式 δ·e^(−x/δ) 在那裡只剩 1e-9 量級，比搜尋空視窗開的縫（約 1.5e-4）還小，位置項再大一點就捨入成 dv，又變回平的。
  // SQUASH_D＝300：門檻在 dv − 300，離和棋值這麼近的分數本來就該往和棋值靠；再小的話遠處的分差會更小（δ² 決定尾巴）。
  var SQUASH_D = 300;
  function drawSquash(s, r, dv) {
    var d = SQUASH_D;
    if (r < 0) { var hi = dv - d; return s > hi ? dv - d * d / (s - hi + d) : s; }
    if (r > 0) { var lo = dv + d; return s < lo ? dv + d * d / (lo - s + d) : s; }
    return s;
  }

  // 從輪到的人看的分數
  function evaluate() {
    computeVal();
    var me = STM, s = MAT[me] - MAT[me ^ 1];
    if (F_TRADE) s *= 1 + P_TRADEW * (32 - ALIVE_COL[0] - ALIVE_COL[1]) / 32; // tradeAhead：子越少，同樣的子力差越值錢（領先的換子）
    if (F_POS) s += positional(me);
    if (!HIDN || F_UF) {
      if (F_SS) s = stepSquash(s);
      else {
        var r = robustSide();
        if (r) s = drawSquash(s, r, drawValue());
      }
    }
    if (F_NP && QUIET > DRAWP - P_NPW) {
      var f = (DRAWP - QUIET) / P_NPW;
      if (f < 0) f = 0;
      s = s * f + drawValue() * (1 - f);
    }
    s = s > EVAL_CAP ? EVAL_CAP : s < -EVAL_CAP ? -EVAL_CAP : s;
    return F_SQ ? squashV(s) : s;
  }

  // 勝率尺度：嚴格遞增、奇函數；|s| 封頂 EVAL_CAP 以後最大 0.95·60000／61500 ≈ 0.927，在勝負區（0.96）以下
  function squashV(s) { return 0.95 * s / ((s < 0 ? -s : s) + P_SQK); }

  function terminal(ply) {
    if (F_SQ) return RESULT === R_LOSS ? -(1 - ply * SQ_PLY) : RESULT === R_WIN ? 1 - ply * SQ_PLY : squashV(drawValue());
    if (RESULT === R_LOSS) return -(WIN - ply);
    if (RESULT === R_WIN) return WIN - ply;
    return drawValue();
  }

  // ------------------------------------------------------------ 殘局庫（egtb；表由呼叫端餵進來，見 FEATURE_KEYS.push('egtb')）
  // 表的編碼照 egtb.js：子組名稱 'KG-pp'（第 0 方大寫、第 1 方小寫；canonical：子多的在前，一樣多照 K<G<M<R<N<C<P 的字典序）；
  // 同一方同一種子是一組（k 個），組照「第 0 方 K..P、第 1 方 K..P」排，步長＝前面各組 C(32,k) 的乘積；組內格子用 colex 排名
  // （由小到大第 j 個格子 s 算 C(s, j＋1)）；表項 e＝Σ 排名×步長 ＋ 輪到的那一方（第 0／1 方）× size；一個 byte：
  // 0＝和（或不合法），1–127＝WIN d，128＋d＝LOSS d（輪到的人的觀點；d＝到下一次吃子或困死的手數）。
  // 註冊：鍵＝兩方子數的混合進位（每方 帥 0–1、仕相俥傌炮 0–2、兵 0–5，共 2,916 種；鍵＝紅·2916＋黑）。第 0 方當紅註冊一次（swap 否）；
  // 第 0 方當黑的鍵不一樣時再註冊一次（swap 是：紅子查第 1 方的組、輪到的那一方換過來）。兩方子力一樣時兩個鍵相同，只註冊一次。
  var EG_TAB = {}, EG_NAMES = {}, EG_N = 0, EG_LK = -1, EG_LE = null;
  var EG_R = new Float64Array(14), EG_C = new Int32Array(14), EG_BIN = new Float64Array(33 * 8), EG_MAXC = [1, 2, 2, 2, 2, 2, 5], EG_TYPES = 'KGMRNCP';
  (function () {
    for (var n = 0; n <= 32; n++) for (var k = 0; k < 8; k++) EG_BIN[n * 8 + k] = k === 0 ? 1 : n === 0 ? 0 : EG_BIN[(n - 1) * 8 + k - 1] + EG_BIN[(n - 1) * 8 + k];
  })();
  function egSideKey(c) { return ((((((c[0]) * 3 + c[1]) * 3 + c[2]) * 3 + c[3]) * 3 + c[4]) * 3 + c[5]) * 6 + c[6]; }
  function egKeyStr(c) { var s = ''; for (var t = 0; t < 7; t++) for (var j = 0; j < c[t]; j++) s += EG_TYPES.charAt(t); return s; }
  // 兩方（大寫字串）的 canonical 名稱（跟 egtb.js 的 canonical 同一條規則）
  function egCanon(a, b) {
    var first;
    if (a.length !== b.length) first = a.length > b.length;
    else {
      first = true;
      for (var i = 0; i < a.length; i++) {
        var x = EG_TYPES.indexOf(a.charAt(i)), y = EG_TYPES.indexOf(b.charAt(i));
        if (x !== y) { first = x < y; break; }
      }
    }
    return first ? { name: a + '-' + b.toLowerCase(), swap: false } : { name: b + '-' + a.toLowerCase(), swap: true };
  }
  function egCounts(str) {
    var c = [0, 0, 0, 0, 0, 0, 0];
    for (var i = 0; i < str.length; i++) {
      var t = EG_TYPES.indexOf(str.charAt(i).toUpperCase());
      if (t < 0 || ++c[t] > EG_MAXC[t]) throw new Error('殘局庫：子組名稱不對：' + str);
    }
    return c;
  }
  function egSizeOf(cs) {
    var size = 1;
    for (var side = 0; side < 2; side++) for (var t = 0; t < 7; t++) if (cs[side][t]) size *= EG_BIN[32 * 8 + cs[side][t]];
    return size;
  }
  // 子表齊不齊：EG_KIDS[name]＝吃一子之後（兩方都還有子）會到的子組（canonical 名稱，add 時記）。一張表只有在它和底下所有子表
  // （一路到 2 子表）都註冊了才查，否則當成沒有表——不然不吃的步是精確勝分、吃子的步只有啟發分，AI 就一直不吃、繞圈。
  // 齊不齊的結果記在 EG_FULLM（名稱 → 布林）與表項上（t.full；t.fe＝算的時候的 EG_EPOCH），add／clear 時 EG_EPOCH＋1 作廢
  var EG_KIDS = {}, EG_FULLM = {}, EG_EPOCH = 0, EG_ANYE = -1, EG_ANY = false;
  function egKids(cs) {
    var out = [], seen = {};
    for (var side = 0; side < 2; side++) for (var t = 0; t < 7; t++) if (cs[side][t]) {
      var c2 = [cs[0].slice(), cs[1].slice()], left = 0;
      c2[side][t]--;
      for (var j = 0; j < 7; j++) left += c2[side][j];
      if (!left) continue; // 吃光對方：對局結束，沒有子表
      var n = egCanon(egKeyStr(c2[0]), egKeyStr(c2[1])).name;
      if (!seen[n]) { seen[n] = true; out.push(n); }
    }
    return out;
  }
  function egFull(name) {
    var f = EG_FULLM[name];
    if (f !== undefined) return f;
    f = EG_NAMES[name] === true;
    var ks = f ? EG_KIDS[name] : null;
    for (var i = 0; f && i < ks.length; i++) f = egFull(ks[i]);
    EG_FULLM[name] = f;
    return f;
  }
  // 有沒有至少一張齊的表（setup 用：沒有的話這次思考不查，探測次數是 0）
  function egAnyFull() {
    if (EG_ANYE !== EG_EPOCH) {
      EG_ANY = false;
      for (var n in EG_NAMES) if (egFull(n)) { EG_ANY = true; break; }
      EG_ANYE = EG_EPOCH;
    }
    return EG_ANY;
  }
  function egEntry(name, cs, size, bytes, maxDesc, swap) {
    var grp = new Int8Array(15), k = [], stride = [], st = 1, ng = 0;
    for (var i = 0; i < 15; i++) grp[i] = -1;
    for (var side = 0; side < 2; side++) for (var t = 0; t < 7; t++) if (cs[side][t]) {
      var col = swap ? 1 - side : side;
      grp[col === 0 ? 1 + t : 8 + t] = ng;
      k.push(cs[side][t]); stride.push(st); st *= EG_BIN[32 * 8 + cs[side][t]]; ng++;
    }
    return { name: name, full: false, fe: -1, bytes: bytes, maxDesc: maxDesc, size: size, total: 2 * size, swap: swap, ng: ng, grp: grp, k: k, stride: new Float64Array(stride) };
  }
  // name：canonical 子組名稱；bytes：Solver.pack(tb)（長度要是 2 × size）；maxDesc：Solver.maxDesc(tb)
  function egAdd(name, bytes, maxDesc) {
    var m = /^([KGMRNCP]+)-([kgmrncp]+)$/.exec(String(name));
    if (!m) throw new Error('殘局庫：不是 canonical 子組名稱：' + name);
    var cs = [egCounts(m[1]), egCounts(m[2])], cn = egCanon(egKeyStr(cs[0]), egKeyStr(cs[1]));
    if (cn.name !== name) throw new Error('殘局庫：不是 canonical 子組名稱：' + name + '（應該是 ' + cn.name + '）');
    if (!bytes || typeof bytes.length !== 'number' || !(bytes instanceof Uint8Array)) throw new Error('殘局庫：bytes 要是 Uint8Array：' + name);
    if (!(typeof maxDesc === 'number' && maxDesc >= 0 && isFinite(maxDesc))) throw new Error('殘局庫：maxDesc 要是 ≥ 0 的數字：' + name + '＝' + maxDesc);
    var size = egSizeOf(cs);
    if (bytes.length !== 2 * size) throw new Error('殘局庫：' + name + ' 的 bytes 長度 ' + bytes.length + '，應該是 ' + 2 * size);
    var k0 = egSideKey(cs[0]) * 2916 + egSideKey(cs[1]), k1 = egSideKey(cs[1]) * 2916 + egSideKey(cs[0]);
    EG_TAB[k0] = egEntry(name, cs, size, bytes, maxDesc, false);
    if (k1 !== k0) EG_TAB[k1] = egEntry(name, cs, size, bytes, maxDesc, true);
    if (!EG_NAMES[name]) { EG_NAMES[name] = true; EG_N++; }
    EG_KIDS[name] = egKids(cs);
    EG_LK = -1; EG_LE = null; EG_EPOCH++; EG_FULLM = {};
  }
  function egHas(name) { return EG_NAMES[name] === true; }
  function egClear() { EG_TAB = {}; EG_NAMES = {}; EG_N = 0; EG_KIDS = {}; EG_LK = -1; EG_LE = null; EG_EPOCH++; EG_FULLM = {}; }
  // 這個局面接下來可能查到、還沒註冊的表（canonical 名稱，照子數、名稱排）：經典、禁止長捉關，而且活著的子（含暗子）≤ look 時，
  // 「吃掉若干子以後」兩方都還有子、總共 ≤ maxP 子、表項 ≤ maxEntries 的每一個子組（含目前這一個）。其他情形回 []。
  // opts：{ maxP（預設 egMaxP）, maxEntries（預設 egMaxEntries）, look（預設 egLook）}。clear 以後再叫就是這個局面、這組設定該有的全部表
  function egWanted(view, opts) {
    opts = opts || {};
    var maxP = opts.maxP !== undefined ? opts.maxP : DEFAULT_PARAMS.egMaxP;
    var maxE = opts.maxEntries !== undefined ? opts.maxEntries : DEFAULT_PARAMS.egMaxEntries;
    var look = opts.look !== undefined ? opts.look : DEFAULT_PARAMS.egLook;
    if (view.mode === 'chain' || view.noChase) return [];
    var al = [[], []], tot = 0, t, i;
    for (t = 0; t < 7; t++) { al[0].push(E.COUNT[EG_TYPES.charAt(t)]); al[1].push(E.COUNT[EG_TYPES.charAt(t)]); }
    for (i = 0; i < view.captured.length; i++) {
      var p = view.captured[i], c = p === p.toUpperCase() ? 0 : 1;
      al[c][EG_TYPES.indexOf(p.toUpperCase())]--;
    }
    for (t = 0; t < 7; t++) tot += al[0][t] + al[1][t];
    if (tot > look) return [];
    var out = [], seen = {}, cur = [[0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0]];
    (function rec(j, n) {
      if (j === 14) {
        var a = egKeyStr(cur[0]), b = egKeyStr(cur[1]);
        if (!a || !b || n < 2) return;
        var cn = egCanon(a, b).name;
        if (seen[cn] || EG_NAMES[cn]) return;
        seen[cn] = true;
        var m = /^([A-Z]+)-([a-z]+)$/.exec(cn);
        if (2 * egSizeOf([egCounts(m[1]), egCounts(m[2])]) <= maxE) out.push(cn);
        return;
      }
      var side = j < 7 ? 0 : 1, tt = j % 7;
      for (var x = 0; x <= al[side][tt] && n + x <= maxP; x++) { cur[side][tt] = x; rec(j + 1, n + x); }
      cur[side][tt] = 0;
    })(0, 0);
    out.sort(function (x, y) { return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0); });
    return out;
  }
  // 查表（呼叫端先判 EG_ON、沒有暗子、不在連吃中、盤上 ≤ egMaxP 子）：這個局面的值（從輪到的人看）；沒有表、表的子孫
  // dist 超過 drawPlies（不精確）、表太大、或子表不齊（見 egFull）回 NaN
  // 現在活著的子的鍵（跟 egSideKey 同一個混合進位；紅·2916＋黑）
  function egKeyNow() {
    var kr = ((((((ALIVE[1]) * 3 + ALIVE[2]) * 3 + ALIVE[3]) * 3 + ALIVE[4]) * 3 + ALIVE[5]) * 3 + ALIVE[6]) * 6 + ALIVE[7];
    var kb = ((((((ALIVE[8]) * 3 + ALIVE[9]) * 3 + ALIVE[10]) * 3 + ALIVE[11]) * 3 + ALIVE[12]) * 3 + ALIVE[13]) * 6 + ALIVE[14];
    return kr * 2916 + kb;
  }
  function egProbe(ply) {
    var key = egKeyNow(), t;
    EG_ST[0]++;
    if (key === EG_LK) t = EG_LE;
    else { t = EG_TAB[key]; EG_LK = key; EG_LE = t; }
    if (!t || t.maxDesc > DRAWP || t.total > P_EGMAXENT) return NaN;
    if (t.fe !== EG_EPOCH) { t.full = egFull(t.name); t.fe = EG_EPOCH; }
    if (!t.full) return NaN; // 子表不齊：當成沒有表
    var code = egCode(t);
    EG_ST[1]++;
    if (ply >= 2 && QUIET !== 0) EG_ST[2]++;
    return egValue(code, ply);
  }
  // 表 t 裡現在這個局面的 byte
  function egCode(t) {
    var ng = t.ng, grp = t.grp, R = EG_R, C = EG_C, g, x, sq;
    for (g = 0; g < ng; g++) { R[g] = 0; C[g] = 0; }
    for (sq = 0; sq < N; sq++) {
      x = B[sq];
      if (x === 0) continue;
      g = grp[x];
      R[g] += EG_BIN[sq * 8 + (++C[g])];
    }
    var e = (t.swap ? 1 - STM : STM) * t.size;
    for (g = 0; g < ng; g++) e += R[g] * t.stride[g];
    return t.bytes[e];
  }
  // byte → 值（從輪到的人看；勝率尺度照換）。rem＝剩下的不吃不翻手數：WIN／LOSS d 在 d ≤ rem 時精確（計數＋d ≤ drawPlies；
  // 子孫表的 dist 都 ≤ drawPlies，吃子以後歸零）。和、或 d > rem：和棋值附近的一個小帶（評估排序、egSlow 偏向理論勝方）
  function egValue(code, ply) {
    var d = code & 127;
    if (code === 0 || d > DRAWP - QUIET) {
      var dv = drawValue(), sq = F_SQ;
      F_SQ = false; var er = evaluate(); F_SQ = sq; // 不換尺度的評估
      var tie = P_EGTIE * (er - dv);
      if (tie > P_EGTIEMAX) tie = P_EGTIEMAX; else if (tie < -P_EGTIEMAX) tie = -P_EGTIEMAX;
      var v = dv + tie;
      if (code) v += code < 128 ? P_EGSLOW : -P_EGSLOW;
      return F_SQ ? squashV(v) : v;
    }
    var g = ply + P_EGBASE + d + P_EGGAP * (ALIVE_COL[0] + ALIVE_COL[1] - 2), w = F_SQ ? 1 - g * SQ_PLY : WIN - g;
    return code < 128 ? w : -w;
  }

  // ------------------------------------------------------------ Star1（Hsu 講義的一般權重版）
  // ws[0…cnt−1] 是各結果的權重（個數），child(i, a, b) 回傳第 i 個結果的值（從同一方看）。
  // 每個結果的視窗 (A, B)：A＝(W·alpha − (已知加權和＋vmax·剩下的權重))／w，B 同理用 vmin。
  // 結果 ≥ B：下界 m ≥ beta，剪（回 m）；結果 ≤ A：上界 M ≤ alpha，剪（回 M）。全部看完回期望值。
  // 視窗是空的（浮點捨入、或呼叫端給了 alpha ≥ beta）時另外處理，不把顛倒的視窗傳下去。
  function star1(ws, cnt, alpha, beta, vmin, vmax, child) {
    var W = 0, i;
    for (i = 0; i < cnt; i++) W += ws[i];
    var sum = 0, done = 0;
    for (i = 0; i < cnt; i++) {
      var w = ws[i], rest = W - done - w;
      var A = (W * alpha - (sum + vmax * rest)) / w;
      var Bv = (W * beta - (sum + vmin * rest)) / w;
      // 這個結果最差是 vmin 也已經 ≥ beta（最好是 vmax 也 ≤ alpha）：不用搜就有界
      if (Bv <= vmin) return (sum + vmin * (w + rest)) / W;
      if (A >= vmax) return (sum + vmax * (w + rest)) / W;
      var a = A > vmin ? A : vmin, b = Bv < vmax ? Bv : vmax, t;
      if (a >= b) {
        // 空的視窗（A ≥ B）：任何結果都 ≥ B 或 ≤ A，用 (B, A) 搜一次（相等時開一點點）就能定是哪一邊
        var hi = a > b ? a : b + (F_SQ ? SQ_EPS : 1e-6 * (b > 1 || b < -1 ? Math.abs(b) : 1));
        t = child(i, b, hi);
        if (STOPPED) return 0;
        if (t <= b) return (sum + w * t + vmax * rest) / W; // t 是上界，t ≤ B ≤ A
        return (sum + w * t + vmin * rest) / W;             // t 是下界或真值，t > B
      }
      t = child(i, a, b);
      if (STOPPED) return 0;
      if (t >= Bv) return (sum + w * t + vmin * rest) / W;
      if (t <= A) return (sum + w * t + vmax * rest) / W;
      sum += w * t; done += w;
    }
    return sum / W;
  }
  // Star0：每個結果都用全視窗搜，取期望值（拿來和 Star1 對照）
  function star0(ws, cnt, alpha, beta, vmin, vmax, child) {
    var W = 0, sum = 0, i;
    for (i = 0; i < cnt; i++) W += ws[i];
    for (i = 0; i < cnt; i++) { sum += ws[i] * child(i, vmin, vmax); if (STOPPED) return 0; }
    return sum / W;
  }
  // Star1 的每個結果各有自己的界（Star2 的第二輪用）：lo[o＋i]、hi[o＋i] 是第 i 個結果的下界、上界（取代 vmin／vmax）。
  // lo＝hi 的結果值已經知道（探測時就是精確的：終局、葉子），不再搜。其他照 star1：
  // A＝(W·alpha − (已知加權和＋Σ 後面的 w·hi))／w，B＝(W·beta − (已知加權和＋Σ 後面的 w·lo))／w。
  function star1b(ws, cnt, alpha, beta, lo, hi, o, child) {
    var W = 0, i, j;
    for (i = 0; i < cnt; i++) W += ws[i];
    var sum = 0;
    for (i = 0; i < cnt; i++) {
      var w = ws[i], rHi = 0, rLo = 0, li = lo[o + i], ui = hi[o + i], t;
      for (j = i + 1; j < cnt; j++) { rHi += ws[j] * hi[o + j]; rLo += ws[j] * lo[o + j]; }
      var A = (W * alpha - (sum + rHi)) / w;
      var Bv = (W * beta - (sum + rLo)) / w;
      if (Bv <= li) return (sum + w * li + rLo) / W;
      if (A >= ui) return (sum + w * ui + rHi) / W;
      if (li === ui) { sum += w * li; continue; } // 精確值，A < 值 < B
      var a = A > li ? A : li, b = Bv < ui ? Bv : ui;
      if (a >= b) {
        var top = a > b ? a : b + (F_SQ ? SQ_EPS : 1e-6 * (b > 1 || b < -1 ? Math.abs(b) : 1));
        t = child(i, b, top);
        if (STOPPED) return 0;
        if (t <= b) return (sum + w * t + rHi) / W;
        return (sum + w * t + rLo) / W;
      }
      t = child(i, a, b);
      if (STOPPED) return 0;
      if (t >= Bv) return (sum + w * t + rLo) / W;
      if (t <= A) return (sum + w * t + rHi) / W;
      sum += w * t;
    }
    return sum / W;
  }

  // ------------------------------------------------------------ 搜尋

  function toTT(v, ply) { return v > MATE_ZONE ? v + ply * MATE_STEP : v < -MATE_ZONE ? v - ply * MATE_STEP : v; }
  function fromTT(v, ply) { return v > MATE_ZONE ? v - ply * MATE_STEP : v < -MATE_ZONE ? v + ply * MATE_STEP : v; }

  // 走 m（結果 oc）以後，從走的這一方看的值。每一下（吃、攻擊、走、翻）扣一層；stop 只是收手，不扣。
  // 所以「吃一子就停」跟經典玩法的一步一樣是一層，連吃每多吃一下多一層（不扣的話連吃樹會爆）。
  function childValue(m, oc, depth, alpha, beta, ply) {
    make(m, oc);
    var v = CHAIN >= 0 ? search(depth - 1, alpha, beta, ply + 1) : -search((m & 7) === K_STOP ? depth : depth - 1, -beta, -alpha, ply + 1);
    unmake();
    return v;
  }

  // 機會節點：翻子、攻擊暗子。結果照個數多到少排
  var OC_BUF = new Int8Array(MAXPLY * 16), OW_BUF = new Float64Array(MAXPLY * 16);
  function chanceValue(m, depth, alpha, beta, ply) {
    var ob = ply * 16, cnt = 0, c, j;
    for (c = 1; c <= 14; c++) if (BAG[c] > 0) {
      // 插入排序（個數大的先；同數照代號）
      for (j = cnt; j > 0 && OW_BUF[ob + j - 1] < BAG[c]; j--) { OW_BUF[ob + j] = OW_BUF[ob + j - 1]; OC_BUF[ob + j] = OC_BUF[ob + j - 1]; }
      OW_BUF[ob + j] = BAG[c]; OC_BUF[ob + j] = c; cnt++;
    }
    var ws = OW_BUF.subarray(ob, ob + cnt);
    var child = function (k, a, b) { return childValue(m, OC_BUF[ob + k], depth, a, b, ply); };
    if (FLIP_TRACK && (m & 7) === K_FLIP) {
      // flipMax／flipGap：記下這條路上展開的翻子（根節點的翻子不算進 flipMax 的個數，但算 flipGap 的「上一個」）
      var c0 = FL_CNT, l0 = FL_LAST, tv;
      if (ply > 0) FL_CNT++;
      FL_LAST = ply;
      tv = F_STAR2 && F_STAR1 && alpha > VMIN ? star2(m, ob, ws, cnt, depth, alpha, beta, ply, child) :
        F_STAR1 ? star1(ws, cnt, alpha, beta, VMIN, VMAX, child) : star0(ws, cnt, alpha, beta, VMIN, VMAX, child);
      FL_CNT = c0; FL_LAST = l0;
      return tv;
    }
    if (F_STAR2 && F_STAR1 && alpha > VMIN) return star2(m, ob, ws, cnt, depth, alpha, beta, ply, child);
    return F_STAR1 ? star1(ws, cnt, alpha, beta, VMIN, VMAX, child) : star0(ws, cnt, alpha, beta, VMIN, VMAX, child);
  }

  // 翻子門檻之外，flipMax／flipGap 也把這一層的翻子當作「不展開」
  function flipLimited(ply) { return FL_CNT >= P_FMAX || ply - FL_LAST - 1 < P_FGAP; }

  // Star2（Ballard 的探測）：先對每個結果只搜一步，拿到每個結果的上界 U（從走翻子的這一方看），加權平均 ≤ alpha 就剪；
  // 否則把 U 當作 Star1 第二輪裡每個結果的上界。alpha ≤ VMIN 時探測剪不了也不讓 A 變緊，呼叫端就不探測。
  // 結果 i 探測完以後：hi＝U（沒資訊時是 VMAX），lo＝VMIN；探測拿到的是精確值（終局、葉子）時 lo＝hi，第二輪不再搜。
  function star2(m, ob, ws, cnt, depth, alpha, beta, ply, child) {
    var W = 0, i, j, s;
    if (alpha >= VMAX) return VMAX; // 跟 star1 的 A ≥ vmax 一樣：不用搜就是 ≤ alpha 的上界
    for (i = 0; i < cnt; i++) { W += ws[i]; LO_BUF[ob + i] = VMIN; HI_BUF[ob + i] = VMAX; }
    for (i = 0; i < cnt; i++) {
      var w = ws[i];
      s = 0;
      for (j = 0; j < cnt; j++) if (j !== i) s += ws[j] * HI_BUF[ob + j];
      var A = (W * alpha - s) / w; // 這個結果 ≤ A，整個機會節點就 ≤ alpha
      var u = probeChild(m, OC_BUF[ob + i], depth, A > VMIN ? A : VMIN, ply);
      if (STOPPED) return 0;
      HI_BUF[ob + i] = u;
      if (PR_EXACT) LO_BUF[ob + i] = u;
      s += w * u;
      if (s / W <= alpha) return s / W; // 上界 ≤ alpha：fail low（還沒探測的結果用 VMAX，所以照樣是上界）
    }
    return star1b(ws, cnt, alpha, beta, LO_BUF, HI_BUF, ob, child);
  }

  // 探測一個結果：走 m（翻出 oc）以後輪到對方，對方任何一步的值都是對方的下界，也就是我的上界。
  // 回傳從我看的上界（沒資訊時 VMAX）；PR_EXACT＝這個值是精確的。a＝探測視窗的下緣（我看）：
  // 對方那一步用 (−VMAX, −a) 搜，fail-soft 回的值 ≥ −a 時是對方的下界（我的 ≤ a，夠拿來剪）。
  // 連吃中同一方再走（CHAIN ≥ 0）時一步只給得出我的下界，方向相反：不探測（hi＝VMAX）。
  // 子節點是終局、葉子（剩餘深度 ≤ 0）時直接用平常的值（search 本身）；子節點第一步是被翻子門檻擋下的翻子時，用門檻的「等一手」值。
  var PR_EXACT = false;
  function probeChild(m, oc, depth, a, ply) {
    var u = VMAX, cd = depth - 1, p1 = ply + 1, x;
    PR_EXACT = false;
    make(m, oc);
    if (CHAIN >= 0) {
      // 同一方接著走：不探測
    } else if (RESULT || cd <= 0 || p1 >= MAXPLY - 4) {
      u = -search(cd, -VMAX, -a, p1);
      PR_EXACT = u > a;
    } else if (EG_ON && HIDN === 0 && ALIVE_COL[0] + ALIVE_COL[1] <= P_EGMAXP && (x = egProbe(p1)) === x) {
      u = -x; PR_EXACT = true; // 查到表：精確
    } else {
      var ttMove = 0, base = p1 * MAXM, end = -1;
      if (F_STUCK) {
        // stuckExt：子節點照 search 的規則決定加不加深（同一條件、同一個 EXT_AT），探測的那一步、置換表的鍵、翻子門檻都用加深後的
        // 深度——跟真正搜這個子節點時是同一棵樹，探到的才是它的界
        var ne = EXT_AT[ply];
        if (HIDN === 0 && ne < P_STUCKMAX) {
          end = genMoves(base, false);
          if (end - base <= P_STUCKM) { cd++; ne++; }
        }
        EXT_AT[p1] = ne;
      }
      if (F_TT) {
        ttKey(cd);
        var idx = KEY1 & TT_MASK;
        if (TK1[idx] === KEY1 && TK2[idx] === KEY2 && TA[idx] === AGE) ttMove = TM[idx];
      }
      if (end < 0) end = genMoves(base, false);
      computeVal();
      var gt = F_GATE && (cd < P_FMD || P_FTOPK <= 0 || (FLIP_TRACK && flipLimited(p1)));
      scoreMoves(base, end, ttMove, A3_OK && gt);
      var m1 = MV[base];
      // passSearch 照 search 用 gatePass（p1 是翻子走進來的，不是等一手進來的）。noS3 在這裡不會改變什麼：被擋的翻子排第一，
      // 表示這個子節點還沒展開過任何翻子，照規則照舊放等一手
      if ((m1 & 7) === K_FLIP && gt) x = F_PSRCH ? gatePass(cd, -VMAX, -a, p1) : F_PASSQ ? passValue(-VMAX, -a, p1) : evaluate();
      else { if ((m1 & 7) === K_FLIP) FX_ST[0]++; x = moveValue(m1, cd, -VMAX, -a, p1); }
      // 一步的界不是精確值。PR_EXACT 是全域的：moveValue 裡更深的機會節點（star2 → probeChild）會改寫它，這裡要放回 false，
      // 不然外層的 star2 會把這個上界當成精確值（lo＝hi，第二輪不再搜）
      PR_EXACT = false;
      if (x > -VMAX) u = -x;
    }
    unmake();
    return u;
  }

  function moveValue(m, depth, alpha, beta, ply) {
    var k = m & 7;
    if (k === K_FLIP || k === K_ATTACK) return chanceValue(m, depth, alpha, beta, ply);
    return childValue(m, 0, depth, alpha, beta, ply);
  }

  // 翻子的啟發分數（輪到的人翻 sq）：翻出敵方天敵貼著自己的明子＝風險；翻出自己的子貼著敵方明子＝小小的機會
  function flipScore(sq) {
    if (!HIDN) return 0;
    var nb = sq * 4, cnt = NBC[sq], s = 0;
    for (var k = 0; k < cnt; k++) {
      var x = B[NBS[nb + k]];
      if (x === 0 || x === HID) continue;
      if (COL[x] === STM) s -= VAL[x] * PB[x] / HIDN;
      else s += 0.3 * VAL[x] * PB[x] / HIDN;
    }
    if (F_FC) s += flipCannonScore(sq);
    return s;
  }

  // flipCannon（炮口／反炮口）：sq 隔一子對著的明子 t。t 是敵子：翻出自己的炮就對著它（＋fcHit），但翻完是對方先走——
  // t 能側走離開這條線（旁邊有不在這條線上的空格）或吃得了旁邊自己的明子就乘 fcFlee，只能沿線走或動不了乘 fcStuck；
  // t 是敵炮的話兩門炮隔同一個炮台互相對著，對方先把翻出的炮打掉：不加分，改扣 fcOwn × 自己的炮的價值 × 袋子裡自己的炮的比例；
  // t 是自己的子：翻出敵炮的話接著輪到對方，那門炮馬上吃掉 t（−fcOwn，跟上面貼著的天敵同一種算法）；
  // sq 正是自己明炮的目標：翻出敵子就在炮口下（＋fcMouth；敵炮不算——翻出敵炮是它先吃掉自己的炮，那已經算在 −fcOwn 裡）。
  // 翻完對方先走：翻出的 k 型子能側走（sq 旁邊有不在任何一門對著它的炮的線上的空格），或吃得了 sq 旁邊自己的明子，就跑掉了——
  // 那一種的獎乘 fcFlee，否則乘 fcStuck（沿著炮線走還在炮口下）。旁邊自己的子被吃的損失 flipScore 本來就扣了（天敵貼著自己的明子），不重算
  function flipCannonScore(sq) {
    var s = 0, ownC = STM * 7 + 1 + T_C, oppC = (STM ^ 1) * 7 + 1 + T_C, mouth = false, mv = false, mh = false;
    for (var d = 0; d < 4; d++) {
      var t = cannonTarget(sq, d);
      if (t < 0) continue;
      var y = B[t];
      if (y === HID) continue;
      if (COL[y] === STM) { s -= P_FCOWN * VAL[y] * BAG[oppC] / HIDN; if (TYP[y] === T_C) { mouth = true; if (d < 2) mv = true; else mh = true; } } // d 0、1 直線，2、3 橫線
      else if (TYP[y] === T_C) s -= P_FCOWN * VAL[ownC] * BAG[ownC] / HIDN;
      else s += P_FCHIT * VAL[y] * BAG[ownC] / HIDN * (hitFlees(t, y, d < 2) ? P_FCFLEE : P_FCSTUCK);
    }
    if (mouth) {
      var eb = (STM ^ 1) * 7 + 1, ev = 0, esc = false, cm = 0, nb = sq * 4, cnt = NBC[sq];
      for (var j = 0; j < cnt; j++) {
        var n = NBS[nb + j], x = B[n];
        if (x === 0) { if (n - sq === 4 || sq - n === 4 ? !mv : !mh) esc = true; }
        else if (x !== HID && COL[x] === STM) cm |= PREDMASK[TYP[x]];
      }
      for (var k = 0; k < 7; k++) if (k !== T_C) ev += BAG[eb + k] * VAL[eb + k] * (esc || (cm & (1 << k)) ? P_FCFLEE : P_FCSTUCK);
      s += P_FCMOUTH * ev / HIDN;
    }
    return s;
  }

  // fcHit 的「跑不跑得掉」：輪到 STM 的對方，他在 t 的明子 y 被（翻出來的）炮沿直線（vert）或橫線對著。
  // 旁邊有不在這條線上的空格，或旁邊有 y 吃得了的 STM 的明子（含炮台本身），就跑得掉
  function hitFlees(t, y, vert) {
    var nb = t * 4, cnt = NBC[t], ty = TYP[y] * 7;
    for (var j = 0; j < cnt; j++) {
      var n = NBS[nb + j], x = B[n];
      if (x === 0) { if ((n - t === 4 || t - n === 4) !== vert) return true; }
      else if (x !== HID && COL[x] === STM && CAN[ty + TYP[x]]) return true;
    }
    return false;
  }

  // flipEdge（口訣：馬邊不算本、象邊無鬼、帥邊別翻）：輪到的人翻 sq 的偏好（根節點用，乘 edgeW）。
  // 對 sq 旁邊每一個自己的明子 x（t 型）：得＝Σ 袋子裡 x 吃得了的敵子 y 的 個數 × 賞金／HIDN（賞金＝VAL；敵兵另加
  // 自己的帥還活著時死一個兵帥漲的 VAL[帥] ×（1／ratio − 1））；失＝VAL[x] × 袋子裡 x 的敵方天敵數／HIDN，
  // x 是帥而且袋子裡還有敵兵時失再 × edgeKing。偏好＝Σ（g × 得 − 失）：翻完是對方走，翻出的獵物旁邊有空格就走得掉，
  // 所以 sq 旁邊沒有空格時 g＝edgeGain、有空格時 g＝edgeFlee。要先 computeVal
  function edgeBias(sq) {
    if (!HIDN) return 0;
    var mb = STM * 7 + 1, eb = (STM ^ 1) * 7 + 1, kc = mb + T_K, kb = ALIVE[kc] > 0 ? VAL[kc] * P_KBON : 0;
    var nb = sq * 4, cnt = NBC[sq], s = 0, g = P_EDGEG;
    for (var k = 0; k < cnt; k++) if (B[NBS[nb + k]] === 0) { g = P_EDGEF; break; }
    for (k = 0; k < cnt; k++) {
      var x = B[NBS[nb + k]];
      if (x === 0 || x === HID || COL[x] !== STM) continue;
      var t = TYP[x], gain = 0, loss = VAL[x] * PB[x];
      for (var y = 0; y < 7; y++) if (BAG[eb + y] > 0 && CAN[t * 7 + y]) gain += BAG[eb + y] * (VAL[eb + y] + (y === T_P ? kb : 0));
      if (t === T_K && BAG[eb + T_P] > 0) loss *= P_EDGEK;
      s += (g * gain - loss) / HIDN;
    }
    return s;
  }

  // gate：這個節點的翻子全部會被翻子門檻擋下（一個都不展開；search、probeChild 判，且 A3_OK）。這時翻子（置換表的步除外）
  // 不算 flipScore，一律給 FLIP_GATED。值不變的理由：A3_OK 保證原本的翻子分數（−1e7 ＋ flipScore）與 FLIP_GATED 都低於每一個非翻子，
  // 所以兩種寫法的非翻子順序相同、翻子都排在它們後面；被擋下時搜尋只在遇到第一個翻子時算一次 passValue（跟是哪一個翻子無關），
  // 存進置換表的最佳步是 0 或非翻子；probeChild 只看第一步（是翻子就是 passValue）。檢查模式另外照原本的寫法排一次比對（dbgGate）
  var FLIP_GATED = -1e9;
  function scoreMoves(base, end, ttMove, gate) {
    if (gate && DBG) dbgGate(base, end, ttMove, 0);
    var kp = F_KILL ? 2 * base / MAXM : 0; // 殺手步：這一層的兩個（排在 stop 之後、history 之前）
    for (var i = base; i < end; i++) {
      var m = MV[i], k = m & 7, from = (m >> 3) & 31, to = (m >> 8) & 31, s;
      if (m === ttMove && ttMove !== 0) s = 1e9;
      else if (k === K_CAPTURE) s = 1e7 + VAL[B[to]] * 16 - VAL[B[from]];
      else if (k === K_ATTACK) s = 5e6;
      else if (k === K_STOP) s = 4e6;
      else if (k === K_MOVE && F_KILL && m === KIL[kp]) s = 3e6 + 1;
      else if (k === K_MOVE && F_KILL && m === KIL[kp + 1]) s = 3e6;
      else if (k === K_MOVE) s = F_HIST ? HIST[from * 32 + to] : 0;
      else s = gate ? FLIP_GATED : -1e7 + flipScore(to);
      SC[i] = s;
    }
    // 插入排序（大的先；同分保持原順序）
    for (i = base + 1; i < end; i++) {
      var mv = MV[i], sc = SC[i], j = i - 1;
      while (j >= base && SC[j] < sc) { MV[j + 1] = MV[j]; SC[j + 1] = SC[j]; j--; }
      MV[j + 1] = mv; SC[j + 1] = sc;
    }
    if (gate && DBG) dbgGate(base, end, ttMove, 1);
  }
  // 檢查模式：phase 0（排之前）照原本的寫法（gate＝false）排一次存起來、再把 MV 放回去；phase 1（排之後）比：
  // 原本排出來是非翻子的位置要是同一步、是翻子的位置也要是翻子（是哪一個翻子不管）
  var DBG_MV0 = new Int32Array(MAXM), DBG_MV1 = new Int32Array(MAXM);
  function dbgGate(base, end, ttMove, phase) {
    var i, n = end - base;
    if (phase === 0) {
      for (i = 0; i < n; i++) DBG_MV0[i] = MV[base + i];
      scoreMoves(base, end, ttMove, false);
      for (i = 0; i < n; i++) { DBG_MV1[i] = MV[base + i]; MV[base + i] = DBG_MV0[i]; }
      return;
    }
    for (i = 0; i < n; i++) {
      var a = DBG_MV1[i], b = MV[base + i];
      if ((a & 7) === K_FLIP ? (b & 7) !== K_FLIP : a !== b) throw new Error('檢查模式：翻子門檻下省掉 flipScore 以後步序不同（第 ' + i + ' 步：' + internalKey(a) + ' ／ ' + internalKey(b) + '）');
    }
    DBG_CNT[3]++;
  }

  // 翻子門檻的「等一手」值：讓對方先走、只看吃子的靜態搜尋（對方吊著的子、我吊著的子都算進去），從我看
  function passValue(alpha, beta, ply) {
    STM ^= 1; H1 ^= ZS1; H2 ^= ZS2;
    var v = -qsearch(-beta, -alpha, ply + 1, 0);
    STM ^= 1; H1 ^= ZS1; H2 ^= ZS2;
    return v;
  }

  // passSearch 開著時被擋的翻子的「等一手」候選值（從我看；search 的迴圈與 probeChild 共用）：這個節點不是經由等一手進來的就減深搜尋，
  // 是的話（對方剛等過一手，不准連續等）照舊用 passValue（passQ 關時 evaluate）
  function gatePass(depth, alpha, beta, ply) {
    if (!PASS_AT[ply]) return passSearch(depth, alpha, beta, ply);
    FX_ST[2]++;
    return F_PASSQ ? passValue(alpha, beta, ply) : evaluate();
  }
  // 減深的等一手：不動子、換對方走，-search(depth − 1 − passR)。計數照真翻子的 endMove(1)：QUIET 歸零、REPBASE＝REPLEN、推一筆
  // 換邊後的盤面紀錄（ttKey 讀的就是歸零後的 QUIET，鍵自然一致）；出來時 STM、雜湊、QUIET、REPBASE、REPLEN 全部放回
  // （REP1／REP2 那一格不用放回：REPLEN 以後的格子本來就會被蓋掉，unmake 也不放）。RESULT 不動：會走到這裡的節點不是終局，
  // 又有暗子（有翻子），換邊、計數 0、這一筆紀錄是新起點的第一筆，computeResult 一定是 R_NONE。CHAIN 是 −1（連吃中沒有翻子）。
  // 不呼叫 make，不算節點；STOPPED 時 search 回 0，呼叫端照慣例檢查
  function passSearch(depth, alpha, beta, ply) {
    var q = QUIET, rb = REPBASE, rl = REPLEN, v;
    FX_ST[1]++;
    STM ^= 1; H1 ^= ZS1; H2 ^= ZS2;
    QUIET = 0; REPBASE = REPLEN; REP1[REPLEN] = H1; REP2[REPLEN] = H2; REPLEN++;
    PASS_AT[ply + 1] = 1;
    v = -search(depth - 1 - P_PASSR, -beta, -alpha, ply + 1);
    PASS_AT[ply + 1] = 0;
    STM ^= 1; H1 ^= ZS1; H2 ^= ZS2;
    QUIET = q; REPBASE = rb; REPLEN = rl;
    return v;
  }

  // 置換表的鍵：公開盤面（含輪到誰）＋未翻子袋＋連吃中那一格；子樹碰得到「不吃不翻」的影響範圍（往和棋拉、或到上限和棋）時
  // 再加上計數本身。Q_T：計數超過它，評估或判和就跟計數有關
  var KEY1 = 0, KEY2 = 0, Q_T = 0;
  function ttKey(depth) {
    KEY1 = H1 ^ BH1 ^ ZC1[CHAIN + 1]; KEY2 = H2 ^ BH2 ^ ZC2[CHAIN + 1];
    if (QUIET + depth > Q_T) { KEY1 ^= ZQ1[QUIET]; KEY2 ^= ZQ2[QUIET]; return true; }
    return false;
  }

  function search(depth, alpha, beta, ply) {
    if (DBG) dbgNode();
    if (RESULT) return terminal(ply);
    if (STOPPED) return 0;
    if (alpha >= beta) beta = alpha + (F_SQ ? SQ_EPS : 1e-6 * (alpha > 1 || alpha < -1 ? Math.abs(alpha) : 1)); // 空視窗：開一點點（結果的界照樣對）
    if (EG_ON && HIDN === 0 && CHAIN < 0 && ALIVE_COL[0] + ALIVE_COL[1] <= P_EGMAXP) { var egv = egProbe(ply); if (egv === egv) return egv; } // 查到表：精確，不進置換表
    if (depth <= 0 || ply >= MAXPLY - 4) return F_Q ? qsearch(alpha, beta, ply, 0) : evaluate();
    var ttMove = 0, k1 = 0, k2 = 0, idx = 0, a0 = alpha, v, base = ply * MAXM, end = -1;
    if (F_STUCK) {
      // stuckExt：先產生步、數完再決定加不加深，然後才查置換表（ttKey 看 QUIET＋depth 決定計數進不進鍵，存的 TD 也是這個 depth）
      var ne = ply > 0 ? EXT_AT[ply - 1] : 0;
      if (HIDN === 0 && CHAIN < 0 && ne < P_STUCKMAX) {
        end = genMoves(base, false);
        if (end - base <= P_STUCKM) { depth++; ne++; }
      }
      EXT_AT[ply] = ne;
    }
    if (F_TT) {
      var qk = ttKey(depth);
      k1 = KEY1; k2 = KEY2; idx = k1 & TT_MASK;
      if (TK1[idx] === k1 && TK2[idx] === k2 && TA[idx] === AGE) {
        ttMove = TM[idx];
        // 鍵裡沒有計數的格子：存的那次搜尋深度 TD 比這次深時，要確定它也碰不到計數的影響範圍
        if (TD[idx] >= depth && (qk || QUIET + TD[idx] <= Q_T)) {
          v = fromTT(TV[idx], ply);
          var f = TF[idx];
          if (f === TT_EXACT || (f === TT_LOWER && v >= beta) || (f === TT_UPPER && v <= alpha)) return v;
        }
      }
    }
    if (end < 0) end = genMoves(base, false);
    computeVal();
    // 翻子全部會被門檻擋下（下面迴圈的條件在第一個翻子就成立、而且整個迴圈裡不變：flips 從 0 起；flipLimited 看的 FL_CNT、FL_LAST
    // 只在 chanceValue 裡改、出來前放回）時，排序不算翻子的啟發分數（見 scoreMoves 的 gate）
    scoreMoves(base, end, ttMove, A3_OK && ply > 0 && F_GATE && (depth < P_FMD || P_FTOPK <= 0 || (FLIP_TRACK && flipLimited(ply))));
    var best = -INF, bestM = 0, gated = false, flips = 0;
    var np = 0; // PVS：已經用 moveValue 搜過的步數
    for (var i = base; i < end; i++) {
      var m = MV[i];
      if ((m & 7) === K_FLIP && F_GATE && ply > 0) {
        if (depth < P_FMD || flips >= P_FTOPK || (FLIP_TRACK && flipLimited(ply))) {
          if (!gated) {
            // 不展開的翻子當作「可以等一手」：passQ 開著時用「對方先吃」的靜態搜尋當底，否則用靜態評估。
            // noS3：這個節點已經展開過真翻子（flips ＞ 0，所以擋下的原因是 flipTopK）時不放等一手，後面的翻子也照樣略過（gated）；
            // passSearch：改成減深搜尋（gatePass）
            gated = true;
            if (F_NOS3 && flips > 0) { FX_ST[3]++; continue; }
            v = F_PSRCH ? gatePass(depth, alpha, beta, ply) : F_PASSQ ? passValue(alpha, beta, ply) : evaluate();
            if (STOPPED) return 0;
            if (v > best) { best = v; bestM = 0; }
            if (v > alpha) alpha = v;
            if (alpha >= beta) break;
          }
          continue;
        }
        flips++; FX_ST[0]++;
      }
      v = F_PVS && np++ > 0 ? pvsValue(m, depth, alpha, beta, ply) : moveValue(m, depth, alpha, beta, ply);
      if (STOPPED) return 0;
      if (v > best) {
        best = v; bestM = m;
        if (v > alpha) alpha = v;
        if (alpha >= beta) {
          if (F_HIST && (m & 7) === K_MOVE) HIST[((m >> 3) & 31) * 32 + ((m >> 8) & 31)] += depth * depth;
          if (F_KILL && (m & 7) === K_MOVE && KIL[2 * ply] !== m) { KIL[2 * ply + 1] = KIL[2 * ply]; KIL[2 * ply] = m; }
          break;
        }
      }
    }
    if (best === -INF) best = evaluate(); // 不會發生（沒有合法步的局面在 RESULT 已經判輸）
    if (F_TT) {
      if (TA[idx] !== AGE || TD[idx] <= depth) {
        TK1[idx] = k1; TK2[idx] = k2; TA[idx] = AGE; TD[idx] = depth; TM[idx] = bestM;
        TV[idx] = toTT(best, ply);
        TF[idx] = best <= a0 ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
      }
    }
    return best;
  }

  // PVS（不是第一步）：先用空視窗 (alpha, alpha＋ε) 證明它不比 alpha 好；fail high（≥ alpha＋ε）又沒到 beta 才用 (alpha, beta) 重搜。
  // ε 照尺度：原尺度跟搜尋入口開空視窗一樣（相對 1e-6，最少 1e-6；分數不是整數，不能假設差 1），勝率尺度用 SQ_EPS。
  // 空視窗穿過機會節點時由 star1 處理（視窗再窄也對）
  function pvsValue(m, depth, alpha, beta, ply) {
    var nb = alpha + (F_SQ ? SQ_EPS : 1e-6 * (alpha > 1 || alpha < -1 ? Math.abs(alpha) : 1));
    if (!(nb < beta)) return moveValue(m, depth, alpha, beta, ply);
    var v = moveValue(m, depth, alpha, nb, ply);
    if (STOPPED || v < nb || v >= beta) return v; // fail low（上界）、或 (alpha, alpha＋ε) 裡的精確值、或 ≥ beta 的下界
    return moveValue(m, depth, alpha, beta, ply);
  }

  // 靜態搜尋：只看吃子（連吃中另有 stop，沒有「不走」可選）
  function qsearch(alpha, beta, ply, qd) {
    if (DBG) dbgNode();
    if (RESULT) return terminal(ply);
    if (STOPPED) return 0;
    var best, v, inChain = CHAIN >= 0;
    if (EG_ON && HIDN === 0 && !inChain && ALIVE_COL[0] + ALIVE_COL[1] <= P_EGMAXP) { v = egProbe(ply); if (v === v) return v; }
    if (ply >= MAXPLY - 4 || qd >= P_QMAX) return evaluate();
    if (!inChain) {
      best = evaluate();
      if (best >= beta) return best;
      if (best > alpha) alpha = best;
    } else best = -INF;
    var base = ply * MAXM, end = genMoves(base, true);
    if (end === base) return best;
    computeVal();
    scoreMoves(base, end, 0, false);
    for (var i = base; i < end; i++) {
      var m = MV[i];
      make(m, 0);
      v = CHAIN >= 0 ? qsearch(alpha, beta, ply + 1, qd + 1) : -qsearch(-beta, -alpha, ply + 1, qd + 1);
      unmake();
      if (STOPPED) return 0;
      if (v > best) { best = v; if (v > alpha) alpha = v; if (alpha >= beta) break; }
    }
    return best;
  }

  // ------------------------------------------------------------ 設定、根節點、對外 API

  function levelOf(id) {
    var n = id === undefined ? 4 : Number(id);
    for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === n) return LEVELS[i];
    throw new Error('沒有這個等級：' + id);
  }

  function finiteNum(x) { return typeof x === 'number' && isFinite(x); }
  function configure(lv, opts) {
    var f = {}, k, p = {};
    for (k in lv.features) f[k] = lv.features[k];
    if (opts.features) for (k in opts.features) {
      if (FEATURE_KEYS.indexOf(k) < 0) throw new Error('不認得的功能開關：' + k);
      f[k] = !!opts.features[k];
    }
    for (k in DEFAULT_PARAMS) p[k] = DEFAULT_PARAMS[k];
    if (lv.params) for (k in lv.params) p[k] = lv.params[k]; // 等級自帶的參數（只有神將有）；下面明寫的 opts.params 再蓋過去
    if (opts.params) for (k in opts.params) {
      if (!(k in DEFAULT_PARAMS)) throw new Error('不認得的參數：' + k);
      var pv = opts.params[k], okv = k === 'top' ? !!pv && pv.length === 7 : finiteNum(pv);
      if (okv && k === 'top') for (var ti = 0; ti < 7; ti++) if (!finiteNum(pv[ti])) okv = false;
      if (!okv) throw new Error('參數要是有限的數字' + (k === 'top' ? '（top：7 個）' : '') + '：' + k + '＝' + pv);
      p[k] = pv;
    }
    F_MOB = !!f.mobility; F_TRAP = !!f.trapped; F_CL = !!f.cannonLine; F_KS = !!f.kingSafety; F_GD = !!f.genDanger; F_FR = !!f.flipRisk;
    F_HANG = !!f.hanging; F_CONT = !!f.contempt; F_NP = !!f.noProgress; F_TT = !!f.tt; F_Q = !!f.quiesce;
    F_GATE = !!f.flipGate; F_PASSQ = !!f.passQ; F_STAR1 = f.star1 !== false; F_HIST = !!f.history;
    F_CATK = !!f.cannonAtk; F_FC = !!f.flipCannon; F_EDGE = !!f.flipEdge; F_CHASE = !!f.chase; F_PROT = !!f.protect; F_TRADE = !!f.tradeAhead;
    F_LOCK = !!f.lock; F_GUARD = !!f.guard; F_CENT = !!f.central;
    if (f.stepSafe) f.uFloor = true; // stepSafe 開著時 uFloor 一定開
    F_UF = !!f.uFloor; F_EGTB = !!f.egtb; F_SS = !!f.stepSafe; P_SSC = p.ssC;
    F_STUCK = !!f.stuckExt; P_STUCKM = p.stuckMoves; P_STUCKMAX = p.stuckMax; EXT_AT[0] = 0;
    F_KN = F_CATK || F_FC || F_CHASE || F_PROT; F_KNT = F_KN || F_LOCK || F_GUARD || F_CENT;
    F_POS = F_MOB || F_TRAP || F_CL || F_KS || F_GD || F_FR || F_HANG || F_KNT;
    for (k = 0; k < 7; k++) P_TOP[k] = p.top[k];
    P_MOB = p.mobility; P_TRAP = p.trapped; P_CL = p.cannonLine; P_KS = p.kingSafety; P_GD = p.genDanger;
    P_FR = p.flipRisk; P_HANG = p.hanging; P_CONT = p.contempt; P_CF = p.contemptFrac; P_NPW = p.npWindow;
    P_FMD = p.flipMinDepth; P_FTOPK = p.flipTopK; P_QMAX = p.qMaxDepth;
    P_CCTL = p.cannonCtl; P_FCHIT = p.fcHit; P_FCOWN = p.fcOwn; P_FCMOUTH = p.fcMouth; P_FCRISK = p.fcRisk;
    P_EDGEW = p.edgeW; P_EDGEK = p.edgeKing; P_EDGEG = p.edgeGain; P_EDGEF = p.edgeFlee; P_CHHID = p.chaseHid; P_CHW = p.chaseW; P_CHK = p.chaseKing;
    P_PROTW = p.protectW; P_TRADEW = p.tradeW; P_KBON = 1 / p.ratio - 1;
    if (!(p.lpN > 0)) throw new Error('lpN 要 > 0：' + p.lpN);
    if (p.lpAll !== 0 && p.lpAll !== 1) throw new Error('lpAll 只能是 0 或 1：' + p.lpAll);
    var lp = !!f.lastPred;
    for (var t = 0; t < 7; t++) for (var n = 0; n < 17; n++) for (var c = 0; c < 3; c++) {
      var e = n + p.cannonPred * c, tp = t === T_C ? p.cannonTop : P_TOP[t];
      var v0 = t === T_C ? p.cannonTop * Math.pow(p.cannonRatio, e) : P_TOP[t] * Math.pow(p.ratio, e);
      if (lp && (p.lpAll === 1 || n === 0)) {
        var lpd = Math.max(0, p.lpN - (p.lpAll === 1 ? e : Math.max(e, 0.5)));
        v0 += p.lpS * tp * lpd * lpd / (p.lpN * p.lpN);
      }
      PV[(t * 17 + n) * 3 + c] = v0;
    }
    VAL_VER = -1; // PV 換了：VAL 作廢（setup 也會作廢；這裡是給只 configure 不 setup 的路徑）
    PV_FIN = true;
    for (k = 0; k < PV.length; k++) if (!isFinite(PV[k] * 4)) PV_FIN = false;
    if (F_TT) { ensureTT(); AGE++; }
    for (k = 0; k < HIST.length; k++) HIST[k] = 0;
    // 搜尋的實驗開關；勝率尺度開著時機會節點的界、勝負區、置換表的層數調整都換尺度
    F_SQ = !!f.squash; F_STAR2 = !!f.star2; F_KILL = !!f.killer; F_PVS = !!f.pvs;
    P_SQK = p.sqK; P_FMAX = p.flipMax; P_FGAP = p.flipGap;
    P_LOCKW = p.lockW; P_TEMPOHID = p.tempoHid; P_TEMPOW = p.tempoW; P_TEMPOCAP = p.tempoCap; P_ZUGW = p.zugW;
    P_GUARDW = p.guardW; P_GUARDHID = p.guardHid;
    P_FCSTUCK = p.fcStuck; P_FCFLEE = p.fcFlee; P_CENTW = p.centralW; P_CENTHID = p.centralHid;
    // A3_OK（見 scoreMoves 的 gate）：子的價值 v 都在 [0, vm]、vm ＜ 1e6，而且 |flipScore| 的上界 fb ＜ 1e6。那麼
    // 非翻子的分數都 ≥ 0（吃子 1e7 ＋ 16·v − v ≥ 1e7 − vm；攻擊 5e6、stop 4e6、殺手 3e6、走子＝history ≥ 0），
    // 原本的翻子分數 −1e7 ＋ flipScore ≤ −9e6、FLIP_GATED＝−1e9 都比它們低。fb：貼著的四格各 ≤ v·PB／HIDN ≤ vm（PB ≤ HIDN）；
    // flipCannon 四個方向各 ≤ vm·max(|fcOwn|, |fcHit|·fm)，炮口 ≤ |fcMouth|·vm·fm（fm＝max(|fcFlee|, |fcStuck|)）。不成立時照原本算
    var vm = 0, vlo = 0, fm = Math.max(Math.abs(P_FCFLEE), Math.abs(P_FCSTUCK));
    for (k = 0; k < PV.length; k++) { if (PV[k] > vm) vm = PV[k]; if (PV[k] < vlo) vlo = PV[k]; }
    var fb = vm * (4 + (F_FC ? 4 * Math.max(Math.abs(P_FCOWN), Math.abs(P_FCHIT) * fm) + Math.abs(P_FCMOUTH) * fm : 0));
    A3_OK = PV_FIN && vlo >= 0 && vm < 1e6 && fb < 1e6;
    FLIP_TRACK = F_GATE && (P_FMAX < 99 || P_FGAP > 0);
    FL_CNT = 0; FL_LAST = -1000;
    if (!(Number.isInteger(p.passR) && p.passR >= 0)) throw new Error('passR 要是 ≥ 0 的整數：' + p.passR);
    F_NOS3 = !!f.noS3; F_PSRCH = !!f.passSearch; P_PASSR = p.passR;
    for (k = 0; k < PASS_AT.length; k++) PASS_AT[k] = 0;
    VMIN = F_SQ ? -1 : -WIN; VMAX = F_SQ ? 1 : WIN;
    MATE_ZONE = F_SQ ? 0.96 : WIN - 1000; MATE_STEP = F_SQ ? SQ_PLY : 1;
    for (k = 0; k < KIL.length; k++) KIL[k] = 0;
    // egtb：egGap 要大於最大的 dist（127）才能讓吃子排在前面；勝負分要落在勝負區（WIN − 1000 以上）裡，置換表的層數調整才精確
    if (!(p.egGap >= 128)) throw new Error('egGap 要 ≥ 128（大於最大的 dist 127）：' + p.egGap);
    if (!(p.egBase >= 1)) throw new Error('egBase 要 ≥ 1：' + p.egBase);
    if (!(p.egBase + 127 + p.egGap * (p.egMaxP - 2) + MAXPLY < 1000)) throw new Error('egBase ＋ 127 ＋ egGap ×（egMaxP − 2）＋ ' + MAXPLY + ' 要 < 1000');
    P_EGBASE = p.egBase; P_EGGAP = p.egGap; P_EGTIE = p.egTie; P_EGTIEMAX = p.egTieMax; P_EGSLOW = p.egSlow; P_EGMAXP = p.egMaxP; P_EGMAXENT = p.egMaxEntries;
    return f;
  }

  function moveKey(m) {
    if (m.type === 'flip') return 'f' + m.sq;
    if (m.type === 'stop') return 's';
    return m.type.charAt(0) + m.from + '-' + m.to;
  }
  var KIND_NAME = ['', 'move', 'capture', 'attack', 'stop', 'flip'];
  function internalKey(m) {
    var k = m & 7;
    if (k === K_FLIP) return 'f' + ((m >> 8) & 31);
    if (k === K_STOP) return 's';
    return KIND_NAME[k].charAt(0) + ((m >> 3) & 31) + '-' + ((m >> 8) & 31);
  }
  function toEngineMove(m, legal) {
    var key = internalKey(m);
    for (var i = 0; i < legal.length; i++) if (moveKey(legal[i]) === key) return legal[i];
    throw new Error('內部錯誤：AI 選的步不在合法步裡：' + key);
  }

  // 只取公開欄位（傳進完整狀態也一樣只讀這些）
  function publicPart(v) {
    return {
      mode: v.mode, drawPlies: v.drawPlies, noChase: v.noChase, board: v.board, turn: v.turn, colors: v.colors, pool: v.pool,
      captured: v.captured, quietPlies: v.quietPlies, seen: v.seen, chain: v.chain, result: v.result, ply: v.ply
    };
  }

  // 根節點：內部產生的合法步要跟引擎一致（不一致就是規則鏡像寫錯，直接丟錯）
  function checkRoot(legal) {
    GEN_ALL = true;
    var end = genMoves(0, false);
    GEN_ALL = false;
    var mine = [], theirs = legal.map(moveKey).sort();
    for (var i = 0; i < end; i++) mine.push(internalKey(MV[i]));
    mine.sort();
    if (mine.join(' ') !== theirs.join(' ')) throw new Error('AI 的合法步和引擎不一致：' + mine.join(' ') + ' ／ ' + theirs.join(' '));
  }

  // flipEdge：只在根節點，翻子的值加上 edgeW × edgeBias（照格子先算好；搜尋裡的 VAL 會變，所以不在迴圈裡算）。要先 computeVal；關著時 null。
  // 偏好是評估的分數；勝率尺度（squash）開著時根節點的值是 −1…1，用勝率尺度在 0 的斜率換過去：× 0.95／sqK
  function rootEdge() {
    if (!F_EDGE) return null;
    var edge = new Float64Array(N), k = F_SQ ? 0.95 / P_SQK : 1;
    for (var i = 0; i < N; i++) if (B[i] === HID) edge[i] = P_EDGEW * edgeBias(i) * k;
    return edge;
  }

  function think(view0, opts) {
    opts = opts || {};
    var t0 = now();
    var view = publicPart(view0);
    var lv = levelOf(opts.level);
    if (opts.mode !== undefined && opts.mode !== view.mode) throw new Error('mode 和局面不一致：' + opts.mode + ' ／ ' + view.mode);
    var legal = E.legalMoves(view);
    var out = { move: null, score: 0, depth: 0, nodes: 0, ms: 0, level: lv.id, reason: '' };
    if (!legal.length) { out.reason = 'over'; return out; }
    var rng = opts.seed === undefined || opts.seed === null ? E.defaultRng() : E.makeRng(opts.seed);
    if (lv.algo === 'random') {
      out.move = legal[E.randInt(rng, legal.length)]; out.reason = 'random'; out.ms = now() - t0;
      return out;
    }
    configure(lv, opts);
    setup(view);
    // 禁止長捉（規格 8.5）：被禁的走子照引擎的判法從根節點拿掉。內部規則鏡像不管這條，所以核對時把被禁的加回去比。
    // 只在根節點擋：搜尋裡面不管這條（近似），置換表也就不會存到跟歷史有關的禁手效果
    var forbMoves = E.forbiddenSteps(view), forb = forbMoves.map(moveKey);
    checkRoot(forb.length ? legal.concat(forbMoves) : legal);
    var n = genMoves(0, false); // 必敗的攻擊暗子不在這裡（見 genFrom）
    var root = [], i, j;
    for (i = 0; i < n; i++) if (!forb.length || forb.indexOf(internalKey(MV[i])) < 0) root.push(MV[i]);
    if (root.length === 1) {
      out.move = toEngineMove(root[0], legal); out.reason = 'single'; out.ms = now() - t0;
      return out;
    }
    // 同分時的選擇交給種子：先洗牌，再照啟發分數穩定排序
    for (i = root.length - 1; i > 0; i--) { j = E.randInt(rng, i + 1); var tmp = root[i]; root[i] = root[j]; root[j] = tmp; }
    computeVal();
    var edge = rootEdge();
    for (i = 0; i < root.length; i++) MV[i] = root[i];
    scoreMoves(0, root.length, 0, false);
    for (i = 0; i < root.length; i++) root[i] = MV[i];

    var maxDepth = opts.depth !== undefined ? opts.depth : lv.depth;
    LIMIT = opts.nodes !== undefined ? opts.nodes : lv.nodes;
    HARD_LIMIT = LIMIT * 3 + 20000; // 第一層一定要跑完；萬一第一層就超過這個數才中斷
    DEADLINE = t0 + (opts.timeLimit !== undefined ? opts.timeLimit : DEFAULT_TIME_LIMIT);
    SHOULD_STOP = typeof opts.shouldStop === 'function' ? opts.shouldStop : null;
    NODES = 0; STOPPED = false; STOP_REASON = ''; COMPLETED = 0;
    var bestM = root[0], bestScore = -INF, scores = new Float64Array(root.length);

    for (var d = 1; d <= maxDepth; d++) {
      var alpha = -INF, iterBest = -INF, iterM = 0, iterEb = 0;
      for (i = 0; i < root.length; i++) {
        // flipEdge 的偏好 b：用 alpha − b 搜、結果加回 b，根節點各步之間比的是加了偏好的值
        var eb = edge && (root[i] & 7) === K_FLIP ? edge[(root[i] >> 8) & 31] : 0;
        var v = eb ? moveValue(root[i], d, alpha - eb, INF, 0) + eb : moveValue(root[i], d, alpha, INF, 0);
        if (STOPPED) break;
        scores[i] = v;
        if (v > iterBest) { iterBest = v; iterM = root[i]; alpha = v; iterEb = eb; }
      }
      if (STOPPED) {
        // 這一層沒跑完：第一步（上一層最好的）跑完了，後面跑完又更好的才採用
        if (iterM !== 0 && i > 0 && COMPLETED >= 1) { bestM = iterM; bestScore = iterBest; }
        else if (COMPLETED === 0 && iterM !== 0) { bestM = iterM; bestScore = iterBest; }
        break;
      }
      bestM = iterM; bestScore = iterBest; COMPLETED = d;
      // 下一層照這一層的分數排（穩定）
      var idx = [];
      for (i = 0; i < root.length; i++) idx.push(i);
      idx.sort(function (x, y) { return scores[y] - scores[x] || x - y; });
      var r2 = [], s2 = new Float64Array(root.length);
      for (i = 0; i < idx.length; i++) { r2.push(root[idx[i]]); s2[i] = scores[idx[i]]; }
      root = r2; scores = s2;
      if (opts.onProgress) opts.onProgress({ depth: d, score: bestScore, nodes: NODES, ms: now() - t0, move: toEngineMove(bestM, legal) });
      // 已經算到勝負。勝率尺度：只認一定贏／一定輸（±(1 − ply·2⁻¹⁷)），不認「幾個多半會贏的結果平均起來」超過勝負區（0.96）；
      // 置換表的勝負區照樣是 0.96。勝率尺度下比的是最好那一步沒加 flipEdge 偏好的值（偏好換過尺度以後可以到 ±1 以上）
      var sv = bestScore - iterEb;
      if (F_SQ ? sv > ROOT_MATE_SQ || sv < -ROOT_MATE_SQ : bestScore > MATE_ZONE || bestScore < -MATE_ZONE) break;
      if (NODES >= LIMIT) { STOP_REASON = 'nodes'; break; }
    }
    out.move = toEngineMove(bestM, legal);
    out.score = bestScore === -INF ? 0 : bestScore;
    out.depth = COMPLETED; out.nodes = NODES; out.ms = now() - t0;
    out.reason = STOP_REASON || 'depth';
    if (F_SQ) out.scale = 'squash'; // 分數是勝率尺度（−1…1；勝負 ±(1 − ply·2⁻¹⁷)）
    LAST_ROOT = root; LAST_SCORES = scores;
    STOPPED = false; SHOULD_STOP = null;
    return out;
  }

  function choose(view, opts) { return think(view, opts).move; }

  // ------------------------------------------------------------ 給測試與工具用的內部入口

  // 局面的評估（從輪到的人看）、每種子的天敵數子力、robust＝robustSide()（＋1／−1／0，意思見 robustSide）
  function evaluateView(view, opts) {
    opts = opts || {};
    configure(levelOf(opts.level === undefined ? 6 : opts.level), opts);
    setup(publicPart(view));
    var s = evaluate(), vals = {};
    E.PIECE_CODES.forEach(function (p) { vals[p] = VAL[CODE_OF[p]]; });
    return { score: s, values: vals, material: [MAT[0], MAT[1]], robust: robustSide() };
  }

  // 天敵數子力的整張表（configure 填的 PV；預設 L6，opts 可覆寫 features／params）：[(t × 17 ＋ n) × 3 ＋ c]＝t 型、n 個走步天敵、c 門敵炮
  function pieceTable(opts) {
    opts = opts || {};
    configure(levelOf(opts.level === undefined ? 6 : opts.level), opts);
    return Array.prototype.slice.call(PV);
  }

  // 內部規則鏡像：在公開局面上走一步（機會步要給翻出的子），回傳走完的公開摘要（測試拿來跟引擎逐步核對）
  function mirrorStep(view, move, revealed) {
    configure(levelOf(3), {});
    setup(publicPart(view));
    var m = move.type === 'flip' ? (K_FLIP | (move.sq << 8)) : move.type === 'stop' ? K_STOP :
      ((move.type === 'move' ? K_MOVE : move.type === 'capture' ? K_CAPTURE : K_ATTACK) | (move.from << 3) | (move.to << 8));
    make(m, revealed ? CODE_OF[revealed] : 0);
    return snapshot();
  }
  // 同一次思考裡（置換表不換代）在根局面依序用幾個視窗各搜一次固定深度，回傳每次的值（測試置換表存的界對不對）
  function searchWindows(view, depth, windows, opts) {
    configure(levelOf(6), opts || {});
    setup(publicPart(view));
    NODES = 0; LIMIT = INF; HARD_LIMIT = INF; DEADLINE = INF; STOPPED = false; COMPLETED = 1; SHOULD_STOP = null;
    var out = [];
    for (var i = 0; i < windows.length; i++) out.push(search(depth, windows[i][0], windows[i][1], 0));
    return out;
  }
  // 根節點的對照：每一步各用全視窗 (−∞, ∞) 搜固定深度（不做迭代加深、不洗牌、不管禁止長捉），翻子加上 flipEdge 的偏好
  // （跟 think 共用 rootEdge()；關著時是 0），回傳 { moves: 步的鍵, values: 值, nodes }（照產生的順序）。
  // 測搜尋開關不改值、測 think 的根節點迴圈都用這個。預設 L6；沒有置換表的級數（L4）或 tt 關著時，固定深度的值跟搜的順序、視窗無關。
  // opts.nodes：節點上限，超過就回 null（測試拿來略過太大的樹）
  function rootValues(view, depth, opts) {
    opts = opts || {};
    configure(levelOf(opts.level === undefined ? 6 : opts.level), opts);
    setup(publicPart(view));
    NODES = 0; LIMIT = opts.nodes || INF; HARD_LIMIT = LIMIT; DEADLINE = INF; STOPPED = false; COMPLETED = 1; SHOULD_STOP = null;
    computeVal();
    var edge = rootEdge(), n = genMoves(0, false), root = [], vals = [], i;
    for (i = 0; i < n; i++) root.push(MV[i]);
    for (i = 0; i < root.length && !STOPPED; i++) {
      var m = root[i], eb = edge && (m & 7) === K_FLIP ? edge[(m >> 8) & 31] : 0;
      vals.push(moveValue(m, depth, -INF, INF, 0) + eb);
    }
    if (STOPPED) { STOPPED = false; return null; }
    return { moves: root.map(internalKey), values: vals, nodes: NODES };
  }
  // 置換表的層數調整：在 plyStore 存、在 plyLoad 取出來的值（opts 的開關決定尺度；測試勝負分換層數是精確的）
  function ttRoundTrip(v, plyStore, plyLoad, opts) {
    configure(levelOf(6), opts || {});
    return fromTT(toTT(v, plyStore), plyLoad);
  }
  // 最後一次 think（有搜尋的）根節點的排序與分數
  function lastRoot() {
    var s = [];
    for (var i = 0; i < LAST_ROOT.length; i++) s.push(LAST_SCORES[i]);
    return { moves: LAST_ROOT.map(internalKey), scores: s };
  }
  // 翻子門檻的「等一手」值與靜態評估（L6 的設定，從輪到的人看）
  function passView(view) {
    configure(levelOf(6), {});
    setup(publicPart(view));
    var st = evaluate();
    return { pass: passValue(-INF, INF, 0), stat: st };
  }
  // 置換表的鍵（L6 的設定；depth＝剩餘深度，決定計數要不要進鍵）
  function ttKeyView(view, depth) {
    configure(levelOf(6), {});
    setup(publicPart(view));
    ttKey(depth);
    return [KEY1, KEY2];
  }
  // 知識開關的測試入口（預設 L6 的設定；opts 可覆寫 features／params）：sq 的 edgeBias（沒乘 edgeW）、flipScore（翻子的啟發分數）
  function edgeBiasView(view, sq, opts) {
    opts = opts || {};
    configure(levelOf(opts.level === undefined ? 6 : opts.level), opts);
    setup(publicPart(view));
    computeVal();
    return edgeBias(sq);
  }
  function flipScoreView(view, sq, opts) {
    opts = opts || {};
    configure(levelOf(opts.level === undefined ? 6 : opts.level), opts);
    setup(publicPart(view));
    computeVal();
    return flipScore(sq);
  }
  // lock 的測試入口（預設 L6；lock 一定開，opts 可覆寫別的 features／params）：從輪到的人做一次評估，
  // 回 { tempo: [紅 T, 黑 T], frozen: 凍住的格子（含兵；照格子順序）, active: 閒著那兩項有沒有算, zug: 有沒有扣 zugW, score }
  function lockInfoView(view, opts) {
    opts = opts || {};
    var o = { features: {}, params: opts.params }, k;
    for (k in opts.features) o.features[k] = opts.features[k];
    o.features.lock = true;
    configure(levelOf(opts.level === undefined ? 6 : opts.level), o);
    setup(publicPart(view));
    var s = evaluate(), fr = [];
    for (k = 0; k < LK_N; k++) fr.push(LK_SQ[k]);
    return { tempo: [LK_T[0], LK_T[1]], frozen: fr.sort(function (x, y) { return x - y; }), active: HIDN <= P_TEMPOHID, zug: LK_ZUG, score: s };
  }
  // guard 的測試入口（預設 L6；guard 一定開）：cover＝[紅, 黑]（沒乘 guardW；暗子是 0 或多於 guardHid 時沒算，回 null）、
  // flipRisk＝[紅, 黑] 的翻子風險累計（ACC_FR，沒乘 flipRisk 參數；跟 cover 方向相反，拿來並排看）、score
  function guardInfoView(view, opts) {
    opts = opts || {};
    var o = { features: {}, params: opts.params }, k;
    for (k in opts.features) o.features[k] = opts.features[k];
    o.features.guard = true;
    configure(levelOf(opts.level === undefined ? 6 : opts.level), o);
    setup(publicPart(view));
    GD_COV[0] = GD_COV[1] = -1;
    var s = evaluate();
    return { cover: GD_COV[0] < 0 ? null : [GD_COV[0], GD_COV[1]], flipRisk: [ACC_FR[0], ACC_FR[1]], score: s };
  }
  // egtb 的測試入口（預設 L6；egtb 一定開，opts 可覆寫別的 features／params）：這個局面（ply 0）查表的值，查不到（不在查表的範圍、
  // 沒有表）回 NaN
  function egProbeView(view, opts) {
    opts = opts || {};
    var o = { features: {}, params: opts.params }, k;
    for (k in opts.features) o.features[k] = opts.features[k];
    o.features.egtb = true;
    configure(levelOf(opts.level === undefined ? 6 : opts.level), o);
    setup(publicPart(view));
    if (!(EG_ON && HIDN === 0 && CHAIN < 0 && ALIVE_COL[0] + ALIVE_COL[1] <= P_EGMAXP)) return NaN;
    return egProbe(0);
  }
  // 這個局面在註冊的表裡的 byte（0＝和、1–127＝WIN d、128＋d＝LOSS d；輪到的人的觀點）；沒有表、有暗子、在連吃中回 −1。
  // 不看開關、玩法、表的大小與子孫 dist（索引的等價測試、梯度註冊時的自我核對用）
  function egCodeView(view) {
    configure(levelOf(6), {});
    setup(publicPart(view));
    if (HIDN || CHAIN >= 0) return -1;
    var t = EG_TAB[egKeyNow()];
    return t ? egCode(t) : -1;
  }
  // egtb 的累計（reset 為真時讀完歸零）：probes 探測次數、hits 查到的次數、deepQuiet 查到而且 ply ≥ 2、計數 ≠ 0 的次數
  function egStats(reset) {
    var o = { probes: EG_ST[0], hits: EG_ST[1], deepQuiet: EG_ST[2] };
    if (reset) EG_ST[0] = EG_ST[1] = EG_ST[2] = 0;
    return o;
  }
  // 翻子門檻的累計（量測用；reset 為真時讀完歸零）：expanded 樹內（根以下，含 Star2 探測）展開的翻子數、passSearch 減深等一手的次數、
  // passFallback 連續等改用 passValue 的次數、noS3Skip noS3 略過等一手的節點數
  function flipStats(reset) {
    var o = { expanded: FX_ST[0], passSearch: FX_ST[1], passFallback: FX_ST[2], noS3Skip: FX_ST[3] };
    if (reset) FX_ST[0] = FX_ST[1] = FX_ST[2] = FX_ST[3] = 0;
    return o;
  }
  // 檢查模式（見 DBG）：on 給布林就設定；回傳 { on, valChecks: 版本號命中後比對過的次數, nodeChecks: 核對占用位元與 cannonTarget 的節點數,
  // fcSkipChecks: flipCannon 跳過的項核對過的次數, gateChecks: 翻子門檻下的排序比對過的次數 }（reset 為真時讀完歸零）
  function debugMode(on, reset) {
    if (on !== undefined) DBG = !!on;
    var o = { on: DBG, valChecks: DBG_CNT[0], nodeChecks: DBG_CNT[1], fcSkipChecks: DBG_CNT[2], gateChecks: DBG_CNT[3] };
    if (reset) DBG_CNT[0] = DBG_CNT[1] = DBG_CNT[2] = DBG_CNT[3] = 0;
    return o;
  }
  function mirrorMoves(view) {
    configure(levelOf(3), {});
    setup(publicPart(view));
    GEN_ALL = true;
    var end = genMoves(0, false);
    GEN_ALL = false;
    var out = [];
    for (var i = 0; i < end; i++) out.push(internalKey(MV[i]));
    return out.sort();
  }
  function snapshot() {
    var board = [], pool = {}, c;
    for (var i = 0; i < N; i++) { c = B[i]; board.push(c === 0 ? null : c === HID ? E.HIDDEN : (c > 7 ? E.TYPES[c - 8].toLowerCase() : E.TYPES[c - 1])); }
    for (c = 1; c <= 14; c++) pool[c > 7 ? E.TYPES[c - 8].toLowerCase() : E.TYPES[c - 1]] = BAG[c];
    return { board: board, pool: pool, stm: STM ? 'b' : 'r', chain: CHAIN, quiet: QUIET, result: ['none', 'loss', 'win', 'draw'][RESULT], alive: [ALIVE_COL[0], ALIVE_COL[1]] };
  }

  return {
    LEVELS: LEVELS.map(function (l) {
      var f = {}, p = {}, k;
      for (k in l.features) f[k] = l.features[k];
      for (k in l.params) p[k] = Array.isArray(l.params[k]) ? l.params[k].slice() : l.params[k]; // top 另抄一份：外面改不到等級表
      return { id: l.id, name: l.name, algo: l.algo, depth: l.depth, nodes: l.nodes, features: f, params: p };
    }),
    DEFAULT_PARAMS: JSON.parse(JSON.stringify(DEFAULT_PARAMS)),
    FEATURE_KEYS: FEATURE_KEYS.slice(),
    WIN: WIN,
    think: think,
    choose: choose,
    egtb: { add: egAdd, has: egHas, clear: egClear, wanted: egWanted },
    _internal: {
      star1: star1, star0: star0, evaluateView: evaluateView, mirrorStep: mirrorStep, mirrorMoves: mirrorMoves, ttKey: ttKeyView,
      passValue: passView, searchWindows: searchWindows, drawSquash: drawSquash, SQUASH_D: SQUASH_D,
      edgeBias: edgeBiasView, flipScore: flipScoreView, rootValues: rootValues,
      lastRoot: lastRoot, SQ_PLY: SQ_PLY, star1b: star1b, ttRoundTrip: ttRoundTrip, lockInfo: lockInfoView,
      guardInfo: guardInfoView, egProbe: egProbeView, egCode: egCodeView, egStats: egStats, pieceTable: pieceTable,
      debug: debugMode, flipStats: flipStats
    }
  };
});
