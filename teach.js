/*
 * 暗棋：App 內教學的資料（2026-12-11 第一版：骨架＋「翻子的機率」一章）
 *   畫面（app.js 的教學頁）和檢查（tools/teach-check.js）讀同一份。純資料，不碰 DOM。
 *   瀏覽器下掛到 window.BanqiTeach，node 用 require('./teach.js')。
 *   App 內文字已依 2026-12-12 ELI5／去 AI 味修訂，與 rev43 文字不再逐句相同。
 *
 * 寫法規矩：
 *   - 內容全部是我們自己的話（作者 2026-12-11 拍板），不引任何出處的原句；觀念來源列在每一章的 credits（只寫名稱）。
 *   - 文中的每一個數字都寫成 [[id=字]]：畫面只顯示「字」，tools/teach-check.js 照 calcs[id] 用引擎算一次、比對「字」，不一樣就失敗。
 *     沒有包在 [[ ]] 裡的阿拉伯數字或 % 也算失敗（teach-check 會掃）。
 *   - 粗體寫成 **…**（2026-12-12 作者：「教學的重點請粗體」）：p、note、ul 的項目、表格的格子都可以用，小標（h）、圖說、致謝不用。
 *     要粗的是讀者帶走的那一句（結論、經驗法則、口訣的意思、要做／不要做），每一小節 1～2 處、半句到一句，不整段粗；note 原則上不粗。
 *     ** 要成對、不能寫在 [[ ]] 裡面（可以包住整個 [[ ]]：**[[id=字]]**），teach-check 會查。畫面照 bold() 組 <strong>，plain()／texts() 會把成對的 ** 拿掉。
 *   - 章節標題在 i18n.js 的 teach.ch.<id>（中英都有）；內容目前只有中文。
 *   - 示意圖（diagrams）：你是紅方、輪到 turn（0＝你）。cells 寫翻開的子（大寫紅＝你的、小寫黑＝對方的）與 '.' 空格，沒寫的格子是暗子；
 *     gone＝已經被吃掉的子（暗子的種類＝整副減掉翻開的、減掉 gone）。rows＝畫第幾列到第幾列（上到下），focus＝文中說的「這顆子」，
 *     marks：q 虛線圈（旁邊的暗子）、f 實線圈（這顆子）、mv 小點（可以走去的空格）、last 四個角（剛翻開的）、
 *     cp 紅色虛線圈（炮位：spotsOf 那顆子的炮位，要畫就全部畫）、sc 點點圈（炮台：有炮正好跳過它吃子）。
 */
