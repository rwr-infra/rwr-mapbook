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
  var synthetic = [];         // 给「只有标题、没有正文」的提示框补出的可编辑空段落
  var admMode = "insert";
  var admEditMeta = null;
  var ADM_TYPES = ["note", "quote", "warning", "tip", "info", "example", "question", "abstract"];
  var toggle, bar, tools, admPanel, admAnchorEl, paraPanel, paraAnchorEl, countEl, tip, tipTimer;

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
    if (el.matches(SKIP_SEL)) return "";
    if (tag === "BR") return "\n";
    if (tag === "STRONG" || tag === "B") return "**" + serializeChildren(el) + "**";
    if (tag === "EM" || tag === "I") return "*" + serializeChildren(el) + "*";
    if (tag === "DEL" || tag === "S" || tag === "STRIKE") return "~~" + serializeChildren(el) + "~~";
    if (tag === "CODE") return "`" + (el.textContent || "").replace(/`/g, "\\`") + "`";
    if (tag === "A") {
      var inner = serializeChildren(el);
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
      if (blockText(el) !== original.get(el)) dirty++;
    });
    countEl.textContent = dirty ? dirty + " 处未保存" : "无未保存修改";
    bar.classList.toggle("is-dirty", dirty > 0);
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
      '<button type="button" class="rwr-edit-tools__adm" title="插入提示框">+ 提示框</button>';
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

    makePanelMovable(paraPanel, paraPanel.querySelector(".rwr-edit-para__title"));
    makePanelResizable(paraPanel, paraPanel.querySelector(".rwr-edit-panel__grip"));
    makePanelMovable(admPanel, admPanel.querySelector(".rwr-edit-adm__title"));
    makePanelResizable(admPanel, admPanel.querySelector(".rwr-edit-panel__grip"));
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

  function insertParagraph() {
    if (!paraAnchorEl) return;
    var body = paraPanel.querySelector('[name="body"]').value.trim();
    if (!body) { toast("请先输入要插入的正文内容", "error"); return; }
    var edit = {
      kind: "insert",
      anchor: blockText(paraAnchorEl),
      placement: paraPanel.querySelector('[name="placement"]').value,
      body: body
    };
    paraPanel.hidden = true;
    paraAnchorEl = null;
    save([edit]);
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
    var edit;
    if (admMode === "edit") {
      if (!admEditMeta) return;
      edit = {
        kind: "admonition-update",
        oldMarker: admEditMeta.marker, oldType: admEditMeta.type,
        oldTitle: admEditMeta.title, bodyAnchor: admEditMeta.bodyAnchor,
        marker: v.marker, type: v.type, title: v.title
      };
      admEditMeta = null;
    } else {
      if (!admAnchorEl) return;
      edit = {
        kind: "admonition",
        anchor: blockText(admAnchorEl),
        marker: v.marker,
        type: v.type,
        title: v.title,
        placement: admPanel.querySelector('[name="placement"]').value,
        body: "    在这里写提示内容。"
      };
      admAnchorEl = null;
    }
    admPanel.hidden = true;
    save([edit]);
  }

  function save(extra) {
    if (!active) return;
    var edits = [], dirtyEls = [];
    touched.forEach(function (el) {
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
      dirtyEls.push(el);
      edits.push(d);
    });
    if (extra) {
      for (var k = 0; k < extra.length; k++) edits.push(extra[k]);
    }
    if (!edits.length) {
      toast("没有需要保存的修改");
      return;
    }
    var structural = edits.some(function (d) {
      return d.kind === "admonition" || d.kind === "insert"
        || d.kind === "admonition-update" || d.kind === "adm-body";
    });
    saving = true;
    if (bar) bar.classList.add("is-saving");
    fetch("/__edit/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: cfg.source, edits: edits })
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
      didSave = true;
      updateBar();
      if (failed) {
        toast("已保存 " + (dirtyEls.length - failed) + " 处，" + failed + " 处没匹配上：" +
              (results.filter(function (r) { return !r.ok; })[0] || {}).error, "error");
      } else if (structural) {
        toast("✓ 已写入改动，正在刷新以显示…", "ok");
        setTimeout(function () { location.reload(); }, 400);
      } else {
        toast("✓ 已写入 " + (res.file || "本地文件") + "（页面未刷新）", "ok");
      }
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
    var blocks = candidates();
    original = new Map();
    originalHTML = new Map();
    touched = new Set();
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
    touched.forEach(function (el) { if (blockText(el) !== original.get(el)) dirty++; });
    if (dirty && !window.confirm("还有 " + dirty + " 处修改没保存，退出会撤销并还原这些修改，确定吗？")) return;

    active = false;
    window.__RWR_EDIT_LOCK__ = false;
    document.body.classList.remove("rwr-edit-mode");
    var reverted = 0;
    touched.forEach(function (el) {
      var html = originalHTML.get(el);
      if (html != null && el.innerHTML !== html) {
        el.innerHTML = html; // 撤销未保存的修改（含保存失败的那几处）
        reverted++;
      }
    });
    original.forEach(function (_old, el) {
      el.removeAttribute("contenteditable");
      el.removeAttribute("data-rwr-err");
      el.classList.remove("rwr-edit-dirty", "rwr-edit-error");
      el.removeEventListener("input", onInput);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("paste", onPaste);
    });
    original.clear();
    originalHTML.clear();
    touched.clear();
    removeSyntheticBodies();
    if (admPanel) admPanel.hidden = true;
    if (paraPanel) paraPanel.hidden = true;
    admAnchorEl = null;
    paraAnchorEl = null;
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

  // 提示框标题点一下就打开「编辑提示框」；点正文块之间的空白直接插一段正文
  article.addEventListener("click", function (event) {
    if (!active) return;
    var t = event.target;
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
    save([{
      kind: "insert",
      anchor: blockText(anchor),
      placement: above ? "after" : "before",
      body: "在这里写正文。"
    }]);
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
