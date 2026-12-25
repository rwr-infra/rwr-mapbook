/**
 * 本地预览专用的「页面改字」编辑模式。
 *
 * 只由 tools/preview/serve.py 在 HTML 末尾注入（连同 window.__RWR_EDIT__ 配置），
 * 线上静态站没有这个文件、也没有入口按钮。保存走 POST /__edit/save，由
 * edit_backend.py 把差分精确写回 content/ 下当前语言的那一篇源文件；
 * 保存期间不刷新页面，热更新在编辑模式下也暂时不替换 <article>。
 */
(function () {
  var cfg = window.__RWR_EDIT__;
  if (!cfg) return;

  var article = document.querySelector("article.md-content__inner");
  if (!article) return;

  var BLOCK_TAG = /^(H[1-6]|P|LI|TD|TH|DT|DD|BLOCKQUOTE|FIGCAPTION|SUMMARY|CAPTION)$/;
  var SKIP_SEL = ".headerlink, .md-clipboard, .ts-tpl, .ts-search, .ts-shot, .ts-count, .ts-b3d, svg, img, button, input, textarea, select";
  var EXCLUDE_SEL = ".ts-search, .ts-shot, .ts-tpl, .ts-b3d, .ts-count, .tabbed-labels";
  var CONTEXT = 24;

  var active = false;
  var didSave = false;
  var original = new Map(); // element -> 编辑前的文字
  var toggle, bar, countEl, tip, tipTimer;

  function norm(s) {
    return (s || "").replace(/\s+/g, " ").trim();
  }

  function isCode(el) {
    return el.tagName === "CODE" && el.parentElement && el.parentElement.tagName === "PRE";
  }

  function blockText(el) {
    if (isCode(el)) {
      // 代码块里空格与换行都是字面内容，不能压成一行；主题渲染会在末尾多给一个 \n
      return (el.textContent || "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    }
    var clone = el.cloneNode(true);
    var skips = clone.querySelectorAll(SKIP_SEL);
    for (var i = 0; i < skips.length; i++) skips[i].remove();
    return norm(clone.textContent || "");
  }

  function candidates() {
    var out = [];
    var all = article.querySelectorAll("*");
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (isCode(el)) {
        out.push(el);
        continue;
      }
      if (!BLOCK_TAG.test(el.tagName)) continue;
      if (el.closest(EXCLUDE_SEL)) continue;
      var nested = false;
      for (var j = 0; j < el.children.length; j++) {
        if (BLOCK_TAG.test(el.children[j].tagName)) { nested = true; break; }
      }
      if (nested) continue;
      if (!blockText(el)) continue;
      out.push(el);
    }
    return out;
  }

  function toast(msg, kind) {
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "rwr-edit-toast";
      document.body.appendChild(tip);
    }
    tip.textContent = msg;
    tip.dataset.kind = kind || "info";
    tip.hidden = false;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(function () { tip.hidden = true; }, kind === "error" ? 6000 : 3500);
  }

  function updateBar() {
    if (!countEl) return;
    var dirty = 0;
    original.forEach(function (old, el) {
      if (blockText(el) !== old) dirty++;
    });
    countEl.textContent = dirty ? dirty + " 处未保存" : "无未保存修改";
    bar.classList.toggle("is-dirty", dirty > 0);
  }

  function diff(old, now) {
    var max = Math.min(old.length, now.length), p = 0, s = 0;
    while (p < max && old[p] === now[p]) p++;
    while (s < max - p && old[old.length - 1 - s] === now[now.length - 1 - s]) s++;
    return {
      before: old.slice(Math.max(0, p - CONTEXT), p),
      after: old.slice(old.length - s, old.length - s + CONTEXT),
      old: old.slice(p, old.length - s),
      new: now.slice(p, now.length - s),
      context: old.slice(0, 200)
    };
  }

  function onInput(event) {
    var el = event.currentTarget;
    var dirty = blockText(el) !== original.get(el);
    el.classList.toggle("rwr-edit-dirty", dirty);
    el.classList.remove("rwr-edit-error");
    updateBar();
  }

  function insertNewline(el) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    var range = sel.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return;
    range.deleteContents();
    var node = document.createTextNode("\n");
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    onInput({ currentTarget: el });
  }

  function onKey(event) {
    if (event.key === "Enter") {
      event.preventDefault();
      // 代码块里回车就是换行；普通段落不在这里造新块/新表格行
      if (isCode(event.currentTarget)) insertNewline(event.currentTarget);
    }
  }

  function onPaste(event) {
    event.preventDefault();
    var el = event.currentTarget;
    var text = (event.clipboardData || window.clipboardData).getData("text/plain") || "";
    if (!isCode(el)) text = text.replace(/\s+/g, " ");
    else text = text.replace(/\r\n?/g, "\n");
    if (document.queryCommandSupported && document.queryCommandSupported("insertText")) {
      document.execCommand("insertText", false, text);
    } else {
      var sel = window.getSelection();
      if (sel && sel.rangeCount) {
        var range = sel.getRangeAt(0);
        range.deleteContents();
        range.insertNode(document.createTextNode(text));
        range.collapse(false);
      }
    }
  }

  function save() {
    if (!active) return;
    var edits = [], dirtyEls = [];
    original.forEach(function (old, el) {
      var now = blockText(el);
      if (now === old) return;
      dirtyEls.push(el);
      var d = diff(old, now);
      d.kind = isCode(el) ? "code" : "text";
      edits.push(d);
    });
    if (!edits.length) {
      toast("没有需要保存的修改");
      return;
    }
    if (bar) bar.classList.add("is-saving");
    fetch("/__edit/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: cfg.source, edits: edits })
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (bar) bar.classList.remove("is-saving");
      if (!res || !res.ok) {
        toast("未保存：" + (res && res.error ? res.error : "服务返回异常"), "error");
        return;
      }
      var results = res.results || [];
      var failed = 0;
      for (var i = 0; i < dirtyEls.length; i++) {
        var el = dirtyEls[i], ok = !results[i] || results[i].ok;
        if (ok) {
          original.set(el, blockText(el));
          el.classList.remove("rwr-edit-dirty", "rwr-edit-error");
          el.removeAttribute("data-rwr-err");
        } else {
          failed++;
          el.classList.remove("rwr-edit-dirty");
          el.classList.add("rwr-edit-error");
          el.setAttribute("data-rwr-err", results[i].error || "未匹配");
        }
      }
      didSave = true;
      updateBar();
      if (failed) {
        toast("已保存 " + (dirtyEls.length - failed) + " 处，" + failed + " 处没匹配上：" +
              (results.filter(function (r) { return !r.ok; })[0] || {}).error, "error");
      } else {
        toast("✓ 已写入 " + (res.file || "本地文件") + "（页面未刷新）", "ok");
      }
    }).catch(function (err) {
      if (bar) bar.classList.remove("is-saving");
      toast("保存请求失败：" + err, "error");
    });
  }

  function enter() {
    if (!cfg.enabled) {
      toast(cfg.reason || "这一页不能编辑", "error");
      return;
    }
    active = true;
    didSave = false;
    window.__RWR_EDIT_LOCK__ = true;
    window.__RWR_EDIT_PENDING__ = null;
    document.body.classList.add("rwr-edit-mode");

    var blocks = candidates();
    original = new Map();
    for (var i = 0; i < blocks.length; i++) {
      var el = blocks[i];
      original.set(el, blockText(el));
      el.setAttribute("contenteditable", "plaintext-only");
      el.addEventListener("input", onInput);
      el.addEventListener("keydown", onKey);
      el.addEventListener("paste", onPaste);
    }

    bar = document.createElement("div");
    bar.className = "rwr-edit-bar";
    var short = (cfg.source || "").replace(/^content\//, "");
    bar.innerHTML =
      '<span class="rwr-edit-bar__dot"></span>' +
      '<span class="rwr-edit-bar__title">编辑模式</span>' +
      '<span class="rwr-edit-bar__count"></span>' +
      '<span class="rwr-edit-bar__file" title="' + short.replace(/"/g, "&quot;") + '">' + short.replace(/</g, "&lt;") + '</span>' +
      '<button type="button" class="rwr-edit-bar__save">保存 <kbd>Ctrl+S</kbd></button>' +
      '<button type="button" class="rwr-edit-bar__exit">退出</button>';
    countEl = bar.querySelector(".rwr-edit-bar__count");
    bar.querySelector(".rwr-edit-bar__save").addEventListener("click", save);
    bar.querySelector(".rwr-edit-bar__exit").addEventListener("click", exit);
    document.body.appendChild(bar);
    toggle.textContent = "✎ 编辑中";
    toggle.classList.add("is-active");
    toggle.setAttribute("aria-pressed", "true");
    updateBar();
    toast("点正文或代码块即可改字（代码块里可回车换行）；改完点「保存」或按 Ctrl+S，不会刷新页面");
  }

  function exit() {
    if (!active) return;
    var dirty = 0;
    original.forEach(function (old, el) { if (blockText(el) !== old) dirty++; });
    if (dirty && !window.confirm("还有 " + dirty + " 处修改没保存，确定退出编辑模式吗？")) return;

    active = false;
    window.__RWR_EDIT_LOCK__ = false;
    document.body.classList.remove("rwr-edit-mode");
    original.forEach(function (_old, el) {
      el.removeAttribute("contenteditable");
      el.removeAttribute("data-rwr-err");
      el.classList.remove("rwr-edit-dirty", "rwr-edit-error");
      el.removeEventListener("input", onInput);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("paste", onPaste);
    });
    original.clear();
    if (bar) { bar.remove(); bar = null; countEl = null; }
    toggle.textContent = cfg.enabled ? "✎ 编辑模式" : "✎ 不可编辑";
    toggle.classList.remove("is-active");
    toggle.setAttribute("aria-pressed", "false");
    if (window.__RWR_EDIT_PENDING__ && !didSave) location.reload();
  }

  toggle = document.createElement("button");
  toggle.type = "button";
  toggle.id = "rwr-edit-toggle";
  toggle.className = "rwr-edit-toggle" + (cfg.enabled ? "" : " is-disabled");
  toggle.textContent = cfg.enabled ? "✎ 编辑模式" : "✎ 不可编辑";
  if (!cfg.enabled) toggle.title = cfg.reason || "这一页不能编辑";
  toggle.setAttribute("aria-pressed", "false");
  toggle.addEventListener("click", function () {
    if (active) exit(); else enter();
  });
  document.body.appendChild(toggle);

  document.addEventListener("keydown", function (event) {
    if (!active) return;
    if ((event.ctrlKey || event.metaKey) && (event.key === "s" || event.key === "S")) {
      event.preventDefault();
      save();
    } else if (event.key === "Escape") {
      exit();
    }
  });

  // 页面切换器之类引起的 DOM 重建：把编辑态收掉，避免留下死引用
  window.addEventListener("beforeunload", function () {
    window.__RWR_EDIT_LOCK__ = false;
  });
})();
