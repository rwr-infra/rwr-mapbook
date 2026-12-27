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
  var saving = false;
  var original = new Map();   // element -> 编辑前的文字
  var originalHTML = new Map(); // element -> 编辑前的 HTML，用于取消时还原页面
  var touched = new Set();    // 用户真正动过的块：异步组件自己变的不算
  var pending = [];           // 预保存的结构编辑（新建段落/提示框/图片等），点「保存」才写盘
  var pendingDeleteImg = null; // 预保存的唯一引用图片删除
  var synthetic = [];         // 给「只有标题、没有正文」的提示框补出的可编辑空段落
  var admMode = "insert";
  var admEditMeta = null;
  var ADM_TYPES = ["note", "quote", "warning", "tip", "info", "example", "question", "abstract"];
  var toggle, bar, tools, admPanel, admAnchorEl, paraPanel, paraAnchorEl, countEl, tip, tipTimer;
  var imgPanel, imgAnchorEl, imgList = [], imgNext = "581.png", imgTab = "existing";

  function imgNameOf(src) {
    var m = (src || "").match(/assets\/img\/([^/?#]+)$/);
    return m ? m[1] : "";
  }

  function imgRefs(name) {
    for (var i = 0; i < imgList.length; i++) {
      if (imgList[i].name === name) return imgList[i].refs;
    }
    return 1; // 没查到时保守当成唯一引用，先问一声
  }

  function loadImages() {
    return fetch("/__edit/images").then(function (r) { return r.json(); }).then(function (res) {
      if (res && res.ok) {
        imgList = res.images || [];
        imgNext = res.next || imgNext;
        if (imgPanel && !imgPanel.hidden) renderImgGrid();
      }
      return res;
    }).catch(function () { return null; });
  }

  function isCode(el) {
    return el.tagName === "CODE" && el.parentElement && el.parentElement.tagName === "PRE";
  }

  function escMd(s) {
    return (s || "").replace(/([\\`*_{}\[\]<>~|])/g, "\\$1");
  }

  function serializeNode(node) {
    if (node.nodeType === 3) return escMd(node.nodeValue || "");
    if (node.nodeType !== 1) return "";
    var el = node, tag = el.tagName;
    // 复制芯片显示的是源文件里的引用值（带 <wbr>），按 data-ts-value 还原
    if (el.classList && el.classList.contains("ts-tpl")) {
      return escMd(el.getAttribute("data-ts-value") || "");
    }
    // 统一图片库里的图片还原成 markdown 引用：编辑周围文字或删图时不能把它弄丢
    if (tag === "IMG") {
      var m = (el.getAttribute("src") || "").match(/assets\/img\/([^/?#]+)$/);
      return m ? "![" + (el.getAttribute("alt") || "") + "](../assets/img/" + m[1] + ")" : "";
    }
    if (el.matches(SKIP_SEL)) return "";
    if (tag === "BR") return "\n";
    if (tag === "STRONG" || tag === "B") return "**" + serializeChildren(el) + "**";
    if (tag === "EM" || tag === "I") return "*" + serializeChildren(el) + "*";
    if (tag === "DEL" || tag === "S" || tag === "STRIKE") return "~~" + serializeChildren(el) + "~~";
    if (tag === "CODE") return "`" + (el.textContent || "").replace(/`/g, "\\`") + "`";
    if (tag === "A") {
      var inner = serializeChildren(el);
      // 主题的 lightbox 会给图片套一层 <a class="glightbox">，源文件里只有图片语法，
      // 不能再包一层链接，否则删图/改字差分会和 plain_view 对不上
      if (el.classList && el.classList.contains("glightbox")) return inner;
      return inner ? "[" + inner + "](" + (el.getAttribute("href") || "") + ")" : "";
    }
    return serializeChildren(el);
  }

  function serializeChildren(node) {
    var out = "";
    for (var i = 0; i < node.childNodes.length; i++) out += serializeNode(node.childNodes[i]);
    return out;
  }

  function cleanMd(md) {
    return md.replace(/\u200B/g, "").replace(/\r\n?/g, " ")
      .split("\n")
      .map(function (part) { return part.replace(/\s+/g, " ").trim(); })
      .join("\n")
      .replace(/^\n+|\n+$/g, "");
  }

  // 把 DOM 富文本序列化成 markdown 片段，与后端 plain_view 对齐
  function blockText(el) {
    if (isCode(el)) {
      // 代码块里空格与换行都是字面内容，不能压成一行；主题渲染会在末尾多给一个 \n
      return (el.textContent || "").replace(/\u200B/g, "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    }
    return cleanMd(serializeNode(el));
  }

  // 整行定位用的单元格文字：复用同一套序列化（含 .ts-tpl 引用值）
  function cellText(cell) {
    return cleanMd(serializeNode(cell));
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
      // 提示框标题走「编辑提示框」面板（改类型/标题/折叠），不做行内改字
      if (el.classList.contains("admonition-title")) continue;
      if (el.tagName === "SUMMARY" && el.closest("details")) continue;
      var nested = false;
      for (var j = 0; j < el.children.length; j++) {
        if (BLOCK_TAG.test(el.children[j].tagName)) { nested = true; break; }
      }
      if (nested) continue;
      // 空的表格单元格、空段落/空列表项也要能点进去写
      if (!blockText(el) && !/^(P|LI|TD|TH|DD|DT)$/.test(el.tagName)) continue;
      out.push(el);
    }
    return out;
  }

  // 有些提示框只有标题、没有正文段落（如 !!! warning "..." 单独一行），
  // 在编辑模式里补一个空的 <p><br></p> 让它能被点中、写入第一段正文。
  function addSyntheticBodies() {
    synthetic = [];
    var adms = article.querySelectorAll(".admonition, details");
    for (var i = 0; i < adms.length; i++) {
      var adm = adms[i];
      if (!adm.querySelector(":scope > p.admonition-title, :scope > summary")) continue;
      var hasBody = adm.querySelector(
        ":scope > p:not(.admonition-title), :scope > ul, :scope > ol, :scope > pre, :scope > div, :scope > table, :scope > details"
      );
      if (hasBody) continue;
      var p = document.createElement("p");
      p.setAttribute("data-rwr-synth", "1");
      adm.appendChild(p);
      synthetic.push(p);
    }
  }

  function removeSyntheticBodies() {
    for (var i = 0; i < synthetic.length; i++) synthetic[i].remove();
    synthetic = [];
  }

  function admMeta(el) {
    var adm = el && el.closest ? el.closest(".admonition, details") : null;
    if (!adm) return null;
    var titleEl = adm.querySelector(":scope > p.admonition-title, :scope > summary");
    var type = "note";
    for (var i = 0; i < ADM_TYPES.length; i++) {
      if (adm.classList.contains(ADM_TYPES[i])) { type = ADM_TYPES[i]; break; }
    }
    var bodyP = adm.querySelector(":scope > p:not(.admonition-title)");
    var bodyAnchor = bodyP && !bodyP.hasAttribute("data-rwr-synth")
      ? blockText(bodyP).split("\n")[0] : "";
    return {
      adm: adm,
      marker: adm.tagName === "DETAILS" ? (adm.hasAttribute("open") ? "???+" : "???") : "!!!",
      type: type,
      title: titleEl ? titleEl.textContent.trim() : "",
      bodyAnchor: bodyAnchor
    };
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
    touched.forEach(function (el) {
      if (el.hasAttribute("data-rwr-new")) return;
      if (blockText(el) !== original.get(el)) dirty++;
    });
    var n = dirty + pending.length + (pendingDeleteImg ? 1 : 0);
    countEl.textContent = n ? n + " 处未保存" : "无未保存修改";
    bar.classList.toggle("is-dirty", n > 0);
  }

  // 把可编辑块纳入编辑态；isNew 表示这是预保存新建出来的块，取消编辑时整块移除
  function bindBlock(el, isNew) {
    original.set(el, isNew ? "" : blockText(el));
    originalHTML.set(el, isNew ? null : el.innerHTML);
    el.setAttribute("contenteditable", "true");
    el.addEventListener("input", onInput);
    el.addEventListener("keydown", onKey);
    el.addEventListener("paste", onPaste);
    if (isNew) el.setAttribute("data-rwr-new", "1");
  }

  function placeNode(anchor, placement, node) {
    if (placement === "before") anchor.parentNode.insertBefore(node, anchor);
    else anchor.parentNode.insertBefore(node, anchor.nextSibling);
  }

  // 预保存新建块套一层壳并挂「✕ 撤销」按钮：按钮放在可编辑块外面，
  // 用户把正文清空或全选删除时也弄不掉它，点一下就能就地删掉这个空白框。
  function markPending(node) {
    var holder = document.createElement("div");
    holder.className = "rwr-edit-pending";
    if (node.parentNode) node.parentNode.insertBefore(holder, node);
    holder.appendChild(node);
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rwr-edit-pending-del";
    btn.textContent = "✕ 撤销";
    btn.title = "撤销这个未保存的新建块（不会改动源文件）";
    btn.setAttribute("contenteditable", "false");
    holder.appendChild(btn);
    return holder;
  }

  function discardPending(entry) {
    var i = pending.indexOf(entry);
    if (i < 0) return false;
    pending.splice(i, 1);
    for (var ni = 0; ni < entry.nodes.length; ni++) {
      var n = entry.nodes[ni];
      original.delete(n);
      originalHTML.delete(n);
      touched.delete(n);
      var eds = n.querySelectorAll ? n.querySelectorAll("[contenteditable]") : [];
      for (var k = 0; k < eds.length; k++) {
        original.delete(eds[k]);
        originalHTML.delete(eds[k]);
        touched.delete(eds[k]);
      }
      if (n.parentNode) n.remove();
    }
    updateBar();
    updateTools();
    return true;
  }

  // 建块时的锚点可能是空段落（文字为空），保存前改挂到最近的非空正文块上
  function fixPendingAnchor(entry) {
    if (entry.edit.kind !== "insert" && entry.edit.kind !== "admonition") return;
    if ((entry.edit.anchor || "").trim()) return;
    var node = entry.nodes[0];
    if (!node) return;
    var all = candidates().filter(function (el) { return !el.hasAttribute("data-rwr-new"); });
    var before = null, after = null;
    for (var i = 0; i < all.length; i++) {
      var rel = node.compareDocumentPosition(all[i]);
      if (rel & Node.DOCUMENT_POSITION_FOLLOWING) { if (!after) after = all[i]; }
      else if (rel & Node.DOCUMENT_POSITION_PRECEDING) { before = all[i]; }
    }
    var pick = before || after;
    if (!pick) return;
    var text = blockText(pick);
    if (!text) return;
    entry.edit.anchor = text;
    entry.edit.placement = before ? "after" : "before";
  }

  function cellLocation(el) {
    var tr = el.closest("tr");
    if (!tr) return null;
    var cells = [];
    for (var i = 0; i < tr.cells.length; i++) {
      // 3D 预览 / 图框列是页面脚本塞进去的，源文件里没有这些文字：用 null 通配
      if (tr.cells[i].querySelector(".v3d-slot, .ts-b3d, .ts-shot")) {
        cells.push(null);
        continue;
      }
      cells.push(cellText(tr.cells[i]));
    }
    var cellIndex = Array.prototype.indexOf.call(tr.cells, el);
    cells[cellIndex] = null; // 正在编辑的这一格内容已变，不参与定位
    return { row: cells, cellIndex: cellIndex };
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
    touched.add(el);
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
    if (isCode(el)) {
      var node = document.createTextNode("\n");
      range.insertNode(node);
      range.setStartAfter(node);
    } else {
      // 代码块用字面 \n，正文/表格单元格用 <br>；\u200B 是光标锚点，读取时会去掉
      var br = document.createElement("br");
      var anchor = document.createTextNode("\u200B");
      range.insertNode(br);
      if (br.parentNode) br.parentNode.insertBefore(anchor, br.nextSibling);
      range.setStart(anchor, 1);
    }
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    onInput({ currentTarget: el });
  }

  function onKey(event) {
    if (event.key === "Enter") {
      event.preventDefault();
      insertNewline(event.currentTarget);
    }
  }

  function insertTextAtCaret(el, text) {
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

  function onPaste(event) {
    event.preventDefault();
    var el = event.currentTarget;
    var text = (event.clipboardData || window.clipboardData).getData("text/plain") || "";
    if (isCode(el)) {
      insertTextAtCaret(el, text.replace(/\r\n?/g, "\n"));
      return;
    }
    var lines = text.replace(/\r\n?/g, "\n").split("\n");
    for (var i = 0; i < lines.length; i++) {
      if (i) insertNewline(el);
      var clean = lines[i].replace(/\s+/g, " ");
      if (clean) insertTextAtCaret(el, clean);
    }
  }

  // ── 格式快捷工具 + 提示框插入 ───────────────────────────────────────────

  var FORMAT_MAP = {
    bold:   { tag: "strong", placeholder: "粗体文字" },
    italic: { tag: "em",     placeholder: "斜体文字" },
    strike: { tag: "del",    placeholder: "删除线" },
    code:   { tag: "code",   placeholder: "代码" },
    link:   { tag: "a",      placeholder: "链接文字" }
  };
  var INLINE_UI_SEL = ".ts-tpl, .md-clipboard, .headerlink, .ts-count, .ts-b3d, .ts-search, .ts-shot, button, svg, img";
  var ADM_BLOCK_TAG = /^(P|H[1-6]|LI|SUMMARY|CAPTION|FIGCAPTION|BLOCKQUOTE|DT|DD)$/;

  function selectionInfo() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return null;
    var range = sel.getRangeAt(0);
    var node = range.commonAncestorContainer;
    if (node.nodeType === 3) node = node.parentNode;
    var el = node && node.closest ? node.closest("[contenteditable]") : null;
    if (!el || !original.has(el) || !article.contains(el)) return null;
    var a = range.startContainer.nodeType === 3 ? range.startContainer.parentNode : range.startContainer;
    var b = range.endContainer.nodeType === 3 ? range.endContainer.parentNode : range.endContainer;
    if ((a.closest && a.closest("[contenteditable]") !== el)
        || (b.closest && b.closest("[contenteditable]") !== el)) return null;
    return { el: el, range: range, node: node };
  }

  function updateTools() {
    if (!tools) return;
    var info = active ? selectionInfo() : null;
    var reason = "";
    if (!active) reason = "该处不可用：请先开启编辑模式";
    else if (!info) reason = "该处不可用：请点进可编辑的正文";
    else if (isCode(info.el)) reason = "该处不可用：代码块里不支持文字格式";
    else if (info.node.closest(INLINE_UI_SEL)) reason = "该处不可用：这是自动生成的控件";

    var btns = tools.querySelectorAll("button[data-fmt]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].disabled = !!reason;
      btns[i].title = reason || btns[i].getAttribute("data-title");
    }
    var paraBtn = tools.querySelector(".rwr-edit-tools__para");
    var paraReason = reason;
    if (!paraReason && !ADM_BLOCK_TAG.test(info.el.tagName)) {
      paraReason = "该处不可用：请在正文段落处插入正文";
    }
    paraBtn.disabled = !!paraReason;
    paraBtn.title = paraReason || "插入正文段落";

    var admBtn = tools.querySelector(".rwr-edit-tools__adm");
    var admReason = reason;
    if (!admReason && !ADM_BLOCK_TAG.test(info.el.tagName)) {
      admReason = "该处不可用：请在正文段落处插入提示框";
    }
    admBtn.disabled = !!admReason;
    admBtn.title = admReason || "插入提示框（注/警告等，可调整折叠）";

    var imgBtn = tools.querySelector(".rwr-edit-tools__img");
    var imgReason = reason;
    if (!imgReason && isCode(info.el)) imgReason = "该处不可用：代码块里不能插入图片";
    imgBtn.disabled = !!imgReason;
    imgBtn.title = imgReason || "插入图片（选已有素材或上传新图）";
  }

  function applyFormat(key) {
    var info = selectionInfo();
    if (!info || isCode(info.el) || info.node.closest(INLINE_UI_SEL)) {
      toast("该处不可用，请点进可编辑的正文", "error");
      return;
    }
    var el = info.el, range = info.range, spec = FORMAT_MAP[key];
    var href = "";
    if (key === "link") {
      href = window.prompt("链接地址（URL）", "https://");
      if (href === null) return;
      href = href.trim() || "https://";
    }
    var cur = info.node.nodeType === 3 ? info.node.parentNode : info.node;
    var existing = cur.closest ? cur.closest(spec.tag) : null;
    if (existing && el.contains(existing) && key !== "link") {
      var parent = existing.parentNode;
      while (existing.firstChild) parent.insertBefore(existing.firstChild, existing);
      parent.removeChild(existing);
      onInput({ currentTarget: el });
      updateTools();
      return;
    }
    var wrap = document.createElement(spec.tag);
    if (key === "link") wrap.setAttribute("href", href);
    if (range.collapsed) wrap.textContent = spec.placeholder;
    else wrap.appendChild(range.extractContents());
    range.insertNode(wrap);
    var r = document.createRange();
    r.selectNodeContents(wrap);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    onInput({ currentTarget: el });
    updateTools();
  }

  // 面板可拖动（抓标题栏）与缩放（抓右下角），双击标题栏复位
  function makePanelMovable(panel, handle) {
    var dragging = false, sx = 0, sy = 0, left = 0, top = 0;
    handle.addEventListener("pointerdown", function (e) {
      if (e.button !== 0) return;
      var r = panel.getBoundingClientRect();
      panel.style.left = r.left + "px";
      panel.style.top = r.top + "px";
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      sx = e.clientX; sy = e.clientY;
      left = r.left; top = r.top;
      dragging = true;
      try { handle.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });
    document.addEventListener("pointermove", function (e) {
      if (!dragging) return;
      var x = Math.max(0, Math.min(window.innerWidth - 80, left + e.clientX - sx));
      var y = Math.max(0, Math.min(window.innerHeight - 40, top + e.clientY - sy));
      panel.style.left = x + "px";
      panel.style.top = y + "px";
    });
    function stop() { dragging = false; }
    document.addEventListener("pointerup", stop);
    document.addEventListener("pointercancel", stop);
    handle.addEventListener("dblclick", function () {
      panel.style.left = ""; panel.style.top = "";
      panel.style.right = ""; panel.style.bottom = "";
      panel.style.width = ""; panel.style.height = "";
    });
  }

  function makePanelResizable(panel, grip) {
    var resizing = false, sx = 0, sy = 0, sw = 0, sh = 0;
    grip.addEventListener("pointerdown", function (e) {
      if (e.button !== 0) return;
      var r = panel.getBoundingClientRect();
      panel.style.left = r.left + "px";
      panel.style.top = r.top + "px";
      panel.style.right = "auto";
      panel.style.bottom = "auto";
      panel.style.width = r.width + "px";
      panel.style.height = r.height + "px";
      sx = e.clientX; sy = e.clientY;
      sw = r.width; sh = r.height;
      resizing = true;
      try { grip.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
      e.stopPropagation();
    });
    document.addEventListener("pointermove", function (e) {
      if (!resizing) return;
      var w = Math.max(240, Math.min(window.innerWidth - panel.offsetLeft - 8, sw + e.clientX - sx));
      var h = Math.max(160, Math.min(window.innerHeight - panel.offsetTop - 8, sh + e.clientY - sy));
      panel.style.width = w + "px";
      panel.style.height = h + "px";
    });
    function stop() { resizing = false; }
    document.addEventListener("pointerup", stop);
    document.addEventListener("pointercancel", stop);
  }

  function buildTools() {
    tools = document.createElement("div");
    tools.className = "rwr-edit-tools";
    tools.id = "rwr-edit-tools";
    tools.innerHTML =
      '<button type="button" data-fmt="bold" data-title="加粗"><b>B</b></button>' +
      '<button type="button" data-fmt="italic" data-title="斜体"><i>I</i></button>' +
      '<button type="button" data-fmt="strike" data-title="删除线"><s>S</s></button>' +
      '<button type="button" data-fmt="code" data-title="行内代码">&lt;/&gt;</button>' +
      '<button type="button" data-fmt="link" data-title="插入链接">链</button>' +
      '<span class="rwr-edit-tools__sep"></span>' +
      '<button type="button" class="rwr-edit-tools__para" title="插入正文段落">+ 正文</button>' +
      '<button type="button" class="rwr-edit-tools__adm" title="插入提示框">+ 提示框</button>' +
      '<button type="button" class="rwr-edit-tools__img" title="插入图片">+ 图片</button>';
    tools.hidden = true;
    document.body.appendChild(tools);
    var btns = tools.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      // 按住按钮时不要抢走正文里的选区
      btns[i].addEventListener("mousedown", function (e) { e.preventDefault(); });
    }
    var fmtBtns = tools.querySelectorAll("button[data-fmt]");
    for (var j = 0; j < fmtBtns.length; j++) {
      fmtBtns[j].addEventListener("click", function () { applyFormat(this.getAttribute("data-fmt")); });
    }
    tools.querySelector(".rwr-edit-tools__para").addEventListener("click", openParagraph);
    tools.querySelector(".rwr-edit-tools__adm").addEventListener("click", openAdmonition);
    tools.querySelector(".rwr-edit-tools__img").addEventListener("click", openImage);

    paraPanel = document.createElement("div");
    paraPanel.className = "rwr-edit-para";
    paraPanel.id = "rwr-edit-para";
    paraPanel.hidden = true;
    paraPanel.innerHTML =
      '<div class="rwr-edit-para__title">插入正文段落</div>' +
      '<div class="rwr-edit-panel__grip" title="拖动调整大小"></div>' +
      '<label>内容 <textarea name="body" rows="3" placeholder="在这里写正文。"></textarea></label>' +
      '<label>插入位置 <select name="placement">' +
        '<option value="after">当前段之后</option>' +
        '<option value="before">当前段之前</option>' +
      '</select></label>' +
      '<div class="rwr-edit-para__actions">' +
        '<button type="button" class="rwr-edit-para__cancel">取消</button>' +
        '<button type="button" class="rwr-edit-para__insert">插入</button>' +
      '</div>';
    document.body.appendChild(paraPanel);
    paraPanel.querySelector(".rwr-edit-para__cancel").addEventListener("click", function () {
      paraPanel.hidden = true;
    });
    paraPanel.querySelector(".rwr-edit-para__insert").addEventListener("click", insertParagraph);

    admPanel = document.createElement("div");
    admPanel.className = "rwr-edit-adm";
    admPanel.id = "rwr-edit-adm";
    admPanel.hidden = true;
    admPanel.innerHTML =
      '<div class="rwr-edit-adm__title">插入提示框</div>' +
      '<div class="rwr-edit-panel__grip" title="拖动调整大小"></div>' +
      '<label>类型 <select name="type">' +
        '<option value="quote">引用 / 注（图标框）</option>' +
        '<option value="note">备注</option>' +
        '<option value="warning">警告</option>' +
        '<option value="tip">提示</option>' +
        '<option value="info">信息</option>' +
        '<option value="example">示例</option>' +
        '<option value="question">问答</option>' +
        '<option value="abstract">摘要</option>' +
      '</select><span class="rwr-edit-adm__sample" title="该类型的图标与颜色"><span></span></span></label>' +
      '<label>标题 <input type="text" name="title" value="注意事项"></label>' +
      '<label class="rwr-edit-adm__check"><input type="checkbox" name="collapsible"> 可折叠 / 展开</label>' +
      '<label class="rwr-edit-adm__check"><input type="checkbox" name="defaultOpen" disabled> 默认展开</label>' +
      '<label class="rwr-edit-adm__place">插入位置 <select name="placement">' +
        '<option value="after">当前段之后</option>' +
        '<option value="before">当前段之前</option>' +
      '</select></label>' +
      '<div class="rwr-edit-adm__actions">' +
        '<button type="button" class="rwr-edit-adm__cancel">取消</button>' +
        '<button type="button" class="rwr-edit-adm__insert">插入</button>' +
      '</div>';
    document.body.appendChild(admPanel);
    var collapseBox = admPanel.querySelector('[name="collapsible"]');
    var openBox = admPanel.querySelector('[name="defaultOpen"]');
    collapseBox.addEventListener("change", function () {
      openBox.disabled = !collapseBox.checked;
      if (!collapseBox.checked) openBox.checked = false;
      renderAdmSample();
    });
    openBox.addEventListener("change", renderAdmSample);
    admPanel.querySelector('[name="type"]').addEventListener("change", renderAdmSample);
    admPanel.querySelector('[name="title"]').addEventListener("input", renderAdmSample);
    admPanel.querySelector(".rwr-edit-adm__cancel").addEventListener("click", function () {
      admPanel.hidden = true;
    });
    admPanel.querySelector(".rwr-edit-adm__insert").addEventListener("click", submitAdmonition);

    imgPanel = document.createElement("div");
    imgPanel.className = "rwr-edit-adm rwr-edit-img";
    imgPanel.id = "rwr-edit-img";
    imgPanel.hidden = true;
    imgPanel.innerHTML =
      '<div class="rwr-edit-adm__title">插入图片</div>' +
      '<div class="rwr-edit-panel__grip" title="拖动调整大小"></div>' +
      '<div class="rwr-edit-img__tabs">' +
        '<button type="button" class="is-on" data-tab="existing">已有素材</button>' +
        '<button type="button" data-tab="upload">上传新图</button>' +
      '</div>' +
      '<div class="rwr-edit-img__body" data-pane="existing">' +
        '<label>筛选文件名 <input type="text" name="imgSearch" placeholder="如 001.png"></label>' +
        '<div class="rwr-edit-img__count"></div>' +
        '<div class="rwr-edit-img__grid"></div>' +
      '</div>' +
      '<div class="rwr-edit-img__body" data-pane="upload" hidden>' +
        '<label>选择图片 <input type="file" name="imgFile" accept="image/*"></label>' +
        '<label>保存名称 <input type="text" name="imgName" value="' + imgNext + '"></label>' +
        '<div class="rwr-edit-img__hint">默认放在 docs/assets/img/，编号顺延；可改名</div>' +
        '<button type="button" class="rwr-edit-img__upload">上传并插入</button>' +
      '</div>' +
      '<div class="rwr-edit-img__actions">' +
        '<button type="button" class="rwr-edit-img__cancel">关闭</button>' +
      '</div>';
    document.body.appendChild(imgPanel);
    var tabs = imgPanel.querySelectorAll(".rwr-edit-img__tabs button");
    for (var t = 0; t < tabs.length; t++) {
      tabs[t].addEventListener("click", function () { switchImgTab(this.getAttribute("data-tab")); });
    }
    imgPanel.querySelector('[name="imgSearch"]').addEventListener("input", renderImgGrid);
    imgPanel.querySelector('[name="imgFile"]').addEventListener("change", function () {
      var file = this.files && this.files[0];
      if (!file) return;
      var ext = (file.name.match(/\.[A-Za-z0-9]+$/) || [".png"])[0].toLowerCase();
      var base = imgNext.replace(/\.[A-Za-z0-9]+$/, "");
      imgPanel.querySelector('[name="imgName"]').value = base + ext;
    });
    imgPanel.querySelector(".rwr-edit-img__upload").addEventListener("click", uploadImage);
    imgPanel.querySelector(".rwr-edit-img__cancel").addEventListener("click", function () {
      imgPanel.hidden = true;
    });

    makePanelMovable(paraPanel, paraPanel.querySelector(".rwr-edit-para__title"));
    makePanelResizable(paraPanel, paraPanel.querySelector(".rwr-edit-panel__grip"));
    makePanelMovable(admPanel, admPanel.querySelector(".rwr-edit-adm__title"));
    makePanelResizable(admPanel, admPanel.querySelector(".rwr-edit-panel__grip"));
    makePanelMovable(imgPanel, imgPanel.querySelector(".rwr-edit-adm__title"));
    makePanelResizable(imgPanel, imgPanel.querySelector(".rwr-edit-panel__grip"));
  }

  function openParagraph() {
    var info = selectionInfo();
    if (!info || isCode(info.el) || !ADM_BLOCK_TAG.test(info.el.tagName)
        || info.node.closest(INLINE_UI_SEL)) {
      toast("该处不可用：请点进正文段落再插入正文", "error");
      return;
    }
    paraAnchorEl = info.el;
    paraPanel.querySelector('[name="body"]').value = "";
    if (admPanel) admPanel.hidden = true;
    paraPanel.hidden = false;
    paraPanel.querySelector('[name="body"]').focus();
  }

  function setEditableText(el, text) {
    el.innerHTML = "";
    var lines = String(text || "").split("\n");
    for (var i = 0; i < lines.length; i++) {
      if (i) el.appendChild(document.createElement("br"));
      el.appendChild(document.createTextNode(lines[i]));
    }
  }

  function queueParagraph(anchor, placement, body) {
    var edit = {
      kind: "insert",
      anchor: blockText(anchor),
      placement: placement,
      body: body
    };
    var p = document.createElement("p");
    setEditableText(p, body);
    placeNode(anchor, placement, p);
    bindBlock(p, true);
    var holder = markPending(p);
    pending.push({ edit: edit, nodes: [holder], bodyEl: p, bodyPrefix: "" });
    updateBar();
    updateTools();
    toast("已预存新段落，点「保存」后写入（页面不刷新）", "ok");
  }

  function insertParagraph() {
    if (!paraAnchorEl) return;
    var body = paraPanel.querySelector('[name="body"]').value.trim();
    if (!body) { toast("请先输入要插入的正文内容", "error"); return; }
    queueParagraph(paraAnchorEl, paraPanel.querySelector('[name="placement"]').value, body);
    paraPanel.hidden = true;
    paraAnchorEl = null;
  }

  function admPanelValues() {
    var collapsible = admPanel.querySelector('[name="collapsible"]').checked;
    var defaultOpen = admPanel.querySelector('[name="defaultOpen"]').checked;
    return {
      marker: collapsible ? (defaultOpen ? "???+" : "???") : "!!!",
      type: admPanel.querySelector('[name="type"]').value,
      title: admPanel.querySelector('[name="title"]').value
    };
  }

  // 类型行右侧的小徽章：用站点自身的图标变量与配色显示该类型的图标和颜色
  function renderAdmSample() {
    if (!admPanel) return;
    var sample = admPanel.querySelector(".rwr-edit-adm__sample");
    var v = admPanelValues();
    sample.setAttribute("data-type", v.type);
    sample.querySelector("span").textContent = v.title || "示例";
  }

  function openAdmonition() {
    var info = selectionInfo();
    if (!info || isCode(info.el) || !ADM_BLOCK_TAG.test(info.el.tagName)
        || info.node.closest(INLINE_UI_SEL)) {
      toast("该处不可用：请点进正文段落再插入提示框", "error");
      return;
    }
    admMode = "insert";
    admAnchorEl = info.el;
    admEditMeta = null;
    admPanel.querySelector(".rwr-edit-adm__title").textContent = "插入提示框";
    admPanel.querySelector('[name="type"]').value = "quote";
    admPanel.querySelector('[name="title"]').value = "注意事项";
    admPanel.querySelector('[name="collapsible"]').checked = false;
    admPanel.querySelector('[name="defaultOpen"]').checked = false;
    admPanel.querySelector('[name="defaultOpen"]').disabled = true;
    admPanel.querySelector(".rwr-edit-adm__place").hidden = false;
    admPanel.querySelector('[name="placement"]').value = "after";
    admPanel.querySelector(".rwr-edit-adm__insert").textContent = "插入";
    if (paraPanel) paraPanel.hidden = true;
    renderAdmSample();
    admPanel.hidden = false;
    admPanel.querySelector('[name="title"]').focus();
  }

  function openAdmonitionEdit(meta) {
    if (!meta) {
      toast("该处不可用：请点进已有的提示框", "error");
      return;
    }
    if (meta.adm.hasAttribute("data-rwr-new") || meta.adm.closest("[data-rwr-new]")) {
      toast("这是刚新建、尚未保存的提示框，请先点「保存」", "error");
      return;
    }
    admMode = "edit";
    admAnchorEl = null;
    admEditMeta = meta;
    admPanel.querySelector(".rwr-edit-adm__title").textContent = "编辑提示框";
    admPanel.querySelector('[name="type"]').value = ADM_TYPES.indexOf(meta.type) >= 0 ? meta.type : "note";
    admPanel.querySelector('[name="title"]').value = meta.title;
    var collapsible = meta.marker !== "!!!";
    admPanel.querySelector('[name="collapsible"]').checked = collapsible;
    admPanel.querySelector('[name="defaultOpen"]').checked = meta.marker === "???+";
    admPanel.querySelector('[name="defaultOpen"]').disabled = !collapsible;
    admPanel.querySelector(".rwr-edit-adm__place").hidden = true;
    admPanel.querySelector(".rwr-edit-adm__insert").textContent = "保存修改";
    if (paraPanel) paraPanel.hidden = true;
    renderAdmSample();
    admPanel.hidden = false;
    admPanel.querySelector('[name="title"]').focus();
  }

  function submitAdmonition() {
    var v = admPanelValues();
    var placement = admPanel.querySelector('[name="placement"]').value;
    if (admMode === "edit") {
      if (!admEditMeta) return;
      var adm = admEditMeta.adm;
      var titleEl = adm.querySelector(":scope > p.admonition-title, :scope > summary");
      // 同一提示框连续改多次时，合并到同一条 pending，old* 仍指向源文件里的原值
      var prevPending = null;
      for (var i = 0; i < pending.length; i++) {
        if (pending[i].edit.kind === "admonition-update" && pending[i].adm === adm) {
          prevPending = pending[i];
          break;
        }
      }
      if (!prevPending) {
        prevPending = {
          edit: {
            kind: "admonition-update",
            oldMarker: admEditMeta.marker, oldType: admEditMeta.type,
            oldTitle: admEditMeta.title, bodyAnchor: admEditMeta.bodyAnchor,
            marker: v.marker, type: v.type, title: v.title
          },
          adm: adm,
          restore: {
            className: adm.className,
            titleText: titleEl ? titleEl.textContent : "",
            open: adm.hasAttribute("open")
          },
          nodes: []
        };
        pending.push(prevPending);
      } else {
        prevPending.edit.marker = v.marker;
        prevPending.edit.type = v.type;
        prevPending.edit.title = v.title;
      }
      // 就地预览类型/标题（不重建节点，取消时按 restore 还原）
      adm.classList.remove(admEditMeta.type);
      adm.classList.add(v.type);
      if (titleEl) titleEl.textContent = v.title;
      if (adm.tagName === "DETAILS") {
        if (v.marker === "???+") adm.setAttribute("open", "");
        else adm.removeAttribute("open");
      }
      admEditMeta = null;
    } else {
      if (!admAnchorEl) return;
      var edit = {
        kind: "admonition",
        anchor: blockText(admAnchorEl),
        marker: v.marker,
        type: v.type,
        title: v.title,
        placement: placement,
        body: "    在这里写提示内容。"
      };
      var wrap = document.createElement(v.marker === "!!!" ? "div" : "details");
      if (v.marker === "???+") wrap.setAttribute("open", "");
      wrap.className = "admonition " + v.type;
      var head = document.createElement(v.marker === "!!!" ? "p" : "summary");
      if (v.marker === "!!!") head.className = "admonition-title";
      head.textContent = v.title || v.type;
      wrap.appendChild(head);
      var body = document.createElement("p");
      body.textContent = "在这里写提示内容。";
      wrap.appendChild(body);
      placeNode(admAnchorEl, placement, wrap);
      bindBlock(body, true);
      wrap.setAttribute("data-rwr-new", "1");
      var holder = markPending(wrap);
      pending.push({ edit: edit, nodes: [holder], bodyEl: body, bodyPrefix: "    " });
      admAnchorEl = null;
    }
    admPanel.hidden = true;
    updateBar();
    updateTools();
    toast("已预存提示框，点「保存」后写入（页面不刷新）", "ok");
  }

  // ── 统一图片库：插入已有素材 / 上传新图 / 删除图片 ────────────────────────

  function switchImgTab(tab) {
    imgTab = tab;
    var btns = imgPanel.querySelectorAll(".rwr-edit-img__tabs button");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("is-on", btns[i].getAttribute("data-tab") === tab);
    }
    var panes = imgPanel.querySelectorAll(".rwr-edit-img__body");
    for (var j = 0; j < panes.length; j++) {
      panes[j].hidden = panes[j].getAttribute("data-pane") !== tab;
    }
    if (tab === "existing") renderImgGrid();
  }

  function renderImgGrid() {
    if (!imgPanel) return;
    var q = (imgPanel.querySelector('[name="imgSearch"]').value || "").trim().toLowerCase();
    var grid = imgPanel.querySelector(".rwr-edit-img__grid");
    var count = imgPanel.querySelector(".rwr-edit-img__count");
    var list = imgList.filter(function (it) { return !q || it.name.toLowerCase().indexOf(q) >= 0; });
    count.textContent = "共 " + list.length + " 张";
    grid.innerHTML = "";
    for (var i = 0; i < list.length; i++) {
      (function (it) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "rwr-edit-img__tile";
        btn.title = it.name + "（" + it.refs + " 处引用）";
        var im = document.createElement("img");
        im.src = "/assets/img/" + it.name;
        im.loading = "lazy";
        var label = document.createElement("span");
        label.textContent = it.name;
        btn.appendChild(im);
        btn.appendChild(label);
        btn.addEventListener("click", function () { insertImage(it.name, "/assets/img/" + it.name); });
        grid.appendChild(btn);
      })(list[i]);
    }
    if (!list.length) {
      var empty = document.createElement("div");
      empty.className = "rwr-edit-img__empty";
      empty.textContent = "没有匹配的素材，可切到「上传新图」";
      grid.appendChild(empty);
    }
  }

  function openImage() {
    var info = selectionInfo();
    if (!info || isCode(info.el) || info.node.closest(INLINE_UI_SEL)) {
      toast("该处不可用：请点进可编辑的正文再插入图片", "error");
      return;
    }
    imgAnchorEl = info.el;
    imgPanel.querySelector('[name="imgName"]').value = imgNext;
    if (paraPanel) paraPanel.hidden = true;
    if (admPanel) admPanel.hidden = true;
    switchImgTab("existing");
    imgPanel.hidden = false;
    loadImages();
  }

  function insertImage(name, url) {
    var anchor = imgAnchorEl;
    if (!anchor) return;
    var md = "![](../assets/img/" + name + ")";
    var info = selectionInfo();
    // 光标正落在某个非空可编辑块里：就地插一个 <img>（随正文一起保存，不刷新）
    if (info && !isCode(info.el) && info.el === anchor && blockText(anchor)) {
      var im = document.createElement("img");
      im.src = url;
      im.setAttribute("alt", "");
      var range = info.range;
      range.deleteContents();
      range.insertNode(im);
      var host = im.parentNode;
      wrapSingleImage(im);
      onInput({ currentTarget: host && original.has(host) ? host : anchor });
      imgPanel.hidden = true;
      imgAnchorEl = null;
      toast("已插入 " + name + "，按 Ctrl+S 保存", "ok");
      return;
    }
    // 空段落或没有光标：就地插一个独立图片段落，预存待保存
    var anchorText = blockText(anchor);
    var placement = "after";
    if (!anchorText) {
      var prev = anchor.previousElementSibling;
      while (prev && !blockText(prev)) prev = prev.previousElementSibling;
      if (prev && blockText(prev)) anchor = prev;
      else {
        var next = anchor.nextElementSibling;
        while (next && !blockText(next)) next = next.nextElementSibling;
        if (next && blockText(next)) { anchor = next; placement = "before"; }
      }
    }
    anchorText = blockText(anchor);
    if (!anchorText) { toast("没有可插入图片的位置，请先写一段正文", "error"); return; }
    var p = document.createElement("p");
    var im2 = document.createElement("img");
    im2.src = url;
    im2.setAttribute("alt", "");
    p.appendChild(im2);
    wrapSingleImage(im2);
    placeNode(anchor, placement, p);
    bindBlock(p, true);
    pending.push({
      edit: { kind: "insert", anchor: anchorText, placement: placement, body: md },
      nodes: [p], bodyEl: null, bodyPrefix: ""
    });
    imgPanel.hidden = true;
    imgAnchorEl = null;
    updateBar();
    updateTools();
    toast("已预存 " + name + "，点「保存」后写入（页面不刷新）", "ok");
  }

  function uploadImage() {
    var fileInput = imgPanel.querySelector('[name="imgFile"]');
    var file = fileInput.files && fileInput.files[0];
    if (!file) { toast("请先选择本地图片文件", "error"); return; }
    var name = imgPanel.querySelector('[name="imgName"]').value.trim();
    var reader = new FileReader();
    reader.onload = function () {
      var data = String(reader.result || "").split(",")[1] || "";
      fetch("/__edit/images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name, data: data })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (!res || !res.ok) { toast("上传失败：" + (res && res.error ? res.error : "服务异常"), "error"); return; }
        imgPanel.querySelector('[name="imgFile"]').value = "";
        loadImages();
        insertImage(res.name, res.url);
      }).catch(function (err) { toast("上传失败：" + err, "error"); });
    };
    reader.readAsDataURL(file);
  }

  // 给可编辑区里的每张库图片套一层带「✕」删除按钮的壳；退出编辑时 originalHTML 会还原
  function wrapSingleImage(im) {
    if (!im || im.closest(".rwr-edit-img-wrap")) return;
    var wrap = document.createElement("span");
    wrap.className = "rwr-edit-img-wrap";
    im.parentNode.insertBefore(wrap, im);
    wrap.appendChild(im);
    var del = document.createElement("button");
    del.type = "button";
    del.className = "rwr-edit-img-del";
    del.title = "删除图片";
    del.textContent = "✕";
    wrap.appendChild(del);
  }

  function wrapEditImages() {
    var imgs = article.querySelectorAll("img");
    for (var i = 0; i < imgs.length; i++) {
      if (imgNameOf(imgs[i].getAttribute("src"))) wrapSingleImage(imgs[i]);
    }
  }

  function unwrapEditImages() {
    var wraps = article.querySelectorAll(".rwr-edit-img-wrap");
    for (var i = 0; i < wraps.length; i++) {
      var im = wraps[i].querySelector("img");
      if (im) wraps[i].parentNode.insertBefore(im, wraps[i]);
      wraps[i].remove();
    }
  }

  function deleteImageFromPage(name, wrap) {
    var refs = imgRefs(name);
    if (refs <= 1) {
      if (!window.confirm("这是图片 " + name + " 在站点中的唯一引用。\n删除后图片文件也会从统一图片库移除，确定吗？")) {
        return;
      }
    }
    var host = wrap.parentNode;
    while (host && !original.has(host) && host !== article) host = host.parentNode;
    wrap.remove();
    if (host && original.has(host)) onInput({ currentTarget: host });
    if (refs <= 1) pendingDeleteImg = { name: name, confirm: true };
    updateBar();
    toast("已预存图片删除，点「保存」后写入（页面不刷新）", "ok");
  }

  // 把预保存块的最新正文同步回待写 edit，并把已成功写入的预览节点「转正」
  function syncPending() {
    for (var i = 0; i < pending.length; i++) {
      var p = pending[i];
      if (!p.bodyEl || p.edit.kind === "admonition-update") continue;
      var text = blockText(p.bodyEl).replace(/\r\n?/g, "\n");
      if (p.bodyPrefix) {
        text = text.split("\n").map(function (ln) { return p.bodyPrefix + ln; }).join("\n");
      }
      p.edit.body = text;
    }
  }

  function settlePendingNode(node) {
    if (node.classList && node.classList.contains("rwr-edit-pending")) {
      var del = node.querySelector(":scope > .rwr-edit-pending-del");
      if (del) del.remove();
      var inner = node.firstElementChild;
      if (inner && node.parentNode) {
        node.parentNode.insertBefore(inner, node);
        node.remove();
        node = inner;
      }
    }
    var els = [node].concat(Array.prototype.slice.call(node.querySelectorAll("[contenteditable]")));
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      el.removeAttribute("data-rwr-new");
      if (!original.has(el) && el.hasAttribute("contenteditable")) bindBlock(el, false);
      original.set(el, blockText(el));
      originalHTML.set(el, el.innerHTML);
      touched.delete(el);
      el.classList.remove("rwr-edit-dirty", "rwr-edit-error");
      el.removeAttribute("data-rwr-err");
    }
  }

  function save() {
    if (!active) return;
    syncPending();
    // 空白的新建块直接撤掉，免得它挡住同页其它修改；空锚点改挂到最近的相邻正文
    var ignoredBlank = 0;
    for (var pi = pending.length - 1; pi >= 0; pi--) {
      var pe = pending[pi];
      if (pe.edit.kind === "insert" && !(pe.edit.body || "").trim()) {
        discardPending(pe);
        ignoredBlank++;
      } else {
        fixPendingAnchor(pe);
      }
    }
    var edits = [], dirtyEls = [];
    // 按 DOM 顺序给每条差分附上「位置锚点」：原文相同块里的第几个、前后邻居块。
    // 这几项让后端能按文档结构定位，而不是只靠文字内容唯一性去猜。
    var ordered = candidates().filter(function (el) { return !el.hasAttribute("data-rwr-new"); });
    var posOf = new Map();
    for (var oi = 0; oi < ordered.length; oi++) posOf.set(ordered[oi], oi);
    function anchors(el) {
      var pos = posOf.has(el) ? posOf.get(el) : -1;
      var orig = original.get(el) || "";
      var seen = 0;
      for (var j = 0; j < pos; j++) {
        if ((original.get(ordered[j]) || "") === orig) seen++;
      }
      return {
        order: pos,
        dupIndex: seen,
        prev: pos > 0 ? (original.get(ordered[pos - 1]) || "").slice(0, 80) : "",
        next: pos >= 0 && pos + 1 < ordered.length ? (original.get(ordered[pos + 1]) || "").slice(0, 80) : ""
      };
    }

    touched.forEach(function (el) {
      if (el.hasAttribute("data-rwr-new")) return;
      var old = original.get(el);
      var now = blockText(el);
      if (now === old) return;
      var d = diff(old, now);
      if (isCode(el)) {
        d.kind = "code";
      } else if (el.hasAttribute("data-rwr-synth")) {
        // 往原本没有正文的提示框里写第一段正文
        var meta = admMeta(el);
        if (!meta) return;
        d = {
          kind: "adm-body",
          oldMarker: meta.marker, oldType: meta.type, oldTitle: meta.title,
          bodyAnchor: meta.bodyAnchor, body: now, before: "", old: "", after: "",
          context: meta.title
        };
      } else if (!old && /^(TD|TH)$/.test(el.tagName)) {
        // 往空白单元格里写：带上整行内容给后端定位到具体那一格
        var loc = cellLocation(el);
        if (!loc) return;
        d.kind = "cell";
        d.row = loc.row;
        d.cellIndex = loc.cellIndex;
        d.context = loc.row.map(function (c) { return c || ""; }).join(" ");
      } else {
        d.kind = "text";
      }
      var a = anchors(el);
      d.order = a.order;
      d.dupIndex = a.dupIndex;
      d.prev = a.prev;
      d.next = a.next;
      dirtyEls.push(el);
      edits.push(d);
    });
    for (var k = 0; k < pending.length; k++) edits.push(pending[k].edit);
    if (!edits.length && !pendingDeleteImg) {
      toast(ignoredBlank ? "已撤销 " + ignoredBlank + " 个空白新建块" : "没有需要保存的修改");
      return;
    }
    saving = true;
    if (bar) bar.classList.add("is-saving");
    fetch("/__edit/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: cfg.source, edits: edits, deleteImage: pendingDeleteImg })
    }).then(function (r) { return r.json(); }).then(function (res) {
      saving = false;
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
          originalHTML.set(el, el.innerHTML);
          touched.delete(el);
          el.classList.remove("rwr-edit-dirty", "rwr-edit-error");
          el.removeAttribute("data-rwr-err");
        } else {
          failed++;
          el.classList.remove("rwr-edit-dirty");
          el.classList.add("rwr-edit-error");
          el.setAttribute("data-rwr-err", results[i].error || "未匹配");
        }
      }
      var kept = [];
      for (var pi = 0; pi < pending.length; pi++) {
        var pr = results[dirtyEls.length + pi];
        if (pr && !pr.ok) kept.push(pending[pi]);
        else {
          for (var ni = 0; ni < pending[pi].nodes.length; ni++) settlePendingNode(pending[pi].nodes[ni]);
        }
      }
      pending = kept;
      if (pendingDeleteImg && !res.imageError) pendingDeleteImg = null;
      didSave = true;
      updateBar();
      var blankNote = ignoredBlank ? "；已忽略 " + ignoredBlank + " 个空白新建块" : "";
      if (failed || kept.length) {
        toast("已保存，但有 " + (failed + kept.length) + " 处没匹配上：" +
              (results.filter(function (r) { return !r.ok; })[0] || {}).error + blankNote, "error");
      } else {
        toast("✓ 已写入 " + (res.file || "本地文件") + "（页面未刷新）" + blankNote, "ok");
      }
      if (res.imageError) toast("图片文件未删除：" + res.imageError, "error");
    }).catch(function (err) {
      saving = false;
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

    addSyntheticBodies();
    wrapEditImages();
    loadImages();
    var blocks = candidates();
    original = new Map();
    originalHTML = new Map();
    touched = new Set();
    pending = [];
    pendingDeleteImg = null;
    for (var i = 0; i < blocks.length; i++) {
      var el = blocks[i];
      original.set(el, blockText(el));
      originalHTML.set(el, el.innerHTML);
      el.setAttribute("contenteditable", "true");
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
      '<button type="button" class="rwr-edit-bar__exit" title="放弃未保存的修改并还原页面">取消编辑</button>';
    countEl = bar.querySelector(".rwr-edit-bar__count");
    bar.querySelector(".rwr-edit-bar__save").addEventListener("click", function () { save(); });
    bar.querySelector(".rwr-edit-bar__exit").addEventListener("click", exit);
    document.body.appendChild(bar);
    if (tools) tools.hidden = false;
    toggle.textContent = "✎ 编辑中";
    toggle.classList.add("is-active");
    toggle.setAttribute("aria-pressed", "true");
    updateBar();
    updateTools();
  }

  function exit() {
    if (!active) return;
    if (saving) { toast("正在保存，稍候再退出", "info"); return; }
    var dirty = 0;
    touched.forEach(function (el) {
      if (el.hasAttribute("data-rwr-new")) return;
      if (blockText(el) !== original.get(el)) dirty++;
    });
    dirty += pending.length + (pendingDeleteImg ? 1 : 0);
    if (dirty && !window.confirm("还有 " + dirty + " 处修改没保存，退出会撤销并还原这些修改，确定吗？")) return;

    active = false;
    window.__RWR_EDIT_LOCK__ = false;
    document.body.classList.remove("rwr-edit-mode");
    var reverted = 0;
    original.forEach(function (_old, el) {
      var html = originalHTML.get(el);
      if (html === null) {
        el.remove(); // 预保存新建的块：撤销整个块
        reverted++;
        return;
      }
      if (el.innerHTML !== html) {
        el.innerHTML = html; // 撤销未保存的修改（含保存失败的那几处）
        reverted++;
      }
      el.removeAttribute("contenteditable");
      el.removeAttribute("data-rwr-err");
      el.classList.remove("rwr-edit-dirty", "rwr-edit-error");
      el.removeEventListener("input", onInput);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("paste", onPaste);
    });
    for (var pi = 0; pi < pending.length; pi++) {
      var pr = pending[pi].restore;
      if (pr) {
        pr.el.className = pr.className;
        var te = pr.el.querySelector(":scope > p.admonition-title, :scope > summary");
        if (te) te.textContent = pr.titleText;
        if (pr.open) pr.el.setAttribute("open", "");
        else pr.el.removeAttribute("open");
        reverted++;
      }
      for (var ni = 0; ni < pending[pi].nodes.length; ni++) {
        var n = pending[pi].nodes[ni];
        if (n.parentNode) { n.remove(); reverted++; }
      }
    }
    pending = [];
    pendingDeleteImg = null;
    original.clear();
    originalHTML.clear();
    touched.clear();
    removeSyntheticBodies();
    unwrapEditImages();
    if (admPanel) admPanel.hidden = true;
    if (paraPanel) paraPanel.hidden = true;
    if (imgPanel) imgPanel.hidden = true;
    admAnchorEl = null;
    paraAnchorEl = null;
    imgAnchorEl = null;
    if (tools) { tools.hidden = true; updateTools(); }
    if (bar) { bar.remove(); bar = null; countEl = null; }
    toggle.textContent = cfg.enabled ? "✎ 编辑模式" : "✎ 不可编辑";
    toggle.classList.remove("is-active");
    toggle.setAttribute("aria-pressed", "false");
    if (reverted) toast("已撤销 " + reverted + " 处未保存的修改并还原页面");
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
  buildTools();
  updateTools();

  article.addEventListener("mousedown", function (event) {
    if (!active) return;
    if (event.target && event.target.closest && event.target.closest(".rwr-edit-pending-del")) {
      event.preventDefault();
    }
  });

  // 提示框标题点一下就打开「编辑提示框」；点正文块之间的空白直接插一段正文
  article.addEventListener("click", function (event) {
    if (!active) return;
    var t = event.target;
    if (t && t.closest && t.closest(".rwr-edit-pending-del")) {
      var pendingNode = t.closest(".rwr-edit-pending");
      for (var pi = 0; pi < pending.length; pi++) {
        if (pending[pi].nodes.indexOf(pendingNode) >= 0) {
          discardPending(pending[pi]);
          toast("已撤销这个未保存的新建块");
          break;
        }
      }
      return;
    }
    if (t && t.closest && t.closest(".rwr-edit-img-del")) {
      var wrap = t.closest(".rwr-edit-img-wrap");
      var im = wrap && wrap.querySelector("img");
      var name = im && imgNameOf(im.getAttribute("src"));
      if (name) deleteImageFromPage(name, wrap);
      return;
    }
    if (t && t.closest && t.closest(".admonition-title, details > summary")) {
      var meta = admMeta(t);
      if (meta) { openAdmonitionEdit(meta); return; }
    }
    if (t !== article) return;
    var y = event.clientY;
    var blocks = candidates().filter(function (el) {
      return !/^(TD|TH)$/.test(el.tagName) && !el.closest("table");
    });
    var above = null, below = null;
    for (var i = 0; i < blocks.length; i++) {
      var r = blocks[i].getBoundingClientRect();
      if (r.height <= 0) continue;
      if (r.bottom <= y + 2) above = blocks[i];
      else if (!below && r.top >= y - 2) below = blocks[i];
    }
    var anchor = above || below;
    if (!anchor) return;
    queueParagraph(anchor, above ? "after" : "before", "在这里写正文。");
  });

  document.addEventListener("selectionchange", updateTools);
  document.addEventListener("keyup", updateTools);
  document.addEventListener("mouseup", updateTools);
  document.addEventListener("focusin", updateTools);

  // 编辑正文时别让页面脚本的快捷键（table-tools 的 "/" / Ctrl+K）把光标抢去搜索框
  document.addEventListener("keydown", function (event) {
    if (!active) return;
    var t = event.target;
    if (!t || !t.closest || !t.closest("[contenteditable]")) return;
    var key = (event.key || "").toLowerCase();
    if (key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey) event.stopPropagation();
    if (event.ctrlKey && !event.altKey && !event.metaKey && key === "k") event.stopPropagation();
  }, true);

  document.addEventListener("keydown", function (event) {
    if (!active) return;
    if ((event.ctrlKey || event.metaKey) && (event.key === "s" || event.key === "S")) {
      event.preventDefault();
      save();
    } else if (event.key === "Escape") {
      if (imgPanel && !imgPanel.hidden) { imgPanel.hidden = true; return; }
      if (admPanel && !admPanel.hidden) { admPanel.hidden = true; return; }
      if (paraPanel && !paraPanel.hidden) { paraPanel.hidden = true; return; }
      exit();
    }
  });

  // 页面切换器之类引起的 DOM 重建：把编辑态收掉，避免留下死引用
  window.addEventListener("beforeunload", function () {
    window.__RWR_EDIT_LOCK__ = false;
  });
})();
