// 資格の勉強アプリ。素の JavaScript。外のスクリプトは読み込まない。
(function () {
  "use strict";

  var KEY_PROGRESS = "examStudy.progress.v1";
  var KEY_SETTINGS = "examStudy.settings.v1";
  var KEY_EXAM = "examStudy.examInProgress.v1";
  var KEY_CHAR = "examStudy.character.v1"; // 育ったキャラクターの一番上の段階（試験ごと。戻らない）
  var GEM = "https://generativelanguage.googleapis.com/v1beta";
  var MARKS = ["①", "②", "③", "④"];
  var FIXED_NOTE = "公式の基準ではない目安です（合格基準は公表されていません）。";
  var CAUTION = "キーはこのブラウザの中だけに保存され、Google の Gemini 以外には送られません。無料枠で送った文章は、Google の製品の改善に使われることがあります。個人の情報や秘密の文章は入れないでください。";

  var app = document.getElementById("app");
  var exams = window.EXAMS || [];
  // exams/ の別ファイルで足した問題（window.EXAM_QUESTIONS[試験のid]）を合わせる
  exams.forEach(function (ex) {
    ex.questions = (ex.questions || []).concat((window.EXAM_QUESTIONS || {})[ex.id] || []);
    // exams/ の別ファイルの勉強（要点まとめ）と辞書。ファイルがない試験では、ボタンを出さない
    ex.study = (window.EXAM_STUDY || {})[ex.id] || [];
    ex.glossary = (window.EXAM_GLOSSARY || {})[ex.id] || [];
  });
  var S = { view: "home", exam: null, practice: null, ex: null, result: null, review: null, flash: "", st: { ch: null, id: null }, gl: { q: "", id: null, back: null }, charShown: {} };
  var timerId = null;

  // ---------- 小さな道具 ----------
  function h(tag, props) {
    var e = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") e.className = v;
      else if (k.indexOf("data-") === 0 || k.indexOf("aria-") === 0) e.setAttribute(k, v);
      else if (k === "onclick") e.addEventListener("click", v);
      else if (k === "for") e.htmlFor = v;
      else e[k] = v;
    });
    for (var i = 2; i < arguments.length; i++) add(e, arguments[i]);
    return e;
  }
  function add(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(function (x) { add(e, x); });
    else if (c.nodeType) e.appendChild(c);
    else e.appendChild(document.createTextNode(String(c)));
  }
  function btn(label, onclick, cls, extra) {
    var p = { type: "button", onclick: onclick, class: cls || "" };
    if (extra) Object.keys(extra).forEach(function (k) { p[k] = extra[k]; });
    return h("button", p, label);
  }
  function load(key, def) {
    try { var v = JSON.parse(localStorage.getItem(key)); return v && typeof v === "object" ? v : def; } catch (e) { return def; }
  }
  function save(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { S.flash = "保存できませんでした（ブラウザの保存が使えません）。"; } }
  function getProg(examId) {
    var all = load(KEY_PROGRESS, {});
    var p = all[examId] || {};
    return { starred: p.starred || {}, wrong: p.wrong || {}, history: p.history || [], examWrong: p.examWrong || {}, done: p.done || {}, days: p.days || {}, read: p.read || {} };
  }
  function setProg(examId, p) {
    var all = load(KEY_PROGRESS, {});
    all[examId] = p;
    save(KEY_PROGRESS, all);
  }
  function getSettings() { return load(KEY_SETTINGS, {}); }
  function setSettings(s) { save(KEY_SETTINGS, s); }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function sameSet(a, b) {
    if (a.length !== b.length) return false;
    return a.slice().sort().join(",") === b.slice().sort().join(",");
  }
  function isCorrect(q, sel) { return sameSet(q.answer, sel || []); }
  function chapterName(exam, no) {
    var c = exam.chapters.filter(function (x) { return x.no === no; })[0];
    return c ? "第" + no + "章 " + c.name : "第" + no + "章";
  }
  function passTarget(exam) {
    var s = getSettings();
    var v = s.passTargets && s.passTargets[exam.id];
    return typeof v === "number" ? v : exam.passTarget;
  }
  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = null; } }
  function fmtTime(ms) {
    var s = Math.max(0, Math.ceil(ms / 1000));
    var m = Math.floor(s / 60), r = s % 60;
    return (m < 10 ? "0" : "") + m + ":" + (r < 10 ? "0" : "") + r;
  }
  function pct(n) { return (Math.round(n * 1000) / 10) + "%"; }
  function qById(ex, id) { return ex.questions.filter(function (x) { return x.id === id; })[0]; }
  function poolQs(ex, pool) { return ex.questions.filter(function (q) { return q.pool === pool; }); }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function dayStr(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function markToday(p) { p.days[dayStr(new Date())] = true; }
  function daysUntil(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || "");
    if (!m) return null;
    var t = new Date(+m[1], +m[2] - 1, +m[3]).getTime(), n = new Date();
    var t0 = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
    return Math.round((t - t0) / 86400000);
  }
  function streakDays(p) {
    var d = new Date(), n = 0;
    if (!p.days[dayStr(d)]) d.setDate(d.getDate() - 1);
    while (p.days[dayStr(d)]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  // 章ごとの練習の状況。正答率は「いちばん新しい答えが正解の問題の数 ÷ 解答数」。
  function chapterStats(ex, p) {
    return ex.chapters.map(function (c) {
      var qs = poolQs(ex, "practice").filter(function (q) { return q.chapter === c.no; });
      var ans = qs.filter(function (q) { return p.done[q.id] !== undefined; });
      var cor = ans.filter(function (q) { return p.done[q.id] === 1; }).length;
      return { no: c.no, name: c.name, total: qs.length, answered: ans.length, correct: cor, wrong: ans.length - cor, unanswered: qs.length - ans.length };
    });
  }

  // ---------- 育つキャラクター ----------
  // 試験の設定の character に名前を書くと、その試験だけキャラクターが出る（書かなければ出さない）。
  // 絵は、名前 → 段階ごとの SVG の中身（5つ）。別のキャラクターは、ここに足す。
  // 黒猫：このアプリだけのオリジナル。丸くて頭の大きいちびキャラ、金色の目に大きな黒目、丸みのある耳（中はピンク）、胸の小さな白い星、短くふわっと丸まる尻尾。
  // 段階：1 小さな子猫、2 少し大きな子猫、3 開いた本、4 はちまき（白に赤の線）を足す、5 金色の王冠を足す。
  function blackCatArt(n) {
    var L = "#151a26", B = "#2e3449", HI = "#4a5372", GOLD = "#f2b632", PINK = "#f4a9bd", W = "#fffdf6", RED = "#d93a3a";
    var sw = ' stroke="' + L + '" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"';
    var thin = ' stroke="' + L + '" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"';
    var scale = [0.72, 0.86, 1, 1, 1][n - 1];
    var earL = '<path d="M29 45 Q26 17 34 12 Q39 10 57 28 Z" fill="' + B + '"' + sw + '/><path d="M35 38 Q34 25 37 19 Q44 21 51 28 Z" fill="' + PINK + '"/>';
    function eye(cx) {
      return '<ellipse cx="' + cx + '" cy="55" rx="8.6" ry="9.4" fill="' + GOLD + '" stroke="' + L + '" stroke-width="1.6"/>' +
        '<ellipse cx="' + (cx + 0.4) + '" cy="55.6" rx="5.6" ry="7.2" fill="#0d1018"/>' +
        '<circle cx="' + (cx + 2.6) + '" cy="52" r="2.2" fill="' + W + '"/><circle cx="' + (cx - 2) + '" cy="58.6" r="1.1" fill="' + W + '"/>';
    }
    var star = '<polygon points="60,87.2 61.82,91.49 66.47,91.9 62.95,94.96 64,99.5 60,97.1 56,99.5 57.05,94.96 53.53,91.9 58.18,91.49" transform="translate(0 -4)" fill="' + W + '" stroke="' + W + '" stroke-width="1.4" stroke-linejoin="round"/>';
    var p = [];
    p.push('<g transform="translate(60 115) scale(' + scale + ') translate(-60 -115)">');
    p.push('<ellipse cx="60" cy="115" rx="32" ry="4" fill="#1d2b4a" opacity=".13"/>');
    // 尻尾（短くふわっと丸まる）
    p.push('<path d="M84 104 Q106 108 104 91 Q103 81 94 85" fill="none" stroke="' + L + '" stroke-width="12" stroke-linecap="round"/><path d="M84 104 Q106 108 104 91 Q103 81 94 85" fill="none" stroke="' + B + '" stroke-width="6.4" stroke-linecap="round"/>');
    // 耳（頭の後ろ）
    p.push(earL, '<g transform="translate(120 0) scale(-1 1)">' + earL + '</g>');
    // 体・胸の星・前足
    p.push('<ellipse cx="60" cy="93" rx="29" ry="22" fill="' + B + '"' + sw + '/>', star);
    if (n < 3) p.push('<ellipse cx="46" cy="110" rx="8.5" ry="5.5" fill="' + B + '"' + sw + '/><ellipse cx="74" cy="110" rx="8.5" ry="5.5" fill="' + B + '"' + sw + '/>');
    // 頭と顔
    p.push('<ellipse cx="60" cy="52" rx="33" ry="27" fill="' + B + '"' + sw + '/>');
    p.push('<path d="M39 36 Q47 29 57 28.5" fill="none" stroke="' + HI + '" stroke-width="2.6" stroke-linecap="round"/>');
    p.push(eye(47), eye(73));
    p.push('<ellipse cx="36" cy="65" rx="5" ry="3" fill="' + PINK + '" opacity=".45"/><ellipse cx="84" cy="65" rx="5" ry="3" fill="' + PINK + '" opacity=".45"/>');
    p.push('<path d="M57.8 63 Q60 62 62.2 63 Q61.6 65.6 60 66.4 Q58.4 65.6 57.8 63Z" fill="' + PINK + '"/>');
    p.push('<path d="M60 66.4 Q60 69.5 56.6 69.6 M60 66.4 Q60 69.5 63.4 69.6" fill="none" stroke="' + PINK + '" stroke-width="1.6" stroke-linecap="round"/>');
    // 第4段階から：はちまき（白に赤の線）
    if (n >= 4) {
      p.push('<path d="M86 40 Q98 34 103 42 Q99 45.5 91 44 Z" fill="' + W + '"' + thin + '/><path d="M88 43 Q99 47 100 58 Q94 58 90 50 Z" fill="' + W + '"' + thin + '/>');
      p.push('<path d="M30.5 38 Q60 24 89.5 38 L90.5 46.5 Q60 33 29.5 46.5 Z" fill="' + W + '"' + thin + '/>');
      p.push('<path d="M30 42.2 Q60 28.6 90 42.2" fill="none" stroke="' + RED + '" stroke-width="2.6" stroke-linecap="round"/>');
    }
    // 第5段階：小さな金色の王冠
    if (n >= 5) {
      p.push('<path d="M49 30 L47.5 15 L55 22 L60 12.5 L65 22 L72.5 15 L71 30 Q60 32.5 49 30 Z" fill="' + GOLD + '" stroke="#a9780a" stroke-width="2.4" stroke-linejoin="round"/><circle cx="60" cy="25" r="1.9" fill="' + PINK + '"/>');
    }
    // 第3段階から：開いた本を持つ
    if (n >= 3) {
      p.push('<path d="M31 97 Q45 92 60 99 Q75 92 89 97 L89 114 Q75 109 60 115 Q45 109 31 114 Z" fill="#3f66c9"' + thin + '/>');
      p.push('<path d="M60 100 Q46 94.5 34 98 L34 111 Q46 107.5 60 112.5 Z" fill="' + W + '" stroke="#2a2f45" stroke-width="1.8" stroke-linejoin="round"/>');
      p.push('<path d="M60 100 Q74 94.5 86 98 L86 111 Q74 107.5 60 112.5 Z" fill="' + W + '" stroke="#2a2f45" stroke-width="1.8" stroke-linejoin="round"/>');
      p.push('<path d="M39 101.5 Q47 99.5 55 103 M39 106 Q47 104 55 107.5 M65 103 Q73 99.5 81 101.5 M65 107.5 Q73 104 81 106" fill="none" stroke="#c3c8da" stroke-width="1.4" stroke-linecap="round"/>');
      p.push('<ellipse cx="35" cy="100" rx="5.5" ry="4.2" fill="' + B + '"' + thin + '/><ellipse cx="85" cy="100" rx="5.5" ry="4.2" fill="' + B + '"' + thin + '/>');
    }
    p.push("</g>");
    return p.join("");
  }
  var CHARACTERS = {
    blackcat: { label: "黒猫", stages: [1, 2, 3, 4, 5].map(blackCatArt) }
  };
  function charOf(ex) { return ex && ex.character && CHARACTERS[ex.character] ? CHARACTERS[ex.character] : null; }
  function charSvg(chr, stage) {
    var d = document.createElement("div");
    d.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="' + chr.label + " 第" + stage + '段階" focusable="false">' + chr.stages[stage - 1] + "</svg>";
    return d.firstChild;
  }
  // 段階の境目。n = 練習用の問題数、need = n × 目安の合格点（切り上げ）。
  // 第2段階 = need の 1/3、第3段階 = 2/3、第4段階 = need（それぞれ切り上げ）。数えるのは「いちばん新しい答えが正解」の練習用の問題。
  function charLimits(ex) {
    var n = poolQs(ex, "practice").length;
    if (!n) return null;
    var need = Math.max(1, Math.ceil(n * passTarget(ex) - 1e-9));
    return { total: n, need: need, t2: Math.ceil(need / 3 - 1e-9), t3: Math.ceil(need * 2 / 3 - 1e-9) };
  }
  // いまの段階を計算する。一度育った段階と合格の記録は保存して、あとから問題数や目安が変わっても戻さない。
  function charCalc(ex) {
    var p = getProg(ex.id), lim = charLimits(ex);
    var all = load(KEY_CHAR, {}), saved = all[ex.id] || {};
    var c = poolQs(ex, "practice").filter(function (q) { return p.done[q.id] === 1; }).length;
    var st = 1;
    if (lim) { if (c >= lim.t2) st = 2; if (c >= lim.t3) st = 3; if (c >= lim.need) st = 4; }
    var target = passTarget(ex);
    var passed = !!saved.passed || p.history.some(function (e) { return typeof e.pct === "number" && e.pct >= target - 1e-9; });
    var sv = saved.stage >= 1 && saved.stage <= 5 ? Math.floor(saved.stage) : 1;
    var stage = Math.max(st, sv);
    if (stage >= 4 && passed) stage = 5;
    if (stage !== saved.stage || passed !== !!saved.passed) {
      all[ex.id] = { stage: stage, passed: passed };
      save(KEY_CHAR, all);
    }
    return { stage: stage, count: c, lim: lim, passed: passed, target: target };
  }
  function charLine(st) {
    if (st.stage >= 5) return "最後の姿になりました";
    if (st.stage === 4) return "試験モードで " + pct(st.target) + " 以上を取ると、最後の姿になります";
    if (!st.lim) return "";
    var thr = [st.lim.t2, st.lim.t3, st.lim.need][st.stage - 1];
    return "次の姿まで あと " + Math.max(1, thr - st.count) + " 問";
  }
  // size: "l"（ホーム）・"m"（ふつうの画面の上）・"s"（練習中）
  function petEl(ex, size) {
    var chr = charOf(ex);
    if (!chr) return null;
    var st = charCalc(ex), prev = S.charShown[ex.id];
    var up = prev !== undefined && st.stage > prev;
    S.charShown[ex.id] = st.stage;
    return h("div", { class: "pet pet-" + size + (up ? " pop" : ""), "data-pet": ex.id, "data-stage": String(st.stage) },
      charSvg(chr, st.stage), h("span", { class: "pet-text" }, charLine(st)));
  }

  // ---------- 試験データの点検 ----------
  function validateExam(exam) {
    var errs = [], seen = {};
    var chNos = (exam.chapters || []).map(function (c) { return c.no; });
    (exam.questions || []).forEach(function (q) {
      var w = "[" + q.id + "] ";
      if (seen[q.id]) errs.push(w + "id が重なっています");
      seen[q.id] = true;
      if (chNos.indexOf(q.chapter) < 0) errs.push(w + "chapter が章の一覧にありません");
      if (!q.choices || q.choices.length !== 4) errs.push(w + "選択肢が4つではありません");
      if (!Array.isArray(q.answer) || !q.answer.length) errs.push(w + "answer が空です");
      else {
        q.answer.forEach(function (a) { if (!(a >= 0 && a < 4)) errs.push(w + "answer の番号が範囲外です"); });
        if (q.type === "single" && q.answer.length !== 1) errs.push(w + "single なのに正解が複数です");
      }
      if (q.type !== "single" && q.type !== "multi") errs.push(w + "type が不正です");
      if (q.pool !== "exam" && q.pool !== "practice") errs.push(w + "pool が不正です（exam か practice）");
      if (!q.stem || !q.explanation) errs.push(w + "stem か explanation が空です");
    });
    return errs;
  }

  // 勉強（要点まとめ）と辞書のデータの点検
  function validateStudy(exam) {
    var errs = [], seen = {}, seenTopic = {};
    var chNos = (exam.chapters || []).map(function (c) { return c.no; });
    (exam.study || []).forEach(function (s) {
      var w = "[勉強 " + s.id + "] ";
      if (!s.id) errs.push("[勉強] id が空です");
      if (seen[s.id]) errs.push(w + "id が重なっています");
      seen[s.id] = true;
      if (chNos.indexOf(s.chapter) < 0) errs.push(w + "chapter が章の一覧にありません");
      if (!s.topic || !String(s.topic).trim()) errs.push(w + "topic が空です");
      else if (seenTopic[s.topic]) errs.push(w + "同じ中項目（" + s.topic + "）が2つあります");
      seenTopic[s.topic] = true;
      if (!Array.isArray(s.points) || !s.points.length) errs.push(w + "points が空です");
      else s.points.forEach(function (t, i) { if (typeof t !== "string" || !t.trim()) errs.push(w + "points の " + (i + 1) + " 番目が空です"); });
    });
    return errs;
  }
  function validateGlossary(exam) {
    var errs = [], seen = {}, seenTerm = {};
    var chNos = (exam.chapters || []).map(function (c) { return c.no; });
    var topics = {};
    (exam.questions || []).forEach(function (q) { topics[q.topic] = true; });
    (exam.study || []).forEach(function (s) { topics[s.topic] = true; });
    (exam.glossary || []).forEach(function (g) {
      var w = "[辞書 " + g.id + "] ";
      if (!g.id) errs.push("[辞書] id が空です");
      if (seen[g.id]) errs.push(w + "id が重なっています");
      seen[g.id] = true;
      if (chNos.indexOf(g.chapter) < 0) errs.push(w + "chapter が章の一覧にありません");
      if (!g.term || !String(g.term).trim()) errs.push(w + "term が空です");
      else if (String(g.term).length < 2) errs.push(w + "term が1文字です（文の中で見つけるため2文字以上）");
      if (!g.reading || !String(g.reading).trim()) errs.push(w + "reading が空です");
      if (!g.meaning || !String(g.meaning).trim()) errs.push(w + "meaning が空です");
      [g.term].concat(g.aliases || []).forEach(function (t) {
        if (!t) return;
        var k = normS(t);
        if (seenTerm[k] && seenTerm[k] !== g.id) errs.push(w + "用語「" + t + "」が " + seenTerm[k] + " と重なっています");
        seenTerm[k] = g.id;
      });
      (g.topics || []).forEach(function (t) { if (!topics[t]) errs.push(w + "関連する中項目「" + t + "」が問題にも勉強にもありません"); });
    });
    return errs;
  }

  // ---------- 画面の出し分け ----------
  function render() {
    if (S.view !== "exam") stopTimer();
    if (STUDY_VIEWS[S.view] && examBusy()) S.view = "home"; // 試験の途中は、勉強と辞書を開かない
    app.textContent = "";
    var dn = draftNote();
    if (dn) app.appendChild(dn);
    var v = S.view, node;
    // キャラクターは、試験を解いている画面には出さない。ホームと練習中は、その画面の中で出す。
    if (v !== "exam" && v !== "home" && v !== "practice" && S.exam) {
      var pet = petEl(S.exam, "m");
      if (pet) app.appendChild(pet);
    }
    if (v === "home") node = viewHome();
    else if (v === "examMenu") node = viewExamMenu();
    else if (v === "practice") node = viewPractice();
    else if (v === "exam") node = viewExam();
    else if (v === "status") node = viewStatus();
    else if (v === "studyHome") node = viewStudyHome();
    else if (v === "studyChapter") node = viewStudyChapter();
    else if (v === "studyPage") node = viewStudyPage();
    else if (v === "glossary") node = viewGlossary();
    else if (v === "term") node = viewTerm();
    else if (v === "result") node = viewResult();
    else node = viewReview();
    app.appendChild(node);
    window.scrollTo(0, 0);
  }
  // 画面の一番上に出す1行。仮の問題が1つでもあるあいだ出す（スマホでは title 属性が読めないため）
  function draftNote() {
    if (STUDY_VIEWS[S.view] && S.exam) {
      var m = 0;
      (S.exam.study || []).concat(S.exam.glossary || []).forEach(function (x) { if (x.status === "仮") m++; });
      return m ? h("p", { class: "draft-note", id: "draftNote" }, "要点まとめと辞書はオリジナルで、確認中です。誤りがあるかもしれません。") : null;
    }
    var n = 0;
    exams.forEach(function (ex) { (ex.questions || []).forEach(function (q) { if (q.status === "仮") n++; }); });
    return n ? h("p", { class: "draft-note", id: "draftNote" }, "問題はオリジナルで、確認中です。誤りがあるかもしれません。") : null;
  }
  function go(view) { S.view = view; render(); }
  function flashEl() {
    if (!S.flash) return null;
    var e = h("div", { class: "notice", role: "status" }, S.flash);
    S.flash = "";
    return e;
  }

  // ---------- ホーム（試験を選ぶ・設定） ----------
  function viewHome() {
    var root = h("div", { id: "view-home" }, h("h1", {}, "試験を選ぶ"), flashEl());
    if (!exams.length) root.appendChild(h("p", {}, "試験のデータがありません。"));
    exams.forEach(function (ex) {
      var errs = validateExam(ex).concat(validateStudy(ex), validateGlossary(ex));
      var p = getProg(ex.id);
      root.appendChild(h("div", { class: "card" },
        h("h2", { style: "margin-top:0" }, ex.name),
        petEl(ex, "l"),
        h("p", { class: "muted" }, "練習用 " + poolQs(ex, "practice").length + " 問・試験用 " + poolQs(ex, "exam").length + " 問　／　試験モード " + ex.questionCount + " 問・" + ex.minutes + " 分　／　チェック " + Object.keys(p.starred).length + "　間違い " + Object.keys(p.wrong).length),
        errs.length ? h("div", { class: "notice" }, "問題データに問題があります：", h("ul", {}, errs.slice(0, 12).map(function (m) { return h("li", {}, m); }))) : null,
        btn("この試験を選ぶ", function () { S.exam = ex; go("examMenu"); }, "primary", { "data-exam": ex.id }),
        studyButtons(ex)
      ));
    });
    root.appendChild(settingsCard());
    root.appendChild(h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "記録"),
      h("p", { class: "muted" }, "チェック・間違い・試験の結果・育ったキャラクターの姿は、このブラウザの中だけに保存されます。"),
      btn("記録を消す", function () {
        if (window.confirm("チェック・間違い・試験の結果・育ったキャラクターの姿の記録をすべて消します。元に戻せません。よいですか？")) {
          try { localStorage.removeItem(KEY_PROGRESS); localStorage.removeItem(KEY_CHAR); } catch (e) {}
          S.charShown = {};
          S.flash = "記録を消しました。";
          render();
        }
      }, "danger", { id: "clearBtn" })
    ));
    return root;
  }

  var gemModels = null; // 取得したモデル名の一覧（メモリの中だけ）
  function settingsCard() {
    var s = getSettings();
    var msg = h("p", { id: "setMsg", class: "muted", role: "status" });
    var keyIn = h("input", { type: "password", id: "keyInput", autocomplete: "off", size: 36, placeholder: s.geminiKey ? "（保存済み。入れ直すと上書き）" : "Gemini の API キー" });
    var sel = h("select", { id: "modelSelect", "aria-label": "Gemini のモデル" });
    function fillSel() {
      sel.textContent = "";
      var cur = getSettings().geminiModel;
      var names = (gemModels || []).slice();
      if (cur && names.indexOf(cur) < 0) names.unshift(cur);
      if (!names.length) sel.appendChild(h("option", { value: "" }, "（キーを保存すると一覧を取得します）"));
      names.forEach(function (n) { var o = h("option", { value: n }, n); if (n === cur) o.selected = true; sel.appendChild(o); });
    }
    fillSel();
    sel.addEventListener("change", function () { var st = getSettings(); st.geminiModel = sel.value; setSettings(st); });
    function fetchModels() {
      var st = getSettings();
      if (!st.geminiKey) { msg.textContent = "先にキーを保存してください。"; return Promise.resolve(); }
      msg.textContent = "モデル一覧を取得しています…";
      return gemListModels(st.geminiKey).then(function (names) {
        gemModels = names;
        var st2 = getSettings();
        if (!st2.geminiModel || names.indexOf(st2.geminiModel) < 0) { st2.geminiModel = pickDefaultModel(names); setSettings(st2); }
        fillSel();
        msg.textContent = "モデル一覧を取得しました（" + names.length + " 件）。";
      }).catch(function (e) { msg.textContent = ""; msg.appendChild(h("span", { class: "err" }, "取得できませんでした：" + e.message)); });
    }
    var keyState = h("span", { id: "keyState", class: "muted" }, s.geminiKey ? "（キー：設定済み）" : "（キー：未設定）");
    function setKeyState() { keyState.textContent = getSettings().geminiKey ? "（キー：設定済み）" : "（キー：未設定）"; }
    return h("details", { class: "card", id: "settings" },
      h("summary", { id: "settingsSummary" }, "設定：AIに詳しく聞く（任意） ", keyState),
      h("p", { class: "muted" }, "Gemini の API キーを入れると、解説の下のボタンでページの中から Gemini に質問できます。入れなくても、質問文をコピーして自分のAIに貼れます。"),
      h("div", { class: "notice", id: "caution" }, CAUTION),
      h("div", { class: "row" }, h("label", { for: "keyInput" }, "API キー"), keyIn,
        btn("キーを保存", function () {
          var v = keyIn.value.trim();
          if (!v) { msg.textContent = "キーが空です。"; return; }
          var st = getSettings(); st.geminiKey = v; setSettings(st); keyIn.value = ""; keyIn.placeholder = "（保存済み。入れ直すと上書き）"; setKeyState();
          fetchModels();
        }, "primary", { id: "saveKey" }),
        btn("キーを消す", function () {
          var st = getSettings(); delete st.geminiKey; delete st.geminiModel; setSettings(st); gemModels = null; fillSel(); keyIn.placeholder = "Gemini の API キー"; msg.textContent = "キーを消しました。"; setKeyState();
        }, "danger", { id: "delKey" })),
      h("div", { class: "row" }, h("label", { for: "modelSelect" }, "モデル"), sel, btn("一覧を取得", fetchModels, "", { id: "listModels" })),
      msg
    );
  }

  // ---------- Gemini（REST を直接呼ぶ） ----------
  function errText(r) {
    return r.text().then(function (t) {
      var m = "";
      try { m = JSON.parse(t).error.message; } catch (e) { m = t.slice(0, 200); }
      return "HTTP " + r.status + (m ? "：" + m : "");
    });
  }
  function netFail(e) {
    if (e && e.message && e.message.indexOf("HTTP ") === 0) return e;
    return new Error("通信できませんでした（ネットにつながっていないか、通信が止められました）。");
  }
  function gemListModels(key) {
    var out = [];
    function page(token, n) {
      var url = GEM + "/models?pageSize=100" + (token ? "&pageToken=" + encodeURIComponent(token) : "");
      return fetch(url, { headers: { "x-goog-api-key": key } }).then(function (r) {
        if (!r.ok) return errText(r).then(function (m) { throw new Error(m); });
        return r.json();
      }).then(function (j) {
        (j.models || []).forEach(function (m) {
          if ((m.supportedGenerationMethods || []).indexOf("generateContent") >= 0) out.push(String(m.name).replace(/^models\//, ""));
        });
        if (j.nextPageToken && n < 5) return page(j.nextPageToken, n + 1);
      });
    }
    return page("", 0).then(function () { return out; }, function (e) { throw netFail(e); });
  }
  function pickDefaultModel(names) {
    var bad = /lite|image|tts|audio|live|embed|thinking|preview|exp|vision|robotics|computer/i;
    if (names.indexOf("gemini-flash-latest") >= 0) return "gemini-flash-latest";
    var c = names.filter(function (n) { return /flash/i.test(n) && !bad.test(n); });
    if (c.length) return c.sort().reverse()[0];
    var f = names.filter(function (n) { return /flash/i.test(n); });
    return f.length ? f[0] : (names[0] || "");
  }
  function gemAsk(key, model, text) {
    var url = GEM + "/models/" + encodeURIComponent(model) + ":generateContent";
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: text }] }] })
    }).then(function (r) {
      if (!r.ok) return errText(r).then(function (m) { throw new Error(m); });
      return r.json();
    }).then(function (j) {
      var c = j.candidates && j.candidates[0];
      var parts = (c && c.content && c.content.parts) || [];
      var t = parts.map(function (p) { return p.text || ""; }).join("");
      if (!t) throw new Error("HTTP 200：答えが空でした" + (j.promptFeedback && j.promptFeedback.blockReason ? "（" + j.promptFeedback.blockReason + "）" : "") + "。");
      return t;
    }).catch(function (e) { throw netFail(e); });
  }

  // 混雑（503）・回数の上限（429）・使えないモデル（404）・Google 側の不調（500・504）のときは、別のモデルで聞き直す。
  var RETRY_CODES = [404, 429, 500, 503, 504];
  function httpCode(e) { var m = e && e.message && e.message.match(/^HTTP (\d+)/); return m ? +m[1] : 0; }
  function wait(ms) { return new Promise(function (res) { setTimeout(res, ms); }); }
  // 聞く順のモデル（最大3つ）：設定のモデル → 軽いモデル（Flash-Lite）→ ほかの Flash。プレビュー版は後ろ。
  function gemCandidates(key, first) {
    var listP = gemModels ? Promise.resolve(gemModels) : gemListModels(key).then(function (n) { gemModels = n; return n; }, function () { return []; });
    return listP.then(function (names) {
      var bad = /image|tts|audio|live|embed|vision|robotics|computer|exp/i;
      var flash = names.filter(function (n) { return /flash/i.test(n) && !bad.test(n) && n !== first; });
      function pick(lite, preview) {
        return flash.filter(function (n) { return /lite/i.test(n) === lite && /preview/i.test(n) === preview; }).sort().reverse();
      }
      var order = [first].concat(pick(true, false), pick(false, false), pick(true, true), pick(false, true));
      return order.filter(function (n, i) { return n && order.indexOf(n) === i; }).slice(0, 3);
    });
  }
  function gemAskRetry(key, models, text, onRetry) {
    var i = 0;
    function next() {
      var m = models[i++];
      return gemAsk(key, m, text).then(function (t) { return { text: t, model: m }; }, function (e) {
        if (RETRY_CODES.indexOf(httpCode(e)) < 0 || i >= models.length) throw e;
        if (onRetry) onRetry(models[i]);
        return wait(1500).then(next);
      });
    }
    return next();
  }
  // エラーを、どうすればよいかの日本語にする。
  function friendlyError(e) {
    var c = httpCode(e), m = (e && e.message) || "";
    if (c === 503 || c === 500 || c === 504) return "Google の Gemini が混んでいるか、一時的に調子が悪いようです。数分おいて、もう一度押してください。";
    if (c === 429) return "使える回数や量の上限に当たりました。しばらくおいてから、もう一度押してください。1日の上限なら、次の日に使えるようになります。";
    if (c === 404) return "設定のモデルが、今は使えません。ホームの設定で「一覧を取得」を押して、別のモデルを選んでください。";
    if (c === 400 && /API key not valid|API_KEY_INVALID/i.test(m)) return "API キーが正しくないようです。ホームの設定で、キーを入れ直してください。";
    if (c === 400 && /location/i.test(m)) return "今いる国や地域からは、Gemini の API を使えないようです。";
    if (c === 401 || c === 403) return "このキーでは Gemini の API を使えないようです。キーの権限や制限を確かめるか、Google AI Studio でキーを作り直してください。";
    return c ? "" : m;
  }

  function buildPrompt(exam, q, userQ) {
    var lines = [];
    lines.push("あなたは資格試験の勉強を手伝う先生です。次の問題について、やさしい日本語で、くわしく教えてください。");
    lines.push("試験：" + exam.name);
    lines.push("分野：" + chapterName(exam, q.chapter) + "／" + q.topic);
    lines.push("");
    lines.push("【問題】" + q.stem);
    lines.push("【選択肢】");
    q.choices.forEach(function (c, i) { lines.push(MARKS[i] + " " + c); });
    lines.push("【正解】" + q.answer.map(function (a) { return MARKS[a]; }).join("、"));
    lines.push("【用意された解説】" + q.explanation);
    lines.push("");
    lines.push("【知りたいこと】" + (userQ && userQ.trim() ? userQ.trim() : "もっと詳しく教えてください。"));
    return lines.join("\n");
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return legacyCopy(text);
  }
  function legacyCopy(text) {
    return new Promise(function (res, rej) {
      var ta = h("textarea", { value: text, style: "position:fixed;left:-9999px;top:0" });
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(ta);
      if (ok) res(); else rej(new Error("コピーできませんでした"));
    });
  }

  function aiBlock(exam, q) {
    var box = h("div", { class: "ai", "data-ai": q.id });
    var userQ = h("input", { type: "text", id: "aiQuestion", size: 50, placeholder: "例：②がだめな理由をもう少し詳しく" });
    var out = h("div", { id: "aiOut" });
    var fb = h("div", { id: "aiFallback" });
    var key = getSettings().geminiKey;

    function fallback(reason) {
      fb.textContent = "";
      var cmsg = h("span", { id: "copyMsg", class: "muted", role: "status" });
      fb.appendChild(h("div", { class: "card" },
        reason ? h("p", { class: "err" }, reason) : null,
        h("p", {}, "質問文をコピーして、自分のAIに貼り付けてください。"),
        btn("質問文をコピーする", function () {
          copyText(buildPrompt(exam, q, userQ.value)).then(function () { cmsg.textContent = "コピーしました。"; }, function (e) { cmsg.textContent = e.message + "。下の「コピーされる文を見る」から手で選んでコピーしてください。"; });
        }, "primary", { id: "copyBtn" }), cmsg,
        h("p", {},
          h("a", { class: "btn", href: "https://claude.ai/", target: "_blank", rel: "noopener noreferrer" }, "Claude を開く"),
          h("a", { class: "btn", href: "https://gemini.google.com/", target: "_blank", rel: "noopener noreferrer" }, "Gemini を開く"),
          h("a", { class: "btn", href: "https://chatgpt.com/", target: "_blank", rel: "noopener noreferrer" }, "ChatGPT を開く")),
        h("details", {}, h("summary", {}, "コピーされる文を見る"), h("textarea", { readOnly: true, rows: 8, value: buildPrompt(exam, q, "") }))
      ));
    }

    box.appendChild(h("h2", { style: "margin-top:0" }, "AIに詳しく聞く"));
    box.appendChild(h("div", { class: "row" }, h("label", { for: "aiQuestion" }, "知りたいこと（空でもよい）"), userQ));
    if (key) {
      box.appendChild(btn("Gemini に聞く", function () {
        out.textContent = "Gemini に聞いています…";
        fb.textContent = "";
        var st = getSettings();
        var modelP = st.geminiModel ? Promise.resolve(st.geminiModel) : gemListModels(st.geminiKey).then(function (names) {
          gemModels = names; var m = pickDefaultModel(names); var s2 = getSettings(); s2.geminiModel = m; setSettings(s2); return m;
        });
        var chosen = "";
        modelP.then(function (model) {
          if (!model) throw new Error("使えるモデルが見つかりませんでした。");
          chosen = model;
          return gemCandidates(st.geminiKey, model);
        }).then(function (models) {
          return gemAskRetry(st.geminiKey, models, buildPrompt(exam, q, userQ.value), function (nextModel) {
            out.textContent = "設定のモデルから答えをもらえなかったので、別のモデル（" + nextModel + "）で聞き直しています…";
          });
        }).then(function (r) {
          out.textContent = "";
          out.appendChild(h("div", { class: "aiout", id: "aiAnswer" }, r.text));
          if (r.model !== chosen) out.appendChild(h("p", { class: "muted", id: "aiModelUsed" }, "設定のモデルから答えをもらえなかったので、" + r.model + " が答えました。" + (/lite/i.test(r.model) ? "軽いモデルなので、答えが短いことがあります。" : "")));
          out.appendChild(h("p", { class: "muted" }, "AI の答えは間違うことがあります。大事な点は、用意された解説や公式の資料でも確かめてください。"));
        }).catch(function (e) {
          out.textContent = "";
          var f = friendlyError(e);
          fallback("Gemini から答えをもらえませんでした。" + (f ? f + "（くわしく：" + e.message + "）" : e.message));
        });
      }, "primary", { id: "askGemini" }));
    } else {
      fallback("");
      box.appendChild(h("p", { class: "muted" }, "ページの中で答えをもらうには、ホームの設定に Gemini の API キーを入れます。"));
    }
    box.appendChild(out);
    box.appendChild(fb);
    return box;
  }

  // ---------- 試験のメニュー ----------
  function viewExamMenu() {
    var ex = S.exam, p = getProg(ex.id);
    var prac = poolQs(ex, "practice"), exQs = poolQs(ex, "exam");
    var root = h("div", { id: "view-menu" },
      h("div", { class: "row" }, btn("← 試験を選ぶ", function () { go("home"); }), btn("学習状況を見る", function () { go("status"); }, "", { id: "toStatus" })),
      h("h1", {}, ex.name), flashEl());

    // 練習
    var scope = "all";
    var chSel = h("select", { id: "chapterSel", "aria-label": "章" },
      ex.chapters.map(function (c) { return h("option", { value: String(c.no) }, "第" + c.no + "章 " + c.name); }));
    var rnd = h("input", { type: "checkbox", id: "randomOrder" });
    var startBtn = btn("練習を始める", function () { beginPractice(scopeIds(), rnd.checked); }, "primary", { id: "startPractice" });
    var info = h("p", { class: "muted", id: "scopeInfo" });
    function scopeIds() {
      var qs = prac;
      if (scope === "unanswered") qs = qs.filter(function (q) { return p.done[q.id] === undefined; });
      else if (scope === "starred") qs = qs.filter(function (q) { return p.starred[q.id]; });
      else if (scope === "wrong") qs = qs.filter(function (q) { return p.wrong[q.id]; });
      else if (scope === "chapter") qs = qs.filter(function (q) { return String(q.chapter) === chSel.value; });
      else if (scope === "examWrong") qs = exQs.filter(function (q) { return p.examWrong[q.id]; });
      return qs.map(function (q) { return q.id; });
    }
    function refresh() {
      var n = scopeIds().length;
      info.textContent = "この範囲の問題：" + n + " 問";
      startBtn.disabled = n === 0;
    }
    function beginPractice(ids, random) {
      if (random) ids = shuffle(ids);
      S.practice = { exam: ex, queue: ids, idx: 0, sel: [], answered: false, done: 0, correct: 0 };
      go("practice");
    }
    var unans = prac.filter(function (q) { return p.done[q.id] === undefined; }).length;
    var scopes = [
      ["all", "全部（" + prac.length + "）"],
      ["unanswered", "未回答（" + unans + "）"],
      ["starred", "チェック（★・あとで見直す）（" + prac.filter(function (q) { return p.starred[q.id]; }).length + "）"],
      ["wrong", "間違えた（" + prac.filter(function (q) { return p.wrong[q.id]; }).length + "）"],
      ["examWrong", "試験で間違えた（" + exQs.filter(function (q) { return p.examWrong[q.id]; }).length + "）"],
      ["chapter", "章ごと"]];
    var radios = scopes.map(function (s) {
      var r = h("input", { type: "radio", name: "scope", value: s[0], id: "scope-" + s[0] });
      if (s[0] === "all") r.checked = true;
      r.addEventListener("change", function () { scope = s[0]; chSel.disabled = scope !== "chapter"; refresh(); });
      return h("label", { style: "margin-right:16px;white-space:nowrap" }, r, " " + s[1]);
    });
    chSel.disabled = true;
    chSel.addEventListener("change", refresh);
    root.appendChild(h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "練習モード"),
      h("p", { class: "muted" }, "1問ずつ答えて、すぐに正解と解説を見られます。練習用の問題は、試験モードの問題とは別です。"),
      h("p", {}, btn("ランダム10問", function () {
        var ids = shuffle(prac.map(function (q) { return q.id; })).slice(0, 10);
        beginPractice(ids, false);
      }, "primary", { id: "random10", disabled: prac.length === 0 }), h("span", { class: "muted" }, "全範囲から10問")),
      h("div", { class: "row" }, radios, chSel),
      h("div", { class: "row" }, h("label", {}, rnd, " 順番をランダムにする")),
      info, startBtn));
    refresh();

    // 章ごと
    var tb = h("table", { id: "chapterStatus" }, h("tr", {}, h("th", {}, "章"), h("th", {}, "解答数／問題数"), h("th", {}, "正答率"), h("th", {}, "苦手（間違えた）"), h("th", {}, "未回答"), h("th", {})));
    chapterStats(ex, p).forEach(function (c) {
      tb.appendChild(h("tr", { "data-ch": String(c.no) },
        h("td", {}, "第" + c.no + "章 " + c.name),
        h("td", {}, c.answered + " / " + c.total),
        h("td", {}, c.answered ? pct(c.correct / c.answered) : "－"),
        h("td", {}, String(c.wrong)),
        h("td", {}, String(c.unanswered)),
        h("td", {}, btn("この章を解く", function () {
          beginPractice(prac.filter(function (q) { return q.chapter === c.no; }).map(function (q) { return q.id; }), false);
        }, "", { disabled: c.total === 0 }))));
    });
    root.appendChild(h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "章ごとの練習の状況"),
      h("p", { class: "muted" }, "正答率は、いちばん新しい答えが正解だった問題の数 ÷ 解答数です。"), tb));

    // 試験
    var tIn = h("input", { type: "number", id: "passInput", min: 1, max: 100, step: 1, value: String(Math.round(passTarget(ex) * 100)), style: "width:5em" });
    tIn.addEventListener("change", function () {
      var v = parseFloat(tIn.value);
      if (!(v >= 1 && v <= 100)) { tIn.value = String(Math.round(passTarget(ex) * 100)); return; }
      var st = getSettings(); st.passTargets = st.passTargets || {}; st.passTargets[ex.id] = v / 100; setSettings(st);
    });
    var have = exQs.length, cnt = Math.min(ex.questionCount, have);
    var saved = loadExamProgress(ex);
    var examCard = h("div", { class: "card", id: "examCard" },
      h("h2", { style: "margin-top:0" }, "試験モード"),
      h("p", {}, "設定：" + ex.questionCount + " 問・" + ex.minutes + " 分。章の割合に合わせて、試験用の問題からランダムに出します。採点するまで正解は出ません。時間切れで自動採点します。"),
      have < ex.questionCount ? h("div", { class: "notice", id: "shortNotice" }, "今ある試験用の問題は " + have + " 問です。設定の " + ex.questionCount + " 問に足りないので、ある分（" + cnt + " 問）だけ出します。") : null,
      h("div", { class: "row" }, h("label", { for: "passInput" }, "合否の目安（%）"), tIn, h("span", { class: "muted" }, FIXED_NOTE)));
    if (saved) {
      var n = saved.queue.filter(function (id) { return saved.answers[id] && saved.answers[id].length; }).length;
      examCard.appendChild(h("div", { class: "notice", id: "resumeNotice" }, "途中の試験があります（回答 " + n + " / " + saved.queue.length + " 問、残り " + fmtTime(saved.leftMs) + "）。閉じている間、残り時間は止まります。"));
      examCard.appendChild(btn("続きから", function () { resumeExam(saved); }, "primary", { id: "resumeExam" }));
      examCard.appendChild(btn("やめて新しく始める", function () {
        if (window.confirm("途中の試験を捨てて、新しく始めます。よいですか？")) { clearExamProgress(); startExam(); }
      }, "danger", { id: "restartExam", disabled: have === 0 }));
    } else {
      examCard.appendChild(btn("試験を始める", startExam, "primary", { id: "startExam", disabled: have === 0 }));
    }
    root.appendChild(examCard);

    // 履歴
    var hist = p.history;
    var hc = h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "試験の結果の履歴"));
    if (!hist.length) hc.appendChild(h("p", { class: "muted" }, "まだありません。"));
    else {
      var ht = h("table", { id: "historyTable" }, h("tr", {}, h("th", {}, "日時"), h("th", {}, "点数"), h("th", {}, "正解率"), h("th", {})));
      hist.slice(0, 10).forEach(function (e) {
        ht.appendChild(h("tr", {}, h("td", {}, new Date(e.at).toLocaleString("ja-JP")), h("td", {}, e.score + " / " + e.total), h("td", {}, pct(e.pct)),
          h("td", {}, btn("結果を見る", function () { S.result = e; go("result"); }))));
      });
      hc.appendChild(ht);
    }
    root.appendChild(hc);
    return root;
  }

  // ---------- 学習状況 ----------
  function viewStatus() {
    var ex = S.exam, p = getProg(ex.id), st = getSettings();
    var root = h("div", { id: "view-status" },
      btn("← メニューに戻る", function () { go("examMenu"); }, "", { id: "backMenu" }),
      h("h1", {}, "学習状況"));
    var prac = poolQs(ex, "practice");
    var unsolved = prac.filter(function (q) { return p.done[q.id] === undefined; }).length;

    var dateIn = h("input", { type: "date", id: "examDate", value: (st.examDates && st.examDates[ex.id]) || "" });
    dateIn.addEventListener("change", function () {
      var s2 = getSettings(); s2.examDates = s2.examDates || {};
      if (dateIn.value) s2.examDates[ex.id] = dateIn.value; else delete s2.examDates[ex.id];
      setSettings(s2); render();
    });
    var d = daysUntil(dateIn.value);
    var dayCard = h("div", { class: "card", id: "dayCard" },
      h("h2", { style: "margin-top:0" }, "試験日"),
      h("div", { class: "row" }, h("label", { for: "examDate" }, "試験日"), dateIn));
    if (d === null) dayCard.appendChild(h("p", { class: "muted" }, "試験日を入れると、残りの日数と1日の目安が出ます。"));
    else if (d < 0) dayCard.appendChild(h("p", { id: "daysLeft" }, "試験日を過ぎています。"));
    else {
      dayCard.appendChild(h("p", { class: "big", id: "daysLeft" }, d === 0 ? "今日が試験日です" : "試験日まであと " + d + " 日"));
      var per = d > 0 ? Math.ceil(unsolved / d) : unsolved;
      dayCard.appendChild(h("p", { id: "perDay" }, "1日の目安：" + per + " 問"));
      dayCard.appendChild(h("p", { class: "muted", id: "perDayFormula" }, "式：まだ解いていない練習問題 " + unsolved + " 問 ÷ 残り " + (d > 0 ? d : 1) + " 日（小数は切り上げ）。目安であり、決まりではありません。"));
    }
    root.appendChild(dayCard);

    var sc = chapterStats(ex, p);
    var A = sc.reduce(function (a, c) { return a + c.answered; }, 0), C = sc.reduce(function (a, c) { return a + c.correct; }, 0);
    var target = passTarget(ex);
    var sum = h("div", { class: "card", id: "summaryCard" }, h("h2", { style: "margin-top:0" }, "いまの正答率と目安"));
    sum.appendChild(h("p", { id: "streak" }, "連続で学習した日数：" + streakDays(p) + " 日" + (p.days[dayStr(new Date())] ? "" : "（今日はまだ解いていません）")));
    if (!A) sum.appendChild(h("p", { id: "gap" }, "練習問題をまだ解いていないので、正答率は出せません。"));
    else {
      var rate = C / A, gap = target - rate;
      sum.appendChild(h("p", { id: "rateNow" }, "練習の正答率：" + pct(rate) + "（" + C + " / " + A + " 問）"));
      sum.appendChild(h("p", { id: "gap" }, gap > 0 ? "目安の正答率 " + pct(target) + " まで、あと " + (Math.round(gap * 1000) / 10) + "%" : "目安の正答率 " + pct(target) + " に届いています。"));
    }
    sum.appendChild(h("p", { class: "muted", id: "rateNote" }, "練習の正答率は、本番の点数の目安ではありません。"));
    sum.appendChild(h("p", { class: "muted" }, FIXED_NOTE + "合格を予測するものではありません。"));
    root.appendChild(sum);

    var tb = h("table", { id: "chapterRates" }, h("tr", {}, h("th", {}, "章"), h("th", {}, "解答数／問題数"), h("th", {}, "正答率")));
    sc.forEach(function (c) {
      tb.appendChild(h("tr", {}, h("td", {}, "第" + c.no + "章 " + c.name), h("td", {}, c.answered + " / " + c.total), h("td", {}, c.answered ? pct(c.correct / c.answered) : "－")));
    });
    root.appendChild(h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "章ごとの正答率（練習）"), tb));
    return root;
  }

  // ---------- 問題の表示（練習・試験・解説で共通） ----------
  // o: { sel, locked, showAnswer, onChange }
  function questionCard(exam, q, o) {
    var wrap = h("div", { class: "card", "data-qid": q.id });
    var hint = q.type === "multi" ? "当てはまるものをすべて選んでください（全部合って正解）" : "1つ選んでください";
    wrap.appendChild(h("div", {},
      h("span", { class: "tag" }, chapterName(exam, q.chapter)), h("span", { class: "tag" }, q.topic),
      q.status === "仮" ? h("span", { class: "tag", title: "まだ人が確かめていない問題" }, "仮の問題") : null));
    wrap.appendChild(h("div", { class: "stem", id: "stem" }, q.stem));
    wrap.appendChild(h("p", { class: "muted" }, hint));
    var list = h("div", { role: q.type === "multi" ? "group" : "radiogroup", "aria-label": "選択肢" });
    var items = q.choices.map(function (c, i) {
      var b = h("button", { type: "button", class: "choice", "data-i": String(i), "aria-pressed": "false" },
        h("span", { class: "mark" }, MARKS[i]), h("span", {}, c));
      b.addEventListener("click", function () {
        if (o.locked) return;
        var s = o.sel, at = s.indexOf(i);
        if (q.type === "single") { s.length = 0; s.push(i); }
        else if (at >= 0) s.splice(at, 1); else s.push(i);
        paint();
        if (o.onChange) o.onChange();
      });
      list.appendChild(b);
      return b;
    });
    function paint() {
      items.forEach(function (b, i) {
        var chosen = o.sel.indexOf(i) >= 0, isAns = q.answer.indexOf(i) >= 0;
        b.className = "choice" + (o.showAnswer ? (isAns ? " correct" : (chosen ? " wrong" : "")) : (chosen ? " selected" : ""));
        b.setAttribute("aria-pressed", chosen ? "true" : "false");
        var old = b.querySelector(".flag");
        if (old) old.remove();
        if (o.showAnswer) {
          var t = "";
          if (isAns && chosen) t = "○ 正解（あなたの答え）";
          else if (isAns) t = "○ 正解";
          else if (chosen) t = "× あなたの答え（不正解）";
          if (t) b.appendChild(h("span", { class: "flag" }, t));
        }
      });
    }
    paint();
    wrap.appendChild(list);
    return wrap;
  }
  function verdictEl(ok, unanswered) {
    return h("div", { class: "verdict " + (ok ? "ok" : "ng"), id: "verdict", role: "status" },
      ok ? "○ 正解です" : (unanswered ? "× 未回答（不正解）" : "× 不正解です"));
  }
  function starBtn(ex, q) {
    var b = btn("", function () {
      var p = getProg(ex.id);
      if (p.starred[q.id]) delete p.starred[q.id]; else p.starred[q.id] = true;
      setProg(ex.id, p); paint();
    }, "star", { id: "starBtn" });
    function paint() {
      var on = !!getProg(ex.id).starred[q.id];
      b.textContent = on ? "★ チェック済み（はずす）" : "☆ チェックする";
      b.className = "star" + (on ? " on" : "");
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
    paint();
    return b;
  }
  // collapsed が true／false のときは、解説を details に入れる（練習モード：正解なら閉じ、不正解なら開く）。省くと、今までどおり全部見せる（試験の結果の画面）。
  function explanationBlock(ex, q, collapsed) {
    var explEl = linkTerms(h("div", { class: "expl", id: "explanation" }), q.explanation, ex, null); // 辞書にある用語を押せるようにする（解説だけ。問題文・選択肢には付けない）
    var src = q.source ? h("p", { class: "muted" }, "出どころ：" + q.source) : null;
    var body;
    if (collapsed === undefined) body = [explEl, src];
    else {
      var d = h("details", { id: "explDetails", class: "expl-details" }, h("summary", {}, "解説を見る"), explEl, src);
      d.open = !collapsed;
      body = [d];
    }
    return h("div", {}, h("h2", {}, "解説"), body, aiBlock(ex, q));
  }

  // ---------- 練習モード ----------
  function viewPractice() {
    var P = S.practice, ex = P.exam;
    var root = h("div", { id: "view-practice" });
    if (P.idx >= P.queue.length) {
      root.appendChild(petEl(ex, "m"));
      root.appendChild(h("h1", {}, "練習おわり"));
      root.appendChild(h("div", { class: "card" }, h("p", { class: "big", id: "practiceScore" }, P.correct + " / " + P.done + " 問正解"),
        h("p", {}, "お疲れさまでした。"),
        P.from ? btn("要点のページに戻る", function () { go(P.from); }, "primary", { id: "backStudy" }) : null,
        btn("メニューに戻る", function () { go("examMenu"); }, P.from ? "" : "primary", { id: "backMenu" })));
      return root;
    }
    var q = qById(ex, P.queue[P.idx]);
    var pet = petEl(ex, "s"); // 練習中は、問題の邪魔をしない小ささで、上の行の右に出す
    root.appendChild(h("div", { class: "row" },
      btn("← やめる", function () { go(P.from || "examMenu"); }),
      h("strong", { id: "progress" }, "問 " + (P.idx + 1) + " / " + P.queue.length), pet));
    var answerBtn = btn("答える", doAnswer, "primary", { id: "answerBtn", disabled: true });
    var o = { sel: P.sel, locked: false, showAnswer: false, onChange: function () { answerBtn.disabled = P.sel.length === 0; } };
    var card = questionCard(ex, q, o);
    root.appendChild(card);
    var after = h("div", {});
    root.appendChild(answerBtn);
    root.appendChild(after);
    function doAnswer() {
      if (!P.sel.length || P.answered) return;
      P.answered = true; o.locked = true; o.showAnswer = true;
      var ok = isCorrect(q, P.sel);
      var p = getProg(ex.id);
      if (q.pool === "exam") { if (ok) delete p.examWrong[q.id]; } // 試験の問題は「試験で間違えた」からだけ出る
      else {
        p.done[q.id] = ok ? 1 : 0;
        if (ok) delete p.wrong[q.id]; else p.wrong[q.id] = true;
      }
      markToday(p);
      setProg(ex.id, p);
      if (pet) { var np = petEl(ex, "s"); pet.replaceWith(np); pet = np; } // 正解が増えて姿が変わったら、その場で変える
      P.done++; if (ok) P.correct++;
      answerBtn.remove();
      var fresh = questionCard(ex, q, o); // 色と記号を付けた形に差し替える
      card.replaceWith(fresh); card = fresh;
      after.appendChild(verdictEl(ok, false));
      if (q.pool !== "exam") after.appendChild(h("div", { class: "row" }, starBtn(ex, q)));
      after.appendChild(explanationBlock(ex, q, ok)); // 正解なら閉じ、不正解なら開く
      var last = P.idx + 1 >= P.queue.length;
      after.appendChild(btn(last ? "終わる" : "次の問題へ", function () { P.idx++; P.sel = []; P.answered = false; render(); }, "primary", { id: "nextBtn" }));
    }
    return root;
  }

  // ---------- 試験モード ----------
  // 章の重みの割合で問題数を決める。足りない章の分は、まだ余っている章へ回す。試験用の問題だけを使う。
  function allocate(ex) {
    var byCh = {}, pool = poolQs(ex, "exam");
    pool.forEach(function (q) { (byCh[q.chapter] = byCh[q.chapter] || []).push(q); });
    var N = Math.min(ex.questionCount, pool.length);
    var chs = ex.chapters.filter(function (c) { return (byCh[c.no] || []).length; });
    var wsum = chs.reduce(function (a, c) { return a + c.weight; }, 0);
    var cnt = {}, rem = [], used = 0;
    chs.forEach(function (c) {
      var exact = N * c.weight / wsum;
      var base = Math.min(Math.floor(exact), byCh[c.no].length);
      cnt[c.no] = base; used += base;
      rem.push({ no: c.no, frac: exact - Math.floor(exact), w: c.weight });
    });
    rem.sort(function (a, b) { return b.frac - a.frac || b.w - a.w; });
    var guard = 0;
    while (used < N && guard++ < 1000) {
      var progressed = false;
      for (var i = 0; i < rem.length && used < N; i++) {
        var no = rem[i].no;
        if (cnt[no] < byCh[no].length) { cnt[no]++; used++; progressed = true; }
      }
      if (!progressed) break;
    }
    var ids = [];
    chs.forEach(function (c) { shuffle(byCh[c.no]).slice(0, cnt[c.no]).forEach(function (q) { ids.push(q.id); }); });
    return shuffle(ids);
  }
  // 途中の状態の保存（閉じても同じブラウザで続きから再開できる。閉じている間、残り時間は止まる）
  function saveExam() {
    var E = S.ex;
    if (!E || E.submitted) return;
    save(KEY_EXAM, { examId: E.exam.id, queue: E.queue, idx: E.idx, answers: E.answers, flags: E.flags, leftMs: Math.max(0, E.endAt - Date.now()), limited: E.limited, planned: E.planned, savedAt: Date.now() });
  }
  function loadExamProgress(ex) {
    var s = load(KEY_EXAM, null);
    if (!s || s.examId !== ex.id || !Array.isArray(s.queue)) return null;
    s.queue = s.queue.filter(function (id) { var q = qById(ex, id); return q && q.pool === "exam"; });
    if (!s.queue.length) return null;
    s.answers = s.answers || {}; s.flags = s.flags || {};
    s.idx = Math.min(Math.max(0, s.idx | 0), s.queue.length - 1);
    s.leftMs = typeof s.leftMs === "number" ? s.leftMs : ex.minutes * 60000;
    return s;
  }
  function clearExamProgress() { try { localStorage.removeItem(KEY_EXAM); } catch (e) {} }
  function startExam() {
    var ex = S.exam;
    var ids = allocate(ex);
    S.ex = { exam: ex, queue: ids, idx: 0, answers: {}, flags: {}, endAt: Date.now() + ex.minutes * 60000, limited: ids.length < ex.questionCount, planned: ex.questionCount, submitted: false };
    saveExam();
    go("exam");
  }
  function resumeExam(s) {
    var ex = S.exam;
    S.ex = { exam: ex, queue: s.queue, idx: s.idx, answers: s.answers, flags: s.flags, endAt: Date.now() + s.leftMs, limited: !!s.limited, planned: s.planned, submitted: false };
    go("exam");
  }
  function viewExam() {
    var E = S.ex, ex = E.exam;
    var root = h("div", { id: "view-exam" });
    var timer = h("span", { class: "timer", id: "timer", role: "timer" }, fmtTime(E.endAt - Date.now()));
    root.appendChild(h("div", { class: "row" }, h("strong", {}, "試験モード"), h("span", { class: "right" }, "残り時間 "), timer));
    root.appendChild(h("p", { class: "muted" }, "採点するまで、正解は出ません。前後の問題に戻って直せます。途中でページを閉じても、このブラウザなら続きから再開できます。"));
    if (E.limited) root.appendChild(h("div", { class: "notice", id: "limitedNotice" }, "問題が足りないので、設定の " + E.planned + " 問ではなく、ある分の " + E.queue.length + " 問だけ出しています。"));
    stopTimer();
    var ticks = 0;
    timerId = setInterval(function () {
      var left = E.endAt - Date.now();
      timer.textContent = fmtTime(left);
      timer.className = "timer" + (left < 60000 ? " low" : "");
      if (++ticks % 8 === 0) saveExam();
      if (left <= 0) { stopTimer(); submitExam(true); }
    }, 250);

    var q = qById(ex, E.queue[E.idx]);
    var navBox = h("div", { class: "nav", id: "navGrid", role: "group", "aria-label": "問題番号" });
    function paintNav() {
      navBox.textContent = "";
      E.queue.forEach(function (id, i) {
        var done = E.answers[id] && E.answers[id].length;
        var cls = (done ? "ans " : "") + (E.flags[id] ? "flagged " : "") + (i === E.idx ? "cur" : "");
        navBox.appendChild(btn(String(i + 1), function () { E.idx = i; saveExam(); render(); }, cls, { "aria-label": "問" + (i + 1) + (done ? "（回答済み）" : "（未回答）") + (E.flags[id] ? "（見直す）" : "") }));
      });
    }
    paintNav();
    root.appendChild(navBox);
    root.appendChild(h("p", { class: "muted" }, "水色＝回答済み　下の黄色い線＝見直す印"));

    root.appendChild(h("strong", { id: "qno" }, "問 " + (E.idx + 1) + " / " + E.queue.length));
    E.answers[q.id] = E.answers[q.id] || [];
    root.appendChild(questionCard(ex, q, { sel: E.answers[q.id], locked: false, showAnswer: false, onChange: function () { paintNav(); saveExam(); } }));
    var flagBtn = btn("", function () { if (E.flags[q.id]) delete E.flags[q.id]; else E.flags[q.id] = true; paintFlag(); paintNav(); saveExam(); }, "star", { id: "flagBtn" });
    function paintFlag() {
      var on = !!E.flags[q.id];
      flagBtn.textContent = on ? "見直す印をはずす" : "見直す印をつける";
      flagBtn.className = "star" + (on ? " on" : "");
      flagBtn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    paintFlag();
    root.appendChild(h("div", { class: "row" },
      btn("← 前の問題", function () { E.idx--; saveExam(); render(); }, "", { disabled: E.idx === 0, id: "prevBtn" }),
      btn("次の問題 →", function () { E.idx++; saveExam(); render(); }, "", { disabled: E.idx >= E.queue.length - 1, id: "nextBtnExam" }),
      flagBtn,
      btn("提出して採点する", function () { submitExam(false); }, "primary right", { id: "submitBtn" })));
    return root;
  }
  function submitExam(auto) {
    var E = S.ex;
    if (!E || E.submitted) return;
    if (!auto) {
      var un = E.queue.filter(function (id) { return !(E.answers[id] && E.answers[id].length); }).length;
      if (!window.confirm((un ? "まだ答えていない問題が " + un + " 問あります。" : "") + "提出して採点します。よいですか？")) return;
    }
    E.submitted = true; stopTimer(); clearExamProgress();
    var ex = E.exam, p = getProg(ex.id);
    var byCh = {}, score = 0, answers = {};
    E.queue.forEach(function (id) {
      var q = qById(ex, id), sel = E.answers[id] || [];
      var ok = isCorrect(q, sel);
      answers[id] = sel.slice();
      var c = byCh[q.chapter] = byCh[q.chapter] || [0, 0];
      c[1]++;
      if (ok) { c[0]++; score++; delete p.examWrong[id]; } else p.examWrong[id] = true;
    });
    markToday(p);
    var total = E.queue.length, rate = total ? score / total : 0, target = passTarget(ex);
    var entry = { at: Date.now(), queue: E.queue.slice(), answers: answers, score: score, total: total, pct: rate, target: target, pass: rate >= target, byChapter: byCh, limited: E.limited, planned: E.planned, auto: !!auto };
    p.history.unshift(entry);
    p.history = p.history.slice(0, 30);
    setProg(ex.id, p);
    S.result = entry; S.ex = null;
    go("result");
  }

  // ---------- 結果と解説 ----------
  function viewResult() {
    var ex = S.exam, e = S.result;
    var root = h("div", { id: "view-result" },
      btn("← メニューに戻る", function () { go("examMenu"); }, "", { id: "backMenu" }),
      h("h1", {}, "試験の結果"),
      e.auto ? h("div", { class: "notice", id: "autoNotice" }, "時間切れになったので、自動で採点しました。") : null,
      e.limited ? h("div", { class: "notice" }, "問題が足りなかったので、設定の " + e.planned + " 問ではなく " + e.total + " 問で行いました。") : null);
    var note = (ex.passNote && ex.passNote.indexOf("公式の基準ではない目安") >= 0) ? ex.passNote : FIXED_NOTE + (ex.passNote || "");
    root.appendChild(h("div", { class: "card" },
      h("p", { class: "big", id: "score" }, e.score + " / " + e.total + " 問正解"),
      h("p", { id: "rate" }, "正解率 " + pct(e.pct) + "　（目安 " + pct(e.target) + "）"),
      h("div", { class: "verdict " + (e.pass ? "ok" : "ng"), id: "passVerdict" }, e.pass ? "○ 目安の正解率に届いています" : "× 目安の正解率に届いていません"),
      h("p", { class: "muted", id: "passNote" }, note)));
    var tb = h("table", { id: "chapterTable" }, h("tr", {}, h("th", {}, "章"), h("th", {}, "正解"), h("th", {}, "正解率")));
    ex.chapters.forEach(function (c) {
      var v = e.byChapter[c.no];
      if (!v) return;
      tb.appendChild(h("tr", {}, h("td", {}, "第" + c.no + "章 " + c.name), h("td", {}, v[0] + " / " + v[1]), h("td", {}, pct(v[0] / v[1]))));
    });
    root.appendChild(h("h2", {}, "章ごとの正解率"));
    root.appendChild(tb);
    root.appendChild(h("p", { class: "muted" }, "間違えた問題は、練習モードの「試験で間違えた」から解き直せます。"));
    root.appendChild(h("h2", {}, "1問ずつ見る"));
    var lt = h("table", { id: "qTable" }, h("tr", {}, h("th", {}, "番号"), h("th", {}, "結果"), h("th", {}, "問題"), h("th", {})));
    e.queue.forEach(function (id, i) {
      var q = qById(ex, id);
      if (!q) return;
      var ok = isCorrect(q, e.answers[id]);
      lt.appendChild(h("tr", {}, h("td", {}, String(i + 1)), h("td", { class: ok ? "" : "err" }, ok ? "○" : "×"),
        h("td", {}, q.stem.length > 40 ? q.stem.slice(0, 40) + "…" : q.stem),
        h("td", {}, btn("解説", function () { S.review = { entry: e, i: i }; go("review"); }, "", { "data-review": String(i) }))));
    });
    root.appendChild(lt);
    return root;
  }
  function viewReview() {
    var ex = S.exam, R = S.review, e = R.entry;
    var id = e.queue[R.i], q = qById(ex, id);
    var root = h("div", { id: "view-review" },
      btn("← 結果に戻る", function () { go("result"); }, "", { id: "backResult" }),
      h("strong", {}, " 問 " + (R.i + 1) + " / " + e.queue.length));
    if (!q) { root.appendChild(h("p", {}, "この問題は今のデータにありません。")); return root; }
    var sel = e.answers[id] || [];
    root.appendChild(questionCard(ex, q, { sel: sel, locked: true, showAnswer: true }));
    root.appendChild(verdictEl(isCorrect(q, sel), !sel.length));
    if (q.pool !== "exam") root.appendChild(h("div", { class: "row" }, starBtn(ex, q)));
    root.appendChild(explanationBlock(ex, q));
    root.appendChild(h("div", { class: "row" },
      btn("← 前", function () { R.i--; render(); }, "", { disabled: R.i === 0 }),
      btn("次 →", function () { R.i++; render(); }, "", { disabled: R.i >= e.queue.length - 1 })));
    return root;
  }

  // ---------- 勉強（要点まとめ）と辞書 ----------
  var STUDY_VIEWS = { studyHome: 1, studyChapter: 1, studyPage: 1, glossary: 1, term: 1 };
  // 試験の途中（保存されている）のあいだは、勉強と辞書を開かない。ホームに戻って開く抜け道もふさぐ。
  function examBusy() { return !!load(KEY_EXAM, null); }
  function normS(s) {
    return String(s).normalize("NFKC").toLowerCase().replace(/\s+/g, "").replace(/[\u30a1-\u30f6]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 96); });
  }
  function glossaryKeys(ex) {
    if (ex._gkeys) return ex._gkeys;
    var keys = [];
    (ex.glossary || []).forEach(function (g) {
      [g.term].concat(g.aliases || []).forEach(function (t) {
        if (t && t.length >= 2) keys.push({ text: t, low: t.toLowerCase(), entry: g });
      });
    });
    keys.sort(function (a, b) { return b.text.length - a.text.length; }); // 長い用語から先に当てる
    ex._gkeys = keys;
    return keys;
  }
  function isAl(c) { return /[A-Za-z0-9]/.test(c || ""); }
  // 文の中の、辞書にある用語の場所を探す。同じ用語は最初の1回だけ。
  function findTerms(text, ex) {
    var keys = glossaryKeys(ex), low = text.toLowerCase(), found = [], used = {};
    if (low.length !== text.length) low = text;
    keys.forEach(function (k) {
      if (used[k.entry.id]) return;
      var from = 0;
      while (true) {
        var i = low.indexOf(k.low, from);
        if (i < 0) return;
        var j = i + k.low.length;
        from = i + 1;
        if (isAl(k.text.charAt(0)) && isAl(text.charAt(i - 1))) continue;
        if (isAl(k.text.charAt(k.text.length - 1)) && isAl(text.charAt(j))) continue;
        // skip に書いた形（例：「引用元」）のときは、別の意味なのでボタンを付けない
        if ((k.entry.skip || []).some(function (s) { return text.substr(i, s.length) === s; })) continue;
        if (found.some(function (f) { return i < f.end && j > f.start; })) continue;
        found.push({ start: i, end: j, entry: k.entry });
        used[k.entry.id] = true;
        return;
      }
    });
    found.sort(function (a, b) { return a.start - b.start; });
    return found;
  }
  var openHost = null; // いま意味の枠を開いている場所（1か所だけ）
  function closeTerm(host) {
    if (!host || !host._pop) return;
    if (host._pop._btn) host._pop._btn.setAttribute("aria-expanded", "false");
    host._pop.remove();
    host._pop = null;
    if (openHost === host) openHost = null;
  }
  // ctx.openPage(g) があれば、枠に「辞書のページで見る」を出す
  function toggleTerm(host, g, b, ctx) {
    var same = host._pop && host._pop._btn === b;
    closeTerm(openHost);
    closeTerm(host);
    if (same) return;
    function shut() { closeTerm(host); b.focus(); }
    var pop = h("div", { class: "termpop", role: "region", "aria-label": "用語の意味：" + g.term, tabIndex: -1, "data-pop": g.id },
      h("strong", {}, g.term), g.reading ? h("span", { class: "muted" }, "（" + g.reading + "）") : null,
      h("p", { class: "tp-meaning" }, g.meaning),
      g.status === "仮" ? h("p", { class: "muted" }, "確認中の説明です。") : null,
      h("div", { class: "row" },
        btn("閉じる", shut, "", { "data-close": "1" }),
        ctx && ctx.openPage ? btn("辞書のページで見る", function () { ctx.openPage(g); }, "", { "data-open-term": g.id }) : null));
    pop.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.preventDefault(); shut(); } });
    pop._btn = b;
    host.insertAdjacentElement("afterend", pop);
    host._pop = pop;
    openHost = host;
    b.setAttribute("aria-expanded", "true");
    pop.focus();
  }
  // el の中に text を入れ、辞書にある用語は押せるボタンにする
  function linkTerms(el, text, ex, ctx) {
    text = String(text);
    el.textContent = "";
    var pos = 0;
    findTerms(text, ex).forEach(function (f) {
      if (f.start > pos) el.appendChild(document.createTextNode(text.slice(pos, f.start)));
      var b = h("button", { type: "button", class: "term", "aria-expanded": "false", "data-term": f.entry.id }, text.slice(f.start, f.end));
      b.addEventListener("click", function () { toggleTerm(el, f.entry, b, ctx); });
      b.addEventListener("keydown", function (e) { if (e.key === "Escape" && el._pop) { e.preventDefault(); closeTerm(el); b.focus(); } });
      el.appendChild(b);
      pos = f.end;
    });
    if (pos < text.length) el.appendChild(document.createTextNode(text.slice(pos)));
    return el;
  }

  // ホームの試験のカードに出す2つのボタン（ファイルがある試験だけ）
  function studyButtons(ex) {
    var hasS = ex.study.length > 0, hasG = ex.glossary.length > 0;
    if (!hasS && !hasG) return null;
    var busy = examBusy();
    return h("div", { class: "row study-buttons" },
      hasS ? btn("勉強（要点まとめ）", function () { S.exam = ex; S.st = { ch: null, id: null }; go("studyHome"); }, "", { "data-study": ex.id, disabled: busy }) : null,
      hasG ? btn("辞書", function () { S.exam = ex; S.gl = { q: "", id: null, back: null }; go("glossary"); }, "", { "data-glossary": ex.id, disabled: busy }) : null,
      busy ? h("p", { class: "muted", id: "busyNote" }, "途中の試験があるので、試験を終えるまで、勉強と辞書は開けません。") : null);
  }

  function studyRead(ex, s) { return !!getProg(ex.id).read[s.id]; }
  function studyPractice(ex, s) {
    return poolQs(ex, "practice").filter(function (q) { return q.chapter === s.chapter && q.topic === s.topic; });
  }
  function glossaryTopicStudy(ex, topic) {
    return ex.study.filter(function (s) { return s.topic === topic; })[0];
  }
  function openStudyPage(s) { S.st = { ch: s.chapter, id: s.id }; go("studyPage"); }
  function openTermPage(ex, g, back) { S.exam = ex; S.gl.id = g.id; S.gl.back = back || null; go("term"); }

  function viewStudyHome() {
    var ex = S.exam, p = getProg(ex.id);
    var root = h("div", { id: "view-study" },
      btn("← 試験を選ぶ", function () { go("home"); }, "", { id: "backHome" }),
      h("h1", {}, "勉強（要点まとめ）"),
      h("p", { class: "muted" }, ex.name),
      h("p", {}, "章を選ぶと、中項目ごとの要点を読めます。読んだら、その項目の練習問題をすぐ解けます。点線の用語を押すと、意味が出ます。"));
    ex.chapters.forEach(function (c) {
      var items = ex.study.filter(function (s) { return s.chapter === c.no; });
      var read = items.filter(function (s) { return p.read[s.id]; }).length;
      root.appendChild(h("div", { class: "card", "data-ch": String(c.no) },
        h("h2", { style: "margin-top:0" }, "第" + c.no + "章 " + c.name),
        h("p", { class: "muted" }, items.length ? "要点 " + items.length + " 項目・読んだ " + read + " 項目" : "要点は準備中です。"),
        btn("この章を開く", function () { S.st = { ch: c.no, id: null }; go("studyChapter"); }, "primary", { disabled: !items.length })));
    });
    return root;
  }
  function viewStudyChapter() {
    var ex = S.exam, p = getProg(ex.id), no = S.st.ch;
    var root = h("div", { id: "view-study-chapter" },
      btn("← 章の一覧", function () { go("studyHome"); }, "", { id: "backStudy" }),
      h("h1", {}, chapterName(ex, no)));
    ex.study.filter(function (s) { return s.chapter === no; }).forEach(function (s) {
      root.appendChild(h("div", { class: "card", "data-study-id": s.id },
        h("h2", { style: "margin-top:0" }, s.topic, p.read[s.id] ? h("span", { class: "tag readtag" }, "読んだ") : null),
        btn("要点を読む", function () { openStudyPage(s); }, "primary", { "data-open": s.id })));
    });
    return root;
  }
  function viewStudyPage() {
    var ex = S.exam, s = ex.study.filter(function (x) { return x.id === S.st.id; })[0];
    if (!s) { S.view = "studyHome"; return viewStudyHome(); }
    var idx = ex.study.indexOf(s), prev = ex.study[idx - 1], next = ex.study[idx + 1];
    var ctx = { openPage: function (g) { openTermPage(ex, g, function () { go("studyPage"); }); } };
    var root = h("div", { id: "view-study-page" },
      btn("← 項目の一覧", function () { S.st = { ch: s.chapter, id: null }; go("studyChapter"); }, "", { id: "backStudy" }),
      h("div", {}, h("span", { class: "tag" }, chapterName(ex, s.chapter))),
      h("h1", { id: "studyTitle" }, s.topic));
    var ul = h("ul", { class: "points", id: "studyPoints" });
    s.points.forEach(function (t) {
      var d = linkTerms(h("div", { class: "ptxt" }), t, ex, ctx);
      ul.appendChild(h("li", {}, d));
    });
    // 同じページの中で、同じ用語を2回つながないよう、1文ごとではなくページ全体で最初の1回だけにする
    dedupeTerms(ul);
    root.appendChild(h("div", { class: "card" }, ul));
    var rb = btn("", function () {
      var pr = getProg(ex.id);
      if (pr.read[s.id]) delete pr.read[s.id]; else pr.read[s.id] = true;
      setProg(ex.id, pr); paintRead();
    }, "star", { id: "readBtn" });
    function paintRead() {
      var on = studyRead(ex, s);
      rb.textContent = on ? "✓ 読んだ（印をはずす）" : "読んだ印をつける";
      rb.className = "star" + (on ? " on" : "");
      rb.setAttribute("aria-pressed", on ? "true" : "false");
    }
    paintRead();
    var qs = studyPractice(ex, s);
    root.appendChild(h("div", { class: "row" },
      qs.length ? btn("この項目の練習問題を解く（" + qs.length + " 問）", function () {
        S.practice = { exam: ex, queue: qs.map(function (q) { return q.id; }), idx: 0, sel: [], answered: false, done: 0, correct: 0, from: "studyPage" };
        go("practice");
      }, "primary", { id: "studyPractice" }) : null,
      rb));
    root.appendChild(h("div", { class: "row" },
      btn("← 前の項目" + (prev ? "：" + prev.topic : ""), function () { openStudyPage(prev); }, "", { id: "studyPrev", disabled: !prev }),
      btn("次の項目" + (next ? "：" + next.topic : "") + " →", function () { openStudyPage(next); }, "", { id: "studyNext", disabled: !next })));
    return root;
  }
  // ページの中で、同じ用語のボタンが2つ以上あれば、2つ目からは文字に戻す
  function dedupeTerms(root) {
    var seen = {};
    Array.prototype.slice.call(root.querySelectorAll("button.term")).forEach(function (b) {
      var id = b.getAttribute("data-term");
      if (seen[id]) b.replaceWith(document.createTextNode(b.textContent)); else seen[id] = true;
    });
  }

  function viewGlossary() {
    var ex = S.exam;
    var root = h("div", { id: "view-glossary" },
      btn("← 試験を選ぶ", function () { go("home"); }, "", { id: "backHome" }),
      h("h1", {}, "辞書"),
      h("p", { class: "muted" }, ex.name + "：用語 " + ex.glossary.length + " 語"));
    var inp = h("input", { type: "text", id: "glSearch", size: 30, value: S.gl.q || "", placeholder: "用語や読みで探す（例：らぐ）", autocomplete: "off" });
    root.appendChild(h("div", { class: "row" }, h("label", { for: "glSearch" }, "検索"), inp));
    var count = h("p", { class: "muted", id: "glCount", role: "status" });
    var list = h("div", { id: "glList" });
    root.appendChild(count);
    root.appendChild(list);
    function paint() {
      var q = normS(inp.value || ""), n = 0;
      list.textContent = "";
      ex.chapters.forEach(function (c) {
        var items = ex.glossary.filter(function (g) {
          if (g.chapter !== c.no) return false;
          if (!q) return true;
          return [g.term, g.reading].concat(g.aliases || []).some(function (t) { return t && normS(t).indexOf(q) >= 0; });
        }).sort(function (a, b) { return String(a.reading).localeCompare(String(b.reading), "ja"); });
        if (!items.length) return;
        n += items.length;
        var ul = h("ul", { class: "gl-list" });
        items.forEach(function (g) {
          ul.appendChild(h("li", {}, btn(g.term, function () { openTermPage(ex, g, null); }, "gl-term", { "data-term-page": g.id }), h("span", { class: "muted" }, " " + g.reading)));
        });
        list.appendChild(h("div", { class: "card", "data-ch": String(c.no) }, h("h2", { style: "margin-top:0" }, "第" + c.no + "章 " + c.name + "（" + items.length + "）"), ul));
      });
      count.textContent = q ? (n ? n + " 語が見つかりました。" : "見つかりませんでした。別の言葉で探してください。") : "章ごとの一覧です。用語を押すと、意味を見られます。";
    }
    inp.addEventListener("input", function () { S.gl.q = inp.value; paint(); });
    paint();
    return root;
  }
  function viewTerm() {
    var ex = S.exam, g = ex.glossary.filter(function (x) { return x.id === S.gl.id; })[0];
    if (!g) { S.view = "glossary"; return viewGlossary(); }
    var back = S.gl.back;
    var root = h("div", { id: "view-term" },
      btn(back ? "← 要点に戻る" : "← 辞書に戻る", function () { if (back) back(); else go("glossary"); }, "", { id: "backGlossary" }),
      h("div", {}, h("span", { class: "tag" }, chapterName(ex, g.chapter))),
      h("h1", { id: "termTitle" }, g.term),
      g.reading ? h("p", { class: "muted" }, "読み：" + g.reading + ((g.aliases || []).length ? "　ほかの書き方：" + g.aliases.join("、") : "")) : null,
      h("div", { class: "card" }, h("p", { id: "termMeaning", style: "margin:0" }, g.meaning)));
    var rel = (g.topics || []).map(function (t) { return glossaryTopicStudy(ex, t); }).filter(Boolean);
    if (rel.length) {
      root.appendChild(h("h2", {}, "関連する中項目"));
      root.appendChild(h("div", { class: "row" }, rel.map(function (s) {
        return btn(s.topic + "の要点へ", function () { openStudyPage(s); }, "", { "data-related": s.id });
      })));
    }
    return root;
  }

  document.getElementById("homeLink").addEventListener("click", function (ev) {
    ev.preventDefault();
    if (S.view === "exam") saveExam(); // 試験の途中の状態は保存される（試験のメニューから続きから再開できる）
    S.ex = null; S.view = "home"; render();
  });
  window.addEventListener("pagehide", saveExam);

  render();
})();
