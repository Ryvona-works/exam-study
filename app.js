// 資格の勉強アプリ。素の JavaScript。外のスクリプトは読み込まない。
(function () {
  "use strict";

  var KEY_PROGRESS = "examStudy.progress.v1";
  var KEY_SETTINGS = "examStudy.settings.v1";
  var KEY_EXAM = "examStudy.examInProgress.v1";
  var GEM = "https://generativelanguage.googleapis.com/v1beta";
  var MARKS = ["①", "②", "③", "④"];
  var FIXED_NOTE = "公式の基準ではない目安です（合格基準は公表されていません）。";
  var CAUTION = "キーはこのブラウザの中だけに保存され、Google の Gemini 以外には送られません。無料枠で送った文章は、Google の製品の改善に使われることがあります。個人の情報や秘密の文章は入れないでください。";

  var app = document.getElementById("app");
  var exams = window.EXAMS || [];
  // exams/ の別ファイルで足した問題（window.EXAM_QUESTIONS[試験のid]）を合わせる
  exams.forEach(function (ex) {
    ex.questions = (ex.questions || []).concat((window.EXAM_QUESTIONS || {})[ex.id] || []);
  });
  var S = { view: "home", exam: null, practice: null, ex: null, result: null, review: null, flash: "" };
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
    return { starred: p.starred || {}, wrong: p.wrong || {}, history: p.history || [], examWrong: p.examWrong || {}, done: p.done || {}, days: p.days || {} };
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
        if (q.type === "multi" && q.answer.length < 2) errs.push(w + "multi なのに正解が1つです");
      }
      if (q.type !== "single" && q.type !== "multi") errs.push(w + "type が不正です");
      if (q.pool !== "exam" && q.pool !== "practice") errs.push(w + "pool が不正です（exam か practice）");
      if (!q.stem || !q.explanation) errs.push(w + "stem か explanation が空です");
    });
    return errs;
  }

  // ---------- 画面の出し分け ----------
  function render() {
    if (S.view !== "exam") stopTimer();
    app.textContent = "";
    var dn = draftNote();
    if (dn) app.appendChild(dn);
    var v = S.view, node;
    if (v === "home") node = viewHome();
    else if (v === "examMenu") node = viewExamMenu();
    else if (v === "practice") node = viewPractice();
    else if (v === "exam") node = viewExam();
    else if (v === "status") node = viewStatus();
    else if (v === "result") node = viewResult();
    else node = viewReview();
    app.appendChild(node);
    window.scrollTo(0, 0);
  }
  // 画面の一番上に出す1行。仮の問題が1つでもあるあいだ出す（スマホでは title 属性が読めないため）
  function draftNote() {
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
      var errs = validateExam(ex);
      var p = getProg(ex.id);
      root.appendChild(h("div", { class: "card" },
        h("h2", { style: "margin-top:0" }, ex.name),
        h("p", { class: "muted" }, "練習用 " + poolQs(ex, "practice").length + " 問・試験用 " + poolQs(ex, "exam").length + " 問　／　試験モード " + ex.questionCount + " 問・" + ex.minutes + " 分　／　チェック " + Object.keys(p.starred).length + "　間違い " + Object.keys(p.wrong).length),
        errs.length ? h("div", { class: "notice" }, "問題データに問題があります：", h("ul", {}, errs.slice(0, 8).map(function (m) { return h("li", {}, m); }))) : null,
        btn("この試験を選ぶ", function () { S.exam = ex; go("examMenu"); }, "primary", { "data-exam": ex.id })
      ));
    });
    root.appendChild(settingsCard());
    root.appendChild(h("div", { class: "card" },
      h("h2", { style: "margin-top:0" }, "記録"),
      h("p", { class: "muted" }, "チェック・間違い・試験の結果は、このブラウザの中だけに保存されます。"),
      btn("記録を消す", function () {
        if (window.confirm("チェック・間違い・試験の結果の記録をすべて消します。元に戻せません。よいですか？")) {
          try { localStorage.removeItem(KEY_PROGRESS); } catch (e) {}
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
  function explanationBlock(ex, q) {
    return h("div", {},
      h("h2", {}, "解説"),
      h("div", { class: "expl", id: "explanation" }, q.explanation),
      q.source ? h("p", { class: "muted" }, "出どころ：" + q.source) : null,
      aiBlock(ex, q));
  }

  // ---------- 練習モード ----------
  function viewPractice() {
    var P = S.practice, ex = P.exam;
    var root = h("div", { id: "view-practice" });
    if (P.idx >= P.queue.length) {
      root.appendChild(h("h1", {}, "練習おわり"));
      root.appendChild(h("div", { class: "card" }, h("p", { class: "big", id: "practiceScore" }, P.correct + " / " + P.done + " 問正解"),
        h("p", {}, "お疲れさまでした。"),
        btn("メニューに戻る", function () { go("examMenu"); }, "primary", { id: "backMenu" })));
      return root;
    }
    var q = qById(ex, P.queue[P.idx]);
    root.appendChild(h("div", { class: "row" },
      btn("← やめる", function () { go("examMenu"); }),
      h("strong", { id: "progress" }, "問 " + (P.idx + 1) + " / " + P.queue.length)));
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
      P.done++; if (ok) P.correct++;
      answerBtn.remove();
      var fresh = questionCard(ex, q, o); // 色と記号を付けた形に差し替える
      card.replaceWith(fresh); card = fresh;
      after.appendChild(verdictEl(ok, false));
      if (q.pool !== "exam") after.appendChild(h("div", { class: "row" }, starBtn(ex, q)));
      after.appendChild(explanationBlock(ex, q));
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

  document.getElementById("homeLink").addEventListener("click", function (ev) {
    ev.preventDefault();
    if (S.view === "exam") saveExam(); // 試験の途中の状態は保存される（試験のメニューから続きから再開できる）
    S.ex = null; S.view = "home"; render();
  });
  window.addEventListener("pagehide", saveExam);

  render();
})();