(function (root, factory) {
  var T = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = T;
  else root.BanqiTeach = T;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 目錄：照作者的教學稿（「暗棋教學：從口訣到觀念」rev 43，docs/teaching/teaching-doc-rev43.md）的二級標題，順序相同。ready 的才有內容（lessons[id]），其他標「準備中」
  var CHAPTERS = [
    { id: 'howto', ready: true },
    { id: 'goal', ready: true },
    { id: 'roles', ready: true },
    { id: 'opening', ready: true },
    { id: 'flip', ready: true },
    { id: 'cannon', ready: true },
    { id: 'kingpawn', ready: true },
    { id: 'midgame', ready: true },
    { id: 'trap', ready: true },
    { id: 'endgame', ready: true },
    { id: 'chain', ready: true },
    { id: 'rhymes', ready: true },
    { id: 'sources', ready: true }
  ];

  // play：從 32 顆全蓋的開局照這些步下到這張圖（'b4=G' 翻 b4、翻出 G；'c5-c6' 走子或吃子），teach-check 真的下一次、比對結果，
  //   確定實戰下得出來。下不出來的圖標 sketch: true，圖說要寫「示意」（例如只翻開一顆卻輪到你：實戰裡對方那一步也會翻開一顆）
  // 殘局的圖：盤上只有這幾顆翻開的子，其他格子都是空格（hidden＝留成暗子的格子）
  function onlyPieces(map, hidden) {
    var out = {};
    for (var r = 1; r <= 8; r++) for (var c = 0; c < 4; c++) {
      var n = 'abcd'.charAt(c) + r;
      if ((hidden || []).indexOf(n) < 0) out[n] = map[n] || '.';
    }
    return out;
  }

  var DIAGRAMS = {
    // 圖一：剛開局，只翻開一顆相（示意：算機率時先不管對方翻開的那一顆）
    d1: {
      rows: [6, 2], turn: 0, sketch: true,
      cells: { b4: 'M' }, gone: '',
      focus: 'b4',
      marks: { b4: 'f', a4: 'q', c4: 'q', b5: 'q', b3: 'q' },
      caption: '圖一（示意）：只翻開一顆相，虛線圈是它旁邊的暗子。'
    },
    // 圖二：帥在中間，四面都是暗子（示意，同圖一）
    d2: {
      rows: [7, 3], turn: 0, sketch: true,
      cells: { c5: 'K' }, gone: '',
      focus: 'c5',
      marks: { c5: 'f', b5: 'q', d5: 'q', c6: 'q', c4: 'q' },
      caption: '圖二（示意）：帥在中間，四面都是暗子（虛線圈）。'
    },
    // 圖三：你在仕旁邊翻出馬，換對方走；馬（b5）和它上面、右邊、右上斜對角三格空格（b6、c5、c6）圍成田字，仕一顆追不到它。
    //   你在 b6 翻出仕；對方四次在仕旁邊翻、想翻出將來趕走仕（翻出士的話換你走，仕先吃它），翻出的卒、包、象、車都被仕吃掉（仕 b6→c6→c5→c4→b4，一路空出四格）；
    //   對方改到右上角 d7 翻出卒；你在仕旁邊翻出馬。盤上其他翻開的子只有 d7 的卒，不貼著這一塊、也不是包（chaseOne 的守門會查）
    //   （2026-12-13 小學生視角：圖說只寫盤面、六十字以內；怎麼下出來的寫在這裡。仕右邊那一格 c4 也空著。同日複審：「實戰很少這麼巧」那一句放回正文「翻完是對方走」第一段）
    d3: {
      rows: [7, 3], turn: 1,
      cells: { b4: 'G', b5: 'n', b6: '.', c6: '.', c5: '.', c4: '.', d7: 'p' }, gone: 'pcmr',
      play: ['b6=G', 'c6=p', 'b6-c6', 'c5=c', 'c6-c5', 'c4=m', 'c5-c4', 'b4=r', 'c4-b4', 'd7=p', 'b5=n'],
      focus: 'b4',
      marks: { b4: 'f', b5: 'last', b6: 'mv', c5: 'mv' },
      caption: '圖三：你在仕（實線圈）旁邊翻出馬（四個角），換他走。馬、兩個小點和馬右斜上方那格圍成田字。別的翻開的子只有右上角的卒。'
    },
    // 圖四：中盤。你在 b2 翻出仕、對方在旁邊翻出士、仕吃士（仕從 b2 上到 b3）；對方翻出將、你在將旁邊翻出兵（將吃不了兵、也沒地方跑）、
    //   對方翻出另一個士、兵吃將；對方再翻一顆卒
    d4: {
      rows: [8, 1], turn: 0,
      cells: { b3: 'G', b2: '.', c8: 'P', c7: '.', d7: 'g', a1: 'p' }, gone: 'gk',
      play: ['b2=G', 'b3=g', 'b2-b3', 'c8=k', 'c7=P', 'd7=g', 'c7-c8', 'a1=p'],
      focus: 'b3',
      marks: { b3: 'f', a3: 'q', c3: 'q', b4: 'q', a1: 'last' },
      caption: '圖四：你的兵吃了將、仕吃了一個士，另一個士在右上方。虛線圈是仕旁邊的暗子。左下角四角框起來的，是對方剛翻的卒。卒吃不了仕，威脅不到它。'
    },

    // ---- 「怎麼讀這份教學」的圖（2026-12-13 小學生視角：講「兵可以吃帥」的地方先放兩張，所以 hk1 是圖一、hk2 是圖二、h1 是圖三）
    // 圖一：你翻出帥、對方在帥上面翻出卒，輪到你。帥貼著卒，吃不了它
    hk1: {
      rows: [4, 1], turn: 0,
      cells: { b2: 'K', b3: 'p' }, gone: '',
      play: ['b2=K', 'b3=p'],
      focus: 'b2',
      marks: { b2: 'f', b3: 'last' },
      caption: '圖一：你的帥（實線圈）上面，是對方剛翻開的卒（四個角框起來的那顆）。輪到你，帥貼著卒，卻吃不了它。'
    },
    // 圖二：接著你到最上面一列翻了一顆（c8，圖上沒畫出來），換對方走：卒走過去吃帥（b3-b2，teach-check 的 seq 會走一次）
    hk2: {
      rows: [4, 1], turn: 1,
      cells: { b2: 'K', b3: 'p', c8: 'N' }, gone: '',
      play: ['b2=K', 'b3=p', 'c8=N'],
      focus: 'b2',
      marks: { b2: 'f' },
      caption: '圖二：同一個局面，你去最上面一列翻了一顆（圖上沒畫出來），換對方走。卒走進帥那一格，就[[hk2.eat=吃掉]]帥。'
    },
    // 圖三：你翻出仕、對方在旁邊翻出卒、仕吃卒（仕從 c2 上到 c3）、對方在仕旁邊翻出馬。圖上每一種記號都有
    h1: {
      rows: [5, 1], turn: 0,
      cells: { c3: 'G', c2: '.', b3: 'n' }, gone: 'p',
      play: ['c2=G', 'c3=p', 'c2-c3', 'b3=n'],
      focus: 'c3',
      marks: { c3: 'f', c2: 'mv', b3: 'last', d3: 'q', c4: 'q' },
      caption: '圖三：四角框起來的那顆，是對方剛翻開的馬。實線圈是你的仕，剛吃掉對方的卒；小點是仕原來站的空格；虛線圈是仕旁邊還蓋著的子。'
    },

    // ---- 「這個遊戲在比什麼」的圖：你的炮上下左右都被卒貼住；右邊那顆卒後面是對方剛翻開的象，炮只能隔著那顆卒打象。
    //   對方四次翻出卒、一次翻出象，你中間四次翻在最上面一列（a8～d8，圖上沒畫出來）
    g1: {
      rows: [5, 1], turn: 0,
      cells: { b3: 'C', a3: 'p', c3: 'p', b4: 'p', b2: 'p', d3: 'm', a8: 'P', b8: 'M', c8: 'N', d8: 'R' }, gone: '',
      play: ['b3=C', 'a3=p', 'a8=P', 'c3=p', 'b8=M', 'b4=p', 'c8=N', 'b2=p', 'd8=R', 'd3=m'],
      focus: 'b3',
      marks: { b3: 'f', c3: 'sc', d3: 'last' },
      caption: '圖一：你的炮（實線圈）上下左右都被卒貼住。卒吃不了炮，炮也吃不了貼著的卒，往上、往下、往左都走不開。只有右邊那顆卒（點點圈）後面，第一顆是對方剛翻開的象（四角框），炮才能隔著卒打掉象。'
    },

    // ---- 「七種子的角色」的圖：你翻出炮、對方在同一直線隔一格翻出將；中間的暗子當炮台，輪到你，炮跳過去吃得到將
    r1: {
      rows: [4, 1], turn: 0,
      cells: { b2: 'C', b4: 'k' }, gone: '',
      play: ['b2=C', 'b4=k'],
      focus: 'b2',
      marks: { b2: 'f', b3: 'sc', b4: 'last' },
      caption: '圖一：你的炮和對方剛翻開的將（四個角框起來的那顆）在同一條線上，中間隔著一顆蓋著的子（點點圈，炮台）。輪到你，炮可以跳過去吃掉將。'
    },
    // 圖二（2026-12-13）：圖一的炮跳過炮台吃掉將，站進將原來那一格（b2 空出來）。換對方走
    r2: {
      rows: [4, 1], turn: 1,
      cells: { b2: '.', b4: 'C' }, gone: 'k',
      play: ['b2=C', 'b4=k', 'b2-b4'],
      focus: 'b4',
      marks: { b4: 'f' },
      caption: '圖二：圖一的炮跳過炮台，吃掉將，站進將原來那一格（實線圈）。炮原來那一格空了出來，炮台還蓋著。換對方走。'
    },
    // 圖三（2026-12-13）：炮台上下都是空格也能跳。你的仕清出 a2、a4（仕 b2 吃 a2 的卒、回 b2；吃 b3、b4、a4 的卒，再退回 b4），
    //   對方在 a5 翻出馬；對方另外三次翻在最上面一列（d8、a8、c8，圖上沒畫出來）；你在 a1 翻出炮。輪到你：炮隔著 a3 的暗子打得到 a5 的馬
    r3: {
      rows: [5, 1], turn: 0,
      cells: { a1: 'C', a2: '.', a4: '.', a5: 'n', b2: '.', b3: '.', b4: 'G', d8: 'm', a8: 'R', c8: 'P' }, gone: 'pppp',
      play: ['b2=G', 'a2=p', 'b2-a2', 'b3=p', 'a2-b2', 'd8=m', 'b2-b3', 'b4=p', 'b3-b4', 'a4=p', 'b4-a4', 'a5=n', 'a4-b4', 'a8=R', 'a1=C', 'c8=P'],
      focus: 'a1',
      marks: { a1: 'f', a3: 'sc' },
      caption: '圖三：你的炮（實線圈）在左下角，跟對方的馬在同一直行。中間只有一顆暗子當炮台（點點圈），炮台上下都是空格。輪到你，炮一樣跳得過去，吃掉馬。右邊的仕是清出這些空格的，跟這件事無關。'
    },

    // ---- 「開局：翻哪裡」的圖（2026-12-13：o4 移到「顧」的定義後面，文中先出現，所以 o4 是圖二、o2 是圖三、o3 是圖四）
    // 圖一：第一步在左下角斜進去一格翻出仕，換對方走；紅色虛線圈是仕的炮位
    o1: {
      rows: [4, 1], turn: 1,
      cells: { b2: 'G' }, gone: '',
      play: ['b2=G'],
      focus: 'b2', spotsOf: 'b2',
      marks: { b2: 'f', d2: 'cp', b4: 'cp' },
      caption: '圖一：第一步翻出仕。紅色虛線圈是它的炮位：對方的包翻在這 [[sp.b2=2]] 格，隔著中間那顆子就打得到仕。'
    },
    // 圖三：接著對方翻出將；紅色虛線圈改畫將的炮位
    o2: {
      rows: [7, 1], turn: 0,
      cells: { b2: 'G', c5: 'k' }, gone: '',
      play: ['b2=G', 'c5=k'],
      focus: 'b2', spotsOf: 'c5',
      marks: { b2: 'f', c5: 'last', a5: 'cp', c7: 'cp', c3: 'cp' },
      caption: '圖三：四角框起來的那顆，是對方剛翻出的將；紅色虛線圈是將的炮位。實線圈是你的仕，在左下角斜進去一格。'
    },
    // 圖四：同樣第一步翻出仕，對方翻出包（不在仕的炮位上）
    o3: {
      rows: [7, 1], turn: 0,
      cells: { b2: 'G', c6: 'c' }, gone: '',
      play: ['b2=G', 'c6=c'],
      focus: 'b2',
      marks: { b2: 'f', c6: 'last' },
      caption: '圖四：四角框起來的那顆，是對方剛翻出的包。它跟你的仕（實線圈）不在同一條線上，暫時打不到仕。'
    },
    // 圖二：顧炮位。你第一步翻出仕，對方翻在最上面一列（d8，圖上沒畫出來），你在仕上方炮位（b4）的左邊翻出相，換對方走
    o4: {
      rows: [5, 1], turn: 1,
      cells: { b2: 'G', d8: 'n', a4: 'M' }, gone: '',
      play: ['b2=G', 'd8=n', 'a4=M'],
      focus: 'b2', spotsOf: 'b2',
      marks: { b2: 'f', b4: 'cp', d2: 'cp', a4: 'last' },
      caption: '圖二：你在仕（實線圈）上面那個炮位（紅色虛線圈）的左邊，翻出了相（四角框）。換對方走：他在這個炮位翻出包，換你走，相先吃掉它。右邊那個炮位，旁邊還沒有你的子顧著。'
    },

    // ---- 「炮」的圖：你第一步翻出炮，對方在遠一點的地方翻出卒，輪到你。紅色虛線圈是炮的炮口（＝炮自己的炮位）
    c1: {
      rows: [5, 1], turn: 0,
      cells: { b2: 'C', a5: 'p' }, gone: '',
      play: ['b2=C', 'a5=p'],
      focus: 'b2', spotsOf: 'b2',
      marks: { b2: 'f', a5: 'last', b4: 'cp', d2: 'cp' },
      caption: '圖一：你翻出炮（實線圈），對方在左上方翻出卒（四角框起來的那顆），輪到你。紅色虛線圈這兩格是炮的炮口。'
    },
    // 圖二：用炮守住一條線。你的仕吃掉包、車，空出 b3；對方翻出馬；你在 b1 翻出炮；馬走進 b4，成了炮台（b2 的暗子）後面第一顆子。輪到你
    c2: {
      rows: [5, 1], turn: 0,
      cells: { b1: 'C', b3: '.', b4: 'n', a4: '.', c3: 'G' }, gone: 'cr',
      play: ['b4=G', 'b3=c', 'b4-b3', 'c3=r', 'b3-c3', 'a4=n', 'b1=C', 'a4-b4'],
      focus: 'b1',
      marks: { b1: 'f', b2: 'sc' },
      caption: '圖二：你的炮（實線圈）在最下面，上面隔著一顆暗子當炮台（點點圈）。炮台再上面是空格。對方的馬剛從左邊走進來，成了炮台後面第一顆子，炮跳過去就打得到它。右邊的仕跟這件事無關。'
    },
    // 圖三：站到包旁邊。你翻出俥，對方在俥下面隔一格翻出包，你翻在最上面一列（d8，圖上沒畫出來），對方在俥和包中間翻出卒。輪到你
    c3: {
      rows: [4, 1], turn: 0,
      cells: { b3: 'R', b1: 'c', b2: 'p', d8: 'P' }, gone: '',
      play: ['b3=R', 'b1=c', 'd8=P', 'b2=p'],
      focus: 'b3',
      marks: { b3: 'f', b2: 'last' },
      caption: '圖三：對方的包（最下面）隔著他剛翻開的卒（四角框），瞄準你的俥（實線圈）。輪到你：俥吃掉卒，就站到包旁邊。貼著的包打不到俥，俥下一步還吃得掉包。'
    },

    // ---- 「帥與兵」的圖（文中先出現 k2～k5，所以 k2 是圖一、k1 是圖六；2026-12-13 加 k2b（圖二）、k1b（圖七）、k1c（圖八））
    // 圖一：死巷。你翻出帥、對方在帥上面翻出象、帥吃象（帥從 b2 上到 b3，b2 空出來）、對方在帥左邊翻出卒。輪到你
    k2: {
      rows: [4, 1], turn: 0,
      cells: { b2: '.', b3: 'K', a3: 'p' }, gone: 'm',
      play: ['b2=K', 'b3=m', 'b2-b3', 'a3=p'],
      focus: 'b3',
      marks: { b3: 'f', a3: 'last', b2: 'mv' },
      caption: '圖一：對方在帥（實線圈）旁邊翻出卒（四角框），換你走。帥只能退到下面那格空格（小點），那一格再過去都是暗子，是死巷。卒跟上來、站到帥原來那一格，帥就走不掉了。'
    },
    // 圖二（2026-12-13）：接著圖一，帥退進死巷（b3-b2）、卒跟上來站到帥原來那一格（a3-b3）。輪到你，帥沒有空格可以走
    k2b: {
      rows: [4, 1], turn: 0,
      cells: { b2: 'K', b3: 'p', a3: '.' }, gone: 'm',
      play: ['b2=K', 'b3=m', 'b2-b3', 'a3=p', 'b3-b2', 'a3-b3'],
      focus: 'b2',
      marks: { b2: 'f' },
      caption: '圖二：接著圖一，帥退進死巷（實線圈），卒跟上來，站到帥原來那一格。又輪到你：帥四周不是暗子就是卒，能走的空格是 [[k2b.ex=0]] 格。'
    },
    // 圖三：田字。帥從 b6 吃象（c6）、吃車（c5）、吃馬（b5），身後空出 b6、c6、c5 三格；對方在帥左邊翻出卒。輪到你
    k3: {
      rows: [7, 3], turn: 0,
      cells: { b5: 'K', b6: '.', c6: '.', c5: '.', a5: 'p' }, gone: 'mrn',
      play: ['b6=K', 'c6=m', 'b6-c6', 'c5=r', 'c6-c5', 'b5=n', 'c5-b5', 'a5=p'],
      focus: 'b5',
      marks: { b5: 'f', a5: 'last', b6: 'mv', c5: 'mv' },
      caption: '圖三：帥（實線圈）和它上面、右邊、右上斜對角三格空格，排成一個田字。對方在帥旁邊翻出卒（四角框），換你走：帥往小點走，卒追過來，帥就繞著田字跑。你還有暗子可以翻、或別的子可以走的時候，只靠這顆卒[[k3.run=追不到]]帥。'
    },
    // 圖四：斜對角顧兩格。你翻出帥、對方翻在最上面一列（d8，圖上沒畫出來）、你在帥的右上斜對角翻出仕。換對方走
    k4: {
      rows: [4, 1], turn: 1,
      cells: { b2: 'K', d8: 'n', c3: 'G' }, gone: '',
      play: ['b2=K', 'd8=n', 'c3=G'],
      focus: 'b2',
      marks: { b2: 'f', a2: 'q', c2: 'q', b3: 'q', b1: 'q' },
      caption: '圖四：帥（實線圈）的右上斜對角，站著你的仕。虛線圈是帥旁邊的暗子，其中上面和右邊那兩格也貼著仕：他在那裡翻出卒，換你走，仕先吃掉它。左邊和下面那兩格，仕顧不到。'
    },
    // 圖五：死巷加上旁邊站著仕。同圖一，中間對方翻在 d8（圖上沒畫出來）、你在帥右邊翻出仕，對方才在帥左邊翻出卒。輪到你
    k5: {
      rows: [4, 1], turn: 0,
      cells: { b2: '.', b3: 'K', c3: 'G', a3: 'p', d8: 'n' }, gone: 'm',
      play: ['b2=K', 'b3=m', 'b2-b3', 'd8=n', 'c3=G', 'a3=p'],
      focus: 'b3',
      marks: { b3: 'f', a3: 'last', b2: 'mv' },
      caption: '圖五：跟圖一一樣是死巷，只是帥右邊多站了你的仕。對方剛翻開的卒，是四個角框起來的那顆。帥退到小點那一格，卒跟上來、站到帥原來那一格，就貼著仕。換你走，仕先吃掉它。'
    },
    // 圖六：殘局，盤上只剩你的帥和對方一顆卒，中間隔一格（示意：要吃掉其他 30 顆子才下得到）。小點＝中間那一格（距離怎麼數）
    k1: {
      rows: [8, 1], turn: 0, sketch: true,
      cells: onlyPieces({ b3: 'K', b5: 'p' }), gone: 'GGMMRRNNCCPPPPPkggmmrrnnccpppp',
      focus: 'b3',
      marks: { b3: 'f', b4: 'mv' },
      caption: '圖六（示意）：盤上只剩你的帥和對方一顆卒，同一直行、中間隔一格，其他格子都空了。輪到你。卒走到帥那一格，要先走到小點那一格，一共 [[k1.d=2]] 步，所以距離是 [[k1.d=2]]。'
    },
    // 圖七、圖八（2026-12-13，示意）：圖六輪到你、兩邊都走最好（殘局庫：圖六輸 10 手、圖七輸 6 手、圖八輸 2 手）。
    //   帥 b3-b2、卒 b5-b4、帥 b2-b1、卒 b4-b3 → 圖七；帥 b1-c1、卒 b3-b2、帥 c1-d1、卒 b2-c2 → 圖八
    k1b: {
      rows: [5, 1], turn: 0, sketch: true,
      cells: onlyPieces({ b1: 'K', b3: 'p' }), gone: 'GGMMRRNNCCPPPPPkggmmrrnnccpppp',
      focus: 'b1',
      marks: { b1: 'f', b2: 'mv' },
      caption: '圖七（示意）：帥被逼到最下面一列，卒跟到它上面隔一格（小點是中間那一格）。又輪到你，距離還是 [[k1b.d=2]]，你還是[[k1b.v=輸]]。'
    },
    k1c: {
      rows: [5, 1], turn: 0, sketch: true,
      cells: onlyPieces({ d1: 'K', c2: 'p' }), gone: 'GGMMRRNNCCPPPPPkggmmrrnnccpppp',
      focus: 'd1',
      marks: { d1: 'f', c1: 'mv', d2: 'mv' },
      caption: '圖八（示意）：帥被趕到右下角，卒站在它的左上斜對角，距離 [[k1c.d=2]]。輪到你，帥只能走小點那兩格，兩格[[k1c.all=全都]]貼著卒，走過去就被吃。'
    },

    // ---- 「中盤」的圖：你翻出兵、對方在兵上面翻出卒、兵吃卒（一樣大，你先走）、對方在右上方翻出包、兵退回原來那格。換對方走
    m1: {
      rows: [7, 1], turn: 1,
      cells: { b2: 'P', b3: '.', d7: 'c' }, gone: 'p',
      play: ['b2=P', 'b3=p', 'b2-b3', 'd7=c', 'b3-b2'],
      focus: 'b2',
      marks: { b2: 'f', b3: 'mv', a2: 'q', c2: 'q', b1: 'q' },
      caption: '圖一：你的兵（實線圈）吃掉了對方的卒，又退回原來那格。小點是它上面空出來的格子，虛線圈是它旁邊的暗子。右上方是對方翻開的包，跟兵不在同一直行、也不在同一橫列，打不到兵。換對方走。'
    },
    // 圖二：捉雙。你翻出俥；對方翻出馬、馬吃掉你在它下面翻出的兵（a4 空出來）；對方翻出包；你兩次翻在最上面一列（c8、d8，圖上沒畫出來）；
    //   對方在俥上面翻出卒，俥吃卒，同時貼著馬和包。換對方走
    m2: {
      rows: [5, 1], turn: 1,
      cells: { b2: '.', b3: 'R', a3: 'n', a4: '.', c3: 'c', c8: 'M', d8: 'G' }, gone: 'Pp',
      play: ['b2=R', 'a4=n', 'a3=P', 'a4-a3', 'c8=M', 'c3=c', 'd8=G', 'b3=p', 'b2-b3'],
      focus: 'b3',
      marks: { b3: 'f', a4: 'mv' },
      caption: '圖二：你的俥（實線圈）吃掉卒，同時貼著對方的馬和包，兩顆都吃得掉，這就是捉雙。換他走：馬還能往上跑到小點那一格；包四周沒有空格，跑不掉。他把馬救走，你就吃包。這一盤他沒有一步能同時解兩邊。'
    },
    // 圖三：生根。你翻出仕、對方在仕的右上斜對角翻出士、你在仕上面翻出相（貼著士）。換對方走
    m3: {
      rows: [4, 1], turn: 1,
      cells: { b2: 'G', c3: 'g', b3: 'M' }, gone: '',
      play: ['b2=G', 'c3=g', 'b3=M'],
      focus: 'b3',
      marks: { b3: 'f' },
      caption: '圖三：你的相（實線圈）旁邊站著你的仕，這就是生根。換他走：他的士吃掉相，你的仕就吃回士。拿士換相，他划不來。'
    },

    // ---- 「圍捕與卡住」的圖（都是示意：盤上只剩這幾顆）
    // 圖一：你的俥、對方的馬，中間一顆一直沒人翻的暗子
    t1: {
      rows: [8, 1], turn: 0, sketch: true,
      cells: onlyPieces({ b2: 'R', c6: 'n' }, ['b4']), gone: 'KGGMMRNNCCPPPPPkggmmrrnccpppp',
      focus: 'b2',
      marks: { b2: 'f' },
      caption: '圖一（示意）：盤上只剩你的俥、對方的馬，和中間一顆一直沒有人翻的暗子。輪到你，兩顆子距離 [[t1.d=5]]。沒有這顆暗子的話，俥[[t1.v0=贏]]；把它當成一格牆，就變成[[t1.vw=平手]]，單雙對了也追不到。'
    },
    // 圖二（2026-12-13，兩顆圍一顆）：只剩你的俥和對方的馬，距離 2、輪到你：單雙不對，只靠俥是平手（殘局庫 DRAW）
    t5: {
      rows: [8, 3], turn: 0, sketch: true,
      cells: onlyPieces({ b6: 'R', a5: 'n' }), gone: 'KGGMMRNNCCPPPPPkggmmrrnccppppp',
      focus: 'b6',
      marks: { b6: 'f' },
      caption: '圖二（示意）：盤上只剩你的俥（實線圈）和對方的馬，距離 [[t5.d=2]]。輪到你，單雙不對，只靠俥是[[t5.v=平手]]。'
    },
    // 圖三（2026-12-13；同日複審改）：圖二一樣輪到你，只多一顆你的相（b4）。殘局庫：輪到你 WIN3，最好的一步之一是相 b4-a4 貼住馬
    //   （俥 b6-a6 也是 WIN3）；相走過去以後換馬走：馬的出口剩 a6、b5，都貼著俥（t6.ex／t6.all 照相走過去的盤面算）
    t6: {
      rows: [8, 3], turn: 0, sketch: true,
      cells: onlyPieces({ b6: 'R', b4: 'M', a5: 'n' }), gone: 'KGGMRNNCCPPPPPkggmmrrnccppppp',
      focus: 'b4',
      marks: { b4: 'f', a4: 'mv' },
      caption: '圖三（示意）：一樣輪到你，只多一顆你的相（實線圈）。相往左走一格（小點）貼住馬，馬能走的 [[t6.ex=2]] 格[[t6.all=全都]]貼著俥，走過去就被吃。你[[t6.v=贏]]。'
    },
    // 圖四：關廁所。對方的將在角落，你的帥站在斜對角
    t2: {
      rows: [4, 1], turn: 1, sketch: true,
      cells: onlyPieces({ b2: 'K', a1: 'k' }), gone: 'GGMMRRNNCCPPPPPggmmrrnnccppppp',
      focus: 'b2',
      marks: { b2: 'f', a2: 'mv', b1: 'mv' },
      caption: '圖四（示意）：對方的將在角落，你的帥站在它的斜對角。換對方走。小點是將能走的格子。'
    },
    // 圖五：將在邊上（不是角落），帥一樣站斜對角
    t3: {
      rows: [8, 3], turn: 1, sketch: true,
      cells: onlyPieces({ b6: 'K', a5: 'k' }), gone: 'GGMMRRNNCCPPPPPggmmrrnnccppppp',
      focus: 'b6',
      marks: { b6: 'f', a6: 'mv', b5: 'mv', a4: 'mv' },
      caption: '圖五（示意）：將在左邊的邊上，帥一樣站在斜對角。小點是將能走的格子。'
    },
    // 圖六：你只剩一門炮在角落，對方兩顆卒。換對方走
    t4: {
      rows: [4, 1], turn: 1, sketch: true,
      cells: onlyPieces({ a1: 'C', a2: 'p', c1: 'p' }), gone: 'KGGMMRRNNCPPPPPkggmmrrnnccppp',
      focus: 'a1',
      marks: { a1: 'f', b1: 'mv' },
      caption: '圖六（示意）：你只剩一門炮，在左下角；對方兩顆卒，一顆貼在炮上面，一顆在右邊隔一格。換對方走。小點是炮旁邊唯一的空格。'
    },

    // ---- 「殘局」的圖（示意：盤上只剩這幾顆）
    // 圖三（2026-12-13）：圖二的兵往下走一格（d8-d7）以後，換他走。距離還是 2；殘局庫：他輸（＝e1.v1）
    e3: {
      rows: [8, 1], turn: 1, sketch: true,
      cells: onlyPieces({ b2: 'R', b4: 'r', d7: 'P' }), gone: 'KGGMMRNNCCPPPPkggmmrnnccppppp',
      focus: 'd7',
      marks: { d7: 'f' },
      caption: '圖三（示意）：圖二的兵（實線圈）往下走了一格，換他走。俥和車的距離還是 [[e3.d=2]]，這下他怎麼走都不對，你[[e3.v=贏]]。'
    },
    // 圖二（文中先出現 e2，所以 e2 是圖一）：你的俥和對方的車隔一格，你另外有一顆兵在右上角。輪到你
    e1: {
      rows: [8, 1], turn: 0, sketch: true,
      cells: onlyPieces({ b2: 'R', b4: 'r', d8: 'P' }), gone: 'KGGMMRNNCCPPPPkggmmrnnccppppp',
      focus: 'd8',
      marks: { d8: 'f', d7: 'mv' },
      caption: '圖二（示意）：盤上只剩你的俥（左下）、對方的車（在俥上面隔一格），和你在右上角的兵（實線圈）。輪到你，小點是下面說的那一步。'
    },
    // 圖一：你有俥和傌，對方只剩一個仕
    e2: {
      rows: [8, 1], turn: 0, sketch: true,
      cells: onlyPieces({ c3: 'R', b6: 'N', b4: 'g' }), gone: 'KGGMMRNCCPPPPPkgmmrrnnccppppp',
      focus: 'c3',
      marks: { c3: 'f' },
      caption: '圖一（示意）：盤上只剩你的俥（實線圈）、傌，和對方的一個士。'
    },

    // ---- 「連吃玩法」的圖（文中先出現 ch2，所以 ch2 是圖一、ch1 是圖二）
    // 圖一（連吃玩法）：你翻出炮、對方翻在最上面一列（d8，圖上沒畫出來）。輪到你；紅色虛線圈是炮隔一個子攻擊得到的暗子
    ch2: {
      rows: [4, 1], turn: 0, mode: 'chain',
      cells: { b2: 'C', d8: 'n' }, gone: '',
      play: ['b2=C', 'd8=n'],
      focus: 'b2', spotsOf: 'b2',
      marks: { b2: 'f', b4: 'cp', d2: 'cp', a2: 'q', c2: 'q', b3: 'q', b1: 'q' },
      caption: '圖一（連吃玩法）：實線圈是你的炮。紅色虛線圈那兩格（就是「炮」那一章的炮口），炮隔著中間那顆子就能攻擊；虛線圈是貼著炮的暗子，炮不能攻擊。'
    },
    // 圖二（示意，連吃玩法）：你的傌旁邊站著你的俥，傌的左邊是對方的車，換對方走
    ch1: {
      rows: [6, 1], turn: 1, sketch: true, mode: 'chain',
      cells: { b3: 'N', b4: 'R', a3: 'r' }, gone: '',
      focus: 'b3',
      marks: { b3: 'f' },
      caption: '圖二（示意，連吃玩法）：你的傌（實線圈）上面站著你的俥，傌的左邊是對方的車，其他都還蓋著。換對方走。'
    }
  };

  // 文中每一個數字怎麼算（tools/teach-check.js 照這裡用引擎算）。fmt：num 整數、frac「分子/分母」、pct 四捨五入到整數的百分比、pctn 同 pct 但不帶 %（「每一百次有幾次」用）
  //   hidden：圖上的暗子有幾顆（side 'r'／'b' 只數一方；piece 只數一種）
  //   flip：在 focus 旁邊任何一格暗子翻開（put＝把 focus 換成這種子再算），翻出 kind＝threat 下一步貼著就吃得到它的對方子／prey 它吃得掉、又吃不掉它的對方子／
  //         neither 兩邊都吃不了對方的對方子（own 自己的子；四類加起來＝暗子總數，teach-check 會核對）；every＝另外幾種子也要算出同一個字；
  //         分母＝暗子總數。每一格旁邊的暗子都要算出一樣的數字（文中寫「任何一格」）
  //   hiddenNeighbors：at 旁邊有幾格暗子
  //   ring：at 旁邊的暗子裡，至少有一顆是 piece 的機會
  //   ringThreat：把 focus（put＝換成這種子）旁邊的暗子全翻開，至少一顆是 flip 的 threat 的機會
  //   stepKillers：整副 side 的子裡，有幾顆走過去吃得掉 target（without＝不算這一種）
  //   escapes：輪到的人，from 那顆子有幾步可以走到空格
  var CALCS = {
    hid1: { t: 'hidden', pos: 'd1', fmt: 'num' },
    opp1: { t: 'hidden', pos: 'd1', side: 'b', fmt: 'num' },
    pawn1: { t: 'hidden', pos: 'd1', piece: 'p', fmt: 'num' },
    'g.t': { t: 'flip', pos: 'd1', put: 'G', kind: 'threat', fmt: 'frac' },
    'g.tp': { t: 'flip', pos: 'd1', put: 'G', kind: 'threat', fmt: 'pct' },
    'g.tn': { t: 'flip', pos: 'd1', put: 'G', kind: 'threat', fmt: 'num' },
    'g.p': { t: 'flip', pos: 'd1', put: 'G', kind: 'prey', fmt: 'frac' },
    'g.pp': { t: 'flip', pos: 'd1', put: 'G', kind: 'prey', fmt: 'pct' },
    'm.t': { t: 'flip', pos: 'd1', put: 'M', kind: 'threat', fmt: 'frac' },
    'm.tp': { t: 'flip', pos: 'd1', put: 'M', kind: 'threat', fmt: 'pct' },
    'm.tn': { t: 'flip', pos: 'd1', put: 'M', kind: 'threat', fmt: 'num' },
    'm.p': { t: 'flip', pos: 'd1', put: 'M', kind: 'prey', fmt: 'frac' },
    'm.pp': { t: 'flip', pos: 'd1', put: 'M', kind: 'prey', fmt: 'pct' },
    'm.pn': { t: 'flip', pos: 'd1', put: 'M', kind: 'prey', fmt: 'num' },
    'k.t': { t: 'flip', pos: 'd1', put: 'K', kind: 'threat', fmt: 'frac' },
    'k.tp': { t: 'flip', pos: 'd1', put: 'K', kind: 'threat', fmt: 'pct' },
    'k.tn': { t: 'flip', pos: 'd1', put: 'K', kind: 'threat', fmt: 'num' },
    'k.p': { t: 'flip', pos: 'd1', put: 'K', kind: 'prey', fmt: 'frac' },
    'k.pp': { t: 'flip', pos: 'd1', put: 'K', kind: 'prey', fmt: 'pct' },
    'r.t': { t: 'flip', pos: 'd1', put: 'R', kind: 'threat', fmt: 'frac' },
    'r.tp': { t: 'flip', pos: 'd1', put: 'R', kind: 'threat', fmt: 'pct' },
    'r.p': { t: 'flip', pos: 'd1', put: 'R', kind: 'prey', fmt: 'frac' },
    'r.pp': { t: 'flip', pos: 'd1', put: 'R', kind: 'prey', fmt: 'pct' },
    'n.t': { t: 'flip', pos: 'd1', put: 'N', kind: 'threat', fmt: 'frac' },
    'n.tp': { t: 'flip', pos: 'd1', put: 'N', kind: 'threat', fmt: 'pct' },
    'n.p': { t: 'flip', pos: 'd1', put: 'N', kind: 'prey', fmt: 'frac' },
    'n.pp': { t: 'flip', pos: 'd1', put: 'N', kind: 'prey', fmt: 'pct' },
    'c.t': { t: 'flip', pos: 'd1', put: 'C', kind: 'threat', fmt: 'frac' },
    'c.tp': { t: 'flip', pos: 'd1', put: 'C', kind: 'threat', fmt: 'pct' },
    'c.pn': { t: 'flip', pos: 'd1', put: 'C', kind: 'prey', fmt: 'num' },
    'c.n': { t: 'flip', pos: 'd1', put: 'C', kind: 'neither', fmt: 'frac' },
    'p.t': { t: 'flip', pos: 'd1', put: 'P', kind: 'threat', fmt: 'frac' },
    'p.tp': { t: 'flip', pos: 'd1', put: 'P', kind: 'threat', fmt: 'pct' },
    'p.p': { t: 'flip', pos: 'd1', put: 'P', kind: 'prey', fmt: 'frac' },
    'p.pp': { t: 'flip', pos: 'd1', put: 'P', kind: 'prey', fmt: 'pct' },
    'p.n': { t: 'flip', pos: 'd1', put: 'P', kind: 'neither', fmt: 'frac' },
    // 「其他幾列都是 0」：仕、相、帥、俥、傌五列的 neither 都要是 0（every 列出的每一種都要算出同一個字）
    'g.nn': { t: 'flip', pos: 'd1', put: 'G', every: 'MKRN', kind: 'neither', fmt: 'num' },
    ringN1: { t: 'hiddenNeighbors', pos: 'd1', at: 'b4', fmt: 'num' },
    mring: { t: 'ringThreat', pos: 'd1', put: 'M', fmt: 'pct' },
    ringN: { t: 'hiddenNeighbors', pos: 'd2', at: 'c5', fmt: 'num' },
    ring: { t: 'ring', pos: 'd2', at: 'c5', piece: 'p', fmt: 'pct' },
    kill: { t: 'stepKillers', side: 'r', target: 'g', fmt: 'num' },
    kill2: { t: 'stepKillers', side: 'r', target: 'g', without: 'K', fmt: 'num' },
    esc3: { t: 'escapes', pos: 'd3', from: 'b5', fmt: 'num' },
    //   chaseOne：只靠 chaser 一顆追 runner（兩邊也可以不動這兩顆），追不到 →「追不到」
    'd3.run': { t: 'chaseOne', pos: 'd3', runner: 'b5', chaser: 'b4' },
    hid4: { t: 'hidden', pos: 'd4', fmt: 'num' },
    hidc4: { t: 'hidden', pos: 'd4', piece: 'c', fmt: 'num' },
    'd4.tn': { t: 'flip', pos: 'd4', kind: 'threat', fmt: 'num' },
    'd4.p': { t: 'flip', pos: 'd4', kind: 'prey', fmt: 'frac' },
    'd4.pp': { t: 'flip', pos: 'd4', kind: 'prey', fmt: 'pct' },

    // ---- 規則本身（引擎的常數）與 App 的預設值（app.js 的 DEFAULTS）
    //   rule：cols／rows／squares／pieces／perSide／repeat 數字；drawChoices 平手步數的選項；rank 子的大小順序；appDrawPlies／appNoChase App 的預設
    //   count：每一方有幾顆（types＝哪幾種）
    cols: { t: 'rule', key: 'cols', fmt: 'num' },
    rows: { t: 'rule', key: 'rows', fmt: 'num' },
    squares: { t: 'rule', key: 'squares', fmt: 'num' },
    pieces: { t: 'rule', key: 'pieces', fmt: 'num' },
    perSide: { t: 'rule', key: 'perSide', fmt: 'num' },
    rank: { t: 'rule', key: 'rank' },
    drawDef: { t: 'rule', key: 'appDrawPlies', fmt: 'num' },
    drawChoices: { t: 'rule', key: 'drawChoices' },
    rep: { t: 'rule', key: 'repeat', fmt: 'num' },
    chaseDef: { t: 'rule', key: 'appNoChase' },
    pawns: { t: 'count', types: 'P', fmt: 'num' },
    cannons: { t: 'count', types: 'C', fmt: 'num' },

    // ---- 誰吃得掉誰（開局整副子）
    //   prey：put 貼著吃得掉對方哪幾種（names）
    //   attackers：對方貼著吃得掉 put 的有哪幾種（names）、幾顆（num）；jump＝再加上對方的包；namesNot＝對方吃不了 put 的那幾種
    pK: { t: 'prey', put: 'K', fmt: 'names' },
    pG: { t: 'prey', put: 'G', fmt: 'names' },
    pM: { t: 'prey', put: 'M', fmt: 'names' },
    pR: { t: 'prey', put: 'R', fmt: 'names' },
    pN: { t: 'prey', put: 'N', fmt: 'names' },
    pC: { t: 'prey', put: 'C', fmt: 'names' },
    pP: { t: 'prey', put: 'P', fmt: 'names' },
    'aK.n': { t: 'attackers', put: 'K', fmt: 'names' },
    aK: { t: 'attackers', put: 'K', fmt: 'num' },
    'aK.j': { t: 'attackers', put: 'K', jump: true, fmt: 'num' },
    'aG.n': { t: 'attackers', put: 'G', fmt: 'names' },
    aG: { t: 'attackers', put: 'G', fmt: 'num' },
    'aG.j': { t: 'attackers', put: 'G', jump: true, fmt: 'num' },
    'aM.n': { t: 'attackers', put: 'M', fmt: 'names' },
    aM: { t: 'attackers', put: 'M', fmt: 'num' },
    'aM.j': { t: 'attackers', put: 'M', jump: true, fmt: 'num' },
    'aR.n': { t: 'attackers', put: 'R', fmt: 'names' },
    aR: { t: 'attackers', put: 'R', fmt: 'num' },
    'aR.j': { t: 'attackers', put: 'R', jump: true, fmt: 'num' },
    'aN.n': { t: 'attackers', put: 'N', fmt: 'names' },
    aN: { t: 'attackers', put: 'N', fmt: 'num' },
    'aN.j': { t: 'attackers', put: 'N', jump: true, fmt: 'num' },
    'aC.n': { t: 'attackers', put: 'C', fmt: 'names' },
    aC: { t: 'attackers', put: 'C', fmt: 'num' },
    'aC.j': { t: 'attackers', put: 'C', jump: true, fmt: 'num' },
    'aP.n': { t: 'attackers', put: 'P', fmt: 'names' },
    aP: { t: 'attackers', put: 'P', fmt: 'num' },
    'aP.j': { t: 'attackers', put: 'P', jump: true, fmt: 'num' },
    kk: { t: 'attackers', put: 'k', fmt: 'names' },
    cAtt: { t: 'attackers', put: 'c', fmt: 'names' },
    cNot: { t: 'attackers', put: 'c', fmt: 'namesNot' },

    // ---- 炮位（真的放一顆對方的包，用引擎看打不打得到）
    //   spots：at 有幾個炮位（沒有 pos＝開局只翻開這一顆）；spotStats：開局只翻開一顆時全盤的統計；nbAt：那一格旁邊有幾格
    //   flipAt：在對方翻開的子 target 附近翻（near 旁邊／spots 它的炮位），翻出 good 你下一步吃得到它的你的子／bad 會被對方先吃的你的子／
    //           mine 其他你的子／theirs 對方的子（四類加起來＝暗子總數）
    'sp.b2': { t: 'spots', at: 'b2', fmt: 'num' },
    'sp.a1': { t: 'spots', at: 'a1', fmt: 'num' },
    spMin: { t: 'spotStats', what: 'min', fmt: 'num' },
    spMax: { t: 'spotStats', what: 'max', fmt: 'num' },
    spN: { t: 'spotStats', what: 'nMin', fmt: 'num' },
    spN4: { t: 'spotStats', what: 'nMinNb', nb: 4, fmt: 'num' },
    'nb.b2': { t: 'nbAt', at: 'b2', fmt: 'num' },
    'nb.a1': { t: 'nbAt', at: 'a1', fmt: 'num' },
    'o1.h': { t: 'hidden', pos: 'o1', fmt: 'num' },
    'o1.c': { t: 'hidden', pos: 'o1', piece: 'c', fmt: 'frac' },
    'o1.cp': { t: 'hidden', pos: 'o1', piece: 'c', fmt: 'pct' },
    'sp.c5': { t: 'spots', pos: 'o2', at: 'c5', fmt: 'num' },
    'o2.sg': { t: 'flipAt', pos: 'o2', target: 'c5', where: 'spots', kind: 'good', fmt: 'frac' },
    'o2.sb': { t: 'flipAt', pos: 'o2', target: 'c5', where: 'spots', kind: 'bad', fmt: 'num' },
    'o2.ng': { t: 'flipAt', pos: 'o2', target: 'c5', where: 'near', kind: 'good', fmt: 'frac' },
    'o2.nb': { t: 'flipAt', pos: 'o2', target: 'c5', where: 'near', kind: 'bad', fmt: 'frac' },
    'o2.self': { t: 'flip', pos: 'o2', where: 'spots', kind: 'threat', fmt: 'frac' },
    'o2.nm': { t: 'flipAt', pos: 'o2', target: 'c5', where: 'near', kind: 'mine', fmt: 'num' },
    // 顧炮位（guard）：o2 裡仕（b2）的炮位隔壁。gx 上方炮位 b4 的隔壁貼著將的格數、gn 不貼著任何翻開的子的格數、go 貼著仕的格數；
    //   g／gp 在 gn 那幾格翻，翻出的子之後吃得掉炮位上翻出的包
    'o2.gx': { t: 'guard', pos: 'o2', at: 'b2', spot: 'b4', kind: 'nEnemy', fmt: 'num' },
    'o2.gn': { t: 'guard', pos: 'o2', at: 'b2', kind: 'nSafe', fmt: 'num' },
    'o2.go': { t: 'guard', pos: 'o2', at: 'b2', kind: 'nOwn', fmt: 'num' },
    'o2.g': { t: 'guard', pos: 'o2', at: 'b2', kind: 'good', fmt: 'frac' },
    'o2.gp': { t: 'guard', pos: 'o2', at: 'b2', kind: 'good', fmt: 'pct' },
    // 開局只翻開你一顆子、換對方翻（lone）：nl／nw 翻在旁邊，你的子被吃（跑不掉）／翻出的子被你吃；sl／sw 翻在炮位
    'lone.fav': { t: 'lone', fmt: 'names', cmp: 'fav' },
    'lone.unfav': { t: 'lone', fmt: 'names', cmp: 'unfav' },
    'lone.K.nl': { t: 'lone', put: 'K', where: 'near', kind: 'lost', fmt: 'frac' },
    'lone.K.nw': { t: 'lone', put: 'K', where: 'near', kind: 'won', fmt: 'frac' },
    'lone.G.nl': { t: 'lone', put: 'G', where: 'near', kind: 'lost', fmt: 'frac' },
    'lone.G.nw': { t: 'lone', put: 'G', where: 'near', kind: 'won', fmt: 'frac' },
    'lone.M.nl': { t: 'lone', put: 'M', where: 'near', kind: 'lost', fmt: 'frac' },
    'lone.M.nw': { t: 'lone', put: 'M', where: 'near', kind: 'won', fmt: 'frac' },
    'lone.R.nl': { t: 'lone', put: 'R', where: 'near', kind: 'lost', fmt: 'frac' },
    'lone.R.nw': { t: 'lone', put: 'R', where: 'near', kind: 'won', fmt: 'frac' },
    'lone.N.nl': { t: 'lone', put: 'N', where: 'near', kind: 'lost', fmt: 'frac' },
    'lone.N.nw': { t: 'lone', put: 'N', where: 'near', kind: 'won', fmt: 'frac' },
    //   翻在炮位：帥、仕、相、俥、傌五種都一樣（every）
    'lone.G.sl': { t: 'lone', put: 'G', every: 'KMRN', where: 'spots', kind: 'lost', fmt: 'frac' },
    'lone.C.nl': { t: 'lone', put: 'C', where: 'near', kind: 'lost', fmt: 'frac' },
    'lone.C.sw': { t: 'lone', put: 'C', where: 'spots', kind: 'won', fmt: 'frac' },
    'lone.P.nl': { t: 'lone', put: 'P', where: 'near', kind: 'lost', fmt: 'frac' },
    'lone.P.nw': { t: 'lone', put: 'P', where: 'near', kind: 'won', fmt: 'frac' },
    'lone.P.sl': { t: 'lone', put: 'P', where: 'spots', kind: 'lost', fmt: 'frac' },
    //   顧一格（guardSet）：只翻開你一顆、他翻在旁邊（near）或炮位（spots）時你怕的子（threat），和站在那一格隔壁、每一種都吃得掉的你的子（guard）
    'gt.sp': { t: 'guardSet', put: 'G', every: 'KMRN', where: 'spots', kind: 'threat' },
    'gs.sp': { t: 'guardSet', put: 'G', every: 'MRN', where: 'spots', kind: 'guard' },
    'gt.G': { t: 'guardSet', put: 'G', where: 'near', kind: 'threat' },
    'gs.G': { t: 'guardSet', put: 'G', where: 'near', kind: 'guard' },
    'gs.M': { t: 'guardSet', put: 'M', every: 'RN', where: 'near', kind: 'guard' },
    'gt.K': { t: 'guardSet', put: 'K', where: 'near', kind: 'threat' },
    'gs.K': { t: 'guardSet', put: 'K', where: 'near', kind: 'guard' },
    'o3.ng': { t: 'flipAt', pos: 'o3', target: 'c6', where: 'near', kind: 'good', fmt: 'frac' },
    'o3.nb': { t: 'flipAt', pos: 'o3', target: 'c6', where: 'near', kind: 'bad', fmt: 'num' },
    'o3.nm': { t: 'flipAt', pos: 'o3', target: 'c6', where: 'near', kind: 'mine', fmt: 'frac' },
    'o3.nt': { t: 'flipAt', pos: 'o3', target: 'c6', where: 'near', kind: 'theirs', fmt: 'frac' },
    //   加上對方的回手（flipAtReply）：你在包旁邊翻出吃得掉包的子以後，他在包旁邊另一格翻一顆。clean 吃掉包、沒被吃回來；trade 吃過去被吃回來
    'o3.clean': { t: 'flipAtReply', pos: 'o3', target: 'c6', kind: 'clean', fmt: 'pct' },
    'o3.trade': { t: 'flipAtReply', pos: 'o3', target: 'c6', kind: 'trade', fmt: 'pct' },

    // ---- 「炮」：mouth＝炮口（真的放一顆對方的子看炮打不打得到；same＝跟炮自己的炮位一模一樣）；在炮口翻，good 下一步一定打得掉的對方子／
    //   bad 換對方走時先吃你的子的對方子（包）／mine 你的子
    'c1.same': { t: 'mouth', pos: 'c1', at: 'b2', kind: 'same' },
    'c1.h': { t: 'hidden', pos: 'c1', fmt: 'num' },
    'c1.g': { t: 'mouth', pos: 'c1', at: 'b2', kind: 'good', fmt: 'frac' },
    'c1.b': { t: 'mouth', pos: 'c1', at: 'b2', kind: 'bad', fmt: 'frac' },
    'c1.m': { t: 'mouth', pos: 'c1', at: 'b2', kind: 'mine', fmt: 'frac' },
    'c1.gn': { t: 'mouth', pos: 'c1', at: 'b2', kind: 'good', fmt: 'num' },
    //   加上對方的回手（mouthReply）：你在炮口翻出包以外的子以後，對方在炮口旁邊（炮台也是）翻一顆。clean 打掉它、炮沒事；
    //   trade 打掉它以後炮被吃回去；bad 翻出包、炮先被打；gp＝好的 13 顆裡有幾顆是卒
    'c1.clean': { t: 'mouthReply', pos: 'c1', at: 'b2', kind: 'clean', fmt: 'pct' },
    'c1.trade': { t: 'mouthReply', pos: 'c1', at: 'b2', kind: 'trade', fmt: 'pct' },
    'c1.bp': { t: 'mouthReply', pos: 'c1', at: 'b2', kind: 'bad', fmt: 'pct' },
    'c1.gp': { t: 'mouthReply', pos: 'c1', at: 'b2', kind: 'goodPawn', fmt: 'num' },

    // ---- 「帥與兵」
    //   aPp.n：你這邊貼著吃得掉卒的（lone.K.nl 只翻開帥一顆時，對方翻在帥旁邊翻出卒、帥跑不掉：在「開局」那一段）
    'aPp.n': { t: 'attackers', put: 'p', fmt: 'names' },
    //   k.rt：只翻開帥一顆、你在帥旁邊翻出帥吃得掉的子，他在那顆子旁邊再翻一格，翻出的子吃得回帥的機會（占翻出帥吃得掉的子的幾成）
    'k.rt': { t: 'flipReply', pos: 'd1', put: 'K', kind: 'trade', fmt: 'pct' },
    //   帥的退路：k.dead＝中盤圖一把兵換成帥（帥旁邊只有一格空格），他在帥旁邊翻出卒，帥退進去就被跟上、困住；
    //   k.loop＝翻子那一章圖三把仕換成卒、馬換成帥（帥和它上面、右邊、右上斜對角三格空格圍成田字），輪到你，卒一顆追不到帥
    'k.dead': { t: 'deadEnd', pos: 'm1', put: 'K' },
    'k.loop': { t: 'chaseOne', pos: 'd3', cells: { b5: 'K', b4: 'p' }, turn: 0, runner: 'b5', chaser: 'b4' },
    //   k3.run＝本章圖三（k3）：帥和三格空格排成田字，卒在帥旁邊、輪到你，只靠卒一顆追不到帥
    'k3.run': { t: 'chaseOne', pos: 'k3', runner: 'b5', chaser: 'a5' },
    //   殘局庫（egtb.js）：egParity 帥對卒、兵對將的奇偶規則逐一核對，回傳最慢第幾步吃到；egPos 圖六（k1）輪到你／對方的結果；
    //   eg 你 red 對對方 black，所有擺法、輪到誰各算一次
    'kp.max': { t: 'egParity', red: 'K', black: 'p', fmt: 'num' },
    'pk.max': { t: 'egParity', red: 'P', black: 'k', fmt: 'num' },
    'k1.d': { t: 'dist', pos: 'k1', a: 'b3', b: 'b5', fmt: 'num' },
    'k1.v0': { t: 'egPos', pos: 'k1', turn: 0 },
    'k1.v1': { t: 'egPos', pos: 'k1', turn: 1 },
    //   （2026-12-13）圖二（k2b）帥退進死巷、卒跟上來以後，帥能走的空格；圖七（k1b）、圖八（k1c）是圖六輪到你、兩邊都走最好時的兩個局面
    'k2b.ex': { t: 'exits', pos: 'k2b', at: 'b2', kind: 'n', fmt: 'num' },
    'k1b.d': { t: 'dist', pos: 'k1b', a: 'b1', b: 'b3', fmt: 'num' },
    'k1b.v': { t: 'egPos', pos: 'k1b', turn: 0 },
    'k1c.d': { t: 'dist', pos: 'k1c', a: 'd1', b: 'c2', fmt: 'num' },
    'k1c.all': { t: 'exits', pos: 'k1c', at: 'd1', kind: 'all' },
    'eg.Kp.d': { t: 'eg', red: 'K', black: 'p', kind: 'draw', fmt: 'pct' },
    'eg.Kp.l': { t: 'eg', red: 'K', black: 'p', kind: 'loss', fmt: 'pct' },
    'eg.Kpp.w': { t: 'eg', red: 'K', black: 'pp', kind: 'loss', fmt: 'word' },
    'eg.KGp.w': { t: 'eg', red: 'KG', black: 'p', kind: 'win', fmt: 'pct' },
    'eg.KGp.l': { t: 'eg', red: 'KG', black: 'p', kind: 'loss', fmt: 'word' },
    'eg.KGpp.w': { t: 'eg', red: 'KG', black: 'pp', kind: 'win', fmt: 'pct' },
    'eg.KGpp.l': { t: 'eg', red: 'KG', black: 'pp', kind: 'loss', fmt: 'word' },
    'eg.same': { t: 'eg', red: 'KG', every: ['KM', 'KR', 'KN'], black: 'p,pp', kind: 'same' },
    'eg.KGMRNp.l': { t: 'eg', red: 'KG', every: ['KM', 'KR', 'KN'], black: 'p', kind: 'loss', fmt: 'word' },
    'eg.KGMRNpp.l': { t: 'eg', red: 'KG', every: ['KM', 'KR', 'KN'], black: 'pp', kind: 'loss', fmt: 'word' },
    'eg.KCp.w': { t: 'eg', red: 'KC', black: 'p', kind: 'win', fmt: 'pct' },
    'eg.KCp.l': { t: 'eg', red: 'KC', black: 'p', kind: 'loss', fmt: 'word' },
    'eg.KCp.now': { t: 'eg', red: 'KC', black: 'p', kind: 'winNow' },
    'eg.KCpp.w': { t: 'eg', red: 'KC', black: 'pp', kind: 'win', fmt: 'word' },
    'eg.KCpp.ln': { t: 'eg', red: 'KC', black: 'pp', kind: 'loss', fmt: 'num' },
    'eg.KCpp.t': { t: 'eg', red: 'KC', black: 'pp', kind: 'total', fmt: 'num' },
    'eg.KPp.w': { t: 'eg', red: 'KP', black: 'p', kind: 'win', fmt: 'pct' },
    'eg.KPp.l': { t: 'eg', red: 'KP', black: 'p', kind: 'loss', fmt: 'pct' },
    'eg.KPpp.w': { t: 'eg', red: 'KP', black: 'pp', kind: 'win', fmt: 'pct' },
    'eg.KPpp.l': { t: 'eg', red: 'KP', black: 'pp', kind: 'loss', fmt: 'pct' },
    //   表上其他幾組：贏的一方每一次吃到子之前最長幾步（帥＋兵對兩顆卒超過最短的平手步數，另外寫）
    'eg.str': { t: 'egStretch', tables: ['K-p', 'K-pp', 'KG-p', 'KG-pp', 'KM-p', 'KM-pp', 'KR-p', 'KR-pp', 'KN-p', 'KN-pp', 'KC-p', 'KC-pp', 'KP-p'], except: ['KP-pp'], fmt: 'num' },
    drawMin: { t: 'rule', key: 'drawMin', fmt: 'num' },

    // ---- 「中盤」
    //   oppFlip：換對方走，他在 focus 旁邊任何一格翻，翻出 won 你吃得掉的／threat 吃得到你這顆的／other 其他對方的子／own 你的子；
    //   flip 加 turn: 0＝假如是你在同一格翻（翻完換他走）
    'm1.w': { t: 'oppFlip', pos: 'm1', kind: 'won', fmt: 'frac' },
    'm1.t': { t: 'oppFlip', pos: 'm1', kind: 'threat', fmt: 'frac' },
    'm1.o': { t: 'oppFlip', pos: 'm1', kind: 'other', fmt: 'frac' },
    'm1.own': { t: 'oppFlip', pos: 'm1', kind: 'own', fmt: 'frac' },
    'm1.yt': { t: 'flip', pos: 'm1', turn: 0, kind: 'threat', fmt: 'frac' },
    'm1.yk': { t: 'flip', pos: 'm1', turn: 0, kind: 'prey', fmt: 'frac' },
    'm1.k': { t: 'hidden', pos: 'm1', piece: 'k', fmt: 'frac' },
    gAtt: { t: 'attackers', put: 'g', fmt: 'names' },
    'nb.b4': { t: 'nbAt', at: 'b4', fmt: 'num' },
    'nb.a3': { t: 'nbAt', at: 'a3', fmt: 'num' },
    'eg.NPcp.w': { t: 'eg', red: 'NP', black: 'cp', kind: 'win', fmt: 'pct' },
    'eg.NPcp.d': { t: 'eg', red: 'NP', black: 'cp', kind: 'draw', fmt: 'pct' },
    'eg.NPcp.l': { t: 'eg', red: 'NP', black: 'cp', kind: 'loss', fmt: 'pct' },
    'eg.Nc.w': { t: 'eg', red: 'N', black: 'c', kind: 'win', fmt: 'pct' },
    'eg.Nc.l': { t: 'eg', red: 'N', black: 'c', kind: 'loss', fmt: 'word' },
    //   傌對包也照單雙（egParity 逐一核對：單雙對了一定追得到、不對一定平手），回傳最慢第幾步
    'nc.max': { t: 'egParity', red: 'N', black: 'c', fmt: 'num' },
    //   deadEnd：圖一他在兵旁邊翻出吃得掉兵的子，兵退到空格也會被跟上、困住
    'm1.dead': { t: 'deadEnd', pos: 'm1' },

    // ---- 「圍捕與卡住」
    //   eg 加 blocked＝擋格（一直沒人翻的暗子，殘局庫當成牆）；parityWin＝一對一、只看單雙對的擺法，追的一方贏幾成
    'rn.max': { t: 'egParity', red: 'R', black: 'n', fmt: 'num' },
    'eg.Rn.p1': { t: 'eg', red: 'R', black: 'n', blocked: 'b4', kind: 'parityWin', fmt: 'pct' },
    'eg.Rn.p4': { t: 'eg', red: 'R', black: 'n', blocked: 'b4,c4,b5,c5', kind: 'parityWin', fmt: 'pct' },
    'eg.Rn.w': { t: 'eg', red: 'R', black: 'n', kind: 'win', fmt: 'pct' },
    'eg.Rn.b1': { t: 'eg', red: 'R', black: 'n', blocked: 'b4', kind: 'win', fmt: 'pct' },
    'eg.Rn.b4': { t: 'eg', red: 'R', black: 'n', blocked: 'b4,c4,b5,c5', kind: 'win', fmt: 'pct' },
    'eg.RPn.w': { t: 'eg', red: 'RP', black: 'n', kind: 'win', fmt: 'pct' },
    'eg.RPn.b1': { t: 'eg', red: 'RP', black: 'n', blocked: 'b4', kind: 'win', fmt: 'pct' },
    'eg.RPn.b4': { t: 'eg', red: 'RP', black: 'n', blocked: 'b4,c4,b5,c5', kind: 'win', fmt: 'pct' },
    'eg.RMn.w': { t: 'eg', red: 'RM', black: 'n', kind: 'win', fmt: 'word' },
    'eg.RMn.b1': { t: 'eg', red: 'RM', black: 'n', blocked: 'b4', kind: 'win', fmt: 'word' },
    'eg.RMn.b4': { t: 'eg', red: 'RM', black: 'n', blocked: 'b4,c4,b5,c5', kind: 'win', fmt: 'word' },
    'eg.Rnn.w': { t: 'eg', red: 'R', black: 'nn', kind: 'win', fmt: 'pct' },
    //   圖一：距離、那顆暗子照子數是什麼、殘局庫把它拿掉（empty）或當成牆（wall）的結果（輪到你）
    't1.d': { t: 'dist', pos: 't1', a: 'b2', b: 'c6', fmt: 'num' },
    't1.h': { t: 'hidden', pos: 't1', fmt: 'names' },
    't1.v0': { t: 'egPos', pos: 't1', turn: 0, hidden: 'empty' },
    't1.vw': { t: 'egPos', pos: 't1', turn: 0, hidden: 'wall' },
    //   exits：at 那顆子能走的空格 n、走過去會被吃的 covered；all＝每一格都會被吃
    't2.ex': { t: 'exits', pos: 't2', at: 'a1', kind: 'n', fmt: 'num' },
    't2.all': { t: 'exits', pos: 't2', at: 'a1', kind: 'all' },
    't2.myn': { t: 'exits', pos: 't2', at: 'b2', kind: 'n', fmt: 'num' },
    't2.myc': { t: 'exits', pos: 't2', at: 'b2', kind: 'covered', fmt: 'num' },
    't2.v1': { t: 'egPos', pos: 't2', turn: 1 },
    't2.v0': { t: 'egPos', pos: 't2', turn: 0 },
    't3.ex': { t: 'exits', pos: 't3', at: 'a5', kind: 'n', fmt: 'num' },
    't3.cov': { t: 'exits', pos: 't3', at: 'a5', kind: 'covered', fmt: 'num' },
    //   （2026-12-13）兩顆圍一顆：圖二只有俥追馬（距離、結果），圖三一樣輪到你、多一顆相（結果；相 b4-a4 貼住馬以後，馬的出口、每一格都會被吃）
    //   exits 加 cells＝把圖上這幾格換掉再算（這裡＝相走到 a4 以後的盤面）
    't5.d': { t: 'dist', pos: 't5', a: 'b6', b: 'a5', fmt: 'num' },
    't5.v': { t: 'egPos', pos: 't5', turn: 0 },
    't6.ex': { t: 'exits', pos: 't6', cells: { b4: '.', a4: 'M' }, at: 'a5', kind: 'n', fmt: 'num' },
    't6.all': { t: 'exits', pos: 't6', cells: { b4: '.', a4: 'M' }, at: 'a5', kind: 'all' },
    't6.v': { t: 'egPos', pos: 't6', turn: 0 },
    't4.v1': { t: 'egPos', pos: 't4', turn: 1 },
    't4.v0': { t: 'egPos', pos: 't4', turn: 0 },
    'eg.PPPPc.w': { t: 'eg', red: 'PPPP', black: 'c', kind: 'win', fmt: 'pct' },
    'eg.PPPPc.l': { t: 'eg', red: 'PPPP', black: 'c', kind: 'loss', fmt: 'word' },

    // ---- 「殘局」
    //   egUncap：盤上三顆以內的每一張表，有吃不到的子的一方輸了幾種、輸的是哪一張表；有兩種吃不到的子全贏
    'uc.l': { t: 'egUncap', maxN: 3, kind: 'loss', fmt: 'num' },
    'uc.who': { t: 'egUncap', maxN: 3, kind: 'lossWho', mine: 'C', theirs: 'PP' },
    'uc.two': { t: 'egUncap', maxN: 3, kind: 'two' },
    'eg.GMpp.w': { t: 'eg', red: 'GM', black: 'pp', kind: 'win', fmt: 'word' },
    'eg.CCp.w': { t: 'eg', red: 'CC', black: 'p', kind: 'win', fmt: 'pct' },
    'eg.RNg.w': { t: 'eg', red: 'RN', black: 'g', kind: 'win', fmt: 'word' },
    'eg.RNg.l': { t: 'eg', red: 'RN', black: 'g', kind: 'loss', fmt: 'pct' },
    'e2.v': { t: 'egPos', pos: 'e2', turn: 0 },
    //   一樣大的兩顆子一對一（帥將、仕士、相象、俥車、傌馬、兵卒）照單雙；兩門炮全是平手
    'mut.max': { t: 'egMutual', types: 'KGMRNP', fmt: 'num' },
    'eg.Cc.d': { t: 'eg', red: 'C', black: 'c', kind: 'draw', fmt: 'word' },
    //   圖二（e1）：拿掉兵你輸；兵往下走一格以後（換他走）你贏；所有「輪到你、你輸」的俥對車加一顆不貼著車的兵，全都贏
    'e1.d': { t: 'dist', pos: 'e1', a: 'b2', b: 'b4', fmt: 'num' },
    'e1.v0': { t: 'egPos', pos: 'e1', turn: 0, without: ['d8'] },
    'e1.v1': { t: 'egPos', pos: 'e1', turn: 0, after: 'd8-d7' },
    //   （2026-12-13）圖三（e3）＝圖二的兵走一格以後的局面，換他走：距離、結果
    'e3.d': { t: 'dist', pos: 'e3', a: 'b2', b: 'b4', fmt: 'num' },
    'e3.v': { t: 'egPos', pos: 'e3', turn: 1 },
    'tempo.all': { t: 'egTempo', red: 'R', black: 'r', extra: 'P' },
    //   其他一樣大的兩顆子（帥將、仕士、相象、傌馬、兵卒）也一樣：輸的擺法加一顆不貼著對方的兵，全都贏
    'tempo.every': { t: 'egTempo', types: 'KGMNP', extra: 'P' },
    'eg.Rrp.w': { t: 'eg', red: 'R', black: 'rp', kind: 'win', fmt: 'pct' },
    'eg.Rrp.l': { t: 'eg', red: 'R', black: 'rp', kind: 'loss', fmt: 'pct' },
    'eg.RPr.w': { t: 'eg', red: 'RP', black: 'r', kind: 'win', fmt: 'pct' },
    'eg.CCpp.w': { t: 'eg', red: 'CC', black: 'pp', kind: 'win', fmt: 'word' },
    'eg.CPp.w': { t: 'eg', red: 'CP', black: 'p', kind: 'win', fmt: 'pct' },
    'eg.CPp.l': { t: 'eg', red: 'CP', black: 'p', kind: 'loss', fmt: 'word' },
    //   egSlow：仕＋炮對象＋包，最慢第幾步吃到子；分得出輸贏的擺法裡（每一種擺法、輪到誰各算一次）來不及在 App 預設平手步數內吃到的比例
    'eg.GCmc.max': { t: 'egSlow', red: 'GC', black: 'mc', kind: 'max', fmt: 'num' },
    'eg.GCmc.over': { t: 'egSlow', red: 'GC', black: 'mc', kind: 'over', fmt: 'pct' },

    // ---- 「連吃玩法」
    //   attack：開局只翻開你一顆、拿它攻擊旁邊一格（炮：隔一個子）；won 吃到、lost 失敗而且翻開的那顆吃得到你、other 其他
    'atk.K.w': { t: 'attack', put: 'K', kind: 'won', fmt: 'frac' },
    'atk.K.l': { t: 'attack', put: 'K', kind: 'lost', fmt: 'frac' },
    'atk.K.o': { t: 'attack', put: 'K', kind: 'other', fmt: 'frac' },
    'atk.G.w': { t: 'attack', put: 'G', kind: 'won', fmt: 'frac' },
    'atk.G.l': { t: 'attack', put: 'G', kind: 'lost', fmt: 'frac' },
    'atk.G.o': { t: 'attack', put: 'G', kind: 'other', fmt: 'frac' },
    'atk.M.w': { t: 'attack', put: 'M', kind: 'won', fmt: 'frac' },
    'atk.M.l': { t: 'attack', put: 'M', kind: 'lost', fmt: 'frac' },
    'atk.M.o': { t: 'attack', put: 'M', kind: 'other', fmt: 'frac' },
    'atk.R.w': { t: 'attack', put: 'R', kind: 'won', fmt: 'frac' },
    'atk.R.l': { t: 'attack', put: 'R', kind: 'lost', fmt: 'frac' },
    'atk.R.o': { t: 'attack', put: 'R', kind: 'other', fmt: 'frac' },
    'atk.N.w': { t: 'attack', put: 'N', kind: 'won', fmt: 'frac' },
    'atk.N.l': { t: 'attack', put: 'N', kind: 'lost', fmt: 'frac' },
    'atk.N.o': { t: 'attack', put: 'N', kind: 'other', fmt: 'frac' },
    'atk.C.w': { t: 'attack', put: 'C', kind: 'won', fmt: 'frac' },
    'atk.C.l': { t: 'attack', put: 'C', kind: 'lost', fmt: 'frac' },
    'atk.C.o': { t: 'attack', put: 'C', kind: 'other', fmt: 'frac' },
    'atk.P.w': { t: 'attack', put: 'P', kind: 'won', fmt: 'frac' },
    'atk.P.l': { t: 'attack', put: 'P', kind: 'lost', fmt: 'frac' },
    'atk.P.o': { t: 'attack', put: 'P', kind: 'other', fmt: 'frac' },
    //   帥仕相俥傌兵攻擊旁邊一格，都比自己在旁邊翻（翻子那一章的表）好或一樣；兵攻擊失敗翻出士，士吃掉兵以後還能接著攻擊暗子；炮不能攻擊貼身的暗子
    'atk.dom': { t: 'attackDom', types: 'KGMRNP' },
    'atk.ram': { t: 'attackRampage', put: 'P', reveal: 'g' },
    cadj: { t: 'cannonAdj' },
    //   圖二：經典玩法車吃傌、俥吃回車；連吃玩法車吃傌以後接著吃俥
    'ch1.cl': { t: 'seq', pos: 'ch1', mode: 'classic', moves: ['a3-b3', 'b4-b3'], word: '吃得回來' },
    'ch1.ch': { t: 'seq', pos: 'ch1', moves: ['a3-b3', 'b3-b4'], sameTurn: true, word: '接著吃掉' },
    //   圖二把俥換成仕：車吃掉傌，停下來的話仕吃得回來；可是車接著攻擊傌那一格旁邊的暗子，成功就站到別格、吃不回來
    'ch1.esc': { t: 'chainEscape', pos: 'ch1', put: { b4: 'G' }, moves: ['a3-b3'], fmt: 'frac' },

    // ---- 「怎麼讀這份教學」（2026-12-13）：圖二換對方走，卒走進帥那一格吃掉帥（seq 真的走一次）；% 的意思用相那一列的數字（pctn＝百分比去掉 %）
    'hk2.eat': { t: 'seq', pos: 'hk2', moves: ['b3-b2'], word: '吃掉' },
    'm.tpn': { t: 'flip', pos: 'd1', put: 'M', kind: 'threat', fmt: 'pctn' }
  };

  // 內容：一個 block 一段。h 小標、p 段落、ul 條列、fig 示意圖（DIAGRAMS 的 id）、table 表格、note 小字
  var LESSONS = {
    flip: {
      blocks: [
        { p: '**同樣翻一顆，翻在自己哪一顆子旁邊，結果差很多。**翻子就是把一顆蓋著的子翻開，是暗棋裡最常走的一步。翻出什麼要看運氣，很像抽籤；不過翻在哪一格，是你自己挑的。' },
        { p: '在自己的子旁邊翻，翻出來的只有這四種：' },
        { ul: [
          '翻出對方的子，而且它貼著就吃得到你這顆：最糟。翻完輪到對方走，你這顆馬上被吃。',
          '翻出對方的子，你這顆吃得掉它：有機會賺一顆。',
          '翻出對方的子，可是兩顆貼著誰也吃不了誰：例如炮旁邊翻出卒。',
          '翻出自己的子：沒事。'
        ] },
        { p: '每一種的機會有多大，不用背，自己數得出來：看還蓋著的子裡，有幾顆一翻出來就吃得到你這顆，又有幾顆是你這顆吃得掉的。' },

        { h: '開局翻在誰旁邊比較安全' },
        { fig: 'd1' },
        { p: '圖一假設只翻開了一顆相，其他 [[hid1=31]] 顆都還蓋著，其中 [[opp1=16]] 顆是對方的。對方這些子裡，翻在相旁邊就吃得到相的，只有將、士、象，一共 [[m.tn=5]] 顆。所以**在相旁邊翻，不管翻哪一格，翻出這幾種子的機會都是 [[m.t=5/31]]（[[hid1=31]] 顆裡有 [[m.tn=5]] 顆），大約 [[m.tp=16%]]。**' },
        { p: '換別的子站在那裡，算法一樣。下表有兩欄數字：左邊那一欄（會吃掉它的）越小越安全，右邊那一欄（會被它吃的）越大越好賺；仕最安全，兵最危險。' },
        { table: {
          head: ['在誰旁邊翻', '會吃掉它的（危險）', '會被它吃的（賺）'],
          rows: [
            ['仕', '[[g.t=3/31]]，約 [[g.tp=10%]]', '[[g.p=13/31]]，約 [[g.pp=42%]]'],
            ['相', '[[m.t=5/31]]，約 [[m.tp=16%]]', '[[m.p=11/31]]，約 [[m.pp=35%]]'],
            ['帥', '[[k.t=6/31]]，約 [[k.tp=19%]]', '[[k.p=10/31]]，約 [[k.pp=32%]]'],
            ['俥', '[[r.t=7/31]]，約 [[r.tp=23%]]', '[[r.p=9/31]]，約 [[r.pp=29%]]'],
            ['傌', '[[n.t=9/31]]，約 [[n.tp=29%]]', '[[n.p=7/31]]，約 [[n.pp=23%]]'],
            ['炮', '[[c.t=9/31]]，約 [[c.tp=29%]]', '[[c.pn=0]]'],
            ['兵', '[[p.t=13/31]]，約 [[p.tp=42%]]', '[[p.p=1/31]]，約 [[p.pp=3%]]']
          ]
        } },
        { note: '一樣大的子算在左邊，因為翻完是對方先走，它會先吃你。對方的包翻在旁邊，貼著吃不到你，所以每一列左邊都沒有算包。不過包之後只要隔著一個子，還是打得到你任何一顆子。你的炮貼著也吃不到子，所以炮那一列右邊是 [[c.pn=0]]。兵那一列右邊只有將：兵吃得掉將和卒，可是卒跟兵一樣大，算在左邊。' },
        { note: '左右兩邊都不算的，是貼著時兩顆誰也吃不了誰的子：炮那一列有 [[c.n=7/31]]（包和卒），兵那一列有 [[p.n=2/31]]（包），其他幾列都是 [[g.nn=0]]。再剩下的，就是翻出自己的子。' },

        { h: '「象邊無鬼」和「馬邊不算本」' },
        { p: '這兩句是作者父親的口訣，用上面的數字就看得懂。' },
        { p: '「象邊無鬼」說的是：**相旁邊比較敢翻。**相是第三大的子。對方 [[opp1=16]] 顆子翻在相旁邊，吃得到相的只有 [[m.tn=5]] 顆，其他 [[m.pn=11]] 顆都是相吃得掉的。仕旁邊更穩，只怕 [[g.tn=3]] 顆。' },
        { p: '相旁邊還是有危險。相四周有 [[ringN1=4]] 格，全部翻開的話，至少翻出一顆吃得到相的子，機會大約 [[mring=52%]]，差不多一半。只翻一格還好；老是在同一顆相旁邊翻，總會碰到。' },
        { p: '「馬邊不算本」：在傌旁邊翻，翻出吃得掉傌的子，機會大約 [[n.tp=29%]]，跟炮一樣，並不小。可是**傌本來就是小子，被吃了損失不大**。翻出對方的包或卒，傌吃得掉，還有得賺。' },

        { h: '帥旁邊少翻' },
        { fig: 'd2' },
        { p: '帥最大，卻最怕卒，因為卒吃得了帥。翻在帥旁邊就吃得到帥的，是對方 [[pawn1=5]] 顆卒加上將，一共 [[k.tn=6]] 顆。在帥旁邊翻一格，翻出這幾顆的機會是 [[k.t=6/31]]（[[hid1=31]] 顆裡有 [[k.tn=6]] 顆），大約 [[k.tp=19%]]，看起來不高。' },
        { p: '麻煩的是，帥四周常常一圈都是暗子。像圖二，帥在中間，上下左右都蓋著。這 [[ringN=4]] 格裡，**至少藏著一顆卒的機會大約 [[ring=52%]]，差不多一半。**你在這幾格翻出卒，輪到對方走，卒當場就吃帥。對方在這幾格翻出卒，帥四面都是暗子，沒地方跑，帥又吃不了卒。' },
        { p: '帥丟了也特別傷。拿對方的士來說，你這邊走過去吃得掉它的，只有帥和仕，一共 [[kill=3]] 顆；帥一丟，就只剩 [[kill2=2]] 顆。（你的炮隔一個子也打得到士，這裡沒有算炮。）' },

        { h: '翻完是對方走' },
        { fig: 'd3' },
        { p: '**翻出你吃得掉的子，先別高興：翻完是對方走。**像圖三，你在仕旁邊翻出一隻馬，輪到對方（實戰很少這麼巧，這裡只是要空出這幾格）。馬旁邊有 [[esc3=2]] 個空格，跑過去以後還有路。對方先把馬走開，你這一步就沒吃到東西。' },
        { p: '馬和它上面、右邊、右上斜對角這三格空格，排成兩行兩列的方塊，像一個「田」字，這裡叫它田字。他還有暗子可以翻、或別的子可以走的時候，仕追過去，馬就繞著田字跑。' },
        { p: '繞的時候，他不想動馬，就去翻一顆，等一步。這樣只靠仕一顆[[d3.run=追不到]]。右上角那顆卒四周都是暗子，走不過來，碰不到這幾格；盤上也沒有別的翻開的子能來幫仕堵路。這是只看仕和馬兩顆算的；你在這塊空格旁邊或同一條線上再翻，翻出吃得掉馬的子或炮，還是可能抓到，那又是另一次抽籤。' },
        { p: '田字要有那一步「等一下」才繞得開：暗子都翻完了，他也沒有別的子可以走，你卻還有別的子可以走，馬每一步都得動，最後會被逼到仕吃得到的格子。' },
        { p: '要是只空一格，那一格再過去也沒有空格，那叫死巷。跑進死巷不算跑得掉：你跟上去，它就走不掉了（「帥與兵」和「中盤」都有這種例子）。' },
        { p: '開局時盤面擠，四周都是暗子，**在仕、相旁邊翻比較划算**。因為它們吃得掉的多、怕的少，翻出來它吃得掉的子又沒地方跑。傌、炮、兵這些小子旁邊就不一定，翻出能吃它的比較多。盤面空了以後，翻出來的子有地方跑，這個好處就變小。' },

        { h: '機會會一直變' },
        { fig: 'd4' },
        { p: '上面的數字只算剛開局。**每翻開一顆、每吃掉一顆，都要重新數。**' },
        { p: '圖四已經下到中盤。你的兵吃了對方的將，你的仕吃了對方一個士，另一個士翻開在右上方。還蓋著的 [[hid4=26]] 顆裡，沒有一顆是翻在仕旁邊就吃得到仕的，所以翻出這種子的機會是 [[d4.tn=0]]。翻出仕吃得掉的對方子，機會是 [[d4.p=12/26]]，大約 [[d4.pp=46%]]，比開局的 [[g.pp=42%]] 還高。' },
        { p: '這只算了一種危險：翻在旁邊、貼著吃。對方還有 [[hidc4=2]] 顆包蓋著，翻出來以後，只要跟仕在同一條線上、中間隔一個子，照樣打得到仕。右上方那個翻開的士，也可能走過來。還蓋著哪些子，對局畫面旁邊的「未翻」欄都幫你數好了。' },

        { h: '中盤以後少翻一點' },
        { p: '到了中盤（盤上有了空格，兩邊開始走子、吃子），你領先或局面還算平穩的時候，只要有子可以走、可以吃，**就先走，把翻子留給對方**。每翻一次就是抽一次籤，讓對方去抽。' },
        { p: '你落後的時候就反過來。光是走來走去，等不到機會；要翻子把局面打開，去找翻出好子的機會。' },
        { p: '自己的子被對方的大子追的時候，**不要在它旁邊硬翻想找救兵**。翻錯了，等於多送一顆給對方。它下一步就會被吃的話，先跑。只有兩種時候才去翻：追它的子還沒貼上來，或是它已經保不住了。這時到暗子多、離對方大子遠的地方去翻，另外打開一塊地方。還有，翻一顆也算走了一步。一追一跑追不追得到，要看「單雙」（「帥與兵」那一章講怎麼數，全部翻開才算得準）；多翻這一步，單雙就換到另一邊。' }
      ],
      // 觀念來源（只寫名稱，不引原句；依 docs/research-2026-12-11/copyright.md：著作權保護表達、不保護觀念）
      credits: [
        '作者的父親：「象邊無鬼」「馬邊不算本」兩句口訣',
        'PTT 暗棋板：chrisZ',
        'PTT 暗棋板：oscarchichun',
        '巴哈姆特：daiweare',
        '暗棋研究院：院長（推測即站長淘汰郎）、刀鋒'
      ]
    },

    howto: {
      blocks: [
        { p: '這份教學一章講一件事，從設定頁的「教學」就能打開，也可以按開始頁的「教學」。每一章都寫好了，下過暗棋的人可以挑想看的章先讀。剛開始玩的話，照下面「剛學的讀法」的順序讀。' },

        { h: '剛學的讀法' },
        { p: '照這個順序讀，一次讀一章就好。小標寫了「進階，可以先跳過」的小節，先跳過，下熟了再回來看。' },
        { ul: [
          '「怎麼讀這份教學」：就是這一章。',
          '「這個遊戲在比什麼」：講「長捉」的兩段標了「進階」，先跳過。',
          '「七種子的角色」。',
          '「翻子的機率：翻在誰旁邊」：讀到「帥旁邊少翻」那一節為止。',
          '「開局：翻哪裡」：只讀「炮位」和「第一步翻哪裡」兩節。',
          '「炮」：只讀「炮口」「用炮守住一條線」「保炮」「防對方的包」四節。',
          '「帥與兵」。',
          '「圍捕與卡住」。',
          '「中盤」。',
          '「殘局」。',
          '最後是「連吃玩法」「口訣總表」和「出處與還沒有定論的地方」。'
        ] },

        { h: '照 App 的規則' },
        { p: '暗棋各地的玩法不太一樣。這份教學一律照 App 的經典玩法：棋盤 [[cols=4]]×[[rows=8]] 格，[[pieces=32]] 顆子一開始全部蓋著，紅黑各 [[perSide=16]] 顆。子的大小是 [[rank=帥＞仕＞相＞俥＞傌＞炮＞兵]]，大的吃小的，一樣大的可以互吃。例外有兩個：兵可以吃帥，帥卻不能吃兵；炮不能走過去吃，要隔一個子跳過去吃，而且跳過去吃的時候不看大小，連帥、將都吃得掉。' },
        { p: '紅黑兩邊的七種子一種對一種，大小一樣，名字卻都不一樣：像紅方的帥，黑方叫將。這份教學的圖裡，你都是紅方（紅字），對方是黑方（黑字）。下表照大小排，最上面最大，最下面最小：' },
        { table: {
          head: ['紅方', '黑方'],
          rows: [
            ['帥', '將'],
            ['仕', '士'],
            ['相', '象'],
            ['俥', '車'],
            ['傌', '馬'],
            ['炮', '包'],
            ['兵', '卒']
          ]
        } },
        { p: '第一個例外，看圖一和圖二：帥吃不了卒，卒卻吃得了帥。' },
        { fig: 'hk1' },
        { fig: 'hk2' },
        { p: '每顆子一次走一格，只能上下左右走，不能斜走。炮跳過去吃子的時候例外，可以一次越過好幾格（見這一節第一段，和「七種子的角色」講炮的那一節）。你的子吃得掉對方的子，走進它那一格，就是吃掉它。這份教學說的「旁邊」「貼著」「隔壁」，都是指上下左右緊挨著的那一格，斜對角不算。' },
        { p: '完整的規則，按開始頁的「規則」就看得到。平手怎麼算、「禁止長捉」是什麼，下一章會講。連吃玩法另外有一章。' },

        { h: '數字怎麼來的' },
        { p: '文中的機率都是數出來的。寫成「幾/幾」的分數，斜線後面是還蓋著的子一共幾顆，斜線前面是其中有幾顆是說的那一種：像 [[m.t=5/31]]，就是 [[hid1=31]] 顆裡有 [[m.tn=5]] 顆。後面帶百分號的數字叫百分比，意思是「每一百次裡大約有幾次」：約 [[m.tp=16%]]，就是大約每一百次有 [[m.tpn=16]] 次。' },
        { p: '有些機率要看兩步：你翻一顆，他再翻一顆。這種是程式把兩步的每一種翻法都數過一遍算出來的，只寫百分比。文中每一個數字，都用一支檢查程式照遊戲規則重算、核對過。' },
        { p: '暗棋有運氣。**這些道理只能讓你贏的機會多一點**。照著做也可能翻壞，翻壞了不一定是那一步下錯。亂翻有時也翻得到好子，那只是運氣。' },

        { h: '怎麼看圖' },
        { fig: 'h1' },
        { ul: [
          '圖裡你都是紅方（紅字），對方是黑方（黑字）。',
          '蓋著的是還沒翻開的子，叫暗子。空的格子，是原來那顆子被吃掉或走開了。',
          '圖常常只畫棋盤的其中幾列。沒畫到的列裡，也可能有翻開的子，跟這張圖講的事無關。',
          '實線圈是文中說的「這顆子」。虛線圈是它旁邊還蓋著的子。',
          '小點是圖說要你看的空格，圖說會講它是什麼（例如那顆子可以走過去的格子）。四個角框起來的，是剛翻開的子。',
          '講炮的圖還會用到兩種圈。點點圈是炮台，就是炮跳過去的那顆子。紅色虛線圈是炮位：炮或包翻在這裡，隔一個子就打得到圖說講的那顆子。'
        ] },
        { p: '像圖三，輪到你：仕可以吃掉旁邊的馬，也可以走回空格，或是去翻別的子。' },
        { p: '圖說寫了「示意」的，是為了講解自己擺出來的局面（示意就是擺出來的例子），沒有從開局一步一步下出來核對。沒寫「示意」的，都真的能從開局一步一步下出來。' }
      ]
    },

    goal: {
      blocks: [
        { p: '**暗棋比的是誰還吃得到誰。**贏的方法只有兩種：' },
        { ul: [
          '把對方 [[perSide=16]] 顆子全部吃掉。還蓋著的也算他的子，要翻開、再吃掉才算。',
          '輪到對方時，他一步都不能走。盤上只要還有蓋著的子，就一定能翻，所以這只會發生在全部翻開以後。'
        ] },

        { h: '平手' },
        { p: '平手也有兩種。第一種是**兩邊加起來連續 [[drawDef=60]] 步，沒有人吃子、也沒有人翻子**（一個人走一次算一步）。第二種是**同一個盤面（連輪到誰都一樣）出現第 [[rep=3]] 次**。[[drawDef=60]] 步是 App 的預設，開始頁的「平手步數」可以選 [[drawChoices=30、40、50、60]]。這份教學講到步數，都照 [[drawDef=60]] 步算。' },
        { p: '設定裡還有一項「禁止長捉」，預設是[[chaseDef=關]]的，剛學可以先不用管。「長捉」就是一直追著對方沒人保護的子，每一步都擺出要吃它的樣子。這一項關著的時候，一邊一直追、一邊一直跑，最後多半會變成同一個盤面出現第 [[rep=3]] 次，或是步數到了，算平手。' },
        { p: '（進階）打開以後，多一條限制。先說「捉」：你走一步以後，多出一個能吃掉對方翻開的子的機會，而且吃了以後對方吃不回來，這一步就是在捉。限制是這樣：你要走回這一段已經出現過的盤面時，從那個盤面第一次出現算起，到走回去的這一步（這一步也算），如果你每一步都在捉，對方卻不是每一步都在捉，這一步就不能走，要換一步。兩邊每一步都在捉的話，誰都不受限制。' },
        { p: '（進階）如果被這一條擋到沒有步可走，盤上也沒有蓋著的子可以翻，這時就當作你沒步可走，判你輸。只有一個例外：那時候剛好已經符合平手的條件，就算平手。' },

        { h: '從贏法推出的三件事' },
        { p: '後面的技巧，大多是從下面三件事來的。' },
        { p: '第一，**有一顆對方永遠吃不到的子，你就不會被吃光。**拿帥來說，對方貼著吃得到帥的只有[[aK.n=將、卒]]，一共 [[aK=6]] 顆。再加上隔一個子就打得到帥的 [[cannons=2]] 顆包，總共 [[aK.j=8]] 顆。這些子都被吃掉以後，就再也沒有子吃得了你的帥。這時你只剩一種輸法：全部翻開以後，被困到沒步可走。沒被困住，最差就是平手。能不能贏，就看你抓不抓得到對方的子。' },
        { p: '第二，**吃得掉它，不一定抓得到它。**對方的子也會跑。一顆子追一顆子，常常追不到；通常要第二顆子來幫忙堵，或是靠別的子、棋盤邊把它的路擋住。「圍捕與卡住」那一章會細講。' },
        { p: '第三，**對方吃不到的子，也不一定安全。**動不了的子幫不上忙。輪到你的時候，所有的子都動不了，又沒有子可以翻，你就輸了。像炮：對方的卒吃不了炮，炮也吃不了貼著的卒。炮四面都被卒貼住，就走不出去。只有一種例外：某個卒後面同一條線上，碰到的第一顆是對方翻開的子，炮才能隔著那個卒打過去。' },
        { fig: 'g1' }
      ],
      credits: [
        'PTT 暗棋板：oscarchichun',
        '英文維基百科'
      ]
    },

    roles: {
      blocks: [
        { p: '一顆子安不安全，除了看它多大，還要看對方有幾顆子吃得掉它。**吃得掉它的越少，它越安全**。一顆都不剩，它就成了對方吃不到的子（上一章說的第一件事）。' },

        { h: '誰吃得掉誰' },
        { table: {
          head: ['你的', '會被它吃的（貼著）'],
          rows: [
            ['帥', '[[pK=將、士、象、車、馬、包]]'],
            ['仕', '[[pG=士、象、車、馬、包、卒]]'],
            ['相', '[[pM=象、車、馬、包、卒]]'],
            ['俥', '[[pR=車、馬、包、卒]]'],
            ['傌', '[[pN=馬、包、卒]]'],
            ['炮', '[[pC=沒有]]'],
            ['兵', '[[pP=將、卒]]']
          ]
        } },
        { note: '一樣大的可以互吃。炮貼著什麼都吃不了，要隔一個子跳過去吃，跳過去吃的時候不看大小。' },
        { table: {
          head: ['你的', '會吃掉它的（貼著）', '連包一起算'],
          rows: [
            ['帥', '[[aK.n=將、卒]]，[[aK=6]] 顆', '[[aK.j=8]] 顆'],
            ['仕', '[[aG.n=將、士]]，[[aG=3]] 顆', '[[aG.j=5]] 顆'],
            ['相', '[[aM.n=將、士、象]]，[[aM=5]] 顆', '[[aM.j=7]] 顆'],
            ['俥', '[[aR.n=將、士、象、車]]，[[aR=7]] 顆', '[[aR.j=9]] 顆'],
            ['傌', '[[aN.n=將、士、象、車、馬]]，[[aN=9]] 顆', '[[aN.j=11]] 顆'],
            ['炮', '[[aC.n=將、士、象、車、馬]]，[[aC=9]] 顆', '[[aC.j=11]] 顆'],
            ['兵', '[[aP.n=士、象、車、馬、卒]]，[[aP=13]] 顆', '[[aP.j=15]] 顆']
          ]
        } },
        { note: '顆數是開局時對方整副子裡的。包貼著吃不到子，要隔一個子才打得到，所以另外算在右邊。對方有 [[cannons=2]] 顆包，只要跟你的子在同一條線上、中間隔一個子，你哪一顆子它都打得到。' },
        { p: '後面常說「大子」。**這份教學說的大子，是帥、仕、相、俥這四種**（對方的就是將、士、象、車）。傌、炮、兵叫小子（對方的就是馬、包、卒）。炮雖然是小子，隔一顆子去吃的時候，對方翻開的子不管多大都吃得掉，吃法跟別的子都不一樣（下面「炮」那一節會講）。' },
        { p: '後面也常說「領先」。這份教學說的領先，是你的子不比他少，大子也不比他少，而且子數或大子至少有一種比他多；落後就是反過來。一邊子比較多、另一邊大子比較多的時候，不算誰領先，要看局面。' },

        { h: '帥' },
        { p: '帥最大，卒以外的子都吃得掉，**最怕的卻是卒**。對方 [[pawns=5]] 顆卒都吃得了帥，所以吃得掉帥的子，比吃得掉仕、相的都多。對方的卒每少一顆，帥就少一個威脅。卒都沒了，貼著吃得到帥的只剩將，再加上隔子打的包。' },

        { h: '仕' },
        { p: '仕比帥小一級，可是小子貼著吃不了它。對方貼著吃得掉仕的只有[[aG.n=將、士]]，[[aG=3]] 顆，比帥的 [[aK=6]] 顆少。所以**開局時，仕常常比帥好用，也比較敢放出去。**' },
        { p: '要不要拿帥去換對方一個士，要看情形。（換，就是兩邊各吃掉對方一顆，誰先吃都算。）對方的卒還多的時候，帥隨時可能被卒吃，換掉不一定虧。對方的卒都沒了以後，吃得了帥的只剩將和包，拿帥換士通常就不值得。還要記得一件事：你這邊貼著吃得掉對方將的，只有[[kk=帥、兵]]。帥換掉了，對付得了將的就只剩兵，和隔子打的炮。' },

        { h: '炮' },
        { fig: 'r1' },
        { p: '炮跟別的子都不一樣：**貼著什麼都吃不了，隔一個子跳過去，卻什麼都吃得掉，連將也一樣。**跳過去吃，要合這四條：' },
        { ul: [
          '炮和要吃的子在同一條線上，也就是同一直行或同一橫列。',
          '中間剛好只有一個子，這顆叫炮台。蓋著的、誰的子都可以，像圖一。',
          '炮和炮台之間、炮台和要吃的子之間，可以有空格（圖三）。',
          '要吃的一定是對方已經翻開的子。炮台後面第一顆如果還蓋著，就打不了（連吃玩法不一樣，那一章會講）。'
        ] },
        { p: '吃掉以後，炮站進被吃的那一格（圖二）。' },
        { fig: 'r2' },
        { fig: 'r3' },
        { p: '所以**只要對方還有包，你沒有一顆子是絕對安全的。**反過來，炮自己很容易被吃：對方的子除了卒和包，[[aC.n=將、士、象、車、馬]]走到它旁邊都吃得掉它。盤面空了以後，能當炮台的子變少，炮也比較難打到子。' },

        { h: '兵' },
        { p: '兵最小，對方吃得掉它的有 [[aP.j=15]] 顆，比誰都多。可是兵吃得了將：你這邊貼著吃得掉對方將的，只有[[kk=帥、兵]]，再加上隔子打的炮。' },
        { p: '所以**要留意最後一顆吃得到對方將的子。**假如對方的將還在（蓋著的也算），你的帥、兵、炮卻只剩一顆（蓋著的也算）。這一顆一被吃，你就再也吃不了將，也就不可能把對方吃光。這時要贏，只剩一條路：把對方困到沒步可走。困不住，最好也只是平手，而且你還是可能輸。' }
      ],
      credits: [
        '暗棋研究院：刀鋒',
        '巴哈姆特：daiweare',
        '英文維基百科'
      ]
    },

    opening: {
      blocks: [
        { p: '剛學的話，可以先跳到「翻子的機率」，讀完再回來看這一章的「炮位」和「第一步翻哪裡」。' },
        { p: '開局時整個棋盤都是蓋著的子，誰也走不動，只能翻。對方想翻出子來吃你翻開的那一顆，可以翻在它旁邊，也可以翻在它的炮位（下面會講）。**哪一種比較要提防，要看你翻開的是什麼子。**' },

        { h: '炮位' },
        { fig: 'o1' },
        { p: '包要隔一個子才吃得到。開局時格子都是滿的。跟你翻開的子在同一條線上、中間隔一格的那幾格，對方只要在那裡翻出包，中間那顆子就是現成的炮台，包就打得到你這顆。**這幾格，叫作你這顆子的炮位。**盤面空出來以後，中間的空格不算，炮位會跟著變遠。' },
        { p: '對方在炮位翻出包，接下來輪到你走。可是開局四周都是蓋著的子，你的子沒有空格可以跑，下一步多半就被打掉。如果是你自己在炮位翻出對方的包，輪到他走，你的子馬上就被吃。' },
        { p: '像圖一，你第一步翻出仕，換對方走。他可以挑仕的一個炮位翻翻看：還蓋著的 [[o1.h=31]] 顆裡，有 [[cannons=2]] 顆是他的包，翻出包的機會是 [[o1.c=2/31]]，大約 [[o1.cp=6%]]。' },

        { h: '翻在旁邊，還是翻在炮位（進階，可以先跳過）' },
        { p: '假設盤上只翻開你一顆子，其他都還蓋著，輪到對方翻一格，翻完換你走。下面的表，是他翻在你這顆子旁邊時，各種結果的機會。「被吃」是指他翻出吃得掉你這顆的子，你這顆又沒地方跑。' },
        { p: '表怎麼讀：每一列是你翻開的那一顆。中間那一欄是你的子被吃的機會，越小越好；右邊那一欄是他翻出你吃得掉的子的機會，越大越好。' },
        { table: {
          head: ['你的', '你的子被吃', '翻出你吃得掉的'],
          rows: [
            ['帥', '[[lone.K.nl=5/31]]', '[[lone.K.nw=11/31]]'],
            ['仕', '[[lone.G.nl=1/31]]', '[[lone.G.nw=15/31]]'],
            ['相', '[[lone.M.nl=3/31]]', '[[lone.M.nw=13/31]]'],
            ['俥', '[[lone.R.nl=5/31]]', '[[lone.R.nw=11/31]]'],
            ['傌', '[[lone.N.nl=7/31]]', '[[lone.N.nw=9/31]]']
          ]
        } },
        { p: '他翻在炮位的話，這五種子都一樣：只有翻出他的包才打得到你，機會是 [[lone.G.sl=2/31]]。翻出別的子，你也吃不到它。' },
        { p: '兩邊一比：除了仕，他翻在旁邊，你的子被吃的機會都比翻在炮位大。可是翻在旁邊，他自己也在賭。你的[[lone.fav=帥、仕、相、俥、傌]]，旁邊翻出你吃得掉的子，都比翻出吃得掉你的多；翻出你吃得掉的，就是他丟一顆子。翻在炮位，他沒什麼好怕的。' },
        { p: '既然這樣，為什麼還是先防炮位？因為**除了帥，炮位都比旁邊好防**。防一格的辦法，是在那一格的隔壁先站好一顆你的子，這叫「顧」。他在那一格翻出吃得掉你的子，換你走，你就先把它吃掉（圖二）。' },
        { fig: 'o4' },
        { p: '炮位只怕[[gt.sp=包]]，[[gs.sp=帥、仕、相、俥、傌]]站在隔壁都顧得住。在炮位的隔壁翻，翻出這幾種子都算數（這一章最後一節會算；圖三那個局面，機會是 [[o2.g=8/30]]）。' },
        { p: '你那顆子的旁邊就比較難顧。顧的子站在你那顆子的斜對角，一次貼著它旁邊兩格。相、俥、傌旁邊怕的子比較多，它們旁邊都翻得出將，每一種都吃得掉的只有[[gs.M=帥]]。仕旁邊只怕[[gt.G=將]]，怕的不多，可是要[[gs.G=帥、兵]]才顧得住。帥是例外：帥旁邊只怕[[gt.K=卒]]，[[gs.K=仕、相、俥、傌、兵]]都顧得住。顧的那顆子自己也要小心：開局時它四周多半也是暗子，他在它旁邊翻出吃得掉它的子，它常常沒有空格可以跑。' },
        { p: '**你自己去翻旁邊那幾格更糟，因為翻完換他走。**拿帥來說（一樣只算帥這一顆翻開），你在帥旁邊翻，翻出吃得到帥的子，機會是 [[k.t=6/31]]，比他翻的 [[lone.K.nl=5/31]] 還多。多的那一顆是將。' },
        { p: '帥還要多想一層。帥丟了特別傷，對方可能就願意賭那 [[lone.K.nl=5/31]]。帥旁邊的暗子怎麼辦，「帥與兵」那一章另外講。' },
        { p: '你翻開的如果是[[lone.unfav=炮、兵]]，就反過來，他翻在旁邊比較好。他在炮旁邊翻一格，炮被吃的機會是 [[lone.C.nl=9/31]]，炮卻一顆都吃不了。他在兵旁邊翻，兵被吃的機會是 [[lone.P.nl=8/31]]，翻出被兵吃掉的子是 [[lone.P.nw=6/31]]。他翻在兵的炮位，兵被吃的機會是 [[lone.P.sl=2/31]]。他翻在炮的炮位，就換他危險了：他在那裡翻出自己的子，換你走，你的炮就隔著中間那顆打掉它（[[lone.C.sw=16/31]]）。' },

        { h: '第一步翻哪裡' },
        { p: '開局時，每一格的炮位最少 [[spMin=2]] 個、最多 [[spMax=3]] 個，只差一個。全盤 [[squares=32]] 格裡，炮位只有 [[spMin=2]] 個的有 [[spN=16]] 格，就是最上面兩列和最下面兩列。' },
        { p: '這 [[spN=16]] 格裡，旁邊有 [[nb.b2=4]] 格的只有 [[spN4=4]] 格，就是四個角各往裡斜進去一格，像圖一仕的位置。有一派主張第一步翻這裡，理由是炮位少，等盤面空出來，往 [[nb.b2=4]] 個方向都走得了。' },
        { p: '另一派主張翻角落。角落的炮位也只有 [[sp.a1=2]] 個，旁邊卻只有 [[nb.a1=2]] 格。旁邊格子少，能翻出吃得到它的子的地方就少；可是之後能走的路也少，比較容易被堵住。**兩派都有高手，這份教學還沒有數字可以判斷哪一種比較好。**' },

        { h: '對方翻出將或士：在它的炮位翻' },
        { fig: 'o2' },
        { p: '圖三，對方翻出了將，將有 [[sp.c5=3]] 個炮位。你在其中一格翻，翻出你的炮的機會是 [[o2.sg=2/30]]。將四周都是蓋著的子，跑不掉，下一步你的炮就隔著中間那顆打掉它。**翻出別的子也不會被將吃**（[[o2.sb=0]] 顆），因為那幾格不在將旁邊。對方翻出士，也是這樣算。' },
        { p: '也有人在將的旁邊翻，賭翻出你的兵，因為將吃不了兵，兵吃得了將。算一算，**壞的比好的多。**翻出兵的機會是 [[o2.ng=5/30]]。翻出你其他的子，輪到對方走，將一步就把它吃掉，機會是 [[o2.nb=10/30]]。你的子翻在這裡只有這兩種結果，沒有第三種（[[o2.nm=0]] 顆）。所以光看次數，你自己還蓋著的子裡，兵要超過一半，好的才會比壞的多。不過還要看輸贏多大：壞的那一邊，可能是你的帥被將吃掉；好的那一邊，是兵吃到將。兩邊各值多少，這份教學還沒有算，賭之前要想清楚。' },

        { h: '對方翻出包：在它旁邊翻' },
        { fig: 'o3' },
        { p: '圖四，對方翻出了包。包貼著什麼都吃不了，所以**在它旁邊翻，翻出來的子不會被它吃**（[[o3.nb=0]] 顆）。翻出來的子有三種：' },
        { ul: [
          '翻出你的子，而且吃得掉包（[[cAtt=帥、仕、相、俥、傌]]）：機會 [[o3.ng=8/30]]。包四周都是蓋著的子，跑不掉，你下一步就吃得到它。可是翻完輪到他走，他可以在包旁邊再翻一格，賭翻出吃得掉你那顆的子（「炮」那一章也有這種情形）。把他這一步也算進去（這是程式算的，看結論就好），你在包旁邊翻這一次，結果是：吃掉包、沒被吃回來，大約 [[o3.clean=21%]]；吃得到包，可是吃過去就被吃回來，大約 [[o3.trade=6%]]，等於拿那顆子換包。',
          '翻出你的子，可是吃不了包（[[cNot=炮、兵]]）：機會 [[o3.nm=7/30]]，兩顆貼著誰也吃不了誰。',
          '翻出對方的子：機會 [[o3.nt=15/30]]。'
        ] },

        { h: '自己翻出仕、相、俥或傌以後：先顧炮位（進階，可以先跳過）' },
        { p: '你的仕、相、俥或傌翻開了、炮位還蓋著（像圖一的仕），有兩種顧法（帥例外，見「帥與兵」）：' },
        { ul: [
          '直接翻炮位：只要翻出來的不是對方的包，那一格以後就不會再翻出包。可是萬一翻出的正是對方的包，輪到他走，你的子馬上被打掉。像圖三那樣兩邊各翻開一顆的時候，這個機會是 [[o2.self=2/30]]。',
          '翻炮位的隔壁：在隔壁翻出你的[[cAtt=帥、仕、相、俥、傌]]，之後對方在那個炮位翻出包，輪到你走，你就先把包吃掉（像圖二）。可是隔壁那一格如果貼著對方翻開的子，就不能這樣算。像圖三，仕上方那個炮位（圖一畫過）的隔壁，有 [[o2.gx=2]] 格貼著將。在那裡翻，等於在將旁邊翻，翻出會被將先吃的子，機會是 [[o2.nb=10/30]]。仕的炮位隔壁裡，不貼著任何翻開的子的有 [[o2.gn=3]] 格。在這幾格翻，翻出這幾種的機會是 [[o2.g=8/30]]，大約 [[o2.gp=27%]]。'
        ] },
        { p: '炮位的隔壁，也有格子貼著你那顆子（圖三仕的炮位隔壁有 [[o2.go=2]] 格）。翻那裡等於在那顆子旁邊翻，要照下一章「翻子的機率」來算。翻開的子多了以後，**挑一格能同時顧到好幾個炮位的地方翻，最省步。**' }
      ],
      credits: [
        '暗棋研究院：院長（推測即站長淘汰郎）、刀鋒',
        'PTT 暗棋板：Palen',
        'PTT 暗棋板：oscarchichun',
        'PTT 暗棋板：susaku'
      ]
    },

    cannon: {
      blocks: [
        { p: '「七種子的角色」那一章講過炮的兩個特性：隔一個子跳過去吃，吃的時候不看大小；貼著什麼都吃不了。這一章講怎麼用這兩點，也講對方有包的時候怎麼防。' },

        { h: '炮口：炮打得到的暗子' },
        { fig: 'c1' },
        { p: '圖一，你的炮四面都是蓋著的子。跟炮在同一條線上、中間隔一格的那兩格（紅色虛線圈），叫作炮口：只要在那裡翻出對方的子，炮就隔著中間那顆打得到它。這兩格跟炮自己的炮位[[c1.same=一樣]]，所以對方的包翻在這裡，也隔著同一顆子打得到你的炮。' },
        { p: '輪到你，在炮口翻一格。還蓋著的 [[c1.h=30]] 顆裡：' },
        { ul: [
          '翻出對方包以外的子：機會 [[c1.g=13/30]]。炮口四周都是蓋著的子，它沒地方跑，不管對方怎麼走，你的炮下一步都打得到它。打了以後炮會不會被吃回去，要看對方這一步怎麼走，下面講。',
          '翻出對方的包：機會 [[c1.b=2/30]]。換對方走，包隔著同一顆子先打掉你的炮。',
          '翻出你自己的子：機會 [[c1.m=15/30]]，這一步沒吃到東西。'
        ] },
        { p: '翻出對方的子以後，輪到他走。那顆子他救不走，可是他可以在炮口旁邊翻一顆，賭翻出吃得掉炮的子（[[aC.n=將、士、象、車、馬]]）。炮台也是炮口旁邊的一格。他真的翻出來的話，你的炮打過去、停在炮口，就換他吃你的炮，等於拿炮去換那一顆。圖一的炮台緊貼著炮，他要是在炮台翻出這種子，你就算不打，它下一步也會吃炮。' },
        { p: '把他這一步也算進去（他在炮口旁邊翻一格；這是程式算的，看結論就好），圖一在炮口翻一次的結果是：打得掉、炮沒被吃回去，大約 [[c1.clean=31%]]；打得到，可是打過去炮會被吃回去，大約 [[c1.trade=12%]]；翻出他的包、炮先被打掉，大約 [[c1.bp=7%]]；剩下的是翻出自己的子（[[c1.m=15/30]]）。翻出來打得到的那 [[c1.gn=13]] 顆裡，有 [[c1.gp=4]] 顆是卒。他要是在緊貼炮的那顆炮台翻出吃得掉炮的子，圖一的炮四面沒有空格，打不打都保不住，打掉至少換回一顆。他要是翻在炮口別的旁邊，**拿炮換卒通常不划算，這時寧可不打。**' },
        { p: '領先的時候要少翻、讓對方去翻（「中盤」那一章會講）。不過**炮口常常值得翻：好的還是比壞的多，只是沒有一開始看起來那麼多。**壞的那一邊丟的是炮。如果這門炮是你最後一顆吃得到對方將的子，丟了它就不只是少一顆子（「七種子的角色」）。' },

        { h: '盤面空了以後，翻炮口前至少再看這幾件事（進階，可以先跳過）' },
        { p: '**圖一的好處，全靠翻出來的子跑不掉。**盤面有了空格以後，翻之前至少先看這幾件事：' },
        { ul: [
          '炮口旁邊有沒有空格。翻出來的子往旁邊走開，就離開了炮的那條線。它要是順著那條線往後退，還是炮台後面第一顆子，照樣打得到。',
          '炮口旁邊有沒有你翻開的子。翻出來的子吃得掉它的話，輪到對方走，會先吃那一顆。吃完站到那一格，要是不在炮的那條線上，你就打不到了。',
          '炮台是誰。炮台還蓋著最好，因為翻出來的子吃不了蓋著的子。只有一個例外：蓋著的炮台緊貼著你的炮。那一格正是對方最想翻的，在那裡翻出吃得掉炮的子，炮就被貼住了。炮台如果是你翻開的子、又緊貼著炮口，就要看翻出來的子。它吃得掉炮台，會先吃炮台。吃完它站在炮台那一格，跟炮中間沒有子，炮打不到它。炮又緊貼著炮台的話，它下一步多半就吃炮（卒和包吃不了炮）。炮台如果是對方翻開的子、又緊貼著炮口，翻出來的又是你的子：炮台吃得掉它，就會先吃，例如卒吃帥。',
          '你的炮自己有沒有被盯著。對方已經有子貼著炮、吃得掉它，或是他的包已經打得到它，你花一步去翻炮口，他就先吃你的炮。',
          '對方能不能走進炮和炮台中間。炮和炮台之間有空格的話，他的子走進去，中間就變成兩顆子，炮口那顆就打不到了。'
        ] },

        { h: '用炮守住一條線' },
        { p: '作者父親的口訣說「用砲控場與保砲」。「控場」是說，**炮不吃子也有用。**炮、炮台和炮台後面幾格空格排在同一條線上的時候，對方的子一走進這幾格空格，就成了炮台後面第一顆子，你的炮打得到它。' },
        { fig: 'c2' },
        { p: '對方的子要穿過這條線，就得冒被打的險，等於你的炮守住了這幾格。**守得住的，只有炮台後面、到下一顆子之前的那幾格空格。**走進去的子如果有人保護（你打掉它，他吃得回你的炮），就變成拿炮去換它，划不划算要另外算。' },

        { h: '保炮' },
        { p: '口訣裡的「保砲」是說炮很容易丟，要護著它。對方貼著吃得掉炮的有[[aC.n=將、士、象、車、馬]]，[[aC=9]] 顆，連包算是 [[aC.j=11]] 顆（傌也是 [[aN.j=11]] 顆）；炮自己貼著卻一顆都吃不了。被貼上的時候，炮自己只能走開，或是隔一個子跳去打別的子（跳過去也就離開了）。不然就要靠你別的子，吃掉貼上來的那顆。所以：' },
        { ul: [
          '**炮旁邊最好有你自己的子，而且吃得掉貼上來的那顆**：對方吃了炮，你吃得回來，他就不敢隨便貼。',
          '**炮要有路可以退**。炮一次只能走一格。旁邊只空一格、那一格再過去也沒有空格，就是死巷：退進去，對方跟上來，炮就走不掉了（「翻子的機率」那一章講過）。要退得開，得有田字那樣能繞的空格，而且要在你還有暗子可以翻、或別的子可以走的時候，才繞得開（「翻子的機率」的圖三）。',
          '對方的卒怎麼樣都吃不了炮；包貼著吃不了，可是隔一個子打得到。'
        ] },
        { p: '炮值多少、該不該拿別的子去換對方的包，這份教學還沒有算。只知道到了殘局（盤上只剩幾顆子的時候），炮不會追子：追到旁邊也吃不了。盤上只剩你的帥和炮，對對方一顆卒：每一種擺法（子放在哪幾格）、輪到誰各算一次，你贏的只有大約 [[eg.KCp.w=1%]]。而且贏的[[eg.KCp.now=全都]]是一開始就輪到你、炮已經打得到卒的擺法；輪到對方走的話，一種都贏不了（「帥與兵」那一章有整張表）。' },

        { h: '防對方的包' },
        { p: '對方的包和你翻開的子在同一條線上、中間剛好隔一顆子（翻開的、蓋著的都算），包就打得到你。防的辦法有三種：**吃掉它、走出那條線，或是讓中間不是剛好一顆**（多一顆，或一顆都沒有）。最後一條講哪些子本來就不怕包。' },
        { ul: [
          '**能吃掉那門包就先吃**（先看吃過去那一格站不站得住）：你的炮隔一個子打它，或是已經貼著它、吃得掉它的子（[[cAtt=帥、仕、相、俥、傌]]）。',
          '走出那條線。',
          '讓中間多一顆子，變成兩顆以上。把中間那顆暗子翻開沒有用：翻開了還是一顆。',
          '站到包旁邊。已經貼著包的子，跟包中間沒有子，包打不到它；其中你的[[cAtt=帥、仕、相、俥、傌]]還吃得掉包。已經被包瞄準的子，中間還隔著炮台，通常一步走不到包旁邊，所以最好事先站好。只有一種例外：炮台是他翻開的子、緊貼著包，被瞄準的那顆也緊貼著炮台、又吃得掉它。這時吃掉炮台，就站到包旁邊了（像圖三）。站在包旁邊也有代價：你成了包的炮台，同一條線上你後面第一顆子如果是你翻開的，包就打得到它。',
          '拿掉炮台。炮台是你的子，就把它走開，要離開那條線；順著線走，它還是炮台。炮台是他的子、你又吃得掉，就吃掉它，可是要用被瞄準的那顆去吃；換別的子去吃，吃的那顆站上去，又是新的炮台。吃之前，也要看炮台旁邊有沒有他吃得回來的子。炮台拿掉以後，被瞄準的那顆自己變成炮台；它後面第一顆子如果是你翻開的，包就改打那一顆。',
          '你還蓋著的子，包打不到（經典玩法）。'
        ] },
        { fig: 'c3' },
        { p: '在一格暗子的隔壁先站好一顆你的子，對方在那一格翻出子來想吃你，換你走，你這顆子就先把它吃掉，這叫「顧」那一格。你的仕、相、俥、傌翻開以後，先顧它的炮位（「開局：翻哪裡」）。帥是例外，要先顧旁邊（「帥與兵」）。帥旁邊只怕[[gt.K=卒]]。[[gs.K=仕、相、俥、傌、兵]]站在隔壁都顧得住；站在帥的斜對角，還能一次顧兩格。所以帥的旁邊不比炮位難防。而且開局只翻開帥一顆時，他翻在帥旁邊，帥被吃的機會是 [[lone.K.nl=5/31]]，又比翻在炮位的 [[lone.G.sl=2/31]] 大。' }
      ],
      credits: [
        '作者的父親：「用砲控場與保砲」口訣',
        'PTT 暗棋板：oscarchichun',
        '英文維基百科'
      ]
    },

    kingpawn: {
      blocks: [
        { p: '帥吃不了卒，兵卻吃得了將。所以**你的帥最怕對方的卒，對方的將最怕你的兵。**這一章先講帥和兵在中盤怎麼用，再看盤上只剩帥和卒的時候。' },

        { h: '帥翻出來，先清卒' },
        { p: '作者父親的口訣說「將出先清兵」：**帥（對方的叫將）一翻出來，就要把對方的兵（卒）清掉。**帥自己吃不了卒，要靠別的子。你這邊貼著吃得掉卒的有[[aPp.n=仕、相、俥、傌、兵]]，再加上隔子打的炮。' },
        { p: '對方 [[pawns=5]] 顆卒都沒了以後，貼著吃得到帥的只剩將。對方的包還在的話，隔一個子也打得到帥。將和包也都沒了（蓋著的也算），你的帥就是對方吃不到的子。' },

        { h: '帥旁邊的暗子' },
        { p: '對方的卒還蓋著的時候，帥旁邊的每一顆暗子都可能是卒。假設只翻開帥一顆，其他都蓋著，算一算：' },
        { ul: [
          '對方在帥旁邊翻一格（你第一步翻出帥，換他翻，就是這個局面）：翻出卒、帥又跑不掉的機會是 [[lone.K.nl=5/31]]。翻出將的話，換你走，帥先吃掉它。',
          '你在帥旁邊翻一格：翻出吃得到帥的子（卒或將），機會是 [[k.t=6/31]]；翻出帥吃得掉的子，是 [[k.p=10/31]]。（這是示意：實戰裡輪到你的時候，對方也翻開了一顆，這裡先不管它，跟「翻子的機率」那一章的圖一一樣。）'
        ] },
        { p: '光看次數，翻出帥吃得掉的比較多。可是一邊是丟掉帥，一邊只是吃到一顆子，而且吃了不一定划算。翻完輪到他走，他可以在那顆子旁邊再翻一格，翻出卒或將，帥吃過去就被吃回來。這是程式算的，看結論就好：在翻出帥吃得掉的子裡，這種情況大約占 [[k.rt=20%]]。要不要在帥旁邊翻，看你多需要那一顆子。落後、需要翻出東西的時候，可以考慮；**領先的時候，不值得拿帥去抽這個籤。**' },
        { fig: 'k2' },
        { p: '換成他在帥旁邊翻，就要看帥跑不跑得掉。帥旁邊只空一格、那一格再過去也沒有空格（死巷），還不夠。像圖一，他翻出卒，輪到你走，帥退進那一格。卒跟上來，站到帥原來的格子，帥四周不是暗子就是卒，[[k.dead=走不掉]]，下一步就被吃（圖二）。' },
        { fig: 'k2b' },
        { p: '要讓帥不被卒抓到，可以這樣（不只這幾種）：' },
        { ul: [
          '留一塊能繞的空格（圖三）：帥那一格，加上它上面、右邊、右上斜對角這三格空格，排成田字（換成別的方向也一樣），卒追過來，帥就繞著田字跑。你還有暗子可以翻、或別的子可以走的時候，只靠那一顆卒[[k.loop=追不到]]。可是暗子都翻完了，你也沒有別的子可以走，他卻還有別的子可以走，帥每一步都得動，還是會被抓到。'
        ] },
        { fig: 'k3' },
        { ul: [
          '在帥的斜對角站一顆吃得掉卒的子（[[aPp.n=仕、相、俥、傌、兵]]）：他在帥旁邊、也貼著這顆子的那兩格翻出卒，換你走，你先吃掉它。斜對角一顆子只顧得到帥旁邊的兩格（圖四）。'
        ] },
        { fig: 'k4' },
        { ul: [
          '帥旁邊站著一顆吃得掉卒的子：帥退進死巷，卒跟上來、站到帥原來的格子，就貼著這顆子，換你走，你先吃掉它（圖五）。'
        ] },
        { fig: 'k5' },
        { p: '這幾種都只對「他翻」有用。你自己在帥旁邊翻出卒，換他走，卒當場就吃帥，帥旁邊有沒有空格都一樣。開局盤面擠，帥常常四面都是暗子；盤面打開一點以後，**最好在對方的卒追過來之前就把路留好。**' },
        { p: '路有兩種留法。第一種：把貼在帥旁邊的自己的子走開，或是吃掉貼著帥的對方子，空出格子。只是要空到能繞，或配上站在帥旁邊、斜對角、吃得掉卒的子。第二種：翻開帥旁邊的暗子。翻出自己的子，之後可以走開；翻出帥吃得掉的子，吃掉它就空出一格。可是這就是在帥旁邊翻，上面算的風險都在。領先的時候用第一種；落後、本來就要翻子找機會的時候，第二種才說得過去。' },

        { h: '兵盯著將' },
        { p: '你這邊貼著吃得掉對方將的，只有[[kk=帥、兵]]，再加上隔子打的炮。帥碰到將是一樣大，誰先走誰吃；**兵吃將卻不怕將，因為將吃不了兵。**' },
        { p: '對方的將翻出來以後，常有人讓兵往將那邊靠。可是兵是最小的子，對方貼著吃得掉兵的有[[aP.n=士、象、車、馬、卒]]，[[aP=13]] 顆。**兵靠過去之前，先看將旁邊有沒有這些子守著**，不然兵還沒碰到將，就先被吃了。還要看將跑不跑得掉。還有暗子時，他翻一顆就換了單雙；將旁邊有空格可以繞，兵一顆盯不住它。將旁邊的空格連不成圈（沒有田字、也沒有能繞的暗子），或路被你的子堵住，兵就盯得住它（只空一格的死巷是最常見的一種）。單雙那一套，要全部翻開以後才算（「圍捕與卡住」）。' },
        { p: '對方的將還在的時候，兵也要留著用：你吃得到將的子只有那幾種，最後一顆被吃掉以後會怎樣，「七種子的角色」那一章講過。' },

        { h: '對方只剩一顆卒' },
        { p: '對方的卒只剩最後一顆時，要不要拿你一顆子去換掉它，要看局面。如果對方的將和包也都沒了（蓋著的也算），卒一沒，你的帥就是對方吃不到的子。這時你最差是平手，只怕全部翻開以後被困到沒步可走。' },
        { p: '你領先的時候，這通常就是你要的：先保住不輸，再慢慢抓。你落後的時候，**先想清楚要平手還是要贏**：只求平手，換掉正是往平手拖；還想贏，換掉的那一顆，可能正是你追上來要用的。' },

        { h: '只剩帥和卒' },
        { fig: 'k1' },
        { p: '全部翻開以後就沒有運氣了，結果算得出來。下面的結果，都是用程式把每一種擺法（子放在哪幾格）從頭解到尾算的。算的時候「禁止長捉」是[[chaseDef=關]]的（App 的預設），而且贏的那一方都來得及在 [[drawDef=60]] 步平手之前吃到子。' },
        { p: '盤上只剩你的帥和對方一顆卒的時候，結果只看兩件事：輪到誰，和兩顆子的距離。**距離＝從這顆走到那顆最少要走幾步（只能上下左右）。**盤上只剩兩顆子時，單雙這樣看：' },
        { ul: [
          '**貼著吃得掉對方的那一顆，輪到它走時距離是單數，就追得到**；輪到對方走、距離是雙數也一樣追得到。像這裡的卒。',
          '吃不了對方的那一顆，怎樣都追不到。像這裡的帥。',
          '一樣大的兩顆（炮除外），輪到誰走時距離是單數，誰先吃到。'
        ] },
        { p: '原因是：每走一步，距離一定多一或少一，所以每走一步，距離的單數雙數就換一次。卒要吃帥，得在輪到卒走的時候貼著帥。貼著就是距離一，是單數。從輪到卒走，到下一次又輪到卒走，中間兩邊各走一步，單雙換了兩次，又換回原來那樣。所以輪到卒走時距離是單數，卒才可能貼上；是雙數，就永遠貼不上。輪到帥走、距離是雙數的話，帥走一步，換卒走時距離就變成單數，所以也一樣。' },
        { p: '結果是：輪到你走、距離是雙數，或是輪到對方走、距離是單數，帥一定會被抓到，最慢在兩邊加起來第 [[kp.max=18]] 步。其他情況，卒永遠抓不到帥，帥也吃不了卒，就是平手。圖六的距離是 [[k1.d=2]]：輪到你走，你[[k1.v0=輸]]；輪到對方走，[[k1.v1=平手]]。' },
        { p: '圖六輪到你，帥怎麼走都躲不掉。兩邊都走最好的話，其中一種下法是這樣：帥往下退一格，卒就往下跟一格，又輪到你時，距離還是 [[k1.d=2]]。帥退到最下面一列（圖七），往右躲（往左是角落，更快被抓），卒也跟過去。最後帥被趕到右下角（圖八），能走的兩格都貼著卒。' },
        { fig: 'k1b' },
        { fig: 'k1c' },
        { p: '換過來也一樣：盤上只剩你的兵和對方的將，輪到你走、距離是單數，或是輪到對方走、距離是雙數，兵就抓得到將，最慢第 [[pk.max=18]] 步。其他情況是平手。' },
        { p: '盤上除了帥，還多一顆仕、相、俥或傌，對一顆卒[[eg.KGMRNp.l=不會輸]]，對兩顆卒也[[eg.KGMRNpp.l=不會輸]]（下一節算過）。' },

        { h: '除了帥，還多一顆子（進階，可以先跳過）' },
        { p: '盤上除了帥，你還多一顆子，或是對方多一顆卒，結果就差很多。下表把每一種擺法、輪到你和輪到對方都各算一次（這是程式算的，看結論就好）：' },
        { table: {
          head: ['你的', '對一顆卒', '對兩顆卒'],
          rows: [
            ['帥', '平手 [[eg.Kp.d=50%]]，輸 [[eg.Kp.l=50%]]', '[[eg.Kpp.w=全輸]]'],
            ['帥＋仕', '贏 [[eg.KGp.w=97%]]，[[eg.KGp.l=不會輸]]', '贏 [[eg.KGpp.w=12%]]，[[eg.KGpp.l=不會輸]]'],
            ['帥＋炮', '贏 [[eg.KCp.w=1%]]，[[eg.KCp.l=不會輸]]', '[[eg.KCpp.w=贏不了]]，輸 [[eg.KCpp.ln=16]] 種擺法'],
            ['帥＋兵', '贏 [[eg.KPp.w=93%]]，輸 [[eg.KPp.l=5%]]', '贏 [[eg.KPpp.w=9%]]，輸 [[eg.KPpp.l=65%]]']
          ]
        } },
        { note: '百分比四捨五入到整數，沒寫的部分是平手。「全輸」「不會輸」「贏不了」，是指一個例外都沒有。帥＋仕換成帥＋相、帥＋俥、帥＋傌，算出來[[eg.same=一模一樣]]。帥＋炮對兩顆卒，一共 [[eg.KCpp.t=863040]] 種擺法，輸的只有表上那幾種。除了帥＋兵對兩顆卒，表上贏的一方每一次吃到子，最慢都在 [[eg.str=24]] 步以內，所以平手步數設成最短的 [[drawMin=30]] 步，結果也一樣。' },
        { p: '從表上看得出幾件事：' },
        { ul: [
          '只剩帥，對兩顆卒[[eg.Kpp.w=全輸]]，連平手都拿不到。',
          '**盤上除了帥，還多一顆仕、相、俥或傌，對一顆或兩顆卒都不會輸。**卒吃不了這顆子，你就不會被吃光。這顆子又吃得掉帥吃不了的卒。',
          '炮吃不了貼身的卒，又不會追子，所以帥＋炮幾乎贏不了。',
          '帥＋兵對兩顆卒，輸的反而多。你的兵吃得到卒，對方的卒也吃得到你的兵和帥。'
        ] }
      ],
      credits: [
        '作者的父親：「將出先清兵」口訣',
        '巴哈姆特：daiweare',
        'MistyBanqi（brianhliou）的說明文件',
        '暗棋研究院：院長（推測即站長淘汰郎）',
        '英文維基百科'
      ]
    },

    midgame: {
      blocks: [
        { p: '中盤怎麼下，**最要看的是你領先還是落後。**怎樣算領先、落後，「七種子的角色」那一章講過。中盤是開局之後、殘局之前：盤上有了空格，兩邊開始走子、吃子。這一章大多是高手的經驗，有算過的地方會寫出數字。' },

        { h: '領先時：把翻子留給對方' },
        { p: '領先的時候，你要的是局面別再變。翻子是抽籤，翻出什麼都有可能。所以**你有子可以走，就先走，把翻子留給對方**（「翻子的機率」那一章講過）。暗棋研究院的刀鋒也是這個看法：領先時亂翻，等於把翻盤的機會送給對方。' },
        { p: '不過他也可以不翻。兩邊都只走不吃、也不翻，連續 [[drawDef=60]] 步就平手，落後的一方很樂意拿到平手。你不翻，是為了等更好的吃子機會，不能一直等下去。**領先要變成贏，最後還是得吃到子。**' },

        { h: '盯暗子' },
        { fig: 'm1' },
        { p: '再進一步，可以盯著暗子：**在暗子旁邊站一顆吃得掉「他最不想翻出來的子」的子，那幾格就留給他翻。**像圖一，你的兵站在三顆暗子旁邊。輪到他走，他如果在兵旁邊任何一格翻：' },
        { ul: [
          '翻出將或卒：機會 [[m1.w=5/29]]。換你走，兵吃得掉將；卒跟兵一樣大，換你走就是你先吃。',
          '翻出吃得掉兵的子（士、象、車、馬）：機會 [[m1.t=8/29]]。輪到你走，兵只能退到上面那格空格，可是那是死巷。他跟上來，站到兵原來那一格，兵四周不是他的子就是暗子，[[m1.dead=走不掉]]。',
          '翻出他的另一個包：機會 [[m1.o=1/29]]。包貼著吃不了兵，兵也吃不了包。其他是翻出你自己的子（[[m1.own=15/29]]）。'
        ] },
        { p: '同樣這三格，假如是你自己去翻，翻完換他走，結果就差很多。翻出吃得掉兵的子，變成 [[m1.yt=12/29]]（卒也算進來，因為一樣大，換他走就是他先吃）；翻出將的只有 [[m1.yk=1/29]]。' },
        { p: '**這幾格你顧著，讓他去翻**，比你自己翻好。光看次數，他在兵旁邊翻並不吃虧：翻出吃得掉兵的有 [[m1.t=8/29]]，被兵吃掉的只有 [[m1.w=5/29]]。他最怕丟的將也算在這幾顆裡，在某一格的機會只有 [[m1.k=1/29]]。盯暗子的好處，是跟你自己翻比出來的：同樣這幾格，他翻是 [[m1.t=8/29]] 對 [[m1.w=5/29]]，你翻卻是 [[m1.yt=12/29]] 對 [[m1.yk=1/29]]。' },
        { p: '他也可以不翻這幾格，到別的地方去翻，包括兵的炮位。在那裡翻出包，就隔著中間那顆打得到兵（「開局：翻哪裡」）。盯暗子的用處，只是讓你顧著的那幾格由他去翻，你不必自己翻。' },
        { p: '高手的經驗是，兵便宜，拿兵這樣顧還划得來（兵值多少，這份教學沒有算）。換成大子去顧，先查「翻子的機率」那一章的表，看它旁邊翻出吃得掉它的子有多常見。暗子越少，而他最怕的那顆還沒翻出來，它藏在某一格的機會就越大，顧起來越划算。' },
        { p: '用什麼顧，看你想等的是哪一種：' },
        { table: {
          head: ['想等的', '用你的什麼子顧'],
          rows: [
            ['將', '[[kk=帥、兵]]（兵最便宜，將又吃不了兵）'],
            ['士', '[[gAtt=帥、仕]]'],
            ['包', '[[cAtt=帥、仕、相、俥、傌]]']
          ]
        } },
        { note: '你的炮什麼都等得到：他在炮口翻出他的哪一種子，輪到你走，炮都打得到（「炮」那一章）。這張表只看「他翻出來、輪到你走，你吃不吃得掉」。顧的那顆子自己會不會被翻出來的子吃，要另外算，像上面兵的例子。用帥去顧，旁邊也可能翻出卒，卒吃得了帥（「帥與兵」）。' },

        { h: '換子：先看換完抓不抓得到' },
        { p: '子越少，差距看起來越大，所以領先的一方常想換子。可是**換之前，先看換完剩下的子抓不抓得到對方。**舉個例子：全部翻開，盤上只剩你的傌和兵、對方的包和卒（每一種擺法、輪到誰各算一次），你贏 [[eg.NPcp.w=92%]]、平手 [[eg.NPcp.d=6%]]、輸 [[eg.NPcp.l=2%]]。拿兵去換他的卒，剩下傌對包，就成了一顆追一顆（「圍捕與卡住」那一章）。換完那一刻，輪到誰和兩顆子距離的單雙對了，就一定追得到（最慢第 [[nc.max=18]] 步）；不對，就永遠追不到，是平手。所有擺法平均起來，你贏 [[eg.Nc.w=50%]]，而且[[eg.Nc.l=不會輸]]。所以**要換，先數換完的單雙**：對了，換掉就是贏；不對，換掉就只剩平手。' },
        { p: '換完你還有兩顆吃得掉它的子，就穩多了（下一章也講）。落後的時候，先想清楚要平手還是要贏：只求平手，換子正是往平手拖。換完留著一顆他吃不到的子，最差就是平手，只怕被困死（「殘局」）。還想贏，子越少你越難追回來，換掉的那一顆可能正是你要用的，能不換就先不換。' },

        { h: '吃子的先後' },
        { p: '對方的子被你咬住，也就是它跑不掉、又吃不到你，不一定要馬上吃。**它跑不掉，晚一步吃也一樣，可以先走更急的那一步**，例如顧炮位、把被盯上的子走開。' },
        { p: '不過要先確定，它真的跑不掉、也沒人救得了。它旁邊空出路來、跑得出去，機會就沒了（只空一格、那一格再過去也沒有空格的，是死巷，你跟上去它還是走不掉）。他在旁邊翻出吃得掉你那顆的子，機會也沒了（像「炮」那一章，他在炮口旁邊翻一格，就可能換掉你的炮）。' },
        { p: '**一步同時威脅兩顆子（叫捉雙），他一次通常只救得了一顆。**可是先看他有沒有一步就同時解兩邊的走法。例如先吃掉你出手的那顆子；或是把一顆走到另一顆旁邊，互相顧著，你吃了一顆，另一顆吃得回來（另一顆要吃得掉你出手的那顆）。' },
        { fig: 'm2' },

        { h: '子的位置' },
        { fig: 'm3' },
        { ul: [
          '生根：子旁邊站著自己的子，而且這顆子吃得掉來吃它的那顆，就叫生根。被吃了吃得回來，他拿大子來吃就划不來，所以**你的大子不要落單。**可是拿小子換你的大子，他還是願意：像卒吃帥，你再吃回卒，還是他賺；包隔一個子打你的大子也一樣。',
          '別撞牆：自己的小子擋住自己大子的路，大子就走不出去。暗棋研究院的院長認為，子走得開，比多一兩顆子還重要。',
          '讓對方撞牆：擋在對方大子前面的對方小子，不急著吃，留著替你擋路。不過那顆小子是他的，他隨時可以走開；留著它，是讓他得多花一步。',
          '佔中間：中間的格子旁邊有 [[nb.b4=4]] 格，邊上 [[nb.a3=3]] 格，角落只有 [[nb.a1=2]] 格。**大子站中間走得開**；把對方的大子壓到邊角，它能走的格子就少。不過光是逼到邊角，一顆追一顆的結果不會變，要有子把它的出口堵住才鎖得住（下一章的「關廁所」）。'
        ] },

        { h: '落後時：找機會' },
        { p: '落後的時候反過來：光是走來走去，局面不會自己變好。刀鋒的心得是，**局勢不利時要主動找變化，靠翻子把局面打開。**' },
        { p: '翻也要挑地方：**別在被追的子旁邊硬翻找救兵。**它下一步就會被吃的話，先跑。只有追它的子還沒貼上來，或是它已經保不住了，才到暗子多、離對方大子遠的地方翻（「翻子的機率」）。翻一顆也是換手。換手也叫閒著，就是走一顆不相干的子，或翻一顆，讓輪到誰換過來；一追一跑的單雙會跟著換邊（「圍捕與卡住」）。翻在他大子旁邊，翻出你的子，多半先被它吃掉：像「開局」那一章在將旁邊翻，翻出會被將先吃的子有 [[o2.nb=10/30]]，翻出兵的只有 [[o2.ng=5/30]]。' }
      ],
      credits: [
        '暗棋研究院：院長（推測即站長淘汰郎）、刀鋒',
        'PTT 暗棋板：Palen',
        'PTT 暗棋板：susaku（cutekid 兩篇提問〈實戰盤面〉〈該翻哪顆〉的推文）'
      ]
    },

    trap: {
      blocks: [
        { p: '「這個遊戲在比什麼」說過，吃得掉一顆子，不一定抓得到它。這一章看全部翻開、只剩幾顆子的時候，誰抓得到誰。數字都是用程式把每一種擺法、輪到誰都解到底算出來的。算的時候「禁止長捉」是[[chaseDef=關]]的，而且贏的一方都來得及在 [[drawDef=60]] 步平手之前吃到子，或把對方困死。' },

        { h: '一顆追一顆：看單雙' },
        { p: '盤上只剩兩顆子，一顆吃得掉另一顆，另一顆吃不了它，像你的俥追對方的馬。結果跟「帥與兵」那一章的帥和卒一樣，只看輪到誰，和距離是單數還是雙數。**輪到你走、距離是單數，或輪到對方走、距離是雙數，一定追得到**，最慢第 [[rn.max=18]] 步；其他情況永遠追不到。每一種擺法都核對過，在角落、在邊上、在中間都一樣：**把它逼到角落不會改變結果。**' },

        { h: '有東西可以繞（進階，可以先跳過）' },
        { fig: 't1' },
        { p: '盤上多一格誰都不動的東西，像圖一中間那顆一直沒人翻的暗子，逃的一方就能繞著它跑。下面把這種暗子當成一格牆來算（這是程式算的，看結論就好）：不能走進去，也不會被吃。本來單雙對了一定追得到的擺法，中間有這一格，只追得到 [[eg.Rn.p1=41%]]。正中間排成方塊的四格都是這種暗子的話，只剩 [[eg.Rn.p4=25%]]。' },
        { p: '多派一顆子幫忙，差別就出來了。下表是對方一隻馬，你派不同的子去追，所有擺法裡抓得到的比例：' },
        { table: {
          head: ['你的', '空盤', '中間一格', '中間四格'],
          rows: [
            ['俥', '[[eg.Rn.w=50%]]', '[[eg.Rn.b1=20%]]', '[[eg.Rn.b4=12%]]'],
            ['俥＋兵', '[[eg.RPn.w=97%]]', '[[eg.RPn.b1=31%]]', '[[eg.RPn.b4=17%]]'],
            ['俥＋相', '[[eg.RMn.w=全贏]]', '[[eg.RMn.b1=全贏]]', '[[eg.RMn.b4=全贏]]']
          ]
        } },
        { note: '每一種擺法、輪到誰各算一次，百分比四捨五入到整數；「全贏」是指一個例外都沒有。俥、相都吃得掉馬，馬吃不了它們；兵吃不了馬，馬卻吃得掉兵。「空盤」是盤上沒有暗子擋路。「中間一格」是圖一那樣，中間一格一直沒人翻的暗子；「中間四格」是正中間排成方塊的四格都是這種暗子。' },
        { p: '從表上看得出幾件事：' },
        { ul: [
          '空盤上，第二顆子不一定要吃得掉馬。兵吃不了馬，還會被馬吃，可是有兵幫忙堵路，俥＋兵也抓得到 [[eg.RPn.w=97%]]。',
          '有東西可以繞的時候，只會堵路的第二顆子就不太夠了；**兩顆都吃得掉它，不管有沒有東西繞，都是[[eg.RMn.w=全贏]]。**',
          '反過來，**你是被追的一方，就往有東西可以繞的地方跑。**你還有暗子可以翻、或別的子可以走的時候，空格圍成的田字也繞得開（「翻子的機率」的圖三）。到了最後，暗子都翻完了、你也沒有別的子可以走的時候，四周沒有東西擋的地方繞不開。這時兩邊都只剩這兩顆，就看單雙；他還有別的子可以走，你更跑不掉。'
        ] },
        { p: '實戰裡，這些數字要打個折扣，因為那幾顆暗子隨時可能被翻開。翻一顆暗子算走了一步，卻沒動盤上任何一顆子，單雙就換邊；翻出來的子也會加入。圖一中間那顆，照子數算一定是他的[[t1.h=卒]]，誰需要多走一步，都可以去翻它。這張表只說明有東西可以繞會差多少，並不是實戰的勝率。' },

        { h: '一顆追兩顆' },
        { p: '全部翻開、盤上只剩你一顆俥和對方兩隻馬（都吃不了俥）的時候，你兩隻都吃到的擺法只有 [[eg.Rnn.w=5%]]。**他有兩顆子可以輪流走，被追的那隻就不必被逼著走錯。**' },

        { h: '兩顆圍一顆' },
        { p: '**要吃掉對方一顆會跑的子，最好派兩顆：一顆追、一顆堵。**像圖二，盤上只剩你的俥和他的馬，單雙不對，只靠俥追不到。圖三一樣輪到你，只多派一顆相：相往左走一格貼住馬，馬只好走開，可是它能走的格子都貼著俥，走到哪裡都被吃。' },
        { fig: 't5' },
        { fig: 't6' },
        { p: '盤面空的時候，第二顆只要能幫忙堵路就好。旁邊有東西可以繞的時候，第二顆最好也吃得掉它。你領先、子多的時候，靠這個把優勢變成吃子。你落後、子少的時候就反過來：讓你的子待在有東西可以繞的地方，別讓他湊出兩顆來圍。' },

        { h: '困住和死巷' },
        { ul: [
          '**別走進死巷**。只空一格、那一格再過去也沒有空格，就是死巷（「翻子的機率」）。一格寬、只有一頭出得去的窄路，再長也是一樣：走進去以後只能原路退，出口一被堵住就出不來。',
          '把對方的子困住，它就幫不了忙，不一定急著吃。可是困住的子還算他的：你要吃光他，它最後還是得吃掉；它也還能當炮台。困住的是包更要小心：包不用走，隔一顆子照樣打得到你。',
          '被追的子想翻開旁邊的暗子，打通一條退路。這樣可能翻出救兵，也可能翻出吃得掉它的子。而且翻完是輪到對方走，它下一步本來就會被吃的話，翻完多半就被吃了。**還跑得掉就先跑**；真要翻，先數一數還蓋著什麼（「翻子的機率」）。',
          '跑不掉的子，就讓它當誘餌。引對方的大子追著它，離開你主要的那幾顆子，或追進出不來的地方，替別的子多爭取幾步。能順便換掉他一顆就換。'
        ] },

        { h: '關廁所：用一樣大的子把它釘住' },
        { fig: 't2' },
        { p: '**一樣大的兩顆子（炮除外），誰先貼上去誰就被吃。**圖四，對方的將在角落，你的帥站在它的斜對角。將能走的 [[t2.ex=2]] 格，[[t2.all=全都]]貼著你的帥，走出去就被帥吃。這種把對方的子關在角落、讓它出不來的下法，俗稱「關廁所」。' },
        { p: '**鎖是兩邊的。**你的帥能走的 [[t2.myn=4]] 格裡，有 [[t2.myc=2]] 格也貼著將，走過去就換將吃你。盤上如果只剩這兩顆，輪到對方走，你[[t2.v1=贏]]，因為將怎麼走都會被吃。輪到你走，你反而[[t2.v0=輸]]：帥只能先離開，單雙換了邊，最後是將追到帥。實戰盤上還有別的子，鎖住以後，比的就是誰在別的地方，還有不會送掉子的步可以走。' },
        { fig: 't3' },
        { p: '將在邊上，光靠帥擋不住它每一條路。圖五，將在左邊的邊上，帥一樣站在斜對角。將能走的 [[t3.ex=3]] 格裡，貼著帥的只有 [[t3.cov=2]] 格，另一格走出去不會馬上被吃。要讓它每一步都會被吃，那一格得另外有子堵住。盤上真的只剩這兩顆的話，結果還是看單雙（「殘局」）。' },
        { ul: [
          '用帥去鎖，先看對方還有沒有卒：卒吃得了帥，他可以派卒來把帥趕走。用仕去鎖士，卒就趕不走它；對方貼著吃得掉仕的只有[[aG.n=將、士]]，先看他的將還在不在。',
          '釘住的子跑不了，最好給炮打：你的炮只要走到同一條線上、中間隔一顆子，就打得到它。反過來，你那顆為了鎖它而不能動的帥，也容易被對方的包打。'
        ] },

        { h: '被困死' },
        { fig: 't4' },
        { p: '全部翻開以後，輪到你時一步都不能走，就輸了。**最容易被困死的是炮**，因為它貼著什麼都吃不了，被吃不了它的子貼住就走不開。圖六，輪到對方走，他把右邊那顆卒往左走一格，貼到炮的右邊。卒吃不了炮，炮也吃不了貼著的卒；炮往上、往右跳，後面都沒有子可以打。輪到你時一步都不能走，你就[[t4.v1=輸]]了。同一個局面要是輪到你走，炮還有右邊那格可以走，結果是[[t4.v0=平手]]。' },
        { p: '**只靠困住也能贏。**全部翻開、只剩你四顆兵對對方一門包的時候，兵貼著吃不了包，你還是贏 [[eg.PPPPc.w=90%]]，而且[[eg.PPPPc.l=不會輸]]。全靠把包圍到沒步可走。這種贏法很慢，在 App 預設的 [[drawDef=60]] 步內來得及；平手步數設得比較短的話，這份教學沒有另外算。' }
      ],
      credits: [
        'PTT 暗棋板：oscarchichun',
        'PTT 暗棋板：Palen',
        '暗棋研究院：院長（推測即站長淘汰郎）',
        'Mistboard：車馬卒對車馬的殘局',
        '英文維基百科'
      ]
    },

    endgame: {
      blocks: [
        { p: '**全部翻開以後就沒有運氣了：盤上剩哪些子、輪到誰，結果就定了。**這一章的數字，都是用程式把每一種擺法從頭解到尾算的。這種把每一種擺法的結果先算好的程式，叫殘局庫。殘局庫只算經典玩法、沒有暗子的局面，算的時候「禁止長捉」是[[chaseDef=關]]的（App 的預設）。沒有另外寫的話，贏的一方都來得及在 [[drawDef=60]] 步平手之前吃到子，或把對方困死。擺法太多算不完，這裡只寫算過的那幾組，和盤上只剩三顆以內的全部擺法。' },

        { h: '還有暗子的時候' },
        { p: '**只要盤上還有暗子，下面講的單雙和閒著都先別算。**（閒著也叫換手：走一顆不相干的子，或翻一顆，讓輪到誰換過來。下面會講。）翻一顆就是走了一步，卻沒有動任何一顆子，單雙就換了邊；翻出來的子還會加入。最後幾顆暗子，先看「未翻」欄，數一數它們可能是什麼，再翻（「翻子的機率」）。' },

        { h: '先數吃不到的子' },
        { p: '假如對方的子（他還蓋著的也算）都吃不了你的某一顆子：貼著吃不了，他也沒有包。（有包的話，包可能走到線上、隔一顆子打它；只有盤上只剩兩顆子、沒有炮台時，包才打不到。）**這樣你就不會被吃光，最差是平手；唯一的輸法，是輪到你時一步都不能走。**盤上只剩三顆以內的每一種擺法都算過：有一顆對方吃不到的子，輸的只有 [[uc.l=20]] 種擺法，[[uc.who=全是]]你只剩一門炮、被他兩顆卒困死（「圍捕與卡住」的圖六）。子多的時候，自己的子也可能把自己的路堵死，要另外留意。' },
        { p: '有兩種對方吃不到的子就更好：盤上三顆以內的擺法[[uc.two=全贏]]；四顆的，像仕＋相對兩顆卒，也[[eg.GMpp.w=全贏]]。兩門炮不算兩種：炮不會追子，兩門炮對一顆卒只贏 [[eg.CCp.w=2%]]。' },
        { p: '對方吃得掉你某一顆子的，只剩最後一顆的時候，先把它吃掉。這樣你那顆子，他就再也吃不到了（「帥與兵」）。例如將和包都沒了（他還蓋著的也算），帥只怕最後一顆卒。要拿你一顆子去換掉它的話，落後時先想清楚要平手還是要贏：只求平手，換掉正是往平手拖；還想贏，換掉的那一顆可能正是你要用的。' },
        { fig: 'e2' },
        { p: '反過來，也要找出你吃不到的對方子。他有一顆子，你剩下的子都吃不了它，你就吃不光他，子再多也一樣。圖一，你有俥和傌，他只剩一個士。俥、傌都吃不了士，這一盤是[[e2.v=平手]]。俥＋傌對一個士，每一種擺法你都[[eg.RNg.w=贏不了]]。還有 [[eg.RNg.l=5%]] 的擺法你會輸，因為士吃得掉俥和傌。所以**換子之前，先看換完以後，他剩下的每一顆子你還吃不吃得到。**' },

        { h: '一樣大的兩顆子：看單雙' },
        { p: '盤上只剩兩顆一樣大的子，誰貼上去誰被吃。結果只看輪到誰和距離（從這顆走到那顆最少要走幾步，算法見「帥與兵」）：**輪到你走、距離是單數，你一定吃得到；距離是雙數，你一定被吃**，沒有平手。帥對將、仕對士、相對象、俥對車、傌對馬、兵對卒都逐一核對過，最慢第 [[mut.max=18]] 步。兩門炮例外：貼著吃不了對方，盤上又沒有別的子當炮台，[[eg.Cc.d=全是平手]]。' },
        { fig: 'e1' },
        { p: '這時候多一顆不相干的子，就能把單雙換過來。圖二，你的俥和他的車隔一格：從俥走到車那一格要 [[e1.d=2]] 步，所以距離是 [[e1.d=2]]。輪到你。盤上只有這兩顆的話，俥怎麼走，單雙都換到對他有利的那邊，你[[e1.v0=輸]]。多了右上角那顆兵就不一樣：兵往下走一格，換他走，距離還是 [[e1.d=2]]（圖三）。這下換成他怎麼走都不對，你[[e1.v1=贏]]。**這種走一顆不相干的子、讓輪到誰換過來的一步，叫「閒著」，也叫換手。**' },
        { fig: 'e3' },
        { p: '每一種「輪到你、距離雙數」本來會輸的俥對車，都加一顆兵試過：兵放在哪裡都行，只要不貼著車，[[tempo.all=全都]]變成你贏。換成帥對將、仕對士、相對象、傌對馬、兵對卒，本來會輸的擺法加一顆不貼著他那顆的兵，也[[tempo.every=全都]]變成你贏。俥＋兵對車，所有擺法你贏 [[eg.RPr.w=93%]]。反過來，他多一顆卒，俥對車＋卒，你只贏 [[eg.Rrp.w=5%]]、輸 [[eg.Rrp.l=93%]]。' },

        { h: '炮在殘局' },
        { p: '炮貼著什麼都吃不了，又不會追子：要打到子，得剛好有一顆子當炮台、目標又剛好站在線上。全部翻開以後，這種機會不多。帥＋炮對一顆卒只贏 [[eg.KCp.w=1%]]（「帥與兵」），兩門炮對兩顆卒[[eg.CCpp.w=贏不了]]。' },
        { p: '**炮身邊要有一顆走得過去吃的子。**炮＋兵對一顆卒，贏 [[eg.CPp.w=95%]]，而且[[eg.CPp.l=不會輸]]：卒吃不了炮，兵又吃得掉卒。' },
        { p: '有炮的殘局也可能拖很久。仕＋炮對象＋包，贏的一方最慢要 [[eg.GCmc.max=101]] 步才吃到第一顆子。每一種擺法、輪到誰各算一次，分得出輸贏的擺法裡，大約有 [[eg.GCmc.over=11%]] 中間要連續超過 [[drawDef=60]] 步沒有人吃子。這些照殘局庫算是贏，實戰卻會先變平手。' },

        { h: '領先怎麼收' },
        { ul: [
          '先數步數：沒吃沒翻連續 [[drawDef=60]] 步就平手，快到的時候對局畫面會提醒。追不到的子，追再久也只會變平手；**要贏，就要在步數到之前吃到子。**',
          '換子之前先算兩件事：換完他剩下的子你還吃不吃得到（上面的圖一），換成一顆對一顆時單雙對不對（「中盤」的換子）。',
          '高手的經驗：**把他能走閒著的子先換掉**，讓他沒有不相干的步可以走；最後比的常常就是誰還有閒著。',
          '要吃掉會跑的子，派兩顆去圍（「圍捕與卡住」）。'
        ] },

        { h: '落後怎麼守' },
        { ul: [
          '**保住一顆他吃不到的子**（他還蓋著的也算）：只要它不被困死，你就不會輸。',
          '拖到平手：連續 [[drawDef=60]] 步沒吃沒翻，或同一個盤面出現第 [[rep=3]] 次，都是平手。被追的子往有東西可以繞的地方跑，別讓他湊出兩顆來圍（「圍捕與卡住」）。',
          '**留一顆能走閒著的子**：上面俥對車＋卒的例子，多一顆子的那一方幾乎都贏。',
          '開了「禁止長捉」的話要小心。你一直追他的子來拖步，他又不是每一步都在追你，你追回已經出現過的盤面時，那一步會被擋下，要換一步走。要是那正是你唯一能走的一步，盤上也沒有暗子可以翻，又沒有剛好符合平手的條件，這時就當作你沒步可走，判你輸（「這個遊戲在比什麼」）。這一章的數字，都是照這一項關著算的。'
        ] }
      ],
      credits: [
        'Mistboard：車馬卒對車馬的殘局',
        '暗棋研究院：教戰守則、術語解說'
      ]
    },

    chain: {
      blocks: [
        { p: '連吃玩法（開始頁的玩法選「連吃」）比經典玩法多兩件事：**吃掉一顆子以後，同一顆子可以接著吃；還可以直接攻擊蓋著的子。**這份教學其他章都照經典玩法，這一章講連吃玩法改變了什麼。我們沒有找到講連吃玩法技巧的文章，下面都是照規則推出來、再用 App 的規則程式算的。沒有高手的經驗可以對照，所以這一章寫得短。' },

        { h: '規則' },
        { ul: [
          '接著吃：吃掉一顆以後，同一顆子可以再吃，方向不限、次數不限，也可以隨時按「停在這裡」。沒東西可以吃了，就自動結束。中途不能換別的子、不能翻子，也不能走到空格。這一手一開始就走到空格的話，這一手就結束。',
          '攻擊暗子：你這邊翻開的子，可以去吃旁邊一顆蓋著的子。那顆子先翻開：是它吃得掉的對方子，就吃掉、站過去，還能接著吃。翻出自己的子，或是它吃不了的子，翻開的子留在原地，你的子不動，這一手結束。',
          '炮隔一個子攻擊暗子，翻出對方的子不管多大都吃掉；炮貼著的暗子，它[[cadj=不能]]攻擊（圖一）。',
          '**接著吃的一整串，只算一手。**只要有吃子或翻開子（攻擊失敗也翻開了一顆），平手的步數就重新算。'
        ] },
        { fig: 'ch2' },

        { h: '攻擊和翻子比' },
        { p: '只翻開你一顆子、其他都蓋著的時候（示意：實戰裡輪到你攻擊之前，對方也翻開了一顆，這裡先不管它），拿它攻擊旁邊一格（炮是隔一個子的那一格），結果是這樣：' },
        { table: {
          head: ['你的', '吃到', '失敗，翻出吃得掉它的', '其他'],
          rows: [
            ['帥', '[[atk.K.w=11/31]]', '[[atk.K.l=5/31]]', '[[atk.K.o=15/31]]'],
            ['仕', '[[atk.G.w=15/31]]', '[[atk.G.l=1/31]]', '[[atk.G.o=15/31]]'],
            ['相', '[[atk.M.w=13/31]]', '[[atk.M.l=3/31]]', '[[atk.M.o=15/31]]'],
            ['俥', '[[atk.R.w=11/31]]', '[[atk.R.l=5/31]]', '[[atk.R.o=15/31]]'],
            ['傌', '[[atk.N.w=9/31]]', '[[atk.N.l=7/31]]', '[[atk.N.o=15/31]]'],
            ['炮', '[[atk.C.w=16/31]]', '[[atk.C.l=0/31]]', '[[atk.C.o=15/31]]'],
            ['兵', '[[atk.P.w=6/31]]', '[[atk.P.l=8/31]]', '[[atk.P.o=17/31]]']
          ]
        } },
        { note: '一樣大的算在「吃到」，因為是你攻擊，你先吃。「其他」是翻出自己的子，或貼著時兩顆誰也吃不了誰的子（兵那一列多了包）。炮隔一個子攻擊，翻出對方的子一定吃到，失敗只會是翻出自己的子。' },
        { p: '**想在自己的子旁邊翻（炮除外），就改成拿它攻擊那一格。**跟「翻子的機率」那一章自己在旁邊翻比一比就知道。翻出吃不了的子，攻擊跟翻子的結果一樣。翻出吃得掉的子，翻子要等下一步，他可能先跑，一樣大的還是他先吃；攻擊卻是當場吃掉，還能接著吃。帥、仕、相、俥、傌、兵[[atk.dom=都是這樣]]：吃到的跟翻子時一樣多或更多，被吃的跟翻子時一樣多或更少。' },
        { p: '不過攻擊成功，你的子一定要站進那一格。停下來以後換他走，要看的是你最後停的那一格。攻擊之前先看那一格：它要是貼著他翻開、吃得掉你這顆的子，或是在他包的線上，成功了也會被吃回去。攻擊失敗、翻出吃得掉你的子更糟。他吃掉你那顆以後，[[atk.ram=還能接著攻擊]]旁邊的暗子；翻出你的子、他又吃得掉，就一路吃下去，你丟的不一定只有一顆。' },
        { p: '表上也看得出來，**拿小子去攻擊（炮除外：炮攻擊不會失敗被吃），不見得比較划算**。兵去攻擊，吃到的只有 [[atk.P.w=6/31]]，失敗被吃的有 [[atk.P.l=8/31]]；仕去攻擊，吃到 [[atk.G.w=15/31]]，被吃的只有 [[atk.G.l=1/31]]。小子丟了損失小，可是丟的機會大、吃到的少，兩件事要一起算。' },

        { h: '生根要打折' },
        { fig: 'ch1' },
        { p: '經典玩法裡，子生根了（旁邊站著吃得掉來吃它的自己的子），被吃了吃得回來（「中盤」的生根）。連吃玩法裡，他用跟保護的那顆一樣大的子來吃，吃完還可以接著把保護的那顆也吃掉。圖二，他的車吃掉你的傌：經典玩法，你的俥[[ch1.cl=吃得回來]]；連吃玩法，他的車[[ch1.ch=接著吃掉]]你的俥。保護的那顆，至少要是他來吃的那顆貼著吃不了的子。就算這樣，他吃完還可以接著攻擊那一格旁邊的暗子，攻擊成功就站到別格，你吃不回來。像圖二把俥換成仕：車吃掉傌以後吃不了仕，停下來的話，仕吃得回來；可是車接著攻擊傌那一格旁邊的暗子，成功的機會是 [[ch1.esc=10/29]]。**那一格旁邊還有暗子時，這種保護就要打折扣。**他的包隔一個子也還是打得到。' },

        { h: '領先和落後' },
        { p: '攻擊跟翻子一樣是抽籤，只是抽到好籤時吃得比較快。領先的時候，經典玩法的經驗是有子可以走就先走、把翻子留給對方（「中盤」）。連吃玩法沒有人算過這一條，而且多了一件事：**你蓋著的子不再安全**。他翻開的子貼著的暗子（包是隔一個子的暗子），他都能拿那顆子去攻擊；翻出你的子、他又吃得掉，就當場吃掉。你真的要翻自己子旁邊的暗子，就改成拿那顆子攻擊（先照上面，看那一格站不站得住）。落後的時候要找機會，攻擊吃得到就當場吃到，還能接著吃，比在旁邊翻快。' },

        { h: '別章的說法，到了連吃玩法' },
        { ul: [
          '經典玩法裡，蓋著的子是安全的。連吃玩法裡，他翻開的子貼著的暗子，都能被攻擊（包另外算，見下一條）：翻出你的子、他又吃得掉，就當場吃掉，還能接著吃。',
          '你還蓋著的子，他的包也打得到：包隔一個子攻擊，翻出你的子就吃掉。「炮」那一章說的「你還蓋著的子，包打不到」只在經典玩法成立。',
          '殘局庫只算經典玩法。全部翻開以後，連吃玩法一步可以吃好幾顆，**前面幾章殘局的數字不一定成立。**'
        ] }
      ]
    },

    // 口訣總表：每一條＝小標（那一句）＋條列：「意思：」開頭、可以有「成立：」「不成立：」，最後一行「算過」或「經驗」開頭、寫在哪一章（「章名」）。
    //   數字一律用原來那一章的 CALCS id（同一個算法）；作者父親的四句照原句，其他各句是我們自己的話。各章刪掉或改正過的教學稿說法不收
    rhymes: {
      blocks: [
        { p: '前面各章的重點，這裡各用一句話收起來，照章節的順序排。每一條寫四件事：意思、什麼時候成立、什麼時候不成立，和在哪一章細講。「成立」就是這句話說得通、可以照著做的時候；「不成立」就是說不通、要小心的時候。' },
        { p: '最後一行標「算過」的，那一章有用程式算出來的數字或結果撐著；標「經驗」的，是高手的經驗或照規則推出來的建議，沒有人量過照做能多贏多少。' },
        { p: '標了「作者父親的口訣」的四句照原句寫；其他各句是我們自己濃縮的說法，不是哪一位高手的原句。文中的數字跟原來那一章用同一個算法，一起核對過。' },

        { h: '翻開仕相俥傌，先顧炮位' },
        { ul: [
          '意思：對方的包翻在你那顆子的炮位（同一條線上、中間隔一格），中間那顆就是現成的炮台。**在炮位的隔壁先站好一顆吃得掉包的子**，他在那裡翻出包，換你走，你先吃掉它。',
          '成立：你翻開的是仕、相、俥、傌。炮位只怕[[gt.sp=包]]，[[gs.sp=帥、仕、相、俥、傌]]站在隔壁都顧得住；相、俥、傌旁邊怕的子比較多，顧得住的只有[[gs.M=帥]]；仕旁邊只怕[[gt.G=將]]，可是要[[gs.G=帥、兵]]才顧得住。',
          '不成立：帥例外。帥旁邊只怕[[gt.K=卒]]，[[gs.K=仕、相、俥、傌、兵]]都顧得住。你翻開的如果是[[lone.unfav=炮、兵]]，對方翻在旁邊反而對他比較好。',
          '算過，見「開局：翻哪裡」。'
        ] },

        { h: '他翻出將或士，到它的炮位翻' },
        { ul: [
          '意思：**在將（或士）的炮位翻，翻出你的炮，下一步就隔子打掉它**；翻出別的子，也不會被它吃（[[o2.sb=0]] 顆）。開局那一章的圖三，翻出炮的機會是 [[o2.sg=2/30]]。',
          '成立：它四周都是暗子，跑不掉。',
          '不成立：盤面空出來以後，中間的空格不算，炮位會跟著變。那一章只算了它四周都是暗子的局面。它旁邊有空格的話，翻完換他走，它可能先走開，這種情況沒有算。在將的旁邊賭兵，翻出兵是 [[o2.ng=5/30]]，翻出會被將先吃的子是 [[o2.nb=10/30]]，次數上壞的比好的多；兩邊各值多少，還沒有算。',
          '算過，見「開局：翻哪裡」。'
        ] },

        { h: '他翻出包，到它旁邊翻' },
        { ul: [
          '意思：**包貼著什麼都吃不了，在它旁邊翻出的子不會被它吃**（[[o3.nb=0]] 顆）。翻出你的[[cAtt=帥、仕、相、俥、傌]]，機會 [[o3.ng=8/30]]，下一步吃得到它。把他接下來那一步（在包旁邊再翻一格）也算進去：吃掉包、沒被吃回來，約 [[o3.clean=21%]]；吃過去會被吃回來，約 [[o3.trade=6%]]。',
          '成立：包四周都是暗子，跑不掉。',
          '不成立：那一章只算了包四周都是暗子的局面；包旁邊有空格的話，翻完換他走，包可能先走開，這種情況沒有算。',
          '算過，見「開局：翻哪裡」。'
        ] },

        { h: '象邊無鬼（作者父親的口訣）' },
        { ul: [
          '意思：**相旁邊比較敢翻。**開局只翻開一顆相時，對方 [[opp1=16]] 顆子翻在它旁邊，貼著吃得到它的只有 [[m.tn=5]] 顆，機會約 [[m.tp=16%]]；其他 [[m.pn=11]] 顆都是它吃得掉的。仕旁邊更穩，只怕 [[g.tn=3]] 顆。',
          '成立：開局盤面擠，翻出來的子沒地方跑。',
          '不成立：相旁邊還是有危險。相四周 [[ringN1=4]] 格都翻開，至少碰到一顆吃得到它的，機會約 [[mring=52%]]，差不多一半。盤面空了以後，翻出它吃得掉的子，對方也會先走開。',
          '算過，見「翻子的機率：翻在誰旁邊」。'
        ] },

        { h: '馬邊不算本（作者父親的口訣）' },
        { ul: [
          '意思：**傌本來就是小子，在它旁邊翻，被吃了損失不大**。翻出對方的包或卒，傌吃得掉，還有得賺。',
          '成立：你願意拿傌去冒這個險。',
          '不成立：這句只說損失小，沒說被吃的機會小。傌旁邊翻出吃得掉它的子，機會約 [[n.tp=29%]]，跟炮一樣，比相旁邊的 [[m.tp=16%]] 高得多。連吃玩法裡，想在傌旁邊翻，就直接拿傌攻擊那一格。',
          '算過，見「翻子的機率：翻在誰旁邊」「連吃玩法」。'
        ] },

        { h: '帥旁邊少翻' },
        { ul: [
          '意思：翻在帥旁邊，翻出卒或將的機會是 [[k.t=6/31]]；帥四面都是暗子時，這 [[ringN=4]] 格裡至少藏著一顆卒的機會約 [[ring=52%]]，差不多一半。**帥丟了特別傷。**',
          '成立：對方的卒或將還蓋著。你自己翻，翻出卒或將（[[k.t=6/31]]），翻完換他走，帥旁邊有沒有空格都一樣當場被吃。換成他翻在帥旁邊，帥旁邊只空一格、那一格再過去也沒有空格（死巷），卒跟上來帥就[[k.dead=走不掉]]。',
          '不成立：對方的卒和將都沒了（蓋著的也算），帥旁邊就翻不出貼著吃得到它的子。他翻的時候，帥有田字能繞（你還有暗子可以翻、或別的子可以走的時候），或是帥旁邊、斜對角站著吃得掉卒的子，就沒那麼怕。落後、需要翻出東西的時候，自己翻也可以考慮。',
          '算過，見「翻子的機率：翻在誰旁邊」「帥與兵」。'
        ] },

        { h: '翻開一顆，重數一次' },
        { ul: [
          '意思：上面的機會只算剛開局。**每翻開一顆、每吃掉一顆，還蓋著的子就變了，要重新數**，「未翻」欄都幫你數好了。像翻子那一章的圖四，仕旁邊翻出吃得到它的子，機會已經是 [[d4.tn=0]]；翻出它吃得掉的，從開局的 [[g.pp=42%]] 變成約 [[d4.pp=46%]]。最後幾顆暗子，也是先數再翻。',
          '成立：數的是翻在旁邊、貼著吃這一種危險。',
          '不成立：對方的包隔一個子照樣打得到，翻開的子也可能走過來，這些不在這個機會裡。',
          '算過，見「翻子的機率：翻在誰旁邊」。'
        ] },

        { h: '領先少翻，落後多翻' },
        { ul: [
          '意思：翻子是抽籤。**領先時有子可以走就先走，把翻子留給對方；落後時光走等不到機會，要翻子把局面打開。**',
          '成立：領先時不翻，是為了等更好的吃子機會。',
          '不成立：兩邊都只走不吃、也不翻，連續 [[drawDef=60]] 步就平手，正合落後那一方的意；領先要變成贏，最後還是得吃到子。',
          '經驗，見「翻子的機率：翻在誰旁邊」「中盤」。'
        ] },

        { h: '被追的時候，到遠處翻' },
        { ul: [
          '意思：**自己的子被對方的大子追，不要在它旁邊硬翻找救兵；到暗子多、離對方大子遠的地方翻**，另外打開一塊地方。翻在他大子旁邊，翻出你的子多半先被它吃：像在將旁邊翻，翻出會被將先吃的子有 [[o2.nb=10/30]]，翻出兵的只有 [[o2.ng=5/30]]。',
          '成立：追它的子還沒貼上來，這一步不跑也不會被吃；或是它已經保不住了，這時讓它當誘餌（下面「跑不掉的子當誘餌」）。',
          '不成立：它下一步就會被吃、又還跑得掉，就先跑，這時到遠處翻等於送掉它。翻一顆也是換手，一追一跑的單雙會換邊（下面「一對一，看單雙」）。',
          '經驗，見「翻子的機率：翻在誰旁邊」「中盤」。'
        ] },

        { h: '用砲控場與保砲（作者父親的口訣）' },
        { ul: [
          '意思：控場是炮、炮台和炮台後面幾個空格在同一條線上，**對方的子走進那幾格，就成了炮台後面第一顆子，你的炮打得到它。**保炮是因為炮自己貼著一顆都吃不了，對方貼著吃得掉它的卻有 [[aC=9]] 顆，連包是 [[aC.j=11]] 顆；**炮旁邊要有吃得回來的自己的子，也要有空格可以退。**',
          '成立：守得住的，只有炮台後面、到下一顆子之前的空格。',
          '不成立：走進去的子有保護（你打掉它，他吃得回你的炮），就變成拿炮換它。炮值多少、該拿什麼去換對方的包，這份教學還沒有算。',
          '經驗，見「炮」。'
        ] },

        { h: '炮口常值得翻' },
        { ul: [
          '意思：**跟炮在同一條線上、中間隔一格的暗子是炮口，在那裡翻出對方包以外的子，它跑不掉，下一步就打得到。**把對方接下來那一步（在炮口旁邊翻一格）也算進去，炮那一章的圖一：打得掉、炮也沒事，約 [[c1.clean=31%]]；打得到，可是炮會被吃回去，約 [[c1.trade=12%]]；翻出包、炮先被打掉，約 [[c1.bp=7%]]；其他是翻出自己的子。',
          '成立：炮口四周都是暗子，你的炮自己也沒被盯著。',
          '不成立：盤面空了以後，翻之前要先看幾件事（「炮」那一章列了五件），例如：炮口旁邊有空格，翻出來的子會走開。炮口旁邊有你翻開、它吃得掉的子（炮台也算），它會先吃那一顆。他的子走得進炮和炮台中間，就擋掉這一炮。',
          '算過，見「炮」。'
        ] },

        { h: '將出先清兵（作者父親的口訣）' },
        { ul: [
          '意思：**帥（對方的叫將）一翻出來，就要把對方的兵（卒）清掉。**帥自己吃不了卒，要靠[[aPp.n=仕、相、俥、傌、兵]]，或隔子打的炮。殘局算得出來：盤上只剩帥，對兩顆卒[[eg.Kpp.w=全輸]]。',
          '成立：卒都清掉，對方的將和包也都沒了（蓋著的也算），你的帥才是對方吃不到的子。',
          '不成立：只清卒不夠，對方的將和包還在，帥照樣會被吃。將和包也都沒了，換掉最後一顆卒就是往平手拖：只求平手，這正是你要的；你落後又還想贏的時候，拿去換掉最後一顆卒的那顆子，可能正是你追上來要用的。',
          '算過，見「帥與兵」。'
        ] },

        { h: '兵盯著將' },
        { ul: [
          '意思：**將吃不了兵，兵吃得了將。**對方的將翻出來以後，可以讓兵往將那邊靠。',
          '成立：將旁邊沒有吃得掉兵的子守著，而且將旁邊的空格連不成圈（沒有田字、也沒有能繞的暗子；只空一格的死巷是最常見的一種），或路被你的子堵住。',
          '不成立：還有暗子時，他翻一顆就換了單雙，將旁邊有空格可以繞，兵一顆盯不住它。兵是最小的子，對方貼著吃得掉它的有[[aP.n=士、象、車、馬、卒]]，[[aP=13]] 顆，兵還沒碰到將就可能先被吃。你吃得到將的子只剩最後一顆時，要先留住它。',
          '經驗，見「帥與兵」「七種子的角色」。'
        ] },

        { h: '一對一，看單雙' },
        { ul: [
          '意思：**全部翻開、盤上只剩兩顆子，結果只看輪到誰，和距離（從這顆走到那顆最少要走幾步，算法見「帥與兵」）是單數還是雙數。**一顆追一顆，單雙對了一定追得到，最慢第 [[rn.max=18]] 步，不對就永遠追不到；一樣大的兩顆，輪到你、距離單數你吃到，雙數你被吃，最慢第 [[mut.max=18]] 步。',
          '成立：全部翻開，盤上真的只剩這兩顆。在角落、邊上、中間都一樣，把它逼到角落不會改變結果。',
          '不成立：還有暗子時，翻一顆就換了單雙。盤上中間多一格誰都不動的東西可以繞，單雙對了也只追得到 [[eg.Rn.p1=41%]]。多一顆能走閒著的子，單雙可以換過來（下面「多一步閒著」）。兩門炮[[eg.Cc.d=全是平手]]。',
          '算過，見「帥與兵」「圍捕與卡住」「殘局」。'
        ] },

        { h: '盯暗子' },
        { ul: [
          '意思：**在暗子旁邊站一顆吃得掉「他最不想翻出來的子」的子，那幾格讓他去翻。**中盤那一章的圖一，同樣兵旁邊的三格，他翻：翻出吃得掉兵的 [[m1.t=8/29]]，被兵吃掉的 [[m1.w=5/29]]；換你自己翻：[[m1.yt=12/29]] 對 [[m1.yk=1/29]]。光看次數，他翻並不吃虧；好處是比你自己翻好。',
          '成立：用便宜的子（像兵）顧；暗子越少、他最怕的那顆還沒翻出來，越划算。',
          '不成立：他可以不翻這幾格，到別的地方翻，包括你那顆子的炮位；盯暗子沒辦法讓他沒地方翻。用大子顧，先查「翻子的機率」的表，看它旁邊翻出吃得掉它的子有多常見。',
          '算過（只算了這一張圖：他翻比你自己翻好；用兵顧划不划算是經驗），見「中盤」。'
        ] },

        { h: '換子之前，先看換完抓不抓得到' },
        { ul: [
          '意思：子越少，差距看起來越大，**可是換完剩下的子要抓得到他。**全部翻開，你的傌和兵對他的包和卒，你贏 [[eg.NPcp.w=92%]]；兵換掉他的卒，剩傌對包，所有擺法平均只贏 [[eg.Nc.w=50%]]，要看換完那一刻的單雙。俥＋傌對一個士，你[[eg.RNg.w=贏不了]]：俥、傌都吃不了士。',
          '成立：你領先，換完單雙對，剩下的子也吃得到他每一顆。',
          '不成立：你落後的時候，先想清楚要平手還是要贏：只求平手，換子正是往平手拖，換完留一顆他吃不到的子（下面「先數吃不到的子」）；還想贏，子越少你越難追回來，換掉的那一顆可能正是你要用的，能不換就先不換。',
          '算過，見「中盤」「殘局」。'
        ] },

        { h: '咬住的子，晚一步吃' },
        { ul: [
          '意思：對方的子被你咬住，跑不掉、又吃不到你，**晚一步吃也一樣，可以先走更急的那一步**，例如顧炮位、把被盯上的子走開。',
          '成立：它真的跑不掉，也沒人救得了。',
          '不成立：它旁邊空出路來、跑得出去，機會就沒了（只空一格、那一格再過去也沒有空格的死巷不算）。他在旁邊翻出吃得掉你那顆的子，機會也沒了。',
          '經驗，見「中盤」。'
        ] },

        { h: '一步捉兩顆' },
        { ul: [
          '意思：**一步同時威脅兩顆子，他一次通常只救得了一顆。**',
          '成立：他沒有一步同時解兩邊的走法。',
          '不成立：他可以先吃掉你出手的那顆，或把一顆走到另一顆旁邊互相顧著。',
          '經驗，見「中盤」。'
        ] },

        { h: '子要生根，大子別落單' },
        { ul: [
          '意思：**子旁邊站著自己的子，而且吃得掉來吃它的那顆，被吃了吃得回來**，他拿大子來吃就划不來。',
          '成立：經典玩法，來吃的不是他的小子（包也算小子）。',
          '不成立：拿小子換你的大子，他還是願意，像卒吃帥、包隔一個子打大子。連吃玩法裡，他用跟保護的那顆一樣大的子來吃，吃完還能[[ch1.ch=接著吃掉]]保護的那顆；保護的那顆他吃不了，他也能接著攻擊旁邊的暗子，成功就站到別格。',
          '經驗，見「中盤」「連吃玩法」。'
        ] },

        { h: '別撞牆，讓他撞牆' },
        { ul: [
          '意思：**自己的小子別擋住自己大子的路；擋在他大子前面的他的小子，不急著吃，留著替你擋路。**',
          '成立：盤面有了空格，子要走得開的時候。',
          '不成立：擋路的那顆小子是他的，他隨時可以走開；留著它，只是讓他多花一步。',
          '經驗，見「中盤」。'
        ] },

        { h: '大子站中間' },
        { ul: [
          '意思：中間的格子旁邊有 [[nb.b4=4]] 格，邊上 [[nb.a3=3]] 格，角落只有 [[nb.a1=2]] 格。**大子站中間走得開；把他的大子壓到邊角，它能走的格子就少。**',
          '成立：還要有你的子把它的出口堵住，才鎖得住。',
          '不成立：光是逼到邊角，一顆追一顆的結果不會變（上面「一對一，看單雙」）。',
          '經驗，見「中盤」。'
        ] },

        { h: '兩顆圍一顆' },
        { ul: [
          '意思：**要吃掉會跑的子，派兩顆：一顆追、一顆堵。**對方一隻馬，空盤上只派俥，抓得到 [[eg.Rn.w=50%]]；俥＋兵 [[eg.RPn.w=97%]]；俥＋相[[eg.RMn.w=全贏]]。',
          '成立：空盤上，第二顆只要能幫忙堵路，兵吃不了馬也行。',
          '不成立：旁邊有東西可以繞，只會堵路的第二顆就不太夠：中間一格一直沒人翻的暗子，俥＋兵只剩 [[eg.RPn.b1=31%]]。兩顆都吃得掉它，才不管有沒有東西繞都[[eg.RMn.b1=全贏]]。反過來，你一顆俥追他兩隻馬，兩隻都吃到的只有 [[eg.Rnn.w=5%]]。',
          '算過，見「圍捕與卡住」。'
        ] },

        { h: '被追就往有東西繞的地方跑' },
        { ul: [
          '意思：**你是被追的一方，往有東西可以繞的地方跑，別走進死巷。**暗子都翻完了、你也沒有別的子可以走的時候，四周沒有東西擋的地方繞不開；你還有暗子可以翻、或別的子可以走的時候，空格圍成的田字也繞得開。中間一格一直沒人翻的暗子，本來單雙對了一定追得到的擺法，只追得到 [[eg.Rn.p1=41%]]；中間四格都是，只剩 [[eg.Rn.p4=25%]]。',
          '成立：追你的只有一顆子，或第二顆只會堵路。',
          '不成立：他派兩顆都吃得掉你的子來圍，有沒有東西繞都一樣被抓。這幾個數字把暗子當成一格牆算，實戰裡它隨時可能被翻開，不是實戰的勝率。',
          '算過，見「圍捕與卡住」。'
        ] },

        { h: '困住的子不急著吃' },
        { ul: [
          '意思：**被困住的子幫不了忙，不一定急著吃。**',
          '成立：它真的動不了，也打不到你。',
          '不成立：它還算他的子，要吃光他，最後還是得吃掉；它也還能當炮台。困住的是包更要小心：包不用走，隔一顆子照樣打得到你。',
          '經驗，見「圍捕與卡住」。'
        ] },

        { h: '跑不掉的子當誘餌' },
        { ul: [
          '意思：**跑不掉的子，引對方的大子追著它離開你主要的子，或追進出不來的地方，替別的子爭取時間**；能順便換掉他一顆就換。',
          '成立：它本來就保不住。',
          '不成立：它還跑得掉、或救得回來，就先救。',
          '經驗，見「圍捕與卡住」。'
        ] },

        { h: '關廁所' },
        { ul: [
          '意思：**一樣大的兩顆子（炮除外），誰先貼上去誰就被吃。**對方的將在角落、你的帥站在它的斜對角，將能走的 [[t2.ex=2]] 格[[t2.all=全都]]貼著帥，走出去就被吃。',
          '成立：將在角落，而且輪到他走：盤上只剩這兩顆時，你[[t2.v1=贏]]。',
          '不成立：鎖是兩邊的，帥能走的 [[t2.myn=4]] 格裡也有 [[t2.myc=2]] 格貼著將；只剩這兩顆、輪到你走，你反而[[t2.v0=輸]]。用帥去鎖，他還有卒的話，可以派卒來趕帥。',
          '算過，見「圍捕與卡住」。'
        ] },

        { h: '炮最怕被困死' },
        { ul: [
          '意思：全部翻開以後，輪到你一步都不能走就輸。**炮貼著什麼都吃不了，被吃不了它的子貼住就走不開。**圍捕那一章的圖六，炮在角落、他有兩顆卒，換他走，你[[t4.v1=輸]]。',
          '成立：全部翻開，炮旁邊沒有空格，貼著它的子後面也沒有對方翻開的子讓它隔著打。',
          '不成立：同一個局面輪到你走，炮還有一格可以走，是[[t4.v0=平手]]。反過來，困住也能拿來贏：你四顆兵對他一門包，兵貼著吃不了包，你還是贏 [[eg.PPPPc.w=90%]]。',
          '算過，見「圍捕與卡住」。'
        ] },

        { h: '先數吃不到的子' },
        { ul: [
          '意思：假如對方的子（他還蓋著的也算）都吃不了你某一顆子：貼著吃不了，他也沒有包（只剩兩顆子時，包才打不到），**你就不會被吃光，最差是平手，只怕被困死。**盤上三顆以內，有一顆對方吃不到的子還輸的，只有 [[uc.l=20]] 種擺法，[[uc.who=全是]]一門炮被兩顆卒困死；有兩種對方吃不到的子，[[uc.two=全贏]]。他能吃你那顆的只剩最後一顆時，先吃它。',
          '成立：他還蓋著的子也算進去；三顆以內的數字是全部翻開以後算的。',
          '不成立：兩門炮不算兩種，炮不會追子：兩門炮對一顆卒只贏 [[eg.CCp.w=2%]]。子多的時候，自己的子也可能把自己的路堵死。反過來，他有一顆你剩下的子都吃不了的，你就吃不光他。',
          '算過，見「殘局」。'
        ] },

        { h: '多一步閒著' },
        { ul: [
          '意思：走一顆不相干的子，或翻一顆，讓輪到誰換過來，這一步叫閒著，也叫換手。**一樣大的兩顆子對峙時，多一顆能走閒著的子，就能把單雙換到你這邊。**每一種「輪到你、距離雙數」本來會輸的俥對車，加一顆不貼著車的兵，[[tempo.all=全都]]變成你贏；帥對將、仕對士、相對象、傌對馬、兵對卒也[[tempo.every=全都]]一樣。俥＋兵對車，你贏 [[eg.RPr.w=93%]]。',
          '成立：全部翻開以後。',
          '不成立：反過來，他多一顆卒，俥對車＋卒你只贏 [[eg.Rrp.w=5%]]。還有暗子的時候，翻一顆也是換手，先別算。',
          '算過，見「殘局」。'
        ] },

        { h: '把他能走閒著的子先換掉' },
        { ul: [
          '意思：**領先的時候，先換掉他能走閒著的子，讓他沒有不相干的步可以走**；最後比的常常就是誰還有閒著。',
          '成立：換完你還有閒著，剩下的子也抓得到他。',
          '不成立：換到只剩一顆對一顆，就回到看單雙（上面「一對一，看單雙」）。',
          '經驗，見「殘局」。'
        ] },

        { h: '炮身邊要有走得過去吃的子' },
        { ul: [
          '意思：**殘局裡炮不會追子**，要剛好有炮台、目標又剛好站在線上才打得到。帥＋炮對一顆卒只贏 [[eg.KCp.w=1%]]；炮＋兵對一顆卒贏 [[eg.CPp.w=95%]]，而且[[eg.CPp.l=不會輸]]。',
          '成立：全部翻開、盤面空了以後。',
          '不成立：盤面還擠的時候不一樣：炮口四周都是暗子，翻出來的子跑不掉，下一步就打得到（「炮」那一章，只算了開局一張圖）。盤面空了以後炮台變少，炮也比較難打到子（「七種子的角色」）。',
          '算過，見「殘局」「帥與兵」「炮」。'
        ] },

        { h: '算著平手的步數' },
        { ul: [
          '意思：沒吃沒翻連續 [[drawDef=60]] 步就平手。**追不到的子，追再久也只會變平手；要贏，得在步數到之前吃到子。**有的殘局很慢：仕＋炮對象＋包，每一種擺法、輪到誰各算一次，分得出輸贏的擺法裡約 [[eg.GCmc.over=11%]] 中間要連續超過 [[drawDef=60]] 步沒有人吃子，照殘局庫是贏，實戰會先平手。',
          '成立：你領先、想把優勢變成贏的時候。',
          '不成立：你落後的時候，步數反而幫你（下一條）。',
          '算過，見「殘局」。'
        ] },

        { h: '落後就往平手拖' },
        { ul: [
          '意思：**保住一顆他吃不到的子；被追的子往有東西可以繞的地方跑**。連續 [[drawDef=60]] 步沒吃沒翻，或同一個盤面出現第 [[rep=3]] 次，都是平手。',
          '成立：你是被追、在跑的一方；或是「禁止長捉」[[chaseDef=關]]著（App 的預設）。',
          '不成立：開了「禁止長捉」，你是一直追他的子來拖步的那一方，他又不是每一步都在追你。這時你追回已經出現過的盤面，那一步會被擋下，要換一步走。擋到你沒有步可走，盤上也沒有暗子可以翻，又沒有剛好符合平手的條件，就判你輸。',
          '經驗，見「殘局」「這個遊戲在比什麼」。'
        ] },

        { h: '連吃玩法：想在旁邊翻，就改成攻擊' },
        { ul: [
          '意思：**攻擊自己子旁邊的暗子（炮除外），翻出吃不了的子，結果跟翻子一樣；翻出吃得掉的，當場吃掉，還能接著吃。**帥、仕、相、俥、傌、兵[[atk.dom=都是這樣]]：吃到的跟翻子時一樣多或更多，被吃的跟翻子時一樣多或更少。炮隔一個子攻擊，翻出對方的子一定吃到；貼著的暗子，它[[cadj=不能]]攻擊。**拿小子去攻擊（炮除外：炮攻擊不會失敗被吃），不見得比較划算**：兵吃到的只有 [[atk.P.w=6/31]]，失敗被吃的有 [[atk.P.l=8/31]]；仕吃到 [[atk.G.w=15/31]]，被吃只有 [[atk.G.l=1/31]]。失敗被吃以後，他[[atk.ram=還能接著攻擊]]旁邊的暗子，丟的不一定只有一顆。',
          '成立：攻擊之前先看那一格（接著吃的話，看你最後停的那一格）站不站得住。',
          '不成立：那一格貼著他翻開、吃得掉你這顆的子，或在他包的線上，成功了也會被吃回去。',
          '算過，見「連吃玩法」。'
        ] },

        { p: '其他各句的觀念從哪裡來，列在各章最後，也整理在下一章「出處與還沒有定論的地方」。' }
      ],
      credits: [
        '作者的父親：「象邊無鬼」「馬邊不算本」「用砲控場與保砲」「將出先清兵」四句口訣'
      ]
    },

    // 出處與還沒有定論的地方：名稱只用各章 credits 已經列過的（依 docs/research-2026-12-11/copyright.md）；這一章本身就是出處，不另列致謝
    sources: {
      blocks: [
        { p: '這一章交代三件事：每一章的觀念從哪裡來、哪些是我們自己用程式算的（算的時候假設了什麼），和還有哪些地方沒有定論。' },

        { h: '原句與觀念' },
        { p: '除了作者父親的四句口訣（「象邊無鬼」「馬邊不算本」「用砲控場與保砲」「將出先清兵」），這份教學沒有引用任何出處的原句。別人的觀念，我們用自己的話重寫；例子、圖和數字，是我們自己擺、自己算的。依著作權法第十條之一，著作權只保護作品的表達（例如文章怎麼寫），不保護裡面的思想、概念、原理。所以每一章最後的「觀念來源」只列名稱，不放原文。' },

        { h: '各章的觀念來源，和我們自己算的' },
        { ul: [
          '「怎麼讀這份教學」：我們自己寫的，規則照 App。',
          '「這個遊戲在比什麼」：PTT 暗棋板的 oscarchichun，英文維基百科。我們算的：吃得到帥的子有幾顆，照規則數。',
          '「七種子的角色」：暗棋研究院的刀鋒，巴哈姆特的 daiweare，英文維基百科。我們算的：誰吃得掉誰、各有幾顆，照規則引擎數。',
          '「開局：翻哪裡」：暗棋研究院的院長（推測即站長淘汰郎）和刀鋒，PTT 暗棋板的 Palen、oscarchichun、susaku。我們算的：每一格有幾個炮位；只翻開你一顆時，對方翻在旁邊或炮位的結果；圖三、圖四在將和包附近翻的機會，和圖四對方的回手；顧炮位的機會。',
          '「翻子的機率：翻在誰旁邊」：作者父親的「象邊無鬼」「馬邊不算本」，PTT 暗棋板的 chrisZ、oscarchichun，巴哈姆特的 daiweare，暗棋研究院的院長（推測即站長淘汰郎）和刀鋒。我們算的：開局只翻開一顆時，翻在每一種子旁邊的機會；圖三只看仕和馬兩顆子時，馬跑不跑得掉；圖四那一個中盤局面。',
          '「炮」：作者父親的「用砲控場與保砲」，PTT 暗棋板的 oscarchichun，英文維基百科。我們算的：在炮口翻一次、加上對方回一手的結果；帥＋炮對卒的殘局。',
          '「帥與兵」：作者父親的「將出先清兵」，巴哈姆特的 daiweare，MistyBanqi（brianhliou）的說明文件，暗棋研究院的院長（推測即站長淘汰郎），英文維基百科。我們算的：帥旁邊翻的機會和對方的回手；帥旁邊只空一格的死巷照規則走一遍會不會被困住；留一塊田字時，只看帥和卒兩顆子跑不跑得掉；用殘局庫解只剩帥和卒、帥加一顆子對一兩顆卒。',
          '「中盤」：暗棋研究院的院長（推測即站長淘汰郎）和刀鋒，PTT 暗棋板的 Palen 和 susaku（cutekid 兩篇提問底下的推文）。我們算的：盯暗子那張圖，他翻和你翻差多少；換子的例子用殘局庫。其他段落大多是經驗。',
          '「圍捕與卡住」：PTT 暗棋板的 oscarchichun、Palen，暗棋研究院的院長（推測即站長淘汰郎），Mistboard 談車馬卒對車馬殘局的文章，英文維基百科。我們算的：用殘局庫解一顆追一顆、兩顆圍一顆、一顆追兩顆、關廁所、炮被困死、四顆兵對一門包。',
          '「殘局」：Mistboard 談車馬卒對車馬殘局的文章，暗棋研究院的教戰守則和術語解說。我們算的：盤上三顆以內的全部擺法，和章裡那幾組四顆的殘局。',
          '「連吃玩法」：沒有找到連吃玩法的技巧文章，沒有出處。我們算的：照規則在連吃玩法下算攻擊暗子的結果，和圖二。',
          '「口訣總表」：作者父親的四句口訣；其他各句是我們把前面各章濃縮成的話，出處跟原來那一章一樣。'
        ] },
        { note: '暗棋研究院的頁面大多沒有署名，內文自稱「院長」；站長在「院長致辭」那一頁自稱院長淘汰郎，所以這份教學寫成「院長（推測即站長淘汰郎）」。「武功秘笈」那一頁是刀鋒提供的，算在刀鋒名下。PTT 上 cutekid 那兩篇是提問，建議大多在推文裡，所以列的是寫推文的人。' },

        { h: '我們算的時候，假設了什麼' },
        { ul: [
          '規則：一律照 App 的經典玩法（「連吃玩法」那一章除外），用 App 自己的規則引擎算。殘局庫是另外寫的解題程式，它的走法和算出來的結果，都另外拿規則引擎抽樣核對過。',
          '機率：每一顆還蓋著的子，翻出來的機會都一樣，照還剩幾顆來數。「翻在旁邊」只算貼著吃；包隔一個子打，另外講。',
          '只翻開一顆：「開局」「翻子的機率」「連吃玩法」的表，都是開局只翻開你一顆子、其他 [[hid1=31]] 顆都蓋著的局面。翻開的子多了，數字就會變。',
          '一張圖：「開局」的圖三圖四、「翻子的機率」的圖三圖四、「炮」的圖一、「中盤」的圖一、「連吃玩法」的圖二，都只算那一個局面。「炮」的炮口、「開局」圖四在包旁邊翻、「帥與兵」在帥旁邊翻，都只把對方的回手算一步（他在旁邊再翻一格），沒有再往下算。',
          '一追一跑：「翻子的機率」圖三的馬、「帥與兵」田字裡的帥，跑不跑得掉只算兩顆子：只有追的和跑的這兩顆在動，盤上其他的子都不變。兩邊都可以翻一顆別的暗子，當成站著不動的一步，翻出來的子不算；暗子有限、兩人共用，翻完就不能這樣等。檢查程式先確定沒有別的翻開的子貼著它們跑得到的那一塊、盤上也沒有別的翻開的炮或包，不然就不算。實戰裡翻出來的子可能加入，結果會變。',
          '殘局庫：全部翻開、沒有暗子、經典玩法，照「禁止長捉」[[chaseDef=關]]著算（App 的預設）。盤上三顆以內的每一種組合都解過；四顆、五顆的，只解了章裡寫到的那幾組（最多的是四顆兵對一門包）。',
          '平手：殘局庫本身不看平手步數和重複；贏的局面另外核對過，來得及在兩邊加起來 [[drawDef=60]] 步之內吃到子或把對方困死。來不及的照寫，像仕＋炮對象＋包，分得出輸贏的擺法裡（每一種擺法、輪到誰各算一次）約 [[eg.GCmc.over=11%]] 中間要連續超過 [[drawDef=60]] 步沒有人吃子。',
          '牆：「圍捕與卡住」的「有東西可以繞」，把一直沒人翻的暗子當成一格牆：不能走進去、不會被吃、自己不動，可以當炮台。實戰裡它隨時可能被翻開。',
          '核對：文中每一個數字，都用一支檢查程式照遊戲規則重算過；規則或內容改了，數字對不上就會被抓出來。'
        ] },

        { h: '還沒有定論的地方' },
        { ul: [
          '第一步翻角落，還是翻角落斜進去一格：兩派都有高手，這份教學還沒有數字可以判斷（「開局：翻哪裡」）。',
          '在對方的將旁邊翻、賭翻出兵：次數上壞的比好的多，可是一邊可能丟帥、一邊是兵吃到將，兩邊各值多少還沒有算（「開局：翻哪裡」）。',
          '一顆子值多少：炮值多少、該不該拿別的子去換對方的包，兵值多少，都還沒有算（「炮」「中盤」）。',
          '「口訣總表」裡標「經驗」的那些：是高手的經驗或照規則推出來的建議，沒有人量過照做能多贏多少。',
          '機率只算了開局只翻開一顆、和章裡那幾張圖。實戰每一步的盤面都不一樣，要自己照「未翻」欄重數。',
          '殘局：四顆以上只算了少數幾組；還有暗子的殘局，沒有殘局庫可以算；「有東西可以繞」那張表是把暗子當成牆，不是實戰的勝率。',
          '「關廁所」鎖住以後，盤上還有別的子時，比的是誰在別的地方還有閒著；這種局面沒有算。',
          '「禁止長捉」打開時的殘局沒有算。平手步數設得比 [[drawDef=60]] 步短，只有「帥與兵」那張表核對過（帥＋兵對兩顆卒除外）。',
          '連吃玩法：沒有高手的經驗可以對照；殘局庫只算經典玩法，連吃玩法全部翻開以後的結果沒有算。'
        ] }
      ]
    }
  };

  // [[id=字]] → 字（畫面用）；parse 給 teach-check 用
  var MARK_RE = /\[\[([^=\]]+)=([^\]]*)\]\]/g;
  function fill(s) { return String(s).replace(MARK_RE, function (m, id, txt) { return txt; }); }
  // **…** 粗體（2026-12-12）：依 ** 切開，由左往右兩兩成對；最後落單的一個 ** 照字面留著（當純文字）。回傳 [{ t: 字, b: 粗不粗 }]，空的段落不回傳
  function splitBold(s) {
    var parts = String(s).split('**'), out = [];
    if (parts.length % 2 === 0) parts.splice(parts.length - 2, 2, parts[parts.length - 2] + '**' + parts[parts.length - 1]);
    parts.forEach(function (t, i) { if (t) out.push({ t: t, b: i % 2 === 1 }); });
    return out;
  }
  function joinSegs(segs) { return segs.map(function (x) { return x.t; }).join(''); }
  // 畫面用：[[ ]] 換成字以後切粗體（app.js 的 teachText 照這個組 <strong>）
  function bold(s) { return splitBold(fill(s)); }
  // 純文字：[[ ]] 換成字、成對的 ** 拿掉（圖說、檢查、測試都用這個）
  function plain(s) { return joinSegs(bold(s)); }
  function marks(s) {
    var out = [], m;
    MARK_RE.lastIndex = 0;
    while ((m = MARK_RE.exec(String(s)))) out.push({ id: m[1], text: m[2] });
    return out;
  }
  // 一章裡所有會顯示的字串（小標、段落、條列、表格、小字、圖說、致謝）。成對的 ** 拿掉、[[ ]] 留著（teach-check 照這個比數字、掃沒包的數字）；
  //   raw 為真時原樣回傳（teach-check 用來查 ** 的寫法）
  function texts(lessonId, raw) {
    var L = LESSONS[lessonId], out = [];
    if (!L) return out;
    if (!raw) return texts(lessonId, true).map(function (s) { return joinSegs(splitBold(s)); });
    L.blocks.forEach(function (b) {
      if (b.h) out.push(b.h);
      if (b.p) out.push(b.p);
      if (b.note) out.push(b.note);
      if (b.ul) b.ul.forEach(function (x) { out.push(x); });
      if (b.table) { b.table.head.forEach(function (x) { out.push(x); }); b.table.rows.forEach(function (r) { r.forEach(function (x) { out.push(x); }); }); }
      if (b.fig && DIAGRAMS[b.fig]) out.push(DIAGRAMS[b.fig].caption);
    });
    (L.credits || []).forEach(function (x) { out.push(x); });
    return out;
  }

  return { CHAPTERS: CHAPTERS, DIAGRAMS: DIAGRAMS, CALCS: CALCS, LESSONS: LESSONS, MARK_RE: MARK_RE, plain: plain, bold: bold, marks: marks, texts: texts };
});
