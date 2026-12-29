/**
 * 内嵌「文本复制框」：与清单页引用值芯片（table-tools.js 的 .ts-tpl）完全同一副外观、
 * 同一个 Material 复制图标、同一套点击回执（图标变勾 + 框内「已复制」）。
 *
 * 首选行内语法（不拆段、不强制换行）：
 *   `TEXT`{: .ts-copybox-inline }
 * 靠 pymdownx.inlinehilite + attr_list 生成 <code class="ts-copybox-inline">，
 * 替换成贴合文字的 .ts-copybox 小方块，前后文字仍在同一行。
 *
 * 兼容旧的块级围栏（content 里已有的 ```copybox 仍能用）：
 *   ```copybox
 *   TEXT
 *   ```
 *
 * 编辑态（window.__RWR_EDIT__ 存在，仅本地预览注入）只给元素加视觉标记，
 * 不替换 DOM —— 保留 <code> 让编辑工具按行内文字直接改字、保存；
 * 图标与「已复制」回执由 extra.css 的 ::after / ::before 伪元素画，不进 DOM 差分。
 */
(function () {
  "use strict";

  var TEXT = {
    "zh-hans": { done: "已复制", fail: "复制失败", hint: "点击复制" },
    "zh-hant": { done: "已複製", fail: "複製失敗", hint: "點擊複製" },
    en: { done: "Copied", fail: "Copy failed", hint: "Click to copy" }
  };

  /* 与 table-tools.js 完全同一组 Material 图标 */
  var SVG_NS = "http://www.w3.org/2000/svg";
  var ICON_COPY = "M19 21H8V7h11m0-2H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2m-3-4H4a2 2 0 0 0-2 2v14h2V3h12V1Z";
  var ICON_CHECK = "M21 7 9 19l-5.5-5.5 1.41-1.41L9 16.17 19.59 5.59 21 7Z";

  function T() {
    var lang = (document.documentElement.getAttribute("lang") || "").toLowerCase();
    if (lang.indexOf("en") === 0) return TEXT.en;
    if (lang.indexOf("hant") !== -1) return TEXT["zh-hant"];
    return TEXT["zh-hans"];
  }

  function icon(path, cls) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    svg.setAttribute("class", cls);
    var p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", path);
    svg.appendChild(p);
    return svg;
  }

  function legacyCopy(text) {
    try {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1000px";
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch (e) {
      return false;
    }
  }

  function copyText(text, done) {
    if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { done(true); },
        function () { done(legacyCopy(text)); }
      );
      return;
    }
    done(legacyCopy(text));
  }

  function flash(node, ok) {
    var t = T();
    node.classList.remove("is-copied", "is-failed");
    node.classList.add(ok ? "is-copied" : "is-failed");
    node.setAttribute("data-ts-done", ok ? t.done : t.fail);
    window.clearTimeout(node.__tsTimer);
    node.__tsTimer = window.setTimeout(function () {
      node.classList.remove("is-copied", "is-failed");
    }, 1400);
  }

  function makeBox(text, t) {
    var code = document.createElement("code");
    code.className = "ts-copybox";
    code.setAttribute("role", "button");
    code.setAttribute("tabindex", "0");
    code.setAttribute("data-ts-value", text);
    code.setAttribute("data-ts-done", t.done);
    code.setAttribute("aria-label", t.hint + " " + text);
    code.title = t.hint;

    var body = document.createElement("span");
    body.className = "ts-tpl__text";
    body.textContent = text;
    code.appendChild(body);
    code.appendChild(icon(ICON_COPY, "ts-tpl__icon ts-tpl__icon--copy"));
    code.appendChild(icon(ICON_CHECK, "ts-tpl__icon ts-tpl__icon--done"));

    code.addEventListener("click", function (event) {
      if (window.getSelection && String(window.getSelection()).length) return;
      event.preventDefault();
      event.stopPropagation();
      copyText(text, function (ok) { flash(code, ok); });
    });
    code.addEventListener("keydown", function (event) {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      copyText(text, function (ok) { flash(code, ok); });
    });
    return code;
  }

  // 本地预览页（window.__RWR_EDIT__ 为 true）始终保留 <code> 不替换 DOM：
  // CSS 把它画成与线上态完全同一副小方块，图标与回执走伪元素，因此无论进入
  // 还是退出编辑态，文字都能直接改、图标都能点复制，不存在「退出后两边都不管」
  // 的空窗。线上发布页才替换成 .ts-copybox（与清单页 .ts-tpl 同源）。
  //
  // 点击用 document 级事件委托而不是绑在单个 <code> 上：退出编辑 / 撤销还原
  // 会用 innerHTML 重建这些节点，元素级监听会随旧节点一起丢掉。编辑态下
  // edit-ui.js 的捕获阶段 handler 会先命中并 stopPropagation，两者不会重复触发。
  document.addEventListener("click", function (event) {
    var t = event.target;
    if (!t || !t.closest) return;
    var code = t.closest("code.ts-copybox-inline");
    if (!code) return;
    var r = code.getBoundingClientRect();
    var hitW = Math.max(28, r.width * 0.48);
    if (event.clientX < r.right - hitW || event.clientX > r.right + 6
        || event.clientY < r.top - 6 || event.clientY > r.bottom + 6) return;
    var text = (code.textContent || "").replace(/\r\n?/g, "\n");
    event.preventDefault();
    copyText(text, function (ok) { flash(code, ok); });
  });

  function decorate(root) {
    var t = T();
    // 行内复制框：`TEXT`{: .ts-copybox-inline }
    var inlines = root.querySelectorAll("code.ts-copybox-inline");
    Array.prototype.forEach.call(inlines, function (code) {
      if (window.__RWR_EDIT__) {
        code.classList.add("ts-copybox-edit");
        return;
      }
      if (code.__copyBoxDone) return;
      code.__copyBoxDone = true;
      var text = (code.textContent || "").replace(/\r\n?/g, "\n");
      code.replaceWith(makeBox(text, t));
    });

    // 兼容旧的块级 copybox 围栏
    var wraps = root.querySelectorAll("pre.language-copybox, div.language-copybox");
    Array.prototype.forEach.call(wraps, function (wrap) {
      if (window.__RWR_EDIT__) {
        wrap.classList.add("ts-copybox-edit");
        return;
      }
      if (wrap.__copyBoxDone) return;
      var code = wrap.querySelector("code");
      if (!code) return;
      wrap.__copyBoxDone = true;
      // 高亮器会给每行插 <a id="__codelineno-…"> 锚点（内容为空），
      // textContent 取出来就是纯正文；末尾 generate 的单个 \n 去掉。
      var text = (code.textContent || "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
      wrap.replaceWith(makeBox(text, t));
    });
  }

  function start() {
    decorate(document);
    (function wait() {
      if (window.document$) {
        window.document$.subscribe(function () { decorate(document); });
        return;
      }
      window.setTimeout(wait, 100);
    })();
  }

  // ⚠️ 必须等 DOMContentLoaded：本地预览的 window.__RWR_EDIT__ 由 serve.py
  // 注入在 </body> 前（在 extra_javascript 之后），过早 decorate 会误判为线上态，
  // 把 <code> 换成复制按钮，编辑工具就改不到文字了。
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
