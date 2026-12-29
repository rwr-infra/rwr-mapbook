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

  var pageSourceHash = cfg.sourceHash || ""; // 页面载入时源文件的哈希，保存前比对
  var active = false;
  var didSave = false;
  var saving = false;
  var original = new Map();   // element -> 编辑前的文字
  var originalHTML = new Map(); // element -> 编辑前的 HTML，用于取消时还原页面
  var originalStyle = new Map(); // element -> 编辑前的 style 属性（对齐会改行内样式）
  var touched = new Set();    // 用户真正动过的块：异步组件自己变的不算
  var pending = [];           // 预保存的结构编辑（新建段落/提示框/图片等），点「保存」才写盘
  var pendingList = [];       // 预保存的列表序号/样式改动（含就地还原快照）
  var pendingDeleteImg = null; // 预保存的唯一引用图片删除
  var synthetic = [];         // 给「只有标题、没有正文」的提示框补出的可编辑空段落
  var admMode = "insert";
  var admEditMeta = null;
  var ADM_TYPES = ["note", "quote", "warning", "tip", "info", "example", "question", "abstract"];
  var toggle, bar, tools, admPanel, admAnchorEl, paraPanel, paraAnchorEl, countEl, tip, tipTimer;
  var listPanel, listAnchorEl;
  var imgPanel, imgConfirm, imgAnchorEl, imgList = [], imgNext = "581.png", imgTab = "existing";
  var activeImg = null; // 最近点过的图片，「+ 小字」按钮据此定位
  var linkPanel, linkSel = null, linkEditA = null, linkData = null, linkTab = "site", linkPageIdx = 0, linkPageInit = false, entering = false;
  var stagedFile = null; // 预览确认阶段暂存的图片文件，点「确认导入」才写盘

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

  // 站内链接在构建产物里是目录形式（../download/#materials），写回源文件要还原成
  // ../download/index.md#materials，否则编辑含链接的段落会把站内链接改坏。
  function loadLinkTargets() {
    if (linkData) return Promise.resolve(linkData);
    return fetch("/__edit/links?source=" + encodeURIComponent(cfg.source || ""))
      .then(function (r) { return r.json(); })
      .then(function (res) {
        linkData = res && res.ok ? res : { ok: false, pages: [] };
        return linkData;
      })
      .catch(function () {
        linkData = { ok: false, pages: [] };
        return linkData;
      });
  }

  function mapHrefToMd(href) {
    var h = String(href || "");
    if (!h || /^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/\/|#)/.test(h)) return h;
    if (h.indexOf(".md") >= 0) return h;
    var hashIdx = h.indexOf("#");
    var pathPart = hashIdx < 0 ? h : h.slice(0, hashIdx);
    var hashPart = hashIdx < 0 ? "" : h.slice(hashIdx);
    var pages = (linkData && linkData.pages) || [];
    for (var i = 0; i < pages.length; i++) {
      if (pages[i].htmlHref === pathPart) {
        return pages[i].path === "#" ? (hashPart || "#") : (pages[i].path + hashPart);
      }
    }
    return h;
  }

  function isCode(el) {
    return el.tagName === "CODE" && el.parentElement && el.parentElement.tagName === "PRE";
  }

  function escMd(s) {
    // 字面 ++ 必须转义，否则会被后端当成 ++按键++ 语法
    return (s || "").replace(/([\\`*_{}\[\]<>~|])/g, "\\$1").replace(/\+\+/g, "\\+\\+");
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
    if (tag === "BR") return "\u0001"; // 显式 <br> 用哨兵，与源码软换行的 \n 区分
    if (tag === "STRONG" || tag === "B") return "**" + serializeChildren(el) + "**";
    if (tag === "EM" || tag === "I") return "*" + serializeChildren(el) + "*";
    if (tag === "DEL" || tag === "S" || tag === "STRIKE") return "~~" + serializeChildren(el) + "~~";
    // 行内一键复制框：还原成 `TEXT`{: .ts-copybox-inline }，与后端 plain_view 对齐
    if (tag === "CODE" && el.classList && el.classList.contains("ts-copybox-inline")) {
      var cb = el.textContent || "";
      var cbTicks = 1;
      var mTick;
      var cbRe = /`+/g;
      while ((mTick = cbRe.exec(cb))) cbTicks = Math.max(cbTicks, mTick[0].length + 1);
      var cbFence = new Array(cbTicks + 1).join("`");
      var cbPad = /^\s|^\`|\s$|\`$/.test(cb) ? " " : "";
      return cbFence + cbPad + cb + cbPad + cbFence + "{: .ts-copybox-inline }";
    }
    if (tag === "CODE") return "`" + (el.textContent || "").replace(/`/g, "\\`") + "`";
    if (tag === "KBD") return "++" + serializeChildren(el) + "++";
    if (tag === "A") {
      var inner = serializeChildren(el);
      // 主题的 lightbox 会给图片套一层 <a class="glightbox">，源文件里只有图片语法，
      // 不能再包一层链接，否则删图/改字差分会和 plain_view 对不上
      if (el.classList && el.classList.contains("glightbox")) return inner;
      return inner ? "[" + inner + "](" + mapHrefToMd(el.getAttribute("href") || "") + ")" : "";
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
      // 新建的复制框用 <br> 分行时也要还原成 \n（textContent 会把 <br> 吞掉）
      var parts = [];
      (function walk(n) {
        if (n.nodeType === 3) parts.push(n.nodeValue || "");
        else if (n.nodeType === 1) {
          if (n.tagName === "BR") { parts.push("\n"); return; }
          for (var i = 0; i < n.childNodes.length; i++) walk(n.childNodes[i]);
        }
      })(el);
      return parts.join("").replace(/\u200B/g, "").replace(/\r\n?/g, "\n").replace(/\n$/, "");
    }
    return cleanMd(serializeNode(el));
  }

  // 结构性编辑（插图/提示框/对齐/列表）的源文件锚点必须取自进入编辑态时的
  // 原文快照：若该块在页面上已经被改过，用当前 DOM 文字当锚点就去源文件里
  // 找不到了，整批保存会被一处拖垮。
  function sourceTextOf(el) {
    return el && original.has(el) ? original.get(el) : blockText(el);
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
      // 空的表格单元格、空段落/空列表项/空图下小字也要能点进去写
      if (!blockText(el) && !/^(P|LI|TD|TH|DD|DT|FIGCAPTION)$/.test(el.tagName)) continue;
      out.push(el);
    }
    // 主题会把 <li> 里的正文包进 <figure><p>…</p><figcaption>…</figcaption></figure>，
    // 若外层 <li> 也挂 contenteditable，Chrome 会把 <li> 当成编辑宿主：点进 <p>
    // 打字实际改的是整个 <li>，DOM 结构被打散，保存差分再也和 plain_view 对不上
    // （报「源文件里找不到这段文字」）。凡是包含其它候选块的祖先一律不挂可编辑。
    var set = new Set(out);
    var hasChild = new Set();
    for (var c = 0; c < out.length; c++) {
      var p = out[c].parentElement;
      while (p && p !== article) {
        if (set.has(p)) hasChild.add(p);
        p = p.parentElement;
      }
    }
    return out.filter(function (el) { return !hasChild.has(el); });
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
      ? sourceTextOf(bodyP).split("\n")[0] : "";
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

  // 源文件在页面打开后被外部改过（docsgen、别的保存、旧后端没写盘…）时，
  // 页面里的「原文」快照就过期了，再编辑会报「源文件里找不到这段文字」。
  function sourceSynced() {
    return fetch("/__edit/source?source=" + encodeURIComponent(cfg.source || ""),
                 { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (s) {
        return !(s && s.ok && s.hash && pageSourceHash && s.hash !== pageSourceHash);
      })
      .catch(function () { return true; });
  }

  function showSyncDialog(reason) {
    var text = Array.prototype.slice.call(document.querySelectorAll(".rwr-edit-dirty"))
      .map(function (el) { return (el.textContent || "").trim(); })
      .filter(function (t) { return t; }).join("\n");
    var box = document.createElement("div");
    box.className = "rwr-edit-sync";
    box.style.cssText = "position:fixed;inset:0;z-index:10050;background:rgba(0,0,0,.6);" +
      "display:flex;align-items:center;justify-content:center;padding:1rem";
    box.innerHTML =
      '<div style="max-width:27rem;width:100%;background:#1e2430;color:#e6e9ef;' +
      'border:1px solid #3b4557;border-radius:.6rem;padding:1.2rem 1.4rem;' +
      'box-shadow:0 12px 40px rgba(0,0,0,.45);font:14px/1.65 system-ui,sans-serif">' +
      '<strong style="display:block;font-size:1rem;margin-bottom:.5rem">页面与源文件不同步</strong>' +
      '<p style="margin:0 0 1rem;opacity:.85">' +
      (reason || "这篇源文件在页面打开之后被改动过（或上一次保存没真正写盘），") +
      '编辑栏记的「原文」已经过期，所以刚才没能保存。刷新页面即可恢复同步，' +
      '但当前未保存的改动会丢失；可以先复制你写的新文字再刷新。</p>' +
      '<div style="display:flex;gap:.6rem;justify-content:flex-end;flex-wrap:wrap">' +
      '<button type="button" data-act="copy" style="padding:.4rem .9rem;border-radius:.35rem;' +
      'border:1px solid #526cfe;background:#526cfe;color:#fff;cursor:pointer">复制改动并刷新</button>' +
      '<button type="button" data-act="reload" style="padding:.4rem .9rem;border-radius:.35rem;' +
      'border:1px solid #4b5567;background:transparent;color:inherit;cursor:pointer">直接刷新</button>' +
      '<button type="button" data-act="stay" style="padding:.4rem .9rem;border-radius:.35rem;' +
      'border:1px solid #4b5567;background:transparent;color:inherit;cursor:pointer">先不刷新</button>' +
      '</div></div>';
    function copyText(t) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(t).catch(function () { return legacyCopy(t); });
      }
      return Promise.resolve(legacyCopy(t));
    }
    function legacyCopy(t) {
      var ta = document.createElement("textarea");
      ta.value = t;
      ta.style.cssText = "position:fixed;left:-9999px";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) { /* 忽略，刷新仍继续 */ }
      ta.remove();
    }
    box.addEventListener("click", function (e) {
      var act = e.target && e.target.getAttribute && e.target.getAttribute("data-act");
      if (!act) return;
      if (act === "stay") { box.remove(); return; }
      if (act === "copy" && text) { copyText(text).then(function () { location.reload(); }); return; }
      location.reload();
    });
    document.body.appendChild(box);
  }

  function updateBar() {
    if (!countEl) return;
    var dirty = 0;
    touched.forEach(function (el) {
      if (el.hasAttribute("data-rwr-new")) return;
      if (blockText(el) !== original.get(el)) dirty++;
    });
    var n = dirty + pending.length + pendingList.length + (pendingDeleteImg ? 1 : 0);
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
    el.addEventListener("beforeinput", onBeforeInput);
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
    // 撤销「扩选转复制框」时，把原段落完整还原（优先用进入编辑态时的 HTML 保真）
    if (entry.edit && entry.edit.kind === "selection-copybox" && entry.sourceBlock) {
      var sb = entry.sourceBlock;
      if (entry.sourceHTML != null) sb.innerHTML = entry.sourceHTML;
      else setEditableText(sb, entry.sourceOriginal);
      original.set(sb, entry.sourceOriginal);
      touched.delete(sb);
      sb.classList.remove("rwr-edit-dirty", "rwr-edit-error");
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
      if (rel & Node.DOCUMENT_POSITION_FOLLOWING) { if (!after && sourceTextOf(all[i])) after = all[i]; }
      else if (rel & Node.DOCUMENT_POSITION_PRECEDING) { if (sourceTextOf(all[i])) before = all[i]; }
    }
    var pick = before || after;
    if (!pick) return;
    entry.edit.anchor = sourceTextOf(pick);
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

  // 光标下标是否落在完整行内结构之外（链接 / 图片 / 行内代码 / 强调 / HTML）
  function outsideInlineSyntax(str, pos) {
    var re = /(?:<!--[\s\S]*?-->|!?\[[^\]]*\]\([^)]*\)|<[^>]*>|`[^`]*`(?:\{:\s*\.ts-copybox-inline\s*\})?|\+\+[^+]*\+\+|\*\*[^*]*\*\*|~~[^~]*~~)/g;
    var m;
    while ((m = re.exec(str))) {
      if (pos > m.index && pos < m.index + m[0].length) return false;
    }
    return true;
  }

  function diff(old, now) {
    var max = Math.min(old.length, now.length), p = 0, s = 0;
    while (p < max && old[p] === now[p]) p++;
    while (s < max - p && old[old.length - 1 - s] === now[now.length - 1 - s]) s++;
    // 公共前后缀不能切在行内语法中间（如 `[...](url)` 的 URL 里）：
    // 否则 old/new 各带半截链接，后端要么报「跨了链接」，要么把半截 URL 写进源文件
    while (p > 0 && (!outsideInlineSyntax(old, p) || !outsideInlineSyntax(now, p))) p--;
    while (s > 0 && (!outsideInlineSyntax(old, old.length - s)
                     || !outsideInlineSyntax(now, now.length - s))) s--;
    // before/after 必须是**完整的**原文前后缀，不能只截 24 个字符：
    // 旧实现把上下文截在 `[text](url)` 的 URL 中间（例如只剩 `wnload)`），
    // 后端 inline_plain_segments 解析不出半截链接，needle 里就会留下
    // `wnload)` 这种 plain_view 里根本不存在的串，含链接的段落便永远报
    // 「源文件里找不到这段文字」。给全段后，三段拼起来语法完整，
    // 后端能准确还原成可见文本，定位反而更唯一。
    return {
      before: old.slice(0, p),
      after: old.slice(old.length - s),
      old: old.slice(p, old.length - s),
      new: now.slice(p, now.length - s),
      context: old
    };
  }

  function onInput(event) {
    // 嵌套的可编辑块（如 <li><figure><p> + 预保存新段）里输入会冒泡到外层，
    // 只认直接落在当前块上的事件，否则外层会被误标脏并生成重复的文本编辑
    if (event.target && event.target !== event.currentTarget) return;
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

  // 光标停在 <code> 等行内格式元素末尾时，Chrome 会把接着打的字/空格塞进
  // 该元素内部（例如把空格包进 `assemblies ` 里），外面反而打不进去。
  // 输入空格前先把光标移到行内元素后面，空格和后续文字就落在正文里。
  var INLINE_TAIL_SEL = "code, strong, b, em, i, del, s, strike, kbd, a";

  function moveCaretOutOfInlineTail(el) {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    var range = sel.getRangeAt(0);
    if (!range.collapsed || !el.contains(range.startContainer)) return false;
    var node = range.startContainer, off = range.startOffset, inline;
    if (node.nodeType === 3) {
      if (off < node.nodeValue.length) return false;
      inline = node.parentElement;
    } else {
      if (off < node.childNodes.length) return false;
      inline = node;
    }
    if (!inline || !inline.matches(INLINE_TAIL_SEL) || !el.contains(inline)) return false;
    var parent = inline.parentNode;
    if (!parent) return false;
    // 光秃秃地把光标放到 <code> 后面，Chrome 一打字还是会吸回 <code> 内；
    // 插一个 \u200B 文本锚点（读取时会被 cleanMd 去掉），后续输入就落在正文里
    var anchor = document.createTextNode("\u200B");
    parent.insertBefore(anchor, inline.nextSibling);
    var r = document.createRange();
    r.setStart(anchor, 1);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
  }

  function onBeforeInput(event) {
    if (event.target && event.target !== event.currentTarget) return;
    if ((event.inputType === "insertText" || !event.inputType) && event.data === " ") {
      moveCaretOutOfInlineTail(event.currentTarget);
    }
  }

  function isEmptyBlankP(el) {
    if (!el || el.tagName !== "P" || el.hasAttribute("data-rwr-synth")
        || el.hasAttribute("data-rwr-new")) return false;
    var t = blockText(el);
    return !t || t === "\u0001";
  }

  // 锚点计算供 save() 与删除空白横行共用
  function anchorsOf(ordered) {
    var posOf = new Map();
    for (var i = 0; i < ordered.length; i++) posOf.set(ordered[i], i);
    return function (el) {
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
    };
  }

  function markEmptyP(el) {
    if (!isEmptyBlankP(el)) return;
    el.classList.add("rwr-edit-empty-p");
    if (el.querySelector(":scope > .rwr-edit-empty-del")) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "rwr-edit-empty-del";
    btn.title = "删掉这一空白处（也可按 Backspace）";
    btn.textContent = "✕";
    btn.addEventListener("mousedown", function (e) { e.preventDefault(); e.stopPropagation(); });
    btn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      deleteEmptyBlock(el);
    });
    el.appendChild(btn);
  }

  function restoreEmptyPDel(snap) {
    if (snap.style === null) snap.el.removeAttribute("style");
    else snap.el.setAttribute("style", snap.style);
    markEmptyP(snap.el);
  }

  function deleteEmptyBlock(el) {
    if (!active || !isEmptyBlankP(el)) return;
    var ordered = candidates().filter(function (x) { return !x.hasAttribute("data-rwr-new"); });
    var a = anchorsOf(ordered)(el);
    var edit = {
      kind: "delete-empty-p",
      order: a.order,
      dupIndex: a.dupIndex,
      prev: a.prev,
      next: a.next
    };
    var snap = { kind: "empty-p-del", el: el, html: el.innerHTML, style: el.getAttribute("style") };
    el.style.display = "none";
    pendingList.push({ edit: edit, snapshot: snap });
    updateBar();
    updateTools();
    toast("已删掉这一空白处，按 Ctrl+S 保存");
  }

  function onKey(event) {
    if (event.target && event.target !== event.currentTarget) return;
    if ((event.key === "Backspace" || event.key === "Delete")
        && isEmptyBlankP(event.currentTarget)) {
      event.preventDefault();
      deleteEmptyBlock(event.currentTarget);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      insertNewline(event.currentTarget);
    } else if (event.key === " " || event.key === "Spacebar") {
      if (moveCaretOutOfInlineTail(event.currentTarget)) {
        event.preventDefault();
        insertTextAtCaret(event.currentTarget, " ");
        onInput({ currentTarget: event.currentTarget });
      }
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
    if (event.target && event.target !== event.currentTarget) return;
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
    kbd:    { tag: "kbd",    placeholder: "按键名" },
    link:   { tag: "a",      placeholder: "链接文字" }
  };
  var INLINE_UI_SEL = ".ts-tpl, .md-clipboard, .headerlink, .ts-count, .ts-b3d, .ts-search, .ts-shot, button, svg, img";
  var ADM_BLOCK_TAG = /^(P|H[1-6]|LI|SUMMARY|CAPTION|FIGCAPTION|BLOCKQUOTE|DT|DD)$/;

  // 真实鼠标点工具栏按钮时，Chrome 会在 mouseup 把正文里的选区清空，
  // 随后 selectionchange 把按钮置灰，disabled 的 button 不再派发 click：
  // 于是「扩选一段文字 → 点 </> / B / 链」全都像没反应。
  // 在 mousedown 先把选区 clone 下来，mouseup 再放回，click 就能拿到原选区。
  var toolSel = null;

  function captureToolSel() {
    var info = selectionInfo();
    toolSel = info ? { el: info.el, range: info.range.cloneRange(), node: info.node } : null;
    return toolSel;
  }

  function restoreToolSel() {
    if (!toolSel || !toolSel.range) return false;
    var sel = window.getSelection();
    if (!sel) return false;
    sel.removeAllRanges();
    sel.addRange(toolSel.range);
    return true;
  }

  function clearToolSel() {
    toolSel = null;
  }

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

  // 光标（或显式传入的 li）是否落在某个已有列表的条目里
  function listInfo(anchorLi) {
    var info = anchorLi ? null : selectionInfo();
    if (!anchorLi && (!info || isCode(info.el) || info.node.closest(INLINE_UI_SEL))) return null;
    var li = anchorLi || (info.el.closest ? info.el.closest("li") : null);
    if (!li || !article.contains(li)) return null;
    var list = li.parentElement;
    if (!list || !/^(OL|UL)$/.test(list.tagName) || list.closest("[data-rwr-new]")) return null;
    var lis = Array.prototype.slice.call(list.children).filter(function (c) { return c.tagName === "LI"; });
    return {
      info: info, li: li, list: list, lis: lis,
      ordered: list.tagName === "OL" || list.getAttribute("data-rwr-list-style") === "decimal",
      start: parseInt(list.getAttribute("start"), 10) || 1,
      index: lis.indexOf(li)
    };
  }

  function updateTools() {
    if (!tools) return;
    var info = active ? (selectionInfo() || toolSel) : null;
    var reason = "";
    if (!active) reason = "该处不可用：请先开启编辑模式";
    else if (!info) reason = "该处不可用：请点进可编辑的正文";
    else if (isCode(info.el)) reason = "该处不可用：代码块里不支持文字格式";
    else if (info.node.closest(INLINE_UI_SEL)) reason = "该处不可用：这是自动生成的控件";

    var btns = tools.querySelectorAll("button[data-fmt], button[data-align]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].disabled = !!reason;
      btns[i].title = reason || btns[i].getAttribute("data-title");
      if (btns[i].hasAttribute("data-align")) {
        btns[i].classList.toggle("is-on", !reason && alignmentOf(info.el) === btns[i].getAttribute("data-align"));
      }
    }
    var paraBtn = tools.querySelector(".rwr-edit-tools__para");
    var paraReason = reason;
    if (!paraReason && !ADM_BLOCK_TAG.test(info.el.tagName)) {
      paraReason = "该处不可用：请在正文段落处插入正文";
    }
    paraBtn.disabled = !!paraReason;
    paraBtn.title = paraReason || "插入正文段落";

    var cbBtn = tools.querySelector(".rwr-edit-tools__copybox");
    cbBtn.disabled = !!paraReason;
    cbBtn.title = paraReason || "文本复制框：扩选文字变成可复制框；未扩选则插入占位框";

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

    var listBtn = tools.querySelector(".rwr-edit-tools__list");
    var listReason = reason;
    if (!listReason && !listInfo() && !ADM_BLOCK_TAG.test(info.el.tagName)) {
      listReason = "该处不可用：请点进正文段落或列表项";
    }
    listBtn.disabled = !!listReason;
    listBtn.title = listReason || "列表：给当前段加列表 / 插入新列表 / 改起始号与样式";
  }

  function alignmentOf(el) {
    if (!el) return "left";
    // 用计算样式判断当前实际对齐：图片 <figure> 会给自己内部的 <p> 继承 text-align: center，
    // 只看行内 style 会把「视觉上居中」的段落误判成左对齐。
    var cs = getComputedStyle(el);
    var ta = cs.textAlign || "";
    if (ta === "center" || ta === "right") return ta;
    if (ta === "justify") {
      return (el.style.textAlignLast || cs.textAlignLast) === "justify" ? "distribute" : "justify";
    }
    return "left";
  }

  function applyAlign(mode) {
    var info = selectionInfo() || toolSel;
    if (!info || isCode(info.el) || info.node.closest(INLINE_UI_SEL)
        || !ADM_BLOCK_TAG.test(info.el.tagName)) {
      toast("该处不可用：请点进可编辑的正文段落", "error");
      return;
    }
    if (info.el.hasAttribute("data-rwr-new")) {
      toast("这是刚新建、尚未保存的内容，请先点「保存」", "error");
      return;
    }
    var targetFig = info.el.closest("figure");
    var allItems = !targetFig && info.el.tagName === "LI";
    var els = targetFig
      ? [targetFig]
      : (allItems
        ? Array.prototype.slice.call(info.el.parentElement.children).filter(function (c) { return c.tagName === "LI"; })
        : [info.el]);
    var anchorEl = info.el;
    if (targetFig && !blockText(anchorEl)) {
      var cand = Array.prototype.find.call(targetFig.querySelectorAll("p, figcaption"), function (c) {
        return !!blockText(c);
      });
      if (cand) anchorEl = cand;
    }
    var a = anchorsFor(anchorEl);
    // <figure> 自带 width: fit-content; margin: 1em auto; text-align: center，
    // 只改内部 <p> 的文字对齐，整个「框」还是居中；对齐要作用在 <figure> 上
    var edit = {
      kind: "align", align: mode, allItems: allItems,
      figureAlign: !!targetFig,
      anchor: sourceTextOf(anchorEl),
      context: sourceTextOf(anchorEl).slice(0, 200),
      prev: a.prev, next: a.next, dupIndex: a.dupIndex
    };
    var entry = null;
    for (var i = 0; i < pendingList.length; i++) {
      if (pendingList[i].alignEls && pendingList[i].alignEls.indexOf(info.el) >= 0) {
        entry = pendingList[i]; break;
      }
    }
    if (!entry) {
      var snaps = [];
      for (var s = 0; s < els.length; s++) {
        snaps.push({ el: els[s], style: els[s].getAttribute("style") });
      }
      entry = { edit: edit, alignEls: els, snapshot: { alignBlocks: snaps } };
      pendingList.push(entry);
    } else {
      entry.edit = edit;
    }
    for (var k = 0; k < els.length; k++) {
      var el = els[k];
      if (el.tagName === "FIGURE") {
        if (mode === "center") {
          el.removeAttribute("style");
        } else {
          el.style.width = "100%";
          el.style.marginLeft = "0";
          el.style.marginRight = "0";
          el.style.textAlign = mode === "distribute" ? "justify" : mode;
          el.style.textAlignLast = mode === "distribute" ? "justify" : "";
        }
      } else if (mode === "left") {
        // 显式写 left，否则 <figure> 内部的段落会继承父级 text-align: center
        el.style.textAlign = "left";
        el.style.textAlignLast = "";
      } else if (mode === "distribute") {
        el.style.textAlign = "justify";
        el.style.textAlignLast = "justify";
      } else {
        el.style.textAlign = mode;
        el.style.textAlignLast = "";
      }
    }
    updateBar();
    updateTools();
    toast("已预存对齐改动，点「保存」后写入（页面不刷新）", "ok");
  }

  function applyFormat(key, forcedHref) {
    var info = selectionInfo() || toolSel;
    if (!info || isCode(info.el) || info.node.closest(INLINE_UI_SEL)) {
      toast("该处不可用，请点进可编辑的正文", "error");
      return;
    }
    var el = info.el, range = info.range, spec = FORMAT_MAP[key];
    var href = "";
    if (key === "link") {
      href = forcedHref !== undefined ? forcedHref
        : window.prompt("链接地址（URL）", "https://");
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
    var wasCollapsed = range.collapsed;
    var wrap = document.createElement(spec.tag);
    if (key === "link") wrap.setAttribute("href", href);
    if (wasCollapsed) {
      wrap.textContent = spec.placeholder;
    } else {
      // 扩选可能跨过已有 <a> 的边界（如「整个旧链接 + 后面新加的字」），
      // 这时 commonAncestor 不在 <a> 里，旧判断漏拆旧链接，把 <a> 整个塞进新 <a>，
      // 序列化成 [[文字](url)](url) 写进源文件，老链接就错乱、后续连删掉重写都保存不了。
      // 从选区抽出内容后统一拆掉其中所有 <a>，无论选区是否跨链接都安全。
      var frag = range.extractContents();
      var links = frag.querySelectorAll
        ? Array.prototype.slice.call(frag.querySelectorAll("a[href]")) : [];
      for (var li = 0; li < links.length; li++) {
        var oldLink = links[li], lp = oldLink.parentNode;
        if (!lp) continue;
        while (oldLink.firstChild) lp.insertBefore(oldLink.firstChild, oldLink);
        lp.removeChild(oldLink);
      }
      wrap.appendChild(frag);
      // extractContents 从 <a> 里抽走全部文字后，原位会留下空 <a>，清掉免得碍事
      var leftovers = el.querySelectorAll("a[href]");
      for (var ei = 0; ei < leftovers.length; ei++) {
        if (!leftovers[ei].textContent && !leftovers[ei].querySelector("img")) leftovers[ei].remove();
      }
    }
    range.insertNode(wrap);
    var r = document.createRange();
    if (wasCollapsed) {
      // 空光标处插入占位文字：选中它，输入即可直接替换
      r.selectNodeContents(wrap);
    } else {
      // 扩选后包裹已有文字：在格式元素后面放 \u200B 光标锚点，
      // 接着打空格/正文会落在正文里，不会被 Chrome 吸回 <code> 内部
      var anchor = document.createTextNode("\u200B");
      wrap.parentNode.insertBefore(anchor, wrap.nextSibling);
      r.setStart(anchor, 1);
      r.collapse(true);
    }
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
      '<button type="button" class="rwr-edit-tools__copybox" title="文本复制框：扩选文字变成可复制框；未扩选则插入占位框" aria-label="文本复制框"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="12" height="12" rx="2"/><path d="M7.5 8.5h5M7.5 11.5h5"/><path d="M9 20h9a2 2 0 0 0 2-2V9"/></svg></button>' +
      '<button type="button" data-fmt="kbd" data-title="按键名（++…++）">⌨</button>' +
      '<button type="button" data-fmt="link" data-title="插入链接（可选站内页面与小节）">链</button>' +
      '<button type="button" data-fmt="unlink" data-title="去掉光标处/选中文字携带的链接，保留文字">去链</button>' +
      '<span class="rwr-edit-tools__sep"></span>' +
      '<button type="button" data-align="left" data-title="左对齐">左</button>' +
      '<button type="button" data-align="center" data-title="居中对齐">中</button>' +
      '<button type="button" data-align="right" data-title="右对齐">右</button>' +
      '<button type="button" data-align="justify" data-title="两端对齐">两端</button>' +
      '<button type="button" data-align="distribute" data-title="分散对齐">分散</button>' +
      '<span class="rwr-edit-tools__sep"></span>' +
      '<button type="button" class="rwr-edit-tools__list" title="列表：给当前段加列表 / 插入新列表 / 改序号">列表</button>' +
      '<button type="button" class="rwr-edit-tools__para" title="插入正文段落">+ 正文</button>' +
      '<button type="button" class="rwr-edit-tools__adm" title="插入提示框">+ 提示框</button>' +
      '<button type="button" class="rwr-edit-tools__img" title="插入图片">+ 图片</button>' +
      '<button type="button" class="rwr-edit-tools__caption" title="在当前图片下方插入图下小字行">+ 小字</button>';
    tools.hidden = true;
    document.body.appendChild(tools);
    var btns = tools.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      // 按住按钮时先存下正文选区，再别让按钮抢走它
      btns[i].addEventListener("mousedown", function (e) {
        captureToolSel();
        e.preventDefault();
      });
    }
    function toolClick(fn) {
      return function () {
        if (toolSel) restoreToolSel();
        try { fn.apply(this, arguments); }
        finally { clearToolSel(); }
      };
    }
    var fmtBtns = tools.querySelectorAll("button[data-fmt]");
    for (var j = 0; j < fmtBtns.length; j++) {
      fmtBtns[j].addEventListener("click", toolClick(function () {
        var key = this.getAttribute("data-fmt");
        if (key === "link") openLinkPanel();
        else if (key === "unlink") removeLink();
        else applyFormat(key);
      }));
    }
    var alignBtns = tools.querySelectorAll("button[data-align]");
    for (var ai = 0; ai < alignBtns.length; ai++) {
      alignBtns[ai].addEventListener("click", toolClick(function () { applyAlign(this.getAttribute("data-align")); }));
    }
    tools.querySelector(".rwr-edit-tools__list").addEventListener("click", toolClick(openListPanel));
    tools.querySelector(".rwr-edit-tools__para").addEventListener("click", toolClick(openParagraph));
    tools.querySelector(".rwr-edit-tools__copybox").addEventListener("click", toolClick(applyCopyBox));
    tools.querySelector(".rwr-edit-tools__adm").addEventListener("click", toolClick(openAdmonition));
    tools.querySelector(".rwr-edit-tools__img").addEventListener("click", toolClick(openImage));
    tools.querySelector(".rwr-edit-tools__caption").addEventListener("click", toolClick(function () {
      insertCaptionLine();
    }));

    paraPanel = document.createElement("div");
    paraPanel.className = "rwr-edit-para";
    paraPanel.id = "rwr-edit-para";
    paraPanel.hidden = true;
    paraPanel.innerHTML =
      '<div class="rwr-edit-para__title">插入正文段落</div>' +
      '<div class="rwr-edit-panel__grip" title="拖动调整大小"></div>' +
      '<label>内容 <textarea name="body" rows="3" placeholder="在这里写正文。"></textarea></label>' +
      '<label class="rwr-edit-para__style">样式 <select name="style">' +
        '<option value="p">普通正文</option>' +
        '<option value="quote">引用 &gt;</option>' +
        '<option value="h2">二级标题 ##</option>' +
        '<option value="h3">三级标题 ###</option>' +
        '<option value="hr">分割线 ---</option>' +
      '</select></label>' +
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
      setupParaPanel();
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
      '<label class="rwr-edit-adm__place">插入设置 <select name="placement">' +
        '<option value="edit">编辑当前提示框</option>' +
        '<option value="after">当前段之后</option>' +
        '<option value="before">当前段之前</option>' +
      '</select></label>' +
      '<div class="rwr-edit-adm__actions">' +
        '<button type="button" class="rwr-edit-adm__del" hidden>删除提示框</button>' +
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
    admPanel.querySelector(".rwr-edit-adm__del").addEventListener("click", deleteAdmonition);
    admPanel.querySelector(".rwr-edit-adm__insert").addEventListener("click", submitAdmonition);
    admPanel.querySelector('[name="placement"]').addEventListener("change", function () {
      if (this.value !== "edit") {
        // 从「编辑当前提示框」切回插入：锚点仍指向刚才所在的提示框
        admMode = "insert";
        admEditMeta = null;
        admPanel.querySelector(".rwr-edit-adm__title").textContent = "插入提示框";
        admPanel.querySelector(".rwr-edit-adm__insert").textContent = "插入";
        admPanel.querySelector(".rwr-edit-adm__del").hidden = true;
        renderAdmSample();
        return;
      }
      var meta = admEditMeta || (admAnchorEl ? admMeta(admAnchorEl) : null);
      if (meta) openAdmonitionEdit(meta);
      else this.value = admMode === "edit" ? "edit" : "after";
    });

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
        '<div class="rwr-edit-img__paste">复制图片后按 <kbd>Ctrl+V</kbd> 直接粘贴（编辑态任意位置都行）</div>' +
        '<label>选择图片 <input type="file" name="imgFile" accept="image/*"></label>' +
        '<label>保存名称 <input type="text" name="imgName" value="' + imgNext + '"></label>' +
        '<div class="rwr-edit-img__hint">默认放在 docs/assets/img/，编号顺延；可改名</div>' +
      '</div>' +
      '<label>图下小字（可选） <input type="text" name="imgCaption" placeholder="如：把模板放进 templates"></label>' +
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
      uploadImage();
    });
    imgPanel.querySelector(".rwr-edit-img__cancel").addEventListener("click", function () {
      imgPanel.hidden = true;
    });

    // 导入前预览确认：选文件或 Ctrl+V 粘贴都先停在这里，点「确认导入并插入」才落盘
    imgConfirm = document.createElement("div");
    imgConfirm.className = "rwr-edit-adm rwr-edit-img-confirm";
    imgConfirm.id = "rwr-edit-img-confirm";
    imgConfirm.hidden = true;
    imgConfirm.innerHTML =
      '<div class="rwr-edit-adm__title">确认导入图片</div>' +
      '<div class="rwr-edit-img__preview"></div>' +
      '<label>保存名称 <input type="text" name="confirmName"></label>' +
      '<label>图下小字（可选） <input type="text" name="confirmCaption" placeholder="如：把模板放进 templates"></label>' +
      '<div class="rwr-edit-img__hint">确认后才写入 docs/assets/img/ 并插入正文</div>' +
      '<div class="rwr-edit-img__actions">' +
        '<button type="button" class="rwr-edit-img__cancel-confirm">取消</button>' +
        '<button type="button" class="rwr-edit-img__commit">确认导入并插入</button>' +
      '</div>';
    document.body.appendChild(imgConfirm);
    imgConfirm.querySelector(".rwr-edit-img__cancel-confirm").addEventListener("click", cancelImage);
    imgConfirm.querySelector(".rwr-edit-img__commit").addEventListener("click", commitImage);

    // 列表：只针对当前这一行的序号——顺延上面 / 新建从 1 开始 / 单独指定
    listPanel = document.createElement("div");
    listPanel.className = "rwr-edit-adm rwr-edit-list";
    listPanel.id = "rwr-edit-list";
    listPanel.hidden = true;
    listPanel.innerHTML =
      '<div class="rwr-edit-adm__title">设置这一行的序号</div>' +
      '<div class="rwr-edit-panel__grip" title="拖动调整大小"></div>' +
      '<div class="rwr-edit-list__meta"></div>' +
      '<label>方式 <select name="lineMode">' +
        '<option value="continue">顺延上面的序号</option>' +
        '<option value="new">创建新的列表序号（从 1 开始）</option>' +
        '<option value="custom">单独设置序号</option>' +
      '</select></label>' +
      '<label class="rwr-edit-list__num" hidden>序号 <input type="number" name="lineNumber" min="1" max="9999" value="1"></label>' +
      '<div class="rwr-edit-list__ops">' +
        '<button type="button" class="rwr-edit-list__apply">应用</button>' +
      '</div>' +
      '<div class="rwr-edit-img__actions">' +
        '<button type="button" class="rwr-edit-list__cancel">关闭</button>' +
      '</div>';
    document.body.appendChild(listPanel);
    var listBtns = listPanel.querySelectorAll("button");
    for (var lb = 0; lb < listBtns.length; lb++) {
      listBtns[lb].addEventListener("mousedown", function (e) { e.preventDefault(); });
    }
    listPanel.querySelector(".rwr-edit-list__apply").addEventListener("click", applyListLine);
    listPanel.querySelector('[name="lineMode"]').addEventListener("change", function () {
      var mode = this.value;
      listPanel.querySelector(".rwr-edit-list__num").hidden = mode !== "custom";
      var meta = listPanel.querySelector(".rwr-edit-list__meta");
      var cont = listPanel.querySelector('[name="lineNumber"]').dataset.continue || "1";
      meta.textContent = mode === "continue" ? "顺延上面的序号 → " + cont + "（只改这一行）"
        : (mode === "new" ? "从 1 开始新的一组序号（只改这一行）" : "给这一行单独指定序号");
    });
    listPanel.querySelector(".rwr-edit-list__cancel").addEventListener("click", function () {
      listPanel.hidden = true;
    });

    // 插入链接：站内页面 + 页内标题任选，也可手写相对 .md 路径或外部网址
    linkPanel = document.createElement("div");
    linkPanel.className = "rwr-edit-adm rwr-edit-link";
    linkPanel.id = "rwr-edit-link";
    linkPanel.hidden = true;
    linkPanel.innerHTML =
      '<div class="rwr-edit-adm__title">插入链接</div>' +
      '<div class="rwr-edit-panel__grip" title="拖动调整大小"></div>' +
      '<div class="rwr-edit-img__tabs">' +
        '<button type="button" class="is-on" data-tab="site">站内跳转</button>' +
        '<button type="button" data-tab="url">外部网址</button>' +
      '</div>' +
      '<div class="rwr-edit-link__body" data-pane="site">' +
        '<label>页面 <select name="page"></select></label>' +
        '<div class="rwr-edit-link__hint">点下面的标题可直接跳到该小节（#锚点）</div>' +
        '<div class="rwr-edit-link__anchors"></div>' +
      '</div>' +
      '<div class="rwr-edit-link__body" data-pane="url" hidden>' +
        '<label>网址 <input type="text" name="url" placeholder="https://…"></label>' +
        '<div class="rwr-edit-link__hint">也可以直接在下方「链接地址」里写任意地址</div>' +
      '</div>' +
      '<label>链接地址 <input type="text" name="href" placeholder="../download/index.md#materials"></label>' +
      '<div class="rwr-edit-link__actions">' +
        '<button type="button" class="rwr-edit-link__cancel">取消</button>' +
        '<button type="button" class="rwr-edit-link__insert">插入链接</button>' +
      '</div>';
    document.body.appendChild(linkPanel);
    var linkTabs = linkPanel.querySelectorAll(".rwr-edit-img__tabs button");
    for (var lt = 0; lt < linkTabs.length; lt++) {
      linkTabs[lt].addEventListener("click", function () {
        switchLinkTab(this.getAttribute("data-tab"));
      });
    }
    linkPanel.querySelector('[name="page"]').addEventListener("change", function () {
      linkPageIdx = Number(this.value) || 0;
      renderLinkAnchors();
    });
    linkPanel.querySelector('[name="url"]').addEventListener("input", function () {
      linkPanel.querySelector('[name="href"]').value = this.value.trim();
    });
    linkPanel.querySelector('[name="href"]').addEventListener("input", function () {
      if (linkTab === "url") linkPanel.querySelector('[name="url"]').value = this.value;
    });
    linkPanel.querySelector(".rwr-edit-link__cancel").addEventListener("click", closeLinkPanel);
    linkPanel.querySelector(".rwr-edit-link__insert").addEventListener("click", submitLink);

    makePanelMovable(paraPanel, paraPanel.querySelector(".rwr-edit-para__title"));
    makePanelResizable(paraPanel, paraPanel.querySelector(".rwr-edit-panel__grip"));
    makePanelMovable(admPanel, admPanel.querySelector(".rwr-edit-adm__title"));
    makePanelResizable(admPanel, admPanel.querySelector(".rwr-edit-panel__grip"));
    makePanelMovable(imgPanel, imgPanel.querySelector(".rwr-edit-adm__title"));
    makePanelResizable(imgPanel, imgPanel.querySelector(".rwr-edit-panel__grip"));
    makePanelMovable(imgConfirm, imgConfirm.querySelector(".rwr-edit-adm__title"));
    makePanelMovable(listPanel, listPanel.querySelector(".rwr-edit-adm__title"));
    makePanelResizable(listPanel, listPanel.querySelector(".rwr-edit-panel__grip"));
    makePanelMovable(linkPanel, linkPanel.querySelector(".rwr-edit-adm__title"));
    makePanelResizable(linkPanel, linkPanel.querySelector(".rwr-edit-panel__grip"));
  }

  // ── 插入链接面板 ────────────────────────────────────────────────────────

  function closeLinkPanel() {
    linkPanel.hidden = true;
    linkSel = null;
    linkEditA = null;
  }

  function switchLinkTab(tab) {
    linkTab = tab;
    var btns = linkPanel.querySelectorAll(".rwr-edit-img__tabs button");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("is-on", btns[i].getAttribute("data-tab") === tab);
    }
    var bodies = linkPanel.querySelectorAll(".rwr-edit-link__body");
    for (var j = 0; j < bodies.length; j++) {
      bodies[j].hidden = bodies[j].getAttribute("data-pane") !== tab;
    }
    var href = linkPanel.querySelector('[name="href"]');
    if (tab === "url") {
      linkPanel.querySelector('[name="url"]').value = href.value || "https://";
      if (!/^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/|#|\.{1,2}\/)/.test(href.value)) {
        href.value = linkPanel.querySelector('[name="url"]').value;
      }
    } else {
      renderLinkAnchors();
    }
  }

  function renderLinkPages() {
    var sel = linkPanel.querySelector('[name="page"]');
    sel.innerHTML = "";
    var pages = (linkData && linkData.pages) || [];
    for (var i = 0; i < pages.length; i++) {
      var opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = pages[i].title + "（" + pages[i].path + "）";
      sel.appendChild(opt);
    }
    if (!linkPageInit) {
      linkPageInit = true;
      for (var c = 0; c < pages.length; c++) {
        if (pages[c].path === "#") { linkPageIdx = c; break; }
      }
    }
    sel.value = String(Math.min(linkPageIdx, Math.max(0, pages.length - 1)));
    linkPageIdx = Number(sel.value) || 0;
    renderLinkAnchors();
  }

  function renderLinkAnchors() {
    var box = linkPanel.querySelector(".rwr-edit-link__anchors");
    box.innerHTML = "";
    var pages = (linkData && linkData.pages) || [];
    var page = pages[linkPageIdx];
    if (!page) return;
    // 「页面顶部」永远可点；本页就是 #，跨页是 ../xxx/index.md
    var top = document.createElement("button");
    top.type = "button";
    top.className = "rwr-edit-link__anchor";
    top.textContent = "页面顶部　" + page.path;
    top.setAttribute("data-href", page.path);
    top.addEventListener("click", function () {
      linkPanel.querySelector('[name="href"]').value = this.getAttribute("data-href");
      highlightLinkAnchor(this);
    });
    box.appendChild(top);
    var anchors = page.anchors || [];
    for (var i = 0; i < anchors.length; i++) {
      var a = anchors[i];
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rwr-edit-link__anchor";
      btn.style.paddingLeft = (0.3 + Math.max(0, a.level - 1) * 0.55) + "rem";
      btn.textContent = a.text + "　#" + a.id;
      btn.setAttribute("data-href", a.path);
      btn.addEventListener("click", function () {
        linkPanel.querySelector('[name="href"]').value = this.getAttribute("data-href");
        highlightLinkAnchor(this);
      });
      box.appendChild(btn);
    }
    var cur = linkPanel.querySelector('[name="href"]').value.trim();
    var items = box.querySelectorAll(".rwr-edit-link__anchor");
    for (var k = 0; k < items.length; k++) {
      if (items[k].getAttribute("data-href") === cur) highlightLinkAnchor(items[k]);
    }
  }

  function highlightLinkAnchor(btn) {
    var items = linkPanel.querySelectorAll(".rwr-edit-link__anchor");
    for (var i = 0; i < items.length; i++) items[i].classList.remove("is-on");
    if (btn) btn.classList.add("is-on");
  }

  // 去掉光标所在 / 选区覆盖的链接，只保留文字；不用删掉重打再建新链接
  function removeLink() {
    var info = selectionInfo() || toolSel;
    if (!info || isCode(info.el)) {
      toast("请点进带链接的文字后再点「去链」", "error");
      return;
    }
    var range = info.range;
    var links = [];
    var p = range.commonAncestorContainer.nodeType === 3
      ? range.commonAncestorContainer.parentNode : range.commonAncestorContainer;
    var a = p && p.closest ? p.closest("a[href]") : null;
    if (a && info.el.contains(a)) links.push(a);
    if (!range.collapsed && info.el.contains(range.commonAncestorContainer)) {
      var all = info.el.querySelectorAll("a[href]");
      for (var i = 0; i < all.length; i++) {
        if (range.intersectsNode(all[i]) && links.indexOf(all[i]) < 0) links.push(all[i]);
      }
    }
    if (!links.length) {
      toast("这里没有链接，把光标点到链接文字上再试", "error");
      return;
    }
    for (var j = 0; j < links.length; j++) {
      var link = links[j], parent = link.parentNode;
      if (!parent) continue;
      while (link.firstChild) parent.insertBefore(link.firstChild, link);
      parent.removeChild(link);
    }
    touched.add(info.el);
    var dirty = blockText(info.el) !== original.get(info.el);
    info.el.classList.toggle("rwr-edit-dirty", dirty);
    info.el.classList.remove("rwr-edit-error");
    updateBar();
    toast("已去掉 " + links.length + " 处链接，文字保留（点保存后生效）", "ok");
  }

  function openLinkPanel() {
    var info = selectionInfo() || toolSel;
    if (!info || isCode(info.el) || info.node.closest(INLINE_UI_SEL)) {
      toast("该处不可用，请点进可编辑的正文", "error");
      return;
    }
    // 面板抢焦点会清掉正文选区，这里存一份快照，插入时再放回
    linkSel = { el: info.el, range: info.range.cloneRange(), node: info.node };
    var cur = info.node.nodeType === 3 ? info.node.parentNode : info.node;
    var existing = info.range.collapsed && cur.closest ? cur.closest("a[href]") : null;
    linkEditA = (existing && info.el.contains(existing)) ? existing : null;
    linkPanel.querySelector(".rwr-edit-adm__title").textContent = linkEditA ? "修改链接" : "插入链接";
    linkPanel.querySelector(".rwr-edit-link__insert").textContent = linkEditA ? "应用" : "插入链接";
    linkPanel.querySelector('[name="href"]').value = linkEditA ? (linkEditA.getAttribute("href") || "") : "";
    linkPanel.hidden = false;
    linkPageInit = false;
    switchLinkTab("site");
    var href = linkPanel.querySelector('[name="href"]').value.trim();
    if (/^https?:\/\//i.test(href)) switchLinkTab("url");

    loadLinkTargets().then(function () {
      if (!linkPanel.hidden) renderLinkPages();
    });
  }

  function submitLink() {
    var href = linkPanel.querySelector('[name="href"]').value.trim();
    if (!href) {
      toast("请先选一个站内位置，或填写链接地址", "error");
      return;
    }
    if (linkTab === "url" && !/^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/|#|\.{1,2}\/)/.test(href)) {
      href = "https://" + href;
    }
    var sel = window.getSelection();
    if (linkSel && linkSel.range) {
      sel.removeAllRanges();
      sel.addRange(linkSel.range);
    }
    if (linkEditA) {
      linkEditA.setAttribute("href", href);
      onInput({ currentTarget: linkSel.el });
      closeLinkPanel();
      updateTools();
      toast("已预存链接改动，点「保存」后写入（页面不刷新）", "ok");
      return;
    }
    closeLinkPanel();
    applyFormat("link", href);
  }

  function setupParaPanel() {
    paraPanel.querySelector(".rwr-edit-para__title").textContent = "插入正文段落";
    paraPanel.querySelector('[name="body"]').placeholder = "在这里写正文。";
    paraPanel.querySelector(".rwr-edit-para__style").hidden = false;
    paraPanel.querySelector('[name="style"]').value = "p";
  }

  function openParaPanel() {
    var info = selectionInfo();
    if (!info || isCode(info.el) || !ADM_BLOCK_TAG.test(info.el.tagName)
        || info.node.closest(INLINE_UI_SEL)) {
      toast("该处不可用：请点进正文段落再插入正文", "error");
      return;
    }
    paraAnchorEl = info.el;
    setupParaPanel();
    paraPanel.querySelector('[name="body"]').value = "";
    paraPanel.querySelector('[name="placement"]').value = "after";
    if (admPanel) admPanel.hidden = true;
    paraPanel.hidden = false;
    paraPanel.querySelector('[name="body"]').focus();
  }

  function openParagraph() { openParaPanel(); }

  var COPYBOX_PLACEHOLDER = "在这里输入需要一键复制的文字";

  // 把选区（含 <br> 换行）摊成纯文本，作为复制框里要被一键复制的内容
  function copyBoxBody(range) {
    function plain(node) {
      if (node.nodeType === 3) return node.nodeValue.replace(/\u200B/g, "");
      if (node.nodeType !== 1 && node.nodeType !== 11) return "";
      if (node.tagName === "BR") return "\n";
      var out = "";
      for (var i = 0; i < node.childNodes.length; i++) out += plain(node.childNodes[i]);
      return out;
    }
    return plain(range.cloneContents()).replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  }

  // 与 </> / ⌨ 一样的直接操作：扩选文字 → 就地变成行内一键复制小块；
  // 光标未扩选 → 就地插入带占位文字的行内复制小块，选中占位文字可立即改写。
  // 两者都不拆段、不插入块级围栏，前后文字留在同一行，不产生强制换行。
  function applyCopyBox() {
    var info = selectionInfo() || toolSel;
    if (!info || isCode(info.el) || info.node.closest(INLINE_UI_SEL)
        || !ADM_BLOCK_TAG.test(info.el.tagName)) {
      toast("该处不可用：请点进可编辑的正文段落", "error");
      return;
    }
    // 已是复制框的块别再套一层：否则源文里会叠出 `` ``TEXT`{: .ts-copybox-inline }`{: ... } ``
    var nodeEl = info.node.nodeType === 1 ? info.node : info.node.parentElement;
    if (nodeEl && nodeEl.closest("code.ts-copybox-inline")) {
      toast("这一块已经是复制框，直接改字即可", "info");
      return;
    }
    var block = info.el;
    // 这一段若还有未保存的打字/换行等改动，applyCopyBox 会把「原文快照」更新为
    // 当前 DOM（1565 行），把尚未写盘的 <br>/空格 一起写进基线；之后的差分全都
    // 拿这份脏基线去源文件里找，必然「找不到这段文字」。先要求保存再转换。
    if (touched.has(block)) {
      toast("这一段还有未保存的改动，请先按 Ctrl+S 保存后再转换成复制框", "error");
      return;
    }
    // 正文段落可能在顶层，也可能在列表项、提示框/折叠块里（源文件里带缩进），
    // 都要支持；只排除表格单元格、图注与新建未保存的块。
    if (block.hasAttribute("data-rwr-new") || block.hasAttribute("data-rwr-synth")
        || !block.parentElement || block.closest("figure, td, th")) {
      toast("请在正文段落里扩选文字；表格、图注或新建未保存的块暂不支持直接转换", "error");
      return;
    }
    var range = info.range;
    var hadSel = !range.collapsed;
    var body = hadSel ? copyBoxBody(range) : COPYBOX_PLACEHOLDER;
    if (!body.trim()) {
      toast("选中的是空白内容，无法转换成复制框", "error");
      return;
    }
    if (body.indexOf("\n") >= 0) {
      toast("行内复制框只支持单行文字，请重新选中", "error");
      return;
    }
    var orig = sourceTextOf(block);
    var a = anchorsFor(block);
    var htmlBefore = originalHTML.has(block) ? originalHTML.get(block) : block.innerHTML;
    if (hadSel) range.deleteContents();
    var code = document.createElement("code");
    code.className = "ts-copybox-inline ts-copybox-edit";
    code.textContent = body;
    range.insertNode(code);
    // 清掉选区抽空后留下的空行内标签（如 <strong></strong>），别碰刚插入的复制框
    var empties = block.querySelectorAll("strong,b,em,i,del,s,code,kbd,a");
    for (var ei = 0; ei < empties.length; ei++) {
      if (empties[ei] !== code && !empties[ei].textContent
          && !empties[ei].querySelector("img")) empties[ei].remove();
    }
    var now = blockText(block);
    var d = diff(orig, now);
    if (!d.new.trim()) {
      block.innerHTML = htmlBefore;
      toast("这段选区无法转换，请重新选中文字", "error");
      return;
    }
    pending.push({
      edit: {
        kind: "selection-copybox",
        before: d.before, old: d.old, after: d.after, context: d.context,
        body: body,
        anchor: orig, order: a.order, dupIndex: a.dupIndex,
        prev: a.prev, next: a.next
      },
      // 不套 .rwr-edit-pending 外壳：行内小块嵌在原段里，外壳会破坏行内布局；
      // Ctrl+Z /「取消编辑」走 discardPending 还原整段原 HTML。
      nodes: [code], bodyEl: code, style: "copybox-inline",
      sourceBlock: block, sourceOriginal: orig, sourceHTML: htmlBefore
    });
    // 把当前 DOM 的序列化文本同步为原文快照，免得 save() 再为它生成
    // 一条与 selection-copybox 冲突的文本差分；同段连续转换也能正确衔接。
    original.set(block, now);
    touched.delete(block);
    block.classList.remove("rwr-edit-dirty", "rwr-edit-error");
    var r = document.createRange();
    r.selectNodeContents(code);
    if (hadSel) r.collapse(false);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    updateBar();
    updateTools();
    toast(hadSel
      ? "已把选中文字变成行内复制框，点「保存」后写入（不换行）"
      : "已插入行内复制框占位，直接改字即可；点「保存」后写入", "ok");
  }

  function setEditableText(el, text) {
    el.innerHTML = "";
    var s = String(text || "");
    if (!s) return; // 留真正的空元素，CSS :empty::before 才能显示占位提示
    var lines = s.split("\n");
    for (var i = 0; i < lines.length; i++) {
      if (i) el.appendChild(document.createElement("br"));
      el.appendChild(document.createTextNode(lines[i]));
    }
  }

  function paraMarkdown(body, style) {
    var lines = String(body || "").replace(/\r\n?/g, "\n").split("\n");
    if (style === "copybox") return "```copybox\n" + lines.join("\n") + "\n```";
    if (style === "quote") return lines.map(function (l) { return "> " + l; }).join("\n");
    if (style === "h2") return "## " + lines.join(" ");
    if (style === "h3") return "### " + lines.join(" ");
    if (style === "hr") return "---";
    return lines.join("\n");
  }

  function queueParagraph(anchor, placement, body, style, editAnchorEl, editPlacement) {
    style = style || "p";
    var md = paraMarkdown(body, style);
    // 双击空白时，DOM 插入点可能落在空的图下小字上，而源文件锚点要用最近的有文字正文块
    var locEl = editAnchorEl || anchor;
    var a = anchorsFor(locEl);
    var edit = {
      kind: "insert",
      anchor: sourceTextOf(locEl),
      placement: editPlacement || placement,
      body: md,
      prev: a.prev, next: a.next, dupIndex: a.dupIndex
    };
    var el, editEl = null;
    if (style === "copybox") {
      // 编辑态里就是一个可直接改字的代码块（isCode 判定），保存重建后
      // 由 copy-box.js 渲染成只读文本框 + 一键复制按钮
      el = document.createElement("pre");
      el.className = "language-copybox ts-copybox-edit";
      var code = document.createElement("code");
      code.textContent = body; // <pre> 保留真实换行，和构建后的代码块 DOM 一致
      el.appendChild(code);
      editEl = code;
      bindBlock(code, true);
    } else {
      el = document.createElement(style === "quote" ? "blockquote" : (style === "h2" ? "h2" : (style === "h3" ? "h3" : "p")));
      if (style === "hr") {
        el = document.createElement("hr");
      } else {
        setEditableText(el, body);
        bindBlock(el, true);
        editEl = el;
      }
    }
    placeNode(anchor, placement, el);
    var holder = markPending(el);
    pending.push({
      edit: edit, nodes: [holder], bodyEl: editEl,
      bodyPrefix: "", style: style
    });
    updateBar();
    updateTools();
    toast("已预存新内容，点「保存」后写入（页面不刷新）", "ok");
    return el;
  }

  function insertParagraph() {
    if (!paraAnchorEl) return;
    var body = paraPanel.querySelector('[name="body"]').value.trim();
    var style = paraPanel.querySelector('[name="style"]').value;
    if (style === "copybox" && !body) {
      toast("请先输入要被一键复制的文字", "error");
      return;
    }
    queueParagraph(paraAnchorEl, paraPanel.querySelector('[name="placement"]').value, body, style);
    paraPanel.hidden = true;
    setupParaPanel();
    paraAnchorEl = null;
  }

  // 复用 save() 里的文档结构定位，给列表第一项钉住坐标
  function anchorsFor(el) {
    var ordered = candidates().filter(function (e) { return !e.hasAttribute("data-rwr-new"); });
    var pos = ordered.indexOf(el);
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

  // 顺延上面的序号：优先同列表前一项，否则往前找最近的有序列表末项 +1
  function suggestLineNumber(el) {
    var li = el.closest ? el.closest("li") : null;
    var list = li && li.parentElement;
    if (list && list.tagName === "OL") {
      var idx = Array.prototype.indexOf.call(list.children, li);
      var start = parseInt(list.getAttribute("start"), 10) || 1;
      if (idx > 0) return start + idx;
    }
    var all = Array.prototype.slice.call(article.querySelectorAll("ol"));
    var prev = null;
    for (var i = 0; i < all.length; i++) {
      if (all[i].contains(el)) continue;
      if (el.compareDocumentPosition(all[i]) & Node.DOCUMENT_POSITION_PRECEDING) prev = all[i];
    }
    if (prev) {
      var s = parseInt(prev.getAttribute("start"), 10) || 1;
      return s + prev.querySelectorAll(":scope > li").length;
    }
    return 1;
  }

  function openListPanel() {
    var info = selectionInfo();
    if (!info || isCode(info.el) || info.node.closest(INLINE_UI_SEL)
        || (!listInfo() && !ADM_BLOCK_TAG.test(info.el.tagName))) {
      toast("该处不可用：请点进正文段落或列表项", "error");
      return;
    }
    var inList = listInfo();
    listAnchorEl = inList ? inList.li : info.el;
    var cont = suggestLineNumber(listAnchorEl);
    listPanel.querySelector('[name="lineMode"]').value = "continue";
    listPanel.querySelector('[name="lineNumber"]').value = String(cont);
    listPanel.querySelector('[name="lineNumber"]').dataset.continue = String(cont);
    listPanel.querySelector(".rwr-edit-list__num").hidden = true;
    listPanel.querySelector(".rwr-edit-list__meta").textContent =
      "顺延上面的序号 → " + cont + "（只改这一行）";
    if (paraPanel) paraPanel.hidden = true;
    if (admPanel) admPanel.hidden = true;
    listPanel.hidden = false;
    listPanel.querySelector('[name="lineMode"]').focus();
  }

  function restoreListLineSnapshot(snap) {
    var created = snap.created || [];
    for (var i = 0; i < created.length; i++) {
      if (created[i].parentNode) created[i].remove();
    }
    snap.created = [];
  }

  // 从快照 HTML 重建出来的 <ol> 是全新 DOM 节点，要重新纳入编辑态（original /
  // 事件监听），否则撤回后工具条会全部变灰、脚下也没法继续编辑
  function rebindList(root) {
    var els = [root].concat(Array.prototype.slice.call(root.querySelectorAll("*")));
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.hasAttribute && el.hasAttribute("data-rwr-new")) continue;
      if (el.hasAttribute && el.hasAttribute("contenteditable")) {
        if (!original.has(el)) {
          original.set(el, blockText(el));
          originalHTML.set(el, el.innerHTML);
          originalStyle.set(el, el.getAttribute("style"));
          el.addEventListener("input", onInput);
          el.addEventListener("keydown", onKey);
          el.addEventListener("beforeinput", onBeforeInput);
          el.addEventListener("paste", onPaste);
        }
        touched.delete(el);
        el.classList.remove("rwr-edit-dirty", "rwr-edit-error");
      }
    }
  }

  function rebuildFromListLineSnapshot(snap) {
    restoreListLineSnapshot(snap);
    var tmp = document.createElement("div");
    tmp.innerHTML = snap.outer;
    var orig = tmp.firstElementChild;
    if (snap.parent && orig) {
      snap.parent.insertBefore(orig, snap.ref);
      if (snap.kind === "list-line-para") {
        // 还原的是普通段落，不是 <ol>；同样要重新纳入编辑态
        var all = [orig].concat(Array.prototype.slice.call(orig.querySelectorAll("*")));
        for (var ri = 0; ri < all.length; ri++) {
          var re = all[ri];
          if (re.hasAttribute && re.hasAttribute("contenteditable") && !original.has(re)) {
            original.set(re, blockText(re));
            originalHTML.set(re, re.innerHTML);
            originalStyle.set(re, re.getAttribute("style"));
            re.addEventListener("input", onInput);
            re.addEventListener("keydown", onKey);
            re.addEventListener("beforeinput", onBeforeInput);
            re.addEventListener("paste", onPaste);
          }
          touched.delete(re);
          re.classList.remove("rwr-edit-dirty", "rwr-edit-error");
        }
      } else {
        rebindList(orig);
      }
    }
  }

  // 只改当前这一行的序号：顺延上面 / 新建从 1 开始 / 单独指定；
  // 就地拆出独立 <ol start="N"> 预览，取消编辑或 Ctrl+Z 均可完整还原
  function applyListLine() {
    var block = listAnchorEl && article.contains(listAnchorEl) ? listAnchorEl : null;
    var li = block && block.closest ? block.closest("li") : null;
    var list = li ? li.parentElement : null;
    if (list && !/^(OL|UL)$/.test(list.tagName)) list = null;
    if (!li && (!block || !ADM_BLOCK_TAG.test(block.tagName) || isCode(block))) {
      toast("该处不可用：请点进正文段落或列表项再设置序号", "error");
      return;
    }
    var mode = listPanel.querySelector('[name="lineMode"]').value;
    var cont = parseInt(listPanel.querySelector('[name="lineNumber"]').dataset.continue, 10) || 1;
    var custom = parseInt(listPanel.querySelector('[name="lineNumber"]').value, 10);
    var number = mode === "continue" ? cont : (mode === "new" ? 1 : custom);
    if (!number || number < 1 || number > 9999) {
      toast("序号需在 1–9999 之间", "error");
      return;
    }
    // 普通正文行（含刚新建的段落）：直接包成一个 <ol start="N"> 就地预览序号
    if (!li) {
      var txt0 = sourceTextOf(block).replace(/\r\n?/g, "\n").split("\n")[0];
      if (!txt0.trim()) { toast("这一行是空的，先写正文再设置序号", "error"); return; }
      var a0 = anchorsFor(block);
      var edit0 = {
        kind: "list-line", mode: mode, number: number,
        anchor: txt0, context: txt0.slice(0, 200),
        prev: a0.prev, next: a0.next, dupIndex: a0.dupIndex, order: a0.order
      };
      var snap0 = {
        kind: "list-line-para", outer: block.outerHTML,
        parent: block.parentNode, ref: block.nextSibling, created: []
      };
      var ol0 = document.createElement("ol");
      if (number > 1) ol0.setAttribute("start", String(number));
      var li0 = document.createElement("li");
      li0.appendChild(block.cloneNode(true));
      ol0.appendChild(li0);
      block.parentNode.insertBefore(ol0, block);
      block.remove();
      rebindList(ol0);
      snap0.created.push(ol0);
      pendingList.push({ edit: edit0, list: ol0, snapshot: snap0 });
      listPanel.hidden = true;
      listAnchorEl = null;
      updateBar();
      updateTools();
      toast("已预存序号改动，点「保存」后写入（可按 Ctrl+Z 撤回）", "ok");
      return;
    }
    var idx = Array.prototype.indexOf.call(list.children, li);
    var body = li.querySelector("[contenteditable]") || li;
    var txt = sourceTextOf(body).replace(/\r\n?/g, "\n").split("\n")[0];
    var a = anchorsFor(body);
    var edit = {
      kind: "list-line", mode: mode, number: number,
      anchor: txt, context: txt.slice(0, 200),
      prev: a.prev, next: a.next, dupIndex: a.dupIndex, order: a.order
    };
    var snap = {
      kind: "list-line", outer: list.outerHTML,
      parent: list.parentNode, ref: list.nextSibling, created: []
    };
    var existing = null;
    for (var i = 0; i < pendingList.length; i++) {
      var pl = pendingList[i];
      if (pl.snapshot && pl.snapshot.kind === "list-line"
          && pl.snapshot.parent === snap.parent && pl.snapshot.ref === snap.ref) {
        existing = pl;
        snap = pl.snapshot;
        break;
      }
    }
    // 连续设置同一行时先清掉上一次拆出来的 <ol>，再按最初快照重建；
    // 首次设置时原列表还在 DOM 里，不能重复插一份快照
    if (existing) rebuildFromListLineSnapshot(snap);
    else if (list.parentNode) list.remove();
    var tmp = document.createElement("div");
    tmp.innerHTML = snap.outer;
    var origList = tmp.firstElementChild;
    var origLis = Array.prototype.slice.call(origList.children).filter(function (c) { return c.tagName === "LI"; });
    var origStart = parseInt(origList.getAttribute("start"), 10) || 1;
    var created = [];
    function makeList(start, items) {
      if (!items.length) return null;
      var ol = document.createElement("ol");
      if (start > 1) ol.setAttribute("start", String(start));
      for (var k = 0; k < items.length; k++) ol.appendChild(items[k]);
      return ol;
    }
    var targetList;
    if (origLis.length === 1) {
      targetList = origList;
      if (number > 1) targetList.setAttribute("start", String(number));
      else targetList.removeAttribute("start");
      snap.parent.insertBefore(targetList, snap.ref);
      created.push(targetList);
    } else {
      var beforeList = makeList(origStart, origLis.slice(0, idx));
      targetList = makeList(number, [origLis[idx]]);
      var afterList = makeList(origStart + idx + 1, origLis.slice(idx + 1));
      var parts = [beforeList, targetList, afterList];
      for (var ci = 0; ci < parts.length; ci++) {
        if (parts[ci]) { snap.parent.insertBefore(parts[ci], snap.ref); created.push(parts[ci]); }
      }
    }
    snap.created = created;
    if (existing) {
      existing.edit = edit;
      existing.list = targetList;
    } else pendingList.push({ edit: edit, list: targetList, snapshot: snap });
    listPanel.hidden = true;
    listAnchorEl = null;
    updateBar();
    updateTools();
    toast("已预存序号改动，点「保存」后写入（可按 Ctrl+Z 撤回）", "ok");
  }

  function restoreAdmDel(snap) {
    if (!snap || !snap.adm) return;
    if (snap.style === null) snap.adm.removeAttribute("style");
    else snap.adm.setAttribute("style", snap.style);
  }

  function undoLastListEdit() {
    var last = pendingList[pendingList.length - 1];
    if (!last || !last.snapshot) return false;
    if (last.snapshot.kind === "adm-del") {
      pendingList.pop();
      restoreAdmDel(last.snapshot);
      updateBar();
      updateTools();
      toast("已撤回删除提示框");
      return true;
    }
    if (last.snapshot.kind === "empty-p-del") {
      pendingList.pop();
      restoreEmptyPDel(last.snapshot);
      updateBar();
      updateTools();
      toast("已撤回删除空行");
      return true;
    }
    if (last.snapshot.kind !== "list-line" && last.snapshot.kind !== "list-line-para") return false;
    pendingList.pop();
    rebuildFromListLineSnapshot(last.snapshot);
    updateBar();
    updateTools();
    toast("已撤回上一步列表设置");
    return true;
  }

  // 取消编辑时把 DOM 列表/对齐还原到进入编辑态时的状态
  function restorePendingLists() {
    for (var i = 0; i < pendingList.length; i++) {
      var entry = pendingList[i], snap = entry.snapshot;
      if (!snap) continue;
      if (snap.kind === "list-line" || snap.kind === "list-line-para") {
        rebuildFromListLineSnapshot(snap);
        continue;
      }
      if (snap.kind === "adm-del") {
        restoreAdmDel(snap);
        continue;
      }
      if (snap.kind === "empty-p-del") {
        restoreEmptyPDel(snap);
        continue;
      }
      if (snap.alignBlocks) {
        for (var ab = 0; ab < snap.alignBlocks.length; ab++) {
          var b = snap.alignBlocks[ab];
          if (b.style === null) b.el.removeAttribute("style");
          else b.el.setAttribute("style", b.style);
        }
        continue;
      }
      if (snap.kind === "convert") {
        var cur = entry.list;
        var lis = cur ? Array.prototype.slice.call(cur.querySelectorAll("li")) : [];
        for (var cl = 0; cl < lis.length; cl++) {
          original.delete(lis[cl]); originalHTML.delete(lis[cl]); touched.delete(lis[cl]);
        }
        if (cur && cur.parentNode) cur.remove();
        if (snap.parent) snap.parent.insertBefore(snap.oldBlock, snap.ref);
        if (snap.oldText !== undefined) original.set(snap.oldBlock, snap.oldText);
        if (snap.oldHTML !== null) originalHTML.set(snap.oldBlock, snap.oldHTML);
        if (snap.oldTouched) touched.add(snap.oldBlock);
        continue;
      }
      if (!snap.oldList) continue;
      var oldList = snap.oldList, cur2 = entry.list;
      if (cur2 && cur2 !== oldList && cur2.parentNode) {
        while (cur2.firstChild) oldList.appendChild(cur2.firstChild);
        cur2.remove();
      }
      if (snap.parent && oldList.parentNode !== snap.parent) {
        snap.parent.insertBefore(oldList, snap.ref);
      }
      oldList.removeAttribute("data-rwr-list-style");
      oldList.removeAttribute("start");
    }
    pendingList = [];
  }

  // 「把段落转成列表」保存成功后，DOM 里的新条目也要正式纳入编辑态
  function settleConvertList(entry) {
    if (!entry || !entry.list || !entry.list.parentNode) return;
    var lis = Array.prototype.slice.call(entry.list.querySelectorAll("li"));
    for (var i = 0; i < lis.length; i++) {
      bindBlock(lis[i], false);
      lis[i].classList.remove("rwr-edit-dirty", "rwr-edit-error");
    }
    if (entry.snapshot) {
      original.delete(entry.snapshot.oldBlock);
      originalHTML.delete(entry.snapshot.oldBlock);
      touched.delete(entry.snapshot.oldBlock);
    }
  }

  // 「去掉序号」保存成功后，DOM 也要从 <ol>/<li> 变成普通 <p>，与源文件一致
  function settlePlainList(list) {
    if (!list || !list.parentNode) return;
    var parent = list.parentNode, ref = list.nextSibling;
    var lis = Array.prototype.slice.call(list.children).filter(function (c) { return c.tagName === "LI"; });
    var ps = [];
    for (var i = 0; i < lis.length; i++) {
      var p = document.createElement("p");
      var old = original.get(lis[i]);
      while (lis[i].firstChild) p.appendChild(lis[i].firstChild);
      original.delete(lis[i]);
      originalHTML.delete(lis[i]);
      touched.delete(lis[i]);
      bindBlock(p, false);
      if (old !== undefined) original.set(p, old);
      p.classList.remove("rwr-edit-dirty", "rwr-edit-error");
      parent.insertBefore(p, ref);
      ps.push(p);
    }
    list.remove();
    return ps;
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
    // 光标已经在某个提示框里：默认编辑它本身，而不是再插入一个新的
    var meta = admMeta(info.el);
    if (meta) { openAdmonitionEdit(meta); return; }
    admMode = "insert";
    admAnchorEl = info.el;
    admEditMeta = null;
    admPanel.querySelector(".rwr-edit-adm__title").textContent = "插入提示框";
    admPanel.querySelector(".rwr-edit-adm__del").hidden = true;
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
    admAnchorEl = meta.adm;
    admEditMeta = meta;
    admPanel.querySelector(".rwr-edit-adm__place").hidden = false;
    admPanel.querySelector('[name="placement"]').value = "edit";
    admPanel.querySelector(".rwr-edit-adm__title").textContent = "编辑提示框";
    admPanel.querySelector(".rwr-edit-adm__del").hidden = false;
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
      // 刚新建、尚未写盘的提示框：直接改对应的预保存差分，不生成后端找不到的 update
      if (adm.hasAttribute("data-rwr-new")) {
        var holder = adm.closest(".rwr-edit-pending");
        for (var pi = 0; pi < pending.length; pi++) {
          if (holder && pending[pi].nodes.indexOf(holder) >= 0) {
            pending[pi].edit.marker = v.marker;
            pending[pi].edit.type = v.type;
            pending[pi].edit.title = v.title;
            break;
          }
        }
      }
      // 同一提示框连续改多次时，合并到同一条 pending，old* 仍指向源文件里的原值
      var prevPending = null;
      for (var i = 0; i < pending.length; i++) {
        if (pending[i].edit.kind === "admonition-update" && pending[i].adm === adm) {
          prevPending = pending[i];
          break;
        }
      }
      if (!prevPending && !adm.hasAttribute("data-rwr-new")) {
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
      // 锚点是整个提示框时，用它的标题行定位源文件（!!! 头行在 plain_view 里只显示标题）
      var anchorText = sourceTextOf(admAnchorEl);
      if (admAnchorEl.matches && admAnchorEl.matches(".admonition, details")) {
        var am = admMeta(admAnchorEl);
        if (am && am.title) anchorText = am.title;
      }
      var edit = {
        kind: "admonition",
        anchor: anchorText,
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

  // 删除提示框：预保存一条 admonition-delete，DOM 里先隐藏；
  // 取消编辑或 Ctrl+Z 都能原位还原，点「保存」才真正从源文件删掉
  function deleteAdmonition() {
    var meta = admEditMeta || (admAnchorEl ? admMeta(admAnchorEl) : null);
    if (!meta || !meta.adm) {
      toast("请先点进要删除的提示框", "error");
      return;
    }
    var adm = meta.adm;
    if (adm.hasAttribute("data-rwr-new") || adm.closest("[data-rwr-new]")) {
      var holder = adm.closest(".rwr-edit-pending");
      for (var pi = 0; pi < pending.length; pi++) {
        if (holder && pending[pi].nodes.indexOf(holder) >= 0) {
          discardPending(pending[pi]);
          break;
        }
      }
      admEditMeta = null;
      admAnchorEl = null;
      admPanel.hidden = true;
      updateBar();
      updateTools();
      toast("已撤销这个未保存的提示框");
      return;
    }
    // 同一提示框之前改过类型/标题，删掉它时那一条 update 一起撤掉
    for (var ui = pending.length - 1; ui >= 0; ui--) {
      if (pending[ui].edit.kind === "admonition-update" && pending[ui].adm === adm) {
        pending.splice(ui, 1);
      }
    }
    var edit = {
      kind: "admonition-delete",
      oldMarker: meta.marker, oldType: meta.type,
      oldTitle: meta.title, bodyAnchor: meta.bodyAnchor
    };
    var snap = { kind: "adm-del", adm: adm, style: adm.getAttribute("style") };
    adm.style.display = "none";
    pendingList.push({ edit: edit, adm: adm, snapshot: snap });
    admEditMeta = null;
    admAnchorEl = null;
    admPanel.hidden = true;
    updateBar();
    updateTools();
    toast("已预存删除提示框，点「保存」后写入（可按 Ctrl+Z 撤回）", "ok");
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
        btn.addEventListener("click", function () {
          var cap = imgPanel.querySelector('[name="imgCaption"]').value;
          insertImage(it.name, "/assets/img/" + it.name, cap);
        });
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

  function insertImage(name, url, caption) {
    var anchor = imgAnchorEl;
    if (!anchor) return;
    var cap = (caption || "").trim();
    // 图下小字走站点既有的 /// caption 块语法，渲染成 <figure><figcaption>
    var md = "![](../assets/img/" + name + ")" + (cap ? "\n\n/// caption\n" + cap + "\n///" : "");
    var info = selectionInfo();
    // 空的新建段落（「在这里写正文…」占位框）：直接变成图片段落，
    // 不必先随便打几个字才能插图；syncPending 会把 img 重新序列化回 markdown
    if (!cap && anchor.hasAttribute && anchor.hasAttribute("data-rwr-new") && !blockText(anchor)) {
      for (var pi = 0; pi < pending.length; pi++) {
        if (pending[pi].bodyEl !== anchor) continue;
        var im0 = document.createElement("img");
        im0.src = url;
        im0.setAttribute("alt", "");
        anchor.innerHTML = "";
        anchor.appendChild(im0);
        wrapSingleImage(im0);
        pending[pi].edit.body = md;
        pending[pi].imgName = name;
        imgPanel.hidden = true;
        imgAnchorEl = null;
        updateBar();
        updateTools();
        toast("已插入 " + name + "，点「保存」后写入（页面不刷新）", "ok");
        return;
      }
    }
    // 不带小字、光标正落在某个非空可编辑块里：就地插一个 <img>（随正文一起保存，不刷新）
    if (!cap && info && !isCode(info.el) && info.el === anchor && blockText(anchor)) {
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
    // 空段落、空图下小字、没有光标、或带图下小字：就地插一个独立图片块，预存待保存
    var anchorText = sourceTextOf(anchor);
    var placement = "after";
    if (!anchorText) {
      // 先找同一父级里的非空兄弟，找不到再按文档顺序找全页最近的有文字正文块
      var prev = anchor.previousElementSibling;
      while (prev && !sourceTextOf(prev)) prev = prev.previousElementSibling;
      var next = anchor.nextElementSibling;
      while (next && !sourceTextOf(next)) next = next.nextElementSibling;
      if (prev && sourceTextOf(prev)) anchor = prev;
      else if (next && sourceTextOf(next)) { anchor = next; placement = "before"; }
      else {
        var all = candidates().filter(function (e) { return !e.hasAttribute("data-rwr-new"); });
        var before = null, after = null;
        for (var ci = 0; ci < all.length; ci++) {
          if (!sourceTextOf(all[ci])) continue;
          var rel = anchor.compareDocumentPosition(all[ci]);
          if (rel & Node.DOCUMENT_POSITION_FOLLOWING) { if (!after) after = all[ci]; }
          else if (rel & Node.DOCUMENT_POSITION_PRECEDING) { before = all[ci]; }
        }
        if (before) anchor = before;
        else if (after) { anchor = after; placement = "before"; }
      }
    }
    anchorText = sourceTextOf(anchor);
    if (!anchorText) { toast("没有可插入图片的位置，请先写一段正文", "error"); return; }
    var block = document.createElement(cap ? "figure" : "p");
    var im2 = document.createElement("img");
    im2.src = url;
    im2.setAttribute("alt", "");
    var fc = null;
    if (cap) {
      var ip = document.createElement("p");
      ip.appendChild(im2);
      wrapSingleImage(im2); // wrapSingleImage 需要 img 已经有父节点
      block.appendChild(ip);
      fc = document.createElement("figcaption");
      setEditableText(fc, cap);
      block.appendChild(fc);
      bindBlock(fc, true);
    } else {
      block.appendChild(im2);
      wrapSingleImage(im2);
      bindBlock(block, true);
    }
    placeNode(anchor, placement, block);
    var holder = markPending(block);
    pending.push({
      edit: { kind: "insert", anchor: anchorText, placement: placement, body: md },
      nodes: [holder], bodyEl: null, bodyPrefix: "",
      captionEl: fc, imgName: name
    });
    imgPanel.hidden = true;
    imgAnchorEl = null;
    updateBar();
    updateTools();
    toast("已预存 " + name + "，点「保存」后写入（页面不刷新）", "ok");
  }

  function mimeExt(mime) {
    var m = (mime || "").toLowerCase();
    if (m === "image/jpeg" || m === "image/jpg") return ".jpg";
    if (m === "image/gif") return ".gif";
    if (m === "image/webp") return ".webp";
    return ".png";
  }

  function nextImgName(ext) {
    var base = (imgNext || "581.png").replace(/\.[A-Za-z0-9]+$/, "");
    return base + (ext || ".png");
  }

  function stageImage(file, name) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      stagedFile = file;
      var box = imgConfirm.querySelector(".rwr-edit-img__preview");
      box.innerHTML = "";
      var im = document.createElement("img");
      im.src = String(reader.result || "");
      im.alt = "待导入图片预览";
      box.appendChild(im);
      imgConfirm.querySelector('[name="confirmName"]').value = name || nextImgName(mimeExt(file.type));
      imgConfirm.querySelector('[name="confirmCaption"]').value =
        (imgPanel && imgPanel.querySelector('[name="imgCaption"]').value) || "";
      imgConfirm.hidden = false;
    };
    reader.readAsDataURL(file);
  }

  function cancelImage() {
    stagedFile = null;
    imgConfirm.hidden = true;
    toast("已取消导入，图片未写入");
  }

  function commitImage() {
    var file = stagedFile;
    if (!file) return;
    var name = imgConfirm.querySelector('[name="confirmName"]').value.trim();
    var caption = imgConfirm.querySelector('[name="confirmCaption"]').value.trim();
    if (!name) { toast("请填写保存名称", "error"); return; }
    stagedFile = null;
    imgConfirm.hidden = true;
    if (imgPanel) imgPanel.querySelector('[name="imgCaption"]').value = caption;
    uploadBlob(file, name, caption);
  }

  function uploadBlob(file, name, caption) {
    var reader = new FileReader();
    reader.onload = function () {
      var data = String(reader.result || "").split(",")[1] || "";
      fetch("/__edit/images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name, data: data })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (!res || !res.ok) { toast("上传失败：" + (res && res.error ? res.error : "服务异常"), "error"); return; }
        // 先把本地顺延编号往前推，免得连续导入撞同一个名字
        var m = String(res.name).match(/^(\d+)\./);
        if (m) {
          var w = m[1].length;
          var n = String(parseInt(m[1], 10) + 1);
          while (n.length < w) n = "0" + n;
          imgNext = n + ".png";
        }
        if (imgPanel) {
          imgPanel.querySelector('[name="imgFile"]').value = "";
          imgPanel.querySelector('[name="imgName"]').value = imgNext;
        }
        return loadImages().then(function () { insertImage(res.name, res.url, caption); });
      }).catch(function (err) { toast("上传失败：" + err, "error"); });
    };
    reader.readAsDataURL(file);
  }

  function uploadImage() {
    var fileInput = imgPanel.querySelector('[name="imgFile"]');
    var file = fileInput.files && fileInput.files[0];
    if (!file) { toast("请先选择本地图片文件，或直接按 Ctrl+V 粘贴", "error"); return; }
    var name = imgPanel.querySelector('[name="imgName"]').value.trim() || nextImgName(mimeExt(file.type));
    stageImage(file, name);
  }

  function clipboardImage(event) {
    var cd = event.clipboardData || window.clipboardData;
    if (!cd) return null;
    var items = cd.items || [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.kind === "file" && /^image\//i.test(it.type || "")) {
        var f = it.getAsFile && it.getAsFile();
        if (f) return f;
      }
    }
    var files = cd.files || [];
    for (var j = 0; j < files.length; j++) {
      if (/^image\//i.test(files[j].type || "")) return files[j];
    }
    return null;
  }

  function fallbackImgAnchor() {
    var info = selectionInfo();
    if (info && info.el && !isCode(info.el) && BLOCK_TAG.test(info.el.tagName)
        && !info.node.closest(INLINE_UI_SEL)) return info.el;
    var els = Array.from(original.keys());
    for (var i = els.length - 1; i >= 0; i--) {
      if (!BLOCK_TAG.test(els[i].tagName) || isCode(els[i])) continue;
      if (blockText(els[i])) return els[i];
    }
    return null;
  }

  // 给可编辑区里的每张库图片套一层带「✕」删除按钮的壳；退出编辑时 originalHTML 会还原
  // 给一张没有图下小字的图片就地插入一行可编辑小字，保存时写 `/// caption` 块。
  // 图片角标的「小字」按钮与工具栏的「+ 小字」都走这里。
  function insertCaptionLine(explicitImg) {
    if (!active) return;
    var info = selectionInfo() || toolSel;
    var im = explicitImg || activeImg;
    if (!im && info && info.el) {
      var inside = info.el.querySelector("img");
      if (inside) im = inside;
    }
    if (!im || !im.isConnected || !article.contains(im)) {
      toast("请先点一下图片，或把光标放在图片所在的段落，再按「+ 小字」", "error");
      return;
    }
    var name = imgNameOf(im.getAttribute("src"));
    if (!name) {
      toast("这张图不在统一图片库里，暂不支持插图下小字", "error");
      return;
    }
    var fig = im.closest("figure");
    var existing = fig && fig.querySelector("figcaption");
    if (existing) {
      existing.focus();
      toast("这张图已经有小字了，直接在这里改字即可", "info");
      return;
    }
    for (var pi = 0; pi < pending.length; pi++) {
      if (pending[pi].style === "caption" && pending[pi].edit.anchor === name) {
        pending[pi].bodyEl.focus();
        toast("小字行已经插好了，直接写小字即可", "info");
        return;
      }
    }
    var host = im.closest("p") || im.closest("li") || im.closest("figure") || im.parentNode;
    var capEl = document.createElement("p");
    capEl.className = "rwr-edit-caption";
    capEl.setAttribute("contenteditable", "true");
    capEl.setAttribute("data-rwr-new", "1");
    var align = (host.getAttribute("style") || "").match(/text-align\s*:\s*([^;]+)/i);
    if (align) capEl.style.textAlign = align[1].trim();
    if (host.tagName === "LI") host.appendChild(capEl);
    else placeNode(host, "after", capEl);
    bindBlock(capEl, true);
    pending.push({
      edit: { kind: "caption-add", anchor: name, body: "" },
      nodes: [capEl], bodyEl: capEl, style: "caption"
    });
    activeImg = null;
    capEl.focus();
    updateBar();
    toast("已在图片下方插入小字行，输入后按 Ctrl+S 保存", "ok");
  }

  function wrapSingleImage(im) {
    if (!im || im.closest(".rwr-edit-img-wrap")) return;
    var wrap = document.createElement("span");
    wrap.className = "rwr-edit-img-wrap";
    im.parentNode.insertBefore(wrap, im);
    wrap.appendChild(im);
    var capBtn = document.createElement("button");
    capBtn.type = "button";
    capBtn.className = "rwr-edit-img-cap";
    capBtn.title = "在这张图下方插入图下小字行";
    capBtn.textContent = "小字";
    wrap.appendChild(capBtn);
    capBtn.addEventListener("mousedown", function (e) {
      e.preventDefault();
      e.stopPropagation();
      activeImg = im;
    });
    capBtn.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      insertCaptionLine(im);
    });
    // 点图片本体也记住它，方便随后用工具栏的「+ 小字」
    wrap.addEventListener("mousedown", function (e) {
      if (e.target !== capBtn && !e.target.closest(".rwr-edit-img-del")) activeImg = im;
    }, true);
    var del = document.createElement("button");
    del.type = "button";
    del.className = "rwr-edit-img-del";
    del.title = "删除图片";
    del.textContent = "✕";
    wrap.appendChild(del);
    // 图片外层是 <a class="glightbox">，GLightbox 的 click 监听绑在那个 <a> 上；
    // 叉号在 <a> 里面，冒泡过去就会「点删除又打开大图」。在叉号本身截断冒泡。
    del.addEventListener("mousedown", function (e) { e.preventDefault(); e.stopPropagation(); });
    del.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      var im = wrap.querySelector("img");
      var name = im && imgNameOf(im.getAttribute("src"));
      if (name) deleteImageFromPage(name, wrap);
    });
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
      if (p.edit.kind === "selection-copybox") {
        // 行内复制框的 bodyEl 是 <code class="ts-copybox-inline">，直接取纯文字，
        // 别让 serializeNode 把它再包一层短码
        p.edit.body = p.style === "copybox-inline"
          ? (p.bodyEl.textContent || "").replace(/\r\n?/g, " ")
          : blockText(p.bodyEl).replace(/\r\n?/g, "\n");
        continue;
      }
      if (p.style === "caption") {
        p.edit.body = blockText(p.bodyEl).trim();
        continue;
      }
      if (p.captionEl) {
        // 带图下小字的新建图片块：小字可就地改，保存前重新拼 /// caption 块
        var cap = blockText(p.captionEl).trim();
        p.edit.body = "![](../assets/img/" + p.imgName + ")" +
          (cap ? "\n\n/// caption\n" + cap + "\n///" : "");
        continue;
      }
      if (p.listEl) {
        // 预保存新建列表：就地改过的每一项都要同步回 Markdown body
        var lis = Array.prototype.slice.call(p.listEl.children).filter(function (c) {
          return c.tagName === "LI";
        });
        var start = parseInt(p.listEl.getAttribute("start"), 10) || 1;
        var ordered = p.listEl.tagName === "OL";
        p.edit.body = lis.map(function (li, k) {
          var prefix = ordered ? (start + k) + ". " : "- ";
          return prefix + blockText(li).replace(/\r\n?/g, "\n");
        }).join("\n");
        continue;
      }
      if (!p.bodyEl || p.edit.kind === "admonition-update") continue;
      if (p.style && p.style !== "p") {
        p.edit.body = paraMarkdown(blockText(p.bodyEl).replace(/\r\n?/g, "\n"), p.style);
        continue;
      }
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
      originalStyle.set(el, el.getAttribute("style"));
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
      if ((pe.edit.kind === "insert" || pe.edit.kind === "caption-add")
          && !(pe.edit.body || "").trim()) {
        discardPending(pe);
        ignoredBlank++;
      } else {
        fixPendingAnchor(pe);
        if (pe.edit.kind === "insert" && !(pe.edit.anchor || "").trim()) {
          discardPending(pe);
          ignoredBlank++;
        }
      }
    }
    var edits = [], dirtyEls = [];
    var delAdms = [];
    for (var di = 0; di < pendingList.length; di++) {
      if (pendingList[di].edit.kind === "admonition-delete" && pendingList[di].adm) {
        delAdms.push(pendingList[di].adm);
      }
    }
    function inDeletedAdm(el) {
      for (var dj = 0; dj < delAdms.length; dj++) {
        if (el === delAdms[dj] || (el.closest && el.closest(".admonition, details") === delAdms[dj])) return true;
      }
      return false;
    }
    // 按 DOM 顺序给每条差分附上「位置锚点」：原文相同块里的第几个、前后邻居块。
    // 这几项让后端能按文档结构定位，而不是只靠文字内容唯一性去猜。
    var ordered = candidates().filter(function (el) { return !el.hasAttribute("data-rwr-new"); });
    var anchors = anchorsOf(ordered);

    touched.forEach(function (el) {
      if (el.hasAttribute("data-rwr-new") || inDeletedAdm(el)) return;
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
      } else if (!old && el.tagName === "FIGCAPTION") {
        // 图注里原本只有 <hr>（源码是 `****`）或完全为空：可见原文是空串，
        // 文本差分没有定位串，带图片名让后端替换对应的 /// caption 块
        var fig = el.closest("figure");
        var img = fig && fig.querySelector("img");
        var src = img && (img.getAttribute("src") || "");
        var im = src && src.match(/assets\/img\/([^/?#]+)$/);
        if (!im) return;
        d = {
          kind: "caption",
          anchor: im[1],
          body: now,
          before: "", old: "", after: "", context: ""
        };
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
    for (var lp = 0; lp < pendingList.length; lp++) edits.push(pendingList[lp].edit);
    if (!edits.length && !pendingDeleteImg) {
      toast(ignoredBlank ? "已撤销 " + ignoredBlank + " 个空白新建块" : "没有需要保存的修改");
      return;
    }
    saving = true;
    if (bar) bar.classList.add("is-saving");
    var body = JSON.stringify({ source: cfg.source, edits: edits, deleteImage: pendingDeleteImg });
    // 先确认页面与源文件还是同一版；不同步就别发保存请求，直接给可操作的提示
    fetch("/__edit/source?source=" + encodeURIComponent(cfg.source || ""), { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (s) {
        if (s && s.ok && s.hash && pageSourceHash && s.hash !== pageSourceHash) {
          saving = false;
          if (bar) bar.classList.remove("is-saving");
          showSyncDialog();
          return null;
        }
        return fetch("/__edit/save", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: body
        }).then(function (r) { return r.json(); });
      }).then(function (res) {
      if (!res) return;
      saving = false;
      if (bar) bar.classList.remove("is-saving");
      if (!res.ok) {
        var msg = res.error || "服务返回异常";
        if (/源文件里找不到这段文字|不同步/.test(msg)) {
          sourceSynced().then(function (ok) {
            showSyncDialog(ok
              ? "页面里累积的编辑基线已经和源文件脱节（常见于在未保存的段落上继续套复制框），"
              : "");
          });
        } else {
          toast("未保存：" + msg, "error");
        }
        return;
      }
      // 结果数组必须完整：旧后端曾返回 ok:true 但没有 results，前端却把改动
      // 当成「已写入」，页面里的原文快照就此和源文件脱节，之后再改必然定位失败。
      var expected = dirtyEls.length + pending.length + pendingList.length;
      var results = res.results;
      if (!Array.isArray(results) || results.length < expected) {
        toast("服务返回异常（保存结果不完整），请重启预览后再保存；改动仍保留在页面上", "error");
        return;
      }
      if (res.sourceHash) pageSourceHash = res.sourceHash;
      var failed = 0;
      for (var i = 0; i < dirtyEls.length; i++) {
        var el = dirtyEls[i], ok = results[i].ok;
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
      var pendingCount = pending.length;
      pending = kept;
      var plainLists = [], converted = [], keptLists = [];
      for (var lq = 0; lq < pendingList.length; lq++) {
        var lr = results[dirtyEls.length + pendingCount + lq];
        if (lr && !lr.ok) keptLists.push(pendingList[lq]);
        else if (pendingList[lq].edit.kind === "list-convert") converted.push(pendingList[lq]);
        else if (pendingList[lq].edit.mode === "plain") plainLists.push(pendingList[lq].list);
      }
      pendingList = keptLists;
      for (var pr2 = 0; pr2 < plainLists.length; pr2++) settlePlainList(plainLists[pr2]);
      for (var cv = 0; cv < converted.length; cv++) settleConvertList(converted[cv]);
      if (pendingDeleteImg && !res.imageError) pendingDeleteImg = null;
      didSave = true;
      updateBar();
      var blankNote = ignoredBlank ? "；已忽略 " + ignoredBlank + " 个空白新建块" : "";
      if (failed || kept.length || keptLists.length) {
        toast("已保存，但有 " + (failed + kept.length + keptLists.length) + " 处没匹配上：" +
              (results.filter(function (r) { return !r.ok; })[0] || {}).error + blankNote, "error");
      } else {
        toast("✓ 已写入 " + (res.file || "本地文件") + "（页面未刷新）" + blankNote, "ok");
      }
      if (res.imageError) toast("图片文件未删除：" + res.imageError, "error");
    }).catch(function (err) {
      saving = false;
      if (bar) bar.classList.remove("is-saving");
      var msg = String(err && err.message || err || "");
      // 网络层连不上（预览服务停了 / 正在重启 / 连接被掐断）时浏览器只给
      // 「TypeError: Failed to fetch」，说不清发生了什么，也看不出改动还在不在。
      if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) {
        toast("连不上本地预览服务，改动还留在页面上（未写入源文件）；" +
              "确认预览已启动后重新按 Ctrl+S 保存", "error");
      } else {
        toast("保存请求失败：" + msg, "error");
      }
    });
  }

  async function enter() {
    if (!cfg.enabled) {
      toast(cfg.reason || "这一页不能编辑", "error");
      return;
    }
    if (active || entering) return;
    entering = true;
    try { await loadLinkTargets(); } finally { entering = false; }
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
    originalStyle = new Map();
    touched = new Set();
    pending = [];
    pendingList = [];
    pendingDeleteImg = null;
    if (listPanel) listPanel.hidden = true;
    // 先给所有块挂上 contenteditable，再统一拍快照：
    // candidates() 是文档顺序，<li> 会排在它内部的 <p>/<figcaption> 之前；
    // 若边挂边拍，给子块加 contenteditable 会改写父 <li> 的 innerHTML，
    // 导致什么都没改、只是开关编辑也会误报「已撤销 N 处未保存的修改」。
    for (var i = 0; i < blocks.length; i++) {
      var el = blocks[i];
      el.setAttribute("contenteditable", "true");
      el.addEventListener("input", onInput);
      el.addEventListener("keydown", onKey);
      el.addEventListener("beforeinput", onBeforeInput);
      el.addEventListener("paste", onPaste);
      markEmptyP(el);
    }
    for (var s = 0; s < blocks.length; s++) {
      var b = blocks[s];
      original.set(b, blockText(b));
      originalHTML.set(b, b.innerHTML);
      originalStyle.set(b, b.getAttribute("style"));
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

  // 退出还原时忽略编辑态给子块加的 contenteditable 属性：
  // 快照拍在「所有块都挂上 contenteditable」之后，父 <li> 的 innerHTML 含子块的该属性，
  // 而子块在退出时会被去掉它，直接比字符串会把父块误判成「未保存的修改」。
  function editableFreeHTML(html) {
    return (html || "").replace(/\scontenteditable="true"/g, "");
  }

  function exit() {
    if (!active) return;
    if (saving) { toast("正在保存，稍候再退出", "info"); return; }
    var dirty = 0;
    touched.forEach(function (el) {
      if (el.hasAttribute("data-rwr-new")) return;
      if (blockText(el) !== original.get(el)) dirty++;
    });
    dirty += pending.length + pendingList.length + (pendingDeleteImg ? 1 : 0);
    if (dirty && !window.confirm("还有 " + dirty + " 处修改没保存，退出会撤销并还原这些修改，确定吗？")) return;

    active = false;
    window.__RWR_EDIT_LOCK__ = false;
    document.body.classList.remove("rwr-edit-mode");
    restorePendingLists();
    var reverted = 0;
    // 逆文档顺序：先还原子块，再判断父块，避免子块的文字改动被父块重复计一次
    var entries = Array.from(original.entries()).reverse();
    for (var ei = 0; ei < entries.length; ei++) {
      var el = entries[ei][0];
      var html = originalHTML.get(el);
      if (html === null) {
        el.remove(); // 预保存新建的块：撤销整个块
        reverted++;
        continue;
      }
      if (typeof html === "string" && editableFreeHTML(el.innerHTML) !== editableFreeHTML(html)) {
        el.innerHTML = editableFreeHTML(html); // 撤销未保存的修改（含保存失败的那几处）
        reverted++;
      }
      var sty = originalStyle.get(el);
      if (sty === null) el.removeAttribute("style");
      else if (sty !== undefined) el.setAttribute("style", sty);
      el.removeAttribute("contenteditable");
      el.removeAttribute("data-rwr-err");
      el.classList.remove("rwr-edit-dirty", "rwr-edit-error");
      el.removeEventListener("input", onInput);
      el.removeEventListener("keydown", onKey);
      el.removeEventListener("beforeinput", onBeforeInput);
      el.removeEventListener("paste", onPaste);
    }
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
    pendingList = [];
    pendingDeleteImg = null;
    original.clear();
    originalHTML.clear();
    touched.clear();
    removeSyntheticBodies();
    unwrapEditImages();
    if (admPanel) admPanel.hidden = true;
    if (paraPanel) paraPanel.hidden = true;
    if (imgPanel) imgPanel.hidden = true;
    if (imgConfirm) imgConfirm.hidden = true;
    if (listPanel) listPanel.hidden = true;
    stagedFile = null;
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

  // 编辑态下点图片不要弹灯箱：GLightbox 把 click 绑在 <a class="glightbox"> 上，
  // 若它先弹层，工具栏就被盖住，点图片设「左/中/右」根本没机会触发。
  // 在捕获阶段截断（叉号删除按钮除外），让点击落到图片所在的 <p> 上。
  function stopLightboxInEdit(event) {
    // 只拦 click 弹灯箱；mousedown 要放行，图片的 mousedown 才能记住 activeImg
    if (!active || event.type !== "click") return;
    var t = event.target;
    if (t && t.closest && t.closest("a.glightbox")
        && !t.closest(".rwr-edit-img-del, .rwr-edit-img-cap")) {
      event.stopPropagation();
    }
  }
  article.addEventListener("mousedown", stopLightboxInEdit, true);
  article.addEventListener("click", stopLightboxInEdit, true);

  // 编辑态复制框的图标是 ::after 伪元素（不进 DOM，避免污染正文差分），
  // 所以用捕获阶段按图标坐标接管点击，让「点图标即复制」在编辑态也能用。
  function copyEditInlineBox(event) {
    if (!active) return null;
    var t = event.target;
    if (!t || !t.closest) return null;
    var box = t.closest("code.ts-copybox-inline.ts-copybox-edit");
    if (!box) return null;
    var r = box.getBoundingClientRect();
    // 图标命中区放宽到框右侧：短框至少 28px，长框取约一半，
    // 上下各留 6px，免得图标小、点偏一点就没反应
    var hitW = Math.max(28, r.width * 0.48);
    if (event.clientX < r.right - hitW || event.clientX > r.right + 6
        || event.clientY < r.top - 6 || event.clientY > r.bottom + 6) return null;
    return box;
  }
  function legacyCopyText(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.appendChild(ta);
    try {
      ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length);
      return document.execCommand("copy");
    } catch (e) { return false; }
    finally { ta.remove(); }
  }
  document.addEventListener("mousedown", function (event) {
    if (copyEditInlineBox(event)) event.preventDefault();
  }, true);
  document.addEventListener("click", function (event) {
    var box = copyEditInlineBox(event);
    if (!box) return;
    event.preventDefault();
    event.stopPropagation();
    var text = (box.textContent || "").replace(/\r\n?/g, "\n");
    function done(ok) {
      // 与清单页芯片、线上态复制框同一套框内回执：图标变勾 + 显示「已复制」，
      // 不依赖浮层 toast（可能被容器裁掉或错过），toast 只当双保险。
      box.classList.remove("is-copied", "is-failed");
      box.classList.add(ok ? "is-copied" : "is-failed");
      box.setAttribute("data-ts-done", ok ? "已复制" : "复制失败");
      window.clearTimeout(box.__tsTimer);
      box.__tsTimer = window.setTimeout(function () {
        box.classList.remove("is-copied", "is-failed");
      }, 1400);
      toast(ok ? "已复制：" + (text.length > 16 ? text.slice(0, 16) + "…" : text)
               : "复制失败，请手动选中复制", ok ? "ok" : "error");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); },
        function () { done(legacyCopyText(text)); });
    } else done(legacyCopyText(text));
  }, true);

  // 提示框标题点一下就打开「编辑提示框」；单击空白不建块，双击空白才在所在行新建正文段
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
    if (t && t.closest && t.closest(".admonition-title, details > summary")) {
      var meta = admMeta(t);
      if (meta) { openAdmonitionEdit(meta); return; }
    }
    // 编辑态下点正文里的链接是「把光标放进链接文字」，不要真的跳走
    if (t && t.closest && t.closest("a[href]")) event.preventDefault();
  });

  // 双击正文块之间的空白（含空的图下小字 / 空段落）：在所在行就地新建空白正文段
  article.addEventListener("dblclick", function (event) {
    if (!active) return;
    var t = event.target;
    if (!t || !t.closest) return;
    if (t.closest(".rwr-edit-pending-del, .rwr-edit-img-del, " + INLINE_UI_SEL)) return;
    if (isCode(t) || t.closest("table")) return;

    var y = event.clientY;
    var blocks = candidates().filter(function (el) {
      return !el.hasAttribute("data-rwr-new")
        && !/^(TD|TH)$/.test(el.tagName) && !el.closest("table");
    });
    var emptyBlock = (t !== article && BLOCK_TAG.test(t.tagName) && !blockText(t).trim()
                      && !t.hasAttribute("data-rwr-new")) ? t : null;
    if (t !== article && !emptyBlock) return; // 只认空白，双击有文字的块不建段

    // DOM 插入点：空块就插在它后面；article 空白则按纵坐标找所在行
    var domAnchor, domPlacement, insertY;
    if (emptyBlock) {
      domAnchor = emptyBlock;
      domPlacement = "after";
      insertY = emptyBlock.getBoundingClientRect().bottom;
    } else {
      var hit = null, above = null, below = null;
      for (var i = 0; i < blocks.length; i++) {
        var r = blocks[i].getBoundingClientRect();
        if (r.height <= 0) continue;
        if (r.top <= y && r.bottom >= y) { hit = { el: blocks[i], rect: r }; break; }
        if (r.bottom < y) above = { el: blocks[i], rect: r };
        else if (!below) below = { el: blocks[i], rect: r };
      }
      if (hit) {
        domAnchor = hit.el;
        domPlacement = y < (hit.rect.top + hit.rect.bottom) / 2 ? "before" : "after";
      } else {
        domAnchor = above ? above.el : (below ? below.el : null);
        domPlacement = above ? "after" : "before";
      }
      insertY = y;
    }
    if (!domAnchor) return;

    // 源文件锚点：离插入行最近的有文字正文块（空图注本身在源文件里没有独立正文行）
    var best = null;
    for (var j = 0; j < blocks.length; j++) {
      var r2 = blocks[j].getBoundingClientRect();
      if (r2.height <= 0 || !blockText(blocks[j]).trim()) continue;
      var mid = (r2.top + r2.bottom) / 2;
      var d = Math.abs(mid - insertY);
      if (!best || d < best.dist) best = { el: blocks[j], dist: d, before: mid <= insertY };
    }
    if (!best) return;
    var el = queueParagraph(domAnchor, domPlacement, "", "p",
                            best.el, best.before ? "after" : "before");
    if (el) setTimeout(function () { el.focus(); }, 0);
  });

  document.addEventListener("selectionchange", updateTools);
  document.addEventListener("keyup", updateTools);
  document.addEventListener("mouseup", function (event) {
    // 按工具栏按钮时 Chrome 在 mouseup 清空选区；放回快照，按钮才不会被置灰、click 才能送达
    if (toolSel && !selectionInfo()) restoreToolSel();
    updateTools();
    // 按钮上按下又拖走松开（没有 click），别把旧选区快照留到下一次
    if (toolSel && !(event.target && event.target.closest && event.target.closest("#rwr-edit-tools"))) {
      clearToolSel();
    }
  });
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
    } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey
               && (event.key === "z" || event.key === "Z")) {
      // 列表序号与行内复制框都是 JS 直接改 DOM，不进浏览器原生撤销栈；自己兜住 Ctrl+Z
      if (undoLastListEdit()) event.preventDefault();
      else {
        for (var pi = pending.length - 1; pi >= 0; pi--) {
          if (pending[pi].edit && (pending[pi].edit.kind === "selection-copybox"
                                   || pending[pi].edit.kind === "caption-add")) {
            discardPending(pending[pi]);
            event.preventDefault();
            break;
          }
        }
      }
    } else if (event.key === "Escape") {
      if (imgConfirm && !imgConfirm.hidden) { cancelImage(); return; }
      if (imgPanel && !imgPanel.hidden) { imgPanel.hidden = true; return; }
      if (admPanel && !admPanel.hidden) { admPanel.hidden = true; return; }
      if (paraPanel && !paraPanel.hidden) { paraPanel.hidden = true; return; }
      if (listPanel && !listPanel.hidden) { listPanel.hidden = true; return; }
      exit();
    }
  });

  // 剪贴板图片直接粘贴：捕获阶段先于正文块的纯文本 onPaste，
  // 只有确实含图片时才拦下；普通文字复制粘贴照旧。
  document.addEventListener("paste", function (event) {
    if (!active) return;
    var file = clipboardImage(event);
    if (!file) return;
    event.preventDefault();
    event.stopPropagation();
    if (!imgAnchorEl) {
      var anchor = fallbackImgAnchor();
      if (!anchor) { toast("请先点进可编辑的正文再粘贴图片", "error"); return; }
      imgAnchorEl = anchor;
    }
    var nameEl = imgPanel && imgPanel.querySelector('[name="imgName"]');
    var typed = nameEl ? nameEl.value.trim() : "";
    var name = (imgPanel && !imgPanel.hidden && typed && typed !== imgNext)
      ? typed : nextImgName(mimeExt(file.type));
    stageImage(file, name);
  }, true);

  // 页面切换器之类引起的 DOM 重建：把编辑态收掉，避免留下死引用
  window.addEventListener("beforeunload", function () {
    window.__RWR_EDIT_LOCK__ = false;
  });
})();
