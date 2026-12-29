#!/usr/bin/env python3
"""本地预览的「页面改字 → 回写 content/ 源文件」后端。

只由 tools/preview/serve.py 在本地导入：线上静态站不会带这个模块，也不会带
任何编辑入口。设计上的三条底线：

  1. **只改当前语言的那一篇**：从网址反推出 `content/<...>.<lang>.md`，
     一次保存只写这一个文件；其它语言（含派生出的繁体）一个字都不碰。
  2. **只改被编辑的那几个字**：先把 markdown 摊成「可见文本 + 每个字对应的
     源文件下标」，再用前端发来的 before/old/after 差分定位并原位替换，
     保留行内链接、加粗、HTML 标签与 LF 换行。
  3. **定位不到就整批放弃**：多篇修改作为一次事务，任一段匹配不上就一个字
     都不写，并把原因回给页面，绝不猜着改别处。
"""

from __future__ import annotations

import base64
import binascii
import os
import re
from pathlib import Path

import langs
import versions

ROOT = langs.ROOT
CONTENT = langs.CONTENT
DEFAULT_LANG = langs.DEFAULT_LANG
IMG_DIR = ROOT / "docs" / "assets" / "img"
IMG_NAME_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:png|jpg|jpeg|webp|gif)$", re.I)
IMG_TOKEN_PREFIX = "\x02IMG:"   # 图片在可见文本里的占位记号，与真实文字不会撞
IMG_TOKEN_SUFFIX = "\x02"

#: plain_view 里用来隔开行/单元格的哨兵。它们不会出现在 needle 里，
#: 因此 `plain.find(needle)` 天然不可能跨行或跨单元格误配。
LINE_SEP = "\n"
CELL_SEP = "\x00"
BR_SEP = "\x01"  # <br> 的可见换行哨兵（与行尾 LINE_SEP 区分开）
VOID_TAGS = {"br", "img", "hr", "input", "meta", "link", "source", "area", "col", "wbr"}

_TAG_RE = re.compile(r"<!--.*?-->|</?([A-Za-z][A-Za-z0-9-]*)\b[^>]*>", re.S)
_HR_RE = re.compile(r"^\s*(?:-{3,}|\*{3,}|_{3,})\s*$")
_TABLE_SEP_RE = re.compile(r"^\s*\|[\s:|-]+\|\s*$")
# 行尾的 {#id} 或独立一行的 attr_list 属性（{: style="text-align: center;" }）
# 都不属于可见正文，plain_view 里要剥掉，免得对齐属性混进文字差分
_ATTR_RE = re.compile(r"\s*\{(?:\s*:[^}]*|\s*#[^}]*)\}\s*$")
_HEAD_ATTR_RE = _ATTR_RE
_BLOCK_PREFIX_RE = re.compile(
    r"^(?P<indent>[ \t]*)"
    r"(?P<prefix>#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+|\[[ xX]\]\s+)?"
)
_FENCE_RE = re.compile(r"^(?P<indent>[ \t]*)(?P<fence>`{3,}|~{3,})(?P<info>.*)$")
_ADM_HEAD_RE = re.compile(
    r'^(?P<indent>[ \t]*)(?P<marker>!!!|\?\?\?\+?)\s+(?P<type>[A-Za-z][A-Za-z0-9_-]*)'
    r'(?:\s+"(?P<title>(?:\\.|[^"\\])*)"|\s+\'(?P<title_s>(?:\\.|[^\'\\])*)\')?\s*$'
)
_INLINE_RE = re.compile(
    r"(?P<comment><!--.*?-->)"
    r"|(?P<br><br\s*/?>)"
    r"|(?P<autolink><(?:https?://|mailto:)[^>]*>)"
    r"|(?P<tag><[^>]*>)"
    r"|(?P<link>!?\[(?P<label>[^\]]*)\]\([^)]*\))"
    # 行内一键复制框：`TEXT`{: .ts-copybox-inline }（pymdownx.inlinehilite + attr_list）
    r"|(?P<copybox>(?P<ticks>`+)(?P<copybody>[^`]*)(?P=ticks)\{:\s*\.ts-copybox-inline\s*\})"
    # 差分边界可能把 attr_list 标记切在半截（如 `wood2`{: .ts-copybox-inline ），
    # 孤立的标记不产生可见字，剥掉后再和 plain_view 对齐
    r"|(?P<attr>\{:\s*\.ts-copybox-inline\s*\}?)"
    r"|(?P<code>`(?P<codebody>[^`]*)`)"
    r"|(?P<kbd>\+\+(?:(?!\+\+).)+\+\+)"
    r"|(?P<esc>\\[\\`*_{}\[\]()#+\-.!|>~])"
    r"|(?P<bold>\*\*|__|~~)"
    # 词内下划线（gingerbread_house.vehicle）不是斜体记号，必须当可见字保留
    r"|(?P<em>\*|_(?![A-Za-z0-9_])|(?<![A-Za-z0-9_])_)"
    r"|(?P<pipe>\|)"
    r"|(?P<ws>\s+)"
    r"|(?P<plain>.)"
)
#: 只转义会在行内引入语法的字符；`-` `.` `#` `!` 等只在行首才有意义，
#: 无脑转义会把 `HamSter-edited` 写成 `HamSter\-edited`，弄脏源文件。
_MD_ESCAPE_RE = re.compile(r"([\\`*_{}\[\]<>~|])")


# ── 网址 → 手写源文件 ─────────────────────────────────────────────────────

def page_source(html_rel: str) -> dict:
    """把 site/ 下的 HTML 相对路径映射成 content/ 下的手写源文件。

    返回 ``{"source": str|None, "enabled": bool, "reason": str}``。
    `source` 是相对仓库根的路径（如 ``content/about/index.zh-hans.md``）。
    """
    parts = Path(html_rel.replace("\\", "/")).parts
    if not parts or parts[-1] != "index.html":
        return _disabled("这一页不是文章页（没有对应的手写源文件）")

    segs = list(parts[:-1])
    archived = {v.id for v in versions.archived()}
    other_langs = set(langs.other_languages())

    version = ""
    if segs and segs[0] in archived:
        version = segs.pop(0)
    lang = DEFAULT_LANG
    if segs and segs[0] in other_langs:
        lang = segs.pop(0)

    if lang in langs.DERIVATIONS:
        return _disabled("繁体由简体自动转换，请切到简体页编辑")

    name = "/".join(segs) if segs else "index"
    if name.endswith("/index"):
        name = name[:-len("/index")]
    if not name:
        name = "index"
    if "." in name.split("/")[-1]:
        return _disabled("这一页不是文章页")

    ver_obj = next((v for v in versions.all_versions() if v.id == version), None)
    if ver_obj is None and version:
        return _disabled(f"未登记的版本：{version}")

    root = versions.source_root(ver_obj) if ver_obj else CONTENT
    candidate = root / f"{name}.{lang}.md"
    if not candidate.is_file():
        candidate = root / name / f"index.{lang}.md"
    if not candidate.is_file():
        return _disabled("这一页没有找到对应的 content/ 源文件")
    try:
        rel = candidate.resolve().relative_to(ROOT.resolve()).as_posix()
    except ValueError:
        return _disabled("源文件不在仓库内")
    return {"source": rel, "enabled": True, "reason": ""}


def _disabled(reason: str) -> dict:
    return {"source": None, "enabled": False, "reason": reason}


_LANG_SUFFIX_RE = re.compile(r"^(?P<name>.+)\.(?P<lang>[a-z]{2,3}(?:-[a-z]{4})?)\.md$")
_HEADING_RE = re.compile(r'<h([1-6])\b[^>]*\bid="([^"]+)"[^>]*>(.*?)</h\1>', re.S)
_HEADERLINK_RE = re.compile(r'<a[^>]*class="headerlink"[^>]*>.*?</a>', re.S)


def link_targets(source_rel: str) -> dict:
    """给「插入链接」面板列出可跳转的站内页面与页内标题锚点。

    链接写成相对当前手写源文件的 `.md` 路径（去掉语言后缀），与正文里已有的
    ``../download/index.md#materials`` 完全同形；锚点 id 直接取自 site/ 构建
    产物里的 ``<hN id="...">``，所以自定义 ``{ #id }`` 和中文 slug 都对得上。
    只列与当前页同版本、同语言的页面，避免面板给出跨语言或跨版本的坏链接。
    """
    import html as html_mod
    import posixpath

    src = (source_rel or "").replace("\\", "/")
    m = _LANG_SUFFIX_RE.match(Path(src).name)
    if not m:
        return {"ok": False, "error": "当前页没有对应的手写源文件", "pages": []}
    lang = m.group("lang")
    parts = src.split("/")
    ver_id = parts[3] if len(parts) >= 4 and parts[:3] == ["content", "versions"] else ""

    def canonical(path: str) -> str:
        return _LANG_SUFFIX_RE.sub(lambda mm: mm.group("name") + ".md", path)

    def source_to_html(path: str) -> str:
        """手写源文件 → site/ 下的 HTML 路径（与渲染后的 href 同形）。"""
        segs = path.split("/")
        if segs and segs[0] == "content":
            segs = segs[1:]
        ver = ""
        if len(segs) >= 2 and segs[0] == "versions":
            ver = segs[1]
            segs = segs[2:]
        lm = _LANG_SUFFIX_RE.match(segs[-1])
        segs[-1] = "index.html"
        if lm and lm.group("lang") != DEFAULT_LANG and lm.group("lang") not in langs.DERIVATIONS:
            segs.insert(0, lm.group("lang"))
        if ver:
            segs.insert(0, ver)
        return "/".join(segs)

    cur_can = canonical(src)
    cur_dir = posixpath.dirname(cur_can)
    cur_html_dir = posixpath.dirname(source_to_html(src))

    site = ROOT / "site"
    pages: list[dict] = []
    if site.is_dir():
        for html_path in sorted(site.rglob("index.html")):
            html_rel = html_path.relative_to(site).as_posix()
            info = page_source(html_rel)
            if not info.get("enabled") or not info.get("source"):
                continue
            target = info["source"]
            tm = _LANG_SUFFIX_RE.match(Path(target).name)
            if not tm or tm.group("lang") != lang:
                continue
            tparts = target.split("/")
            tver = tparts[3] if len(tparts) >= 4 and tparts[:3] == ["content", "versions"] else ""
            if tver != ver_id:
                continue
            rel = posixpath.relpath(canonical(target), cur_dir or ".").replace("\\", "/")
            if not rel.endswith(".md"):
                continue

            raw = html_path.read_text(encoding="utf-8", errors="replace")
            a0 = raw.find("<article")
            a1 = raw.find("</article>", a0) if a0 >= 0 else -1
            body = raw[a0:a1] if (a0 >= 0 and a1 > a0) else raw
            tm_title = re.search(r"<title>(.*?)</title>", raw, re.S)
            title = (html_mod.unescape(re.sub(r"<[^>]+>", "", tm_title.group(1)))
                     if tm_title else rel)
            title = re.sub(r"\s*·\s*RWR.*$", "", title).strip() or rel

            anchors: list[dict] = []
            for level, hid, inner in _HEADING_RE.findall(body):
                if hid == "__skip":
                    continue
                clean = _HEADERLINK_RE.sub("", inner)
                text = html_mod.unescape(re.sub(r"<[^>]+>", "", clean))
                text = re.sub(r"\s+", " ", text).strip().rstrip("¶").strip()
                anchors.append({
                    "id": hid,
                    "text": text or hid,
                    "level": int(level),
                    "path": ("#" + hid) if rel == "index.md" else (rel + "#" + hid),
                })
            href_dir = posixpath.relpath(
                posixpath.dirname(source_to_html(target)) or ".", cur_html_dir or "."
            ).replace("\\", "/")
            html_href = "./" if href_dir == "." else href_dir.rstrip("/") + "/"
            pages.append({
                "title": title,
                "path": "#" if rel == "index.md" else rel,
                "htmlHref": html_href,
                "source": target,
                "anchors": anchors,
            })
    return {"ok": True, "lang": lang, "pages": pages}


def _img_token(md: str) -> str:
    """把图片 markdown 转成 plain_view / inline_plain 共用的可见占位记号。"""
    m = re.search(r"!\[[^\]]*\]\([^)]*?assets/img/([^/?#\s]+)\)", md)
    if not m:
        return ""
    return IMG_TOKEN_PREFIX + m.group(1) + IMG_TOKEN_SUFFIX


def _img_indices(a: int, b: int, n: int) -> list[int]:
    """把图片占位记号的 n 个字符单调映射到源文件里 ![...](...) 的 [a, b) 区间。"""
    if n <= 1:
        return [a]
    d = max(0, b - a - 1)
    if d >= n - 1:
        return [a + (k * d) // (n - 1) for k in range(n)]
    return [min(a + k, b - 1) for k in range(n)]


def resolve_source(source_rel: str) -> Path:
    """校验并解析前端发来的 source 路径，防目录穿越。"""
    path = (ROOT / source_rel).resolve()
    if not path.is_relative_to(CONTENT.resolve()) or path.suffix != ".md":
        raise ValueError("非法的源文件路径")
    if not path.is_file():
        raise FileNotFoundError("源文件不存在")
    return path


# ── markdown → 可见文本（带源下标） ────────────────────────────────────────

def plain_view(text: str) -> tuple[str, list[int]]:
    """摊平成「浏览器看到的文字」，同时记下每个字在 markdown 里的下标。

    跳过的东西：前置元数据、HTML 注释、HTML 标签、markdown 行内语法记号、
    标题/列表/引用前缀、表格分隔行。保留的东西：链接文字、行内代码内容、
    加粗/斜体内容、HTML 标签里的正文。
    """
    out: list[str] = []
    idx: list[int] = []
    lines = text.splitlines(keepends=True)
    pos = 0
    in_fm = False
    in_fence = False
    fence_char = ""
    fence_len = 0
    fence_indent = 0
    for li, raw in enumerate(lines):
        line = raw.rstrip("\r\n")
        start = pos
        pos += len(raw)
        stripped = line.strip()

        if li == 0 and line.startswith("---"):
            in_fm = True
            continue
        if in_fm:
            if stripped == "---":
                in_fm = False
            continue

        # 围栏代码块里一切都是字面文本：HTML 标签、<!-- --> 注释、#、-、|、
        # 连续空格都不能按 markdown 解析，否则 <tag ...> 这类内容会整行消失。
        if in_fence:
            if stripped and set(stripped) == {fence_char} and len(stripped) >= fence_len:
                in_fence = False
                out.append(LINE_SEP)
                idx.append(-1)
                continue
            lead = len(line) - len(line.lstrip(" \t"))
            cut = min(lead, fence_indent)
            for k, ch in enumerate(line[cut:]):
                out.append(ch)
                idx.append(start + cut + k)
            out.append(LINE_SEP)
            idx.append(-1)
            continue

        fm = _FENCE_RE.match(line)
        if fm:
            in_fence = True
            fence_char = fm.group("fence")[0]
            fence_len = len(fm.group("fence"))
            fence_indent = len(fm.group("indent").expandtabs(4))
            out.append(LINE_SEP)
            idx.append(-1)
            continue

        if not stripped or _HR_RE.match(stripped) or _TABLE_SEP_RE.match(stripped):
            out.append(LINE_SEP)
            idx.append(-1)
            continue

        # 提示框头行（!!! / ??? / ???+）在浏览器里只显示标题文字，
        # 语法记号不属于可见正文，不能混进 plain_view，否则改标题匹配不到。
        adm = _ADM_HEAD_RE.match(line)
        if adm:
            t_start = adm.start("title") if adm.group("title") is not None else adm.start("title_s")
            t_text = adm.group("title") if adm.group("title") is not None else (adm.group("title_s") or "")
            for k, ch in enumerate(t_text):
                out.append(ch)
                idx.append(start + (t_start or 0) + k)
            out.append(LINE_SEP)
            idx.append(-1)
            continue

        m = _BLOCK_PREFIX_RE.match(line)
        begin = m.end() if m else 0
        body = line[begin:]
        body = _HEAD_ATTR_RE.sub("", body)
        if not body.strip():
            out.append(LINE_SEP)
            idx.append(-1)
            continue

        start_len = len(out)
        for tok in _INLINE_RE.finditer(body):
            kind = tok.lastgroup
            a, b = start + begin + tok.start(), start + begin + tok.end()
            if kind in ("comment", "tag", "autolink", "attr"):
                continue
            if kind == "br":
                # <br> 在浏览器里是可见换行，前端 blockText 会把它读成 \n
                out.append(BR_SEP)
                idx.append(-1)
                continue
            if kind == "pipe":
                out.append(CELL_SEP)
                idx.append(-1)
                continue
            if kind == "link":
                if tok.group(0).startswith("!"):
                    # 图片在编辑态里是一个可删的块：给一个占位记号，让删图差分
                    # 能精确落到源文件里的 ![...](...) 整段上
                    token = _img_token(tok.group(0))
                    for ch, src in zip(token, _img_indices(a, b, len(token))):
                        out.append(ch)
                        idx.append(src)
                    continue
                label = tok.group("label") or ""
                at = a + 1
                for ch in label:
                    out.append(ch)
                    idx.append(at)
                    at += 1
                continue
            if kind in ("code", "copybox"):
                body_code = tok.group("copybody") if kind == "copybox" else tok.group("codebody")
                body_code = body_code or ""
                at = a + (len(tok.group("ticks")) if kind == "copybox" else 1)
                for ch in body_code:
                    out.append(ch)
                    idx.append(at)
                    at += 1
                continue
            if kind == "kbd":
                # ++按键++ 在浏览器里渲染成 <kbd>，只输出中间的可见文字
                body_kbd = tok.group(0)[2:-2]
                at = a + 2
                for ch in body_kbd:
                    out.append(ch)
                    idx.append(at)
                    at += 1
                continue
            if kind == "esc":
                ch = tok.group(0)[1:]
                if ch:
                    out.append(ch[0])
                    idx.append(a + 1)
                continue
            if kind in ("bold", "em"):
                continue
            if kind == "ws":
                out.append(" ")
                idx.append(a)
                continue
            for k, ch in enumerate(tok.group(0)):
                out.append(ch)
                idx.append(a + k)

        # 去掉这一行首尾被压出来的空格
        while len(out) > start_len and out[-1] == " ":
            out.pop()
            idx.pop()
        while len(out) > start_len and out[start_len] == " ":
            out.pop(start_len)
            idx.pop(start_len)
        out.append(LINE_SEP)
        idx.append(-1)

    return "".join(out), idx


def normalize(s: str) -> str:
    """归一到 plain_view 的空间：字面 \n 是源码软换行，<br> 用 BR_SEP。"""
    return inline_plain(s).strip()


def collapse(s: str) -> str:
    """只把空白串压成一个空格，不吞掉前后的空格（差分边界可能正好在空格上）。"""
    return re.sub(r"\s+", " ", s or "")


def inline_plain(s: str) -> str:
    """把前端序列化出的 markdown 片段摊成 plain_view 的可见文本（含 BR_SEP）。

    前端把 DOM 富文本（<strong>/<em>/<a>/<br> 等）序列化成 markdown 再发来，
    所以定位用的 before/old/after 也要按同样的行内规则剥掉语法记号，才能和
    plain_view(源文件) 对上；写回时则原样插入序列化后的 markdown，不做二次转义。
    """
    text = (s or "").replace("\r\n", "\n")
    out: list[str] = []
    for tok in _INLINE_RE.finditer(text):
        kind = tok.lastgroup
        if kind in ("comment", "tag", "autolink", "bold", "em", "pipe"):
            continue
        if kind == "br":
            out.append(BR_SEP)
            continue
        if kind == "link":
            if tok.group(0).startswith("!"):
                out.append(_img_token(tok.group(0)))
            else:
                out.append(tok.group("label") or "")
            continue
        if kind in ("code", "copybox"):
            out.append((tok.group("copybody") if kind == "copybox" else tok.group("codebody")) or "")
            continue
        if kind == "kbd":
            out.append(tok.group(0)[2:-2])
            continue
        if kind == "esc":
            out.append(tok.group(0)[1:])
            continue
        if kind == "ws":
            # \n 是源码软换行（plain_view 里也是 LINE_SEP）；普通空白压成一个空格
            out.append("\n" if "\n" in tok.group(0) else " ")
            continue
        out.append(tok.group(0))
    return re.sub(r"[ \t]+", " ", "".join(out))


def inline_plain_segments(parts: list[str]) -> tuple[str, int, int]:
    """把连续的 before / old / after 一起摊平，并返回 old 的可见区间。

    单独对 before、old、after 各跑一次 ``inline_plain()`` 会在差分边界切开
    行内语法时出错：比如 ``（key="broken"）`` 里的代码反引号被切到前后两段，
    单段里就成了配不上对的裸反引号，拼出来的 needle 带着反引号，和 plain_view
    对不上，导致明明选中了字却报「源文本里找不到这段文本」。

    这里先把三段拼成一整串解析（用下标映射记住每个字来自哪一段），行内语法
    就能跨段正确配对，同时还能精确知道 old 从可见文本的第几个字开始、到哪儿结束。
    """
    clean_chars: list[str] = []
    clean_seg: list[int] = []
    for si, part in enumerate(parts):
        norm = (part or "").replace("\r\n", "\n")
        for ch in norm:
            clean_chars.append(ch)
            clean_seg.append(si)
    clean = "".join(clean_chars)
    out: list[str] = []
    out_seg: list[int] = []
    for tok in _INLINE_RE.finditer(clean):
        kind = tok.lastgroup
        a = tok.start()
        seg = clean_seg[a] if a < len(clean_seg) else (clean_seg[-1] if clean_seg else 0)

        def emit(ch: str, src: int, fallback: int = 0) -> None:
            out.append(ch)
            out_seg.append(clean_seg[src] if 0 <= src < len(clean_seg) else fallback)

        if kind in ("comment", "tag", "autolink", "bold", "em", "attr"):
            continue
        if kind == "pipe":
            emit(CELL_SEP, -1, seg)
            continue
        if kind == "br":
            emit(BR_SEP, -1, seg)
            continue
        if kind == "link" and tok.group(0).startswith("!"):
            token = _img_token(tok.group(0))
            for k, ch in enumerate(token):
                emit(ch, _img_indices(a, tok.end(), len(token))[k], seg)
            continue
        if kind in ("link", "code", "copybox"):
            inner = (tok.group("label") if kind == "link"
                     else (tok.group("copybody") if kind == "copybox" else tok.group("codebody"))) or ""
            lead = len(tok.group("ticks")) if kind == "copybox" else 1
            for k, ch in enumerate(inner):
                emit(ch, a + lead + k, seg)
            continue
        if kind == "kbd":
            for k, ch in enumerate(tok.group(0)[2:-2]):
                emit(ch, a + 2 + k, seg)
            continue
        if kind == "esc":
            emit(tok.group(0)[1:], a + 1, seg)
            continue
        if kind == "ws":
            emit("\n" if "\n" in tok.group(0) else " ", a, seg)
            continue
        # 前后文只截 24 字，可能把行内语法（如代码反引号、链接括号）切在半截。
        # 正文里字面输入这些字符时前端会转义成 \* 等，由 esc 分支保留可见；
        # 所以未转义的裸语法记号一律当语法丢掉，不混进 needle。
        ch = tok.group(0)
        if ch in "`*_~[]<>|":
            if ch == "_" and a > 0 and a + 1 < len(clean) and (
                clean[a - 1].isalnum() and clean[a + 1].isalnum()
            ):
                emit(ch, a, seg)
            continue
        emit(ch, a, seg)

    res: list[str] = []
    res_seg: list[int] = []
    for ch, sg in zip(out, out_seg):
        if ch in (" ", "\t") and res and res[-1] in (" ", "\t"):
            continue
        res.append(" " if ch in (" ", "\t") else ch)
        res_seg.append(sg)
    rel_start = sum(1 for sg in res_seg if sg < 1)
    rel_end = sum(1 for sg in res_seg if sg < 2)
    return "".join(res), rel_start, rel_end


def _in_html_tag(line_prefix: str) -> bool:
    """判断替换点是否落在 HTML 标签的正文里（那里不能写 markdown 反斜杠转义）。"""
    depth = 0
    for m in _TAG_RE.finditer(line_prefix):
        frag = m.group(0)
        if frag.startswith("<!--"):
            continue
        if frag.startswith("</"):
            depth = max(0, depth - 1)
        elif m.group(1) and m.group(1).lower() not in VOID_TAGS:
            depth += 1
    return depth > 0


def render_replacement(new: str) -> str:
    """前端序列化出的 markdown 片段：<br> 哨兵还原成 <br>，软换行按字面写回。"""
    return (new or "").replace("\r\n", "\n").replace(BR_SEP, "<br>")


# ── 打补丁 ────────────────────────────────────────────────────────────────

def _all_hits(haystack: str, needle: str) -> list[int]:
    """找出 needle 在 haystack 里的所有出现位置（允许重叠）。"""
    hits: list[int] = []
    if not needle:
        return hits
    at = haystack.find(needle)
    while at >= 0:
        hits.append(at)
        at = haystack.find(needle, at + 1)
    return hits


def _block_hits(plain: str, ctx: str) -> list[int]:
    """块原文前缀在 plain 里的出现位置，只保留落在行首的（即真正的块开头）。

    前端的 context 是编辑前所在块的开头文字，所以它出现在 plain 中时必然
    紧跟在换行哨兵之后；不加这个过滤，块内恰好含有同样文字时会把 dupIndex
    的序号顶偏。
    """
    return [c for c in _all_hits(plain, ctx)
            if c == 0 or plain[c - 1] == LINE_SEP]


def _score_hit(
    plain: str,
    pos: int,
    needle: str,
    before_len: int,
    ctx: str,
    ctx_hits: list[int],
    prev: str,
    nxt: str,
    dup_index: int | None,
) -> int:
    """按「文档结构位置」给一个候选命中打分，而不是靠宽窗口里有没有相同文字。

    `context` 是编辑前所在块的原文（前 200 字），`prev` / `next` 是前后相邻
    可编辑块的原文，`dup_index` 是同原文块里的第几个。三者合起来相当于给这次
    编辑在文档序列里钉了个坐标，因此同一段文字在源文件里重复多次也能分辨。
    """
    block_start = pos - before_len
    block_end = pos + len(needle)
    s = 0

    # 1) 所属块前缀：ctx 必须紧贴 block_start 并覆盖到 needle 起点
    if ctx and ctx_hits:
        for c in ctx_hits:
            if c <= block_start + 2 and c + len(ctx) >= pos:
                dist = max(0, block_start - c)
                s += 1000 - min(dist, 300)
                if dup_index is not None and c == ctx_hits[min(dup_index, len(ctx_hits) - 1)]:
                    s += 500
                break

    # 2) 前后邻居块锚点
    if prev:
        p = plain.rfind(prev, 0, block_start + 1)
        if p >= 0 and block_start - p <= 600:
            s += 60 - min(59, (block_start - p) // 10)
    if nxt:
        q = plain.find(nxt, block_end)
        if q >= 0 and q - block_end <= 600:
            s += 60 - min(59, (q - block_end) // 10)

    # 3) 精确边界贴合（只在正确位置加分，不再用 ±240 的模糊窗口）
    head, tail = ctx[:24], ctx[-24:]
    if head and plain[block_start:block_start + len(head)] == head:
        s += 8
    if tail and tail in plain[block_start:block_end + 24]:
        s += 8
    return s


def _locate(
    plain: str,
    needle: str,
    context: str,
    raw: bool = False,
    *,
    before_len: int = 0,
    prev: str = "",
    nxt: str = "",
    dup_index: int | None = None,
    hit_index: int | None = None,
) -> tuple[int, str]:
    if not needle:
        return -1, "没有可定位的文字"
    hits = _all_hits(plain, needle)
    if not hits:
        return -1, ("源文件里找不到这段文字（可能是自动生成的数量/按钮文案；"
                    "若页面文字与源文件不同步，请重启预览后再试）")
    if len(hits) == 1:
        return hits[0], ""
    # 全局顺序对齐已经选好了第几个命中，直接用
    if hit_index is not None and 0 <= hit_index < len(hits):
        return hits[hit_index], ""

    ctx = context if raw else normalize(context)
    ctx_hits = _block_hits(plain, ctx)
    prev = prev if raw else normalize(prev)
    nxt = nxt if raw else normalize(nxt)
    ranked = sorted(
        ((_score_hit(plain, p, needle, before_len, ctx, ctx_hits, prev, nxt, dup_index),
          i, p) for i, p in enumerate(hits)),
        reverse=True,
    )
    if ranked[0][0] > 0 and (len(ranked) == 1 or ranked[0][0] > ranked[1][0]):
        return ranked[0][2], ""
    return -1, f"源文件里有 {len(hits)} 处相同文字，没法确定改哪一处；多选中一点上下文再保存"


def _fence_depth(text: str, pos: int) -> bool:
    """pos 是否落在围栏代码块内部（用于防止把正文改到代码块里或反之）。"""
    inside = False
    char, length = "", 0
    for raw in text[:pos].splitlines(keepends=True):
        line = raw.rstrip("\r\n")
        body = line.strip()
        if inside:
            if body and set(body) == {char} and len(body) >= length:
                inside = False
        else:
            m = _FENCE_RE.match(line)
            if m:
                inside = True
                char, length = m.group("fence")[0], len(m.group("fence"))
    return inside


def _apply_code(text: str, edit: dict) -> tuple[str, str]:
    """围栏代码块内的差分：字面文本、保留空格与换行、按原缩进补行。"""
    def raw_str(key: str) -> str:
        return (edit.get(key, "") or "").replace("\r\n", "\n")

    before, after, old, new = (raw_str(k) for k in ("before", "after", "old", "new"))
    context = raw_str("context")
    if old == new:
        return text, ""

    needle = before + old + after
    plain, idx = plain_view(text)
    at, err = _locate(
        plain, needle, context, raw=True,
        before_len=len(before),
        prev=edit.get("prev", ""), nxt=edit.get("next", ""),
        dup_index=edit.get("dupIndex"), hit_index=edit.get("_hit_index"),
    )
    if err:
        return text, err
    old_start = at + len(before)
    old_end = old_start + len(old)
    if old_start >= len(plain) or (old and old_end > len(plain)):
        return text, "定位越界，未修改"

    anchor = old_start if idx[old_start] >= 0 else max(0, old_start - 1)
    raw_anchor = idx[anchor]
    if raw_anchor < 0 or not _fence_depth(text, raw_anchor):
        return text, "这段修改不在代码块内，未修改"

    line_begin = text.rfind("\n", 0, raw_anchor) + 1
    nl = text.find("\n", raw_anchor)
    line_text = text[line_begin:nl if nl >= 0 else len(text)]
    indent = line_text[:len(line_text) - len(line_text.lstrip(" "))]

    if old:
        positions = [i for i in idx[old_start:old_end] if i >= 0]
        if not positions:
            return text, "这段代码位置无法定位，未修改"
        raw_start, raw_end = positions[0], positions[-1] + 1
        if text[raw_start:raw_end] != old.replace("\n", "\n" + indent):
            return text, "代码块缩进或内容与源文件不一致，未修改"
    else:
        if old_start > 0 and idx[old_start - 1] >= 0:
            raw_start = raw_end = idx[old_start - 1] + 1
        elif idx[old_start] >= 0:
            raw_start = raw_end = idx[old_start]
        else:
            return text, "这段代码位置无法定位，未修改"

    replacement = new.replace("\n", "\n" + indent)
    return text[:raw_start] + replacement + text[raw_end:], ""


def _apply_cell(text: str, edit: dict) -> tuple[str, str]:
    """往原本空白的表格单元格写文字：按整行单元格内容定位，再插到对应的 `| ... |` 之间。"""
    row = edit.get("row")
    cell_index = edit.get("cellIndex")
    new = render_replacement(edit.get("new", "") or "")
    if (not isinstance(row, list) or not isinstance(cell_index, int)
            or cell_index < 0 or cell_index >= len(row)):
        return text, "空白单元格缺少定位信息，请先打一两个字再保存"
    want = [None if c is None else normalize(c) for c in row]

    plain, idx = plain_view(text)
    offset = 0
    found: list[tuple[int, int]] = []
    for raw_line in plain.splitlines(keepends=True):
        line = raw_line.rstrip("\n")
        if line.startswith(CELL_SEP) and line.count(CELL_SEP) >= 2:
            segs = line.split(CELL_SEP)
            cells = [normalize(s) for s in segs[1:-1]]
            if len(cells) == len(want) and all(
                w is None or w == c for w, c in zip(want, cells)
            ):
                found.append((offset, offset + len(line)))
        offset += len(raw_line)
    if not found:
        return text, "源文件里找不到这一行（可能页面与源文件不同步，请重启预览）"
    if len(found) > 1:
        return text, f"源文件里有 {len(found)} 行内容相同，无法确定改哪一处"
    lo, hi = found[0]

    positions = [i for i in idx[lo:hi] if i >= 0]
    if not positions:
        return text, "这一行无法定位到源文件"
    raw_first = positions[0]
    raw_line_start = text.rfind("\n", 0, raw_first) + 1
    nl = text.find("\n", raw_first)
    raw_line_end = len(text) if nl < 0 else nl
    raw_line = text[raw_line_start:raw_line_end]
    pipes = [raw_line_start + m.start() for m in re.finditer(r"(?<!\\)\|", raw_line)]
    k = cell_index + 1  # plain 按 | 切开时，第 0 段是行首 | 之前的空串
    if len(pipes) <= k:
        return text, "这一行的列数与源文件不一致，未修改"
    left, right = pipes[k - 1], pipes[k]
    if normalize(text[left + 1:right]):
        return text, "这个单元格在源文件里不是空的，未修改"
    replacement = " " + new + " "
    return text[:left + 1] + replacement + text[right:], ""


# 行内结构只在同一行内配对：早先开了 re.S，源文件里两个相隔几百行的
# `++...++`（快捷键）会被吞成一个 8000+ 字符的"行内结构"，一旦新文本
# 带反引号触发 _expand_inline_bounds，就会把中间整段正文删掉。
_INLINE_STRUCT_RE = re.compile(
    r"<!--[^\n]*?-->|!?\[[^\]\n]*\]\([^)\n]*\)|<[^>\n]*>"
    # 完整行内复制框（含 attr_list）：必须排在裸反引号分支之前，
    # 否则替换已有复制框时只覆盖 `TEXT`，把 `{: .ts-copybox-inline }` 留在外面
    r"|(`+)[^`\n]*\1\{:\s*\.ts-copybox-inline\s*\}"
    r"|`[^`\n]*`|\+\+[^+\n]*\+\+|\*\*[^*\n]*\*\*|~~[^~\n]*~~",
)
_GAP_SAFE_RE = re.compile(r"<br\s*/?>|</?(?:strong|em|del|code|b|i|s)\b[^>]*>")


def _gap_residual(gap: str) -> str:
    """剥掉完整的行内语法后，剩下的半截记号就是危险信号。"""
    return _INLINE_STRUCT_RE.sub("", _GAP_SAFE_RE.sub("", gap))


def _expand_inline_bounds(text: str, start: int, end: int) -> tuple[int, int]:
    """把替换区间扩到完整覆盖它碰到的链接 / 图片 / HTML 标签。

    用户拖选跨过 `[label](url)` 或 `<a …>` 的边界时，可见字下标只落在文字上，
    直接替换会把半截 URL 留在源文件里；把两端对齐到完整结构后整段替换才安全。
    """
    spans = [
        (m.start(), m.end()) for m in _INLINE_STRUCT_RE.finditer(text)
        # 护栏：任何行内结构都不该横跨多行、更不该长达数千字符；
        # 即便以后正则放宽，也不能让一次替换吞掉整段正文。
        if "\n" not in text[m.start():m.end()] and m.end() - m.start() <= 800
    ]
    changed = True
    while changed:
        changed = False
        for a, b in spans:
            if a < start < b:
                start = a
                changed = True
            if a < end < b:
                end = b
                changed = True
    return start, end


def _apply_one(text: str, edit: dict) -> tuple[str, str]:
    """对一篇文本应用单条差分，返回 (新文本, 错误信息)。"""
    if edit.get("kind") == "code":
        return _apply_code(text, edit)
    if edit.get("kind") == "cell" and not (edit.get("old") or ""):
        return _apply_cell(text, edit)
    old_raw = edit.get("old", "") or ""
    new_raw = edit.get("new", "") or ""
    if old_raw == new_raw:
        return text, ""
    needle, rel_start, rel_end = inline_plain_segments(
        [edit.get("before", ""), old_raw, edit.get("after", "")]
    )
    old = needle[rel_start:rel_end]
    context = normalize(edit.get("context", ""))

    plain, idx = plain_view(text)
    at, err = _locate(
        plain, needle, context,
        before_len=rel_start,
        prev=edit.get("prev", ""), nxt=edit.get("next", ""),
        dup_index=edit.get("dupIndex"), hit_index=edit.get("_hit_index"),
    )
    if err:
        return text, err

    old_start = at + rel_start
    old_end = at + rel_end
    if old_start >= len(plain) or (old and old_end > len(plain)):
        return text, "定位越界，未修改"
    # 替换区间里每个可见字都必须有源下标；唯一的例外是 <br>（BR_SEP），
    # 允许跨它改字，这样在已有换行的单元格里也能连带编辑。
    span = idx[old_start:old_end] if old else []
    if old:
        for k, i in enumerate(span):
            if i < 0 and plain[old_start + k] not in (BR_SEP, LINE_SEP):
                return text, "这段修改跨了行或格式边界，请分小块改"
        pos = [i for i in span if i >= 0]
        if any(pos[k + 1] <= pos[k] for k in range(len(pos) - 1)):
            return text, "这段修改跨了行或格式边界，请分小块改"

    if old:
        positions = [i for i in span if i >= 0]
        if positions:
            raw_start, raw_end = positions[0], positions[-1] + 1
        elif old_start > 0 and idx[old_start - 1] >= 0:
            raw_start = raw_end = idx[old_start - 1] + 1
        elif old_start < len(plain) and idx[old_start] >= 0:
            raw_start = raw_end = idx[old_start]
        else:
            return text, "这段修改落在了不可编辑的位置"
        # old/new 自带行内语法（拖选跨过链接或格式边界）时，可见字下标只覆盖
        # label，必须把替换区间扩到完整结构，否则整段新链接会被塞进 label 里叠成双层。
        # 这样用户可以直接拖选跨链接改写，不必绕开链接一小块一小块地改。
        if _INLINE_STRUCT_RE.search(old_raw) or _INLINE_STRUCT_RE.search(new_raw):
            raw_start, raw_end = _expand_inline_bounds(text, raw_start, raw_end)
        gap = _gap_residual(text[raw_start:raw_end])
        if "<" in gap or ">" in gap or "](" in gap or "://" in gap:
            exp_start, exp_end = _expand_inline_bounds(text, raw_start, raw_end)
            if (exp_start, exp_end) != (raw_start, raw_end):
                raw_start, raw_end = exp_start, exp_end
                gap = _gap_residual(text[raw_start:raw_end])
            if "<" in gap or ">" in gap or "](" in gap or "://" in gap:
                return text, "这段修改跨了链接或标签，请只改文字部分"
    else:
        # 纯插入：紧跟在 before 的最后一个可见字之后，避免被 <br> 或行内标记
        # 甩到下一行/下一个单元格去。
        if old_start > 0 and idx[old_start - 1] >= 0:
            raw_start = raw_end = idx[old_start - 1] + 1
        elif old_start < len(plain) and idx[old_start] >= 0:
            raw_start = raw_end = idx[old_start]
        else:
            return text, "这段修改落在了不可编辑的位置"

    replacement = render_replacement(new_raw)
    result = text[:raw_start] + replacement + text[raw_end:]
    # 纯删除后清掉紧邻的「只剩 <br>」占位行：提示框正文删光时，
    # <br> 在 plain_view 里是独立哨兵，常规差分只删可见字，容易留一个空行
    if not replacement.strip():
        lines = result.splitlines(keepends=True)
        li = 0
        acc = 0
        for i, ln in enumerate(lines):
            if acc + len(ln) > raw_start:
                li = i
                break
            acc += len(ln)
        else:
            li = len(lines) - 1
        for k in range(max(0, li - 1), min(len(lines), li + 3)):
            body = lines[k].rstrip("\r\n").strip()
            if re.fullmatch(r"(?:<br\s*/?>\s*)+", body):
                lines[k] = ""
        result = "".join(lines)
    return result, ""


ADMONITION_TYPES = {
    "note", "quote", "warning", "tip", "info", "example", "question",
    "abstract", "caution", "danger", "success", "failure", "bug",
}


def _block_end(raw_lines: list[str], r: int) -> int:
    """返回第 r 行所在 markdown 块结束后的下一行下标。"""
    line = raw_lines[r].rstrip("\r\n")
    fm = _FENCE_RE.match(line)
    if fm:
        fence = fm.group("fence")
        k = r + 1
        while k < len(raw_lines):
            body = raw_lines[k].strip()
            if body and set(body) == {fence[0]} and len(body) >= len(fence):
                return k + 1
            k += 1
        return len(raw_lines)
    if (re.match(r"^\s*(?:!!!|\?\?\?\+?)", line) or line.lstrip().startswith("|")
            or re.match(r"^\s*(?:[-*+]|\d+[.)])\s+", line)):
        k = r + 1
        while k < len(raw_lines):
            cur = raw_lines[k].rstrip("\r\n")
            if not cur.strip():
                nxt = k + 1
                while nxt < len(raw_lines) and not raw_lines[nxt].strip():
                    nxt += 1
                if nxt < len(raw_lines) and (raw_lines[nxt].startswith(("    ", "\t"))
                                             or raw_lines[nxt].lstrip().startswith("|")):
                    k = nxt
                    continue
                return k
            if cur.startswith(("    ", "\t")) or cur.lstrip().startswith("|"):
                k += 1
                continue
            return k
        return len(raw_lines)
    # 普通段落/标题：连续非空行，遇到新块起点即止
    k = r + 1
    while k < len(raw_lines):
        cur = raw_lines[k].rstrip("\r\n")
        if not cur.strip():
            break
        if (cur.startswith("#") or _FENCE_RE.match(cur)
                or re.match(r"^\s*(?:!!!|\?\?\?\+?)", cur)
                or cur.lstrip().startswith("|") or _HR_RE.match(cur)
                or cur.startswith("<")):
            break
        k += 1
    return k


def _block_start(raw_lines: list[str], r: int) -> int:
    """返回第 r 行所在块的起始行：缩进的提示框正文要归到它的 !!! / ??? 标题行。"""
    at = r
    if not raw_lines[at].startswith(("    ", "\t")):
        return at
    while at > 0 and raw_lines[at].startswith(("    ", "\t")):
        at -= 1
    if at < r and not raw_lines[at].strip():
        at += 1
    return at


def _adm_head_line(indent: str, marker: str, adm_type: str, title: str) -> str:
    title = (title or "").replace("\\", "\\\\").replace('"', '\\"')
    return f'{indent}{marker} {adm_type} "{title}"' if title else f"{indent}{marker} {adm_type}"


def _find_admonition(text: str, edit: dict) -> tuple[int | None, str]:
    """按旧的标记/类型/标题（可选正文首行）唯一定位一条提示框的头行。"""
    old_marker = edit.get("oldMarker") or "!!!"
    old_type = (edit.get("oldType") or "").strip().lower()
    old_title = normalize(edit.get("oldTitle") or "")
    body_anchor = normalize(edit.get("bodyAnchor") or "")
    lines = text.splitlines(keepends=True)
    hits: list[int] = []
    for i, raw in enumerate(lines):
        m = _ADM_HEAD_RE.match(raw.rstrip("\r\n"))
        if not m or m.group("marker") != old_marker or m.group("type").lower() != old_type:
            continue
        title = m.group("title") if m.group("title") is not None else (m.group("title_s") or "")
        title = normalize(title)
        if title != old_title:
            # 主题会给没写标题的提示框补一个默认标题（如 warning → "Warning"），
            # 前端面板读回的就是它；允许空标题与默认标题互相匹配
            default_title = old_type.capitalize()
            if not ((not title and old_title == default_title)
                    or (title == default_title and not old_title)):
                continue
        if body_anchor:
            body = "".join(lines[i + 1:])
            body_plain, _ = plain_view(body)
            if body_anchor not in body_plain:
                continue
        hits.append(i)
    if not hits:
        return None, "源文件里找不到这条提示框（若页面与源文件不同步，请重启预览）"
    if len(hits) > 1:
        return None, f"源文件里有 {len(hits)} 处相同的提示框，无法确定改哪一处"
    return hits[0], ""


def _update_admonition(text: str, edit: dict) -> tuple[str, str]:
    """改写现有提示框的折叠标记、类型与标题；正文归正文的普通差分处理。"""
    marker = edit.get("marker", "!!!")
    if marker not in ("!!!", "???", "???+"):
        return text, "不支持的折叠样式"
    adm_type = (edit.get("type") or "note").strip().lower()
    if adm_type not in ADMONITION_TYPES:
        return text, "不支持的提示框类型"
    r, err = _find_admonition(text, edit)
    if err:
        return text, err
    lines = text.splitlines(keepends=True)
    m = _ADM_HEAD_RE.match(lines[r].rstrip("\r\n"))
    assert m is not None
    eol = "\r\n" if lines[r].endswith("\r\n") else ("\n" if lines[r].endswith("\n") else "")
    lines[r] = _adm_head_line(m.group("indent"), marker, adm_type, edit.get("title") or "") + eol
    return "".join(lines), ""


def _delete_admonition(text: str, edit: dict) -> tuple[str, str]:
    """整条删掉一个提示框（头行 + 属于它的缩进行正文），不留下空标题或空行堆。"""
    r, err = _find_admonition(text, edit)
    if err:
        return text, err
    lines = text.splitlines(keepends=True)
    end = r + 1
    while end < len(lines):
        cur = lines[end].rstrip("\r\n")
        # 缩进的正文行（含只有空白的缩进行）都属于这个提示框
        if cur.startswith(("    ", "\t")):
            end += 1
            continue
        if not cur.strip():
            nxt = end + 1
            while nxt < len(lines) and not lines[nxt].strip() \
                    and not lines[nxt].startswith(("    ", "\t")):
                nxt += 1
            if nxt < len(lines) and lines[nxt].startswith(("    ", "\t")) \
                    and not _ADM_HEAD_RE.match(lines[nxt].rstrip("\r\n")):
                end = nxt
                continue
        break
    out = lines[:r] + lines[end:]
    # 顺带收掉删除处多出来的一行空行（保留原块之间的一个空行即可）
    if r < len(out) and not out[r].strip() and r > 0 and not out[r - 1].strip():
        out.pop(r)
    elif r >= len(out) and len(out) > 1 and not out[-1].strip() and not out[-2].strip():
        out.pop()
    return "".join(out), ""


def _insert_adm_body(text: str, edit: dict) -> tuple[str, str]:
    """往原本没有正文的提示框里写入第一段正文（保持 4 空格缩进）。"""
    body = (edit.get("body") or "").replace("\r\n", "\n").rstrip("\n")
    if not body.strip():
        return text, "请先输入提示内容"
    r, err = _find_admonition(text, edit)
    if err:
        return text, err
    lines = text.splitlines(keepends=True)
    indent = _ADM_HEAD_RE.match(lines[r].rstrip("\r\n")).group("indent") + "    "
    added = [indent + ln + "\n" for ln in body.split("\n")]
    return "".join(lines[:r + 1] + added + lines[r + 1:]), ""


_LIST_LINE_RE = re.compile(
    r"^(?P<indent>[ \t]*)(?P<marker>(?:\d+[.)]|[-*+]))(?P<space>[ \t]+)(?P<body>.*)$"
)


def _apply_list(text: str, edit: dict) -> tuple[str, str]:
    """改写光标所在列表的序号与样式：改起始号 / 转无序 / 去掉序号转正文。

    列表序号是 Markdown 的前缀、也是浏览器 <ol> 自动生成的 marker，都不属于
    可见正文，走不了普通的 text 差分；这里按可见文本定位到对应行，整组连续
    同级列表项一起重写前缀，缩进、原分隔符与行内内容原样保留。
    """
    mode = edit.get("mode")
    if mode not in ("start", "bullet", "plain"):
        return text, "不支持的列表操作"
    start = edit.get("start", 1)
    if mode == "start":
        if not isinstance(start, int) or start < 1 or start > 9999:
            return text, "起始序号需在 1–9999 之间"

    plain, idx = plain_view(text)
    anchor = inline_plain(edit.get("anchor", "")).strip()
    if not anchor:
        return text, "没有找到列表位置"
    hits = _all_hits(plain, anchor)
    if not hits:
        return text, "源文件里找不到这段列表文字"
    # 列表第一项的正文一定独占一行，排除「相同条目二」这类前缀子串命中
    line_hits = [
        p for p in hits
        if (p == 0 or plain[p - 1] == LINE_SEP)
        and (p + len(anchor) == len(plain) or plain[p + len(anchor)] == LINE_SEP)
    ]
    if line_hits:
        hits = line_hits
    ctx = inline_plain(edit.get("context", ""))
    # 与前端 dupIndex 同义：只数完整块原文相同的行，不把「相同条目二」这类前缀算进去
    ctx_hits = [c for c in hits if plain[c:c + len(ctx)] == ctx] if ctx else []
    prev = inline_plain(edit.get("prev", ""))
    nxt = inline_plain(edit.get("next", ""))
    dup = edit.get("dupIndex")
    dup = dup if isinstance(dup, int) else None
    pos = max(
        hits,
        key=lambda p: _score_hit(plain, p, anchor, 0, ctx, ctx_hits, prev, nxt, dup),
    )
    src_pos = idx[pos] if pos < len(idx) else -1
    if src_pos < 0:
        return text, "无法定位列表所在行"

    lines = text.splitlines(keepends=True)
    first = text.count("\n", 0, src_pos)
    if first >= len(lines):
        return text, "无法定位列表所在行"
    m0 = _LIST_LINE_RE.match(lines[first].rstrip("\r\n"))
    if not m0:
        return text, "该处不是列表项"
    indent = m0.group("indent")
    ordered = m0.group("marker")[0].isdigit()
    delim = m0.group("marker")[-1] if ordered else "."

    last = first
    for ln in range(first + 1, len(lines)):
        mm = _LIST_LINE_RE.match(lines[ln].rstrip("\r\n"))
        if not mm or mm.group("indent") != indent:
            break
        if mm.group("marker")[0].isdigit() != ordered:
            break
        last = ln

    for k, ln in enumerate(range(first, last + 1)):
        mm = _LIST_LINE_RE.match(lines[ln].rstrip("\r\n"))
        eol = "\r\n" if lines[ln].endswith("\r\n") else ("\n" if lines[ln].endswith("\n") else "")
        if mode == "start":
            prefix = f"{indent}{start + k}{delim} "
        elif mode == "bullet":
            prefix = f"{indent}- "
        else:
            prefix = indent
        lines[ln] = prefix + mm.group("body") + eol
    return "".join(lines), ""


def _apply_list_line(text: str, edit: dict) -> tuple[str, str]:
    """只改某一行自己的列表序号：顺延上面 / 新建从 1 开始 / 单独指定。

    用可见正文定位到源文件行号；改写这一行的列表前缀，并在紧接上一条
    列表项时补一个空行隔断连续编号，其它行一律不动。
    """
    mode = edit.get("mode")
    if mode not in ("continue", "new", "custom"):
        return text, "不支持的列表操作"
    plain, idx = plain_view(text)
    anchor = inline_plain(edit.get("anchor", "")).strip()
    if not anchor:
        return text, "没有找到列表位置"
    hits = _all_hits(plain, anchor)
    if not hits:
        return text, "源文件里找不到这段列表文字"
    line_hits = [
        p for p in hits
        if (p == 0 or plain[p - 1] == LINE_SEP)
        and (p + len(anchor) == len(plain) or plain[p + len(anchor)] == LINE_SEP)
    ]
    if line_hits:
        hits = line_hits
    ctx = inline_plain(edit.get("context", ""))
    ctx_hits = [c for c in hits if plain[c:c + len(ctx)] == ctx] if ctx else []
    prev = inline_plain(edit.get("prev", ""))
    nxt = inline_plain(edit.get("next", ""))
    dup = edit.get("dupIndex")
    dup = dup if isinstance(dup, int) else None
    pos = max(
        hits,
        key=lambda p: _score_hit(plain, p, anchor, 0, ctx, ctx_hits, prev, nxt, dup),
    )
    src_pos = idx[pos] if pos < len(idx) else -1
    if src_pos < 0:
        return text, "无法定位列表所在行"

    lines = text.splitlines(keepends=True)
    first = text.count("\n", 0, src_pos)
    if first >= len(lines):
        return text, "无法定位列表所在行"
    m0 = _LIST_LINE_RE.match(lines[first].rstrip("\r\n"))
    if m0:
        indent = m0.group("indent")
        ordered = m0.group("marker")[0].isdigit()
        delim = m0.group("marker")[-1] if ordered else "."
        body = m0.group("body")
    else:
        # 普通正文行也可以直接「顺延上面的序号」变成列表项，不必先手动补 `1. `
        raw = lines[first].rstrip("\r\n")
        indent = re.match(r"^[ \t]*", raw).group(0)
        body = raw[len(indent):]
        delim = "."
        if not body.strip():
            return text, "这一行是空的，先写正文再设置序号"

    if mode == "custom":
        number = edit.get("number")
        if not isinstance(number, int) or number < 1 or number > 9999:
            return text, "序号需在 1–9999 之间"
    elif mode == "new":
        number = 1
    else:  # continue：往前找最近的同一缩进有序列表项 +1
        number = 1
        for ln in range(first - 1, -1, -1):
            mm = _LIST_LINE_RE.match(lines[ln].rstrip("\r\n"))
            if mm and mm.group("indent") == indent and mm.group("marker")[0].isdigit():
                number = int(mm.group("marker")[:-1]) + 1
                break

    eol = "\r\n" if lines[first].endswith("\r\n") else ("\n" if lines[first].endswith("\n") else "")
    out = lines[:first]
    if out and _LIST_LINE_RE.match(out[-1].rstrip("\r\n")):
        out.append("\n")
    out.append(f"{indent}{number}{delim} {body}{eol}")
    out.extend(lines[first + 1:])
    return "".join(out), ""


# ── 段落转列表 & 文字对齐 ─────────────────────────────────────────────────

_ALIGN_STYLE = {
    "left": "text-align: left;",
    "center": "text-align: center;",
    "right": "text-align: right;",
    "justify": "text-align: justify;",
    "distribute": "text-align: justify; text-align-last: justify;",
}
# 图片 caption 块生成的 <figure> 自带 width: fit-content; margin: 1em auto; text-align: center，
# 只给内部 <p> 写 text-align 无法让整个「框」靠左/靠右，必须把样式写到 <figure> 上。
_FIG_ALIGN_STYLE = {
    "left": "width: 100%; margin: 1em 0; text-align: left;",
    "center": "",
    "right": "width: 100%; margin: 1em 0; text-align: right;",
    "justify": "width: 100%; margin: 1em 0; text-align: justify;",
    "distribute": "width: 100%; margin: 1em 0; text-align: justify; text-align-last: justify;",
}
_FIG_CAPTION_RE = re.compile(r"^([ \t]*)\/{3}\s*caption\b")
_ATTR_LINE_RE = re.compile(r"^(?P<indent>[ \t]*)\{:\s*(?P<attrs>[^}]*)\}\s*$")
_TEXT_ALIGN_PROP_RE = re.compile(r"text-align\s*:\s*[a-zA-Z-]+", re.I)
_HEAD_ATTR_INLINE_RE = re.compile(r"\s*\{(?P<inner>[^}]*)\}\s*$")
_HEAD_STYLE_RE = re.compile(r"""\s*style\s*=\s*(?:"[^"]*"|'[^']*')""", re.I)


def _para_lines_end(lines: list[str], r: int) -> int:
    """普通段落 / 列表项 / 提示框正文这一小块的结束行（不含）。"""
    cur = lines[r].rstrip("\r\n")
    indent = re.match(r"^[ \t]*", cur).group(0)
    quote = cur.lstrip().startswith(">")
    end = r + 1
    while end < len(lines):
        ln = lines[end].rstrip("\r\n")
        if (not ln.strip() or re.match(r"^[ \t]*\{:", ln)
                or _FIG_CAPTION_RE.match(ln) or ln.strip() == "///"):
            break
        if re.match(r"^[ \t]*", ln).group(0) != indent:
            break
        body = ln[len(indent):]
        if quote:
            if not body.startswith(">"):
                break
        else:
            if (body.startswith("#") or body.startswith(">") or _FENCE_RE.match(ln)
                    or re.match(r"^(?:!!!|\?\?\?\+?)\s", body)
                    or body.lstrip().startswith("|") or _HR_RE.match(body)
                    or _LIST_LINE_RE.match(ln)):
                break
        end += 1
    return end


def _set_line_align(lines: list[str], r: int, align: str, heading: bool = False,
                    attr_indent: int = 0) -> None:
    """用 attr_list 给单个块设对齐；left 显式写 text-align: left，覆盖父级居中。"""
    style = _ALIGN_STYLE.get(align, "")
    eol = "\r\n" if lines[r].endswith("\r\n") else ("\n" if lines[r].endswith("\n") else "")
    raw = lines[r].rstrip("\r\n")
    if heading:
        m = _HEAD_ATTR_INLINE_RE.search(raw)
        inner = _HEAD_STYLE_RE.sub("", m.group("inner") if m else "").strip()
        if style:
            inner = (inner + " " if inner else "") + 'style="' + style + '"'
        raw = (raw[:m.start()] if m else raw) + (" { " + inner + " }" if inner else "")
        lines[r] = raw + eol
        return
    end = _para_lines_end(lines, r)
    indent = (" " * attr_indent if attr_indent > 0
              else re.match(r"^[ \t]*", raw).group(0))
    if end < len(lines):
        m = _ATTR_LINE_RE.match(lines[end].rstrip("\r\n"))
        if m and _TEXT_ALIGN_PROP_RE.search(m.group("attrs")):
            eol_attr = "\r\n" if lines[end].endswith("\r\n") else "\n"
            if style:
                lines[end] = indent + '{: style="' + style + '" }' + eol_attr
            else:
                lines.pop(end)
            return
    if style:
        lines.insert(end, indent + '{: style="' + style + '" }' + eol)


def _apply_figure_align(lines: list[str], r: int, align: str) -> bool:
    """把对齐样式写进 caption 块的 YAML attrs（作用于生成的 <figure>）。

    返回 True 表示 r 行确实属于一个 caption 块并已处理，无需再写 <p> 的 attr_list。
    """
    cap = -1
    for k in range(r + 1, min(len(lines), r + 12)):
        s = lines[k].rstrip("\r\n")
        if not s.strip():
            continue
        m = _FIG_CAPTION_RE.match(s)
        if not m:
            break
        cap = k
        break
    if cap < 0:
        return False
    cap_indent = _FIG_CAPTION_RE.match(lines[cap].rstrip("\r\n")).group(1)
    attrs_indent = cap_indent + "    "
    style_indent = attrs_indent + "  "
    eol = "\r\n" if lines[cap].endswith("\r\n") else "\n"
    style = _FIG_ALIGN_STYLE.get(align, "")
    attrs_line = -1
    style_line = -1
    for k in range(cap + 1, len(lines)):
        s = lines[k].rstrip("\r\n")
        if s.strip() == "///":
            break
        if not s.strip():
            break
        if s.startswith(attrs_indent) and re.match(r"^attrs\s*:\s*$", s.strip()):
            attrs_line = k
        if s.startswith(style_indent) and re.match(r"^style\s*:", s.strip()):
            style_line = k
    if style:
        if style_line >= 0:
            lines[style_line] = style_indent + 'style: "' + style + '"' + (
                "\r\n" if lines[style_line].endswith("\r\n") else "\n"
            )
        elif attrs_line >= 0:
            lines.insert(attrs_line + 1, style_indent + 'style: "' + style + '"' + eol)
        else:
            lines.insert(cap + 1, attrs_indent + "attrs:" + eol)
            lines.insert(cap + 2, style_indent + 'style: "' + style + '"' + eol)
    else:
        if style_line >= 0:
            lines.pop(style_line)
            if attrs_line >= 0 and attrs_line < style_line:
                # 若 attrs 块已空，把整段 attrs 一起删掉
                a_end = attrs_line + 1
                while a_end < len(lines) and lines[a_end].startswith(style_indent):
                    a_end += 1
                if a_end == attrs_line + 1:
                    lines.pop(attrs_line)
    return True


def _apply_caption(text: str, edit: dict) -> tuple[str, str]:
    """往原本可见文字为空的图注（`<hr>` 占位或空 `/// caption`）里写小字。

    前端把 `<hr>` 序列化成空串，文本差分没有定位串，因此带图片文件名来定位
    紧跟其后的 `/// caption` 块，把占位内容（如 `****`）替换成新图注。
    """
    name = (edit.get("anchor", "") or "").strip()
    body = render_replacement(edit.get("body", "") or "")
    if not name:
        return text, "找不到这张图，没法写入图下小字"
    lines = text.splitlines(keepends=True)
    img_line = -1
    for i, ln in enumerate(lines):
        if name in ln and ("![" in ln or "assets/img/" in ln):
            img_line = i
            break
    if img_line < 0:
        return text, "源文件里找不到这张图"

    cap = -1
    cap_indent = ""
    for k in range(img_line + 1, min(len(lines), img_line + 14)):
        s = lines[k].rstrip("\r\n")
        m = _FIG_CAPTION_RE.match(s)
        if m:
            cap, cap_indent = k, m.group(1)
            break
        if s.strip() and not s.strip().startswith("///"):
            break
    if cap < 0:
        return text, "这张图还没有图下小字块"

    end = cap + 1
    while end < len(lines) and lines[end].rstrip("\r\n").strip() != "///":
        end += 1
    if end >= len(lines):
        return text, "图下小字块没有结束标记"

    eol = "\r\n" if lines[cap].endswith("\r\n") else "\n"
    attrs_indent = cap_indent + "    "
    keep = [
        ln for ln in lines[cap + 1:end]
        if ln.rstrip("\r\n").startswith(attrs_indent)
        and (re.match(r"^attrs\s*:\s*$", ln.strip())
             or re.match(r"^style\s*:", ln.strip()))
    ]
    # 图注正文与 `/// caption` 同级缩进；只有 YAML attrs 才需要多缩进一层，
    # 正文多缩进 4 空格会让 zensical 认不出 caption 块，整段退化成普通 <p>
    content_indent = cap_indent
    written = "".join(
        (content_indent + bl if bl.strip() else "") + eol
        for bl in body.split("\n")
    )
    lines[cap + 1:end] = keep + [written]
    return "".join(lines), ""


def _apply_caption_add(text: str, edit: dict) -> tuple[str, str]:
    """给原本没有 `/// caption` 块的图片新增一个图下小字块。

    与 `_apply_caption` 共用图片名定位；若右侧已有 caption 块则直接改写，
    否则插在图片行（及其紧随的 `{: ... }` 属性行）之后，缩进与图片行一致。
    """
    name = (edit.get("anchor", "") or "").strip()
    body = render_replacement(edit.get("body", "") or "").strip()
    if not name:
        return text, "找不到这张图，没法插入图下小字"
    lines = text.splitlines(keepends=True)
    img_line = -1
    for i, ln in enumerate(lines):
        if name in ln and ("![" in ln or "assets/img/" in ln):
            img_line = i
            break
    if img_line < 0:
        return text, "源文件里找不到这张图"
    for k in range(img_line + 1, min(len(lines), img_line + 14)):
        if _FIG_CAPTION_RE.match(lines[k].rstrip("\r\n")):
            return _apply_caption(text, edit)
    if not body:
        return text, ""
    cap_indent = re.match(r"^[ \t]*", lines[img_line]).group(0)
    insert_at = img_line + 1
    # 图片块的属性行（如 `{: style="text-align: center;" }`）属于图片本身，
    # caption 必须排在它后面，否则 attr_list 会错挂到 caption 上。
    while insert_at < len(lines):
        s = lines[insert_at].rstrip("\r\n")
        if _ATTR_LINE_RE.match(s) and s.startswith(cap_indent):
            insert_at += 1
            continue
        break
    eol = "\r\n" if lines[img_line].endswith("\r\n") else "\n"
    cap = (cap_indent + "/// caption" + eol
           + "".join((cap_indent + bl if bl.strip() else "") + eol for bl in body.split("\n"))
           + cap_indent + "///" + eol)
    lines.insert(insert_at, cap)
    return "".join(lines), ""


_STANDALONE_BR_RE = re.compile(r"^[ \t]*(?:<br\s*/?>\s*)+$")


def _apply_delete_empty_p(text: str, edit: dict) -> tuple[str, str]:
    """删掉编辑态里一个空白横行对应的源码行。

    页面上的 `<p><br></p>` 空行来自源码里独立成行的 `<br>`（plain_view 里是
    BR_SEP 哨兵，没有源下标，普通文本差分定位不到）。按前后相邻块的原文
    （prev / next）给每个候选 `<br>` 行打分，命中后整行删除。
    """
    lines = text.splitlines(keepends=True)
    cands = []
    pos = 0
    for i, ln in enumerate(lines):
        if _STANDALONE_BR_RE.match(ln.rstrip("\r\n")):
            cands.append((i, len(plain_view(text[:pos])[0])))
        pos += len(ln)
    if not cands:
        return text, "源文件里没有可删除的空行"
    prev = normalize(edit.get("prev", ""))
    nxt = normalize(edit.get("next", ""))
    plain = plain_view(text)[0]
    best = None
    for li, off in cands:
        score = 0
        if prev:
            k = plain.rfind(prev, 0, off + 1)
            if k >= 0 and off - k <= 600:
                score += 100 - min(99, (off - k) // 10)
        if nxt:
            q = plain.find(nxt, off + 2)
            if q >= 0 and q - off <= 600:
                score += 100 - min(99, (q - off) // 10)
        if best is None or score > best[0]:
            best = (score, li)
    if best is None or best[0] <= 0:
        if len(cands) == 1:
            best = (1, cands[0][0])
        else:
            return text, "没找到这一空行，请刷新页面后重试"
    li = best[1]
    lines.pop(li)
    # 删掉整行后若相邻两行都是空行，合并成一个，避免留下多余空档
    if 0 < li < len(lines) and not lines[li - 1].strip() and not lines[li].strip():
        lines.pop(li)
    return "".join(lines), ""


def _apply_align(text: str, edit: dict) -> tuple[str, str]:
    """左/中/右/两端/分散对齐，按 Markdown 的 attr_list 写回块属性。"""
    align = edit.get("align", "left")
    if align not in _ALIGN_STYLE:
        return text, "不支持的对齐方式"
    full_raw, fm, r, err = _locate_plain_line(text, edit)
    if err:
        return text, err
    lines = full_raw[fm:]
    if edit.get("figureAlign") and _apply_figure_align(lines, r, align):
        # 清掉旧版在 <p> 上写的 text-align 属性行，避免切回「中」时残留
        if (r + 1 < len(lines) and lines[r + 1].startswith("    ")
                and _ATTR_LINE_RE.match(lines[r + 1].rstrip("\r\n"))
                and _TEXT_ALIGN_PROP_RE.search(lines[r + 1])):
            lines.pop(r + 1)
        return "".join(full_raw[:fm]) + "".join(lines), ""
    heading = bool(re.match(r"^[ \t]*#{1,6}\s+", lines[r].rstrip("\r\n")))
    attr_indent = edit.get("attrIndent")
    attr_indent = attr_indent if isinstance(attr_indent, int) and attr_indent > 0 else 0
    if edit.get("allItems") and not heading:
        indent = re.match(r"^[ \t]*", lines[r].rstrip("\r\n")).group(0)
        k = r
        while k < len(lines):
            m = _LIST_LINE_RE.match(lines[k].rstrip("\r\n"))
            if not m or m.group("indent") != indent:
                break
            _set_line_align(lines, k, align, attr_indent=attr_indent)
            k += 1
            if k < len(lines) and _ATTR_LINE_RE.match(lines[k].rstrip("\r\n")):
                k += 1
    else:
        _set_line_align(lines, r, align, heading=heading, attr_indent=attr_indent)
    return "".join(full_raw[:fm]) + "".join(lines), ""


def _convert_list(text: str, edit: dict) -> tuple[str, str]:
    """把当前正文段落改写成列表（每行一项），保留缩进与行内语法。"""
    mode = edit.get("mode", "decimal")
    if mode not in ("decimal", "bullet"):
        return text, "不支持的列表样式"
    start = edit.get("start", 1)
    if not isinstance(start, int) or start < 1 or start > 9999:
        return text, "起始序号需在 1–9999 之间"
    items = [ln.strip() for ln in (edit.get("body") or "").replace("\r\n", "\n").split("\n")]
    items = [ln for ln in items if ln]
    if not items:
        return text, "请至少输入一项列表内容"
    full_raw, fm, r, err = _locate_plain_line(text, edit)
    if err:
        return text, err
    lines = full_raw[fm:]
    end = _para_lines_end(lines, r)
    indent = re.match(r"^[ \t]*", lines[r].rstrip("\r\n")).group(0)
    eol = "\r\n" if lines[r].endswith("\r\n") else ("\n" if lines[r].endswith("\n") else "")
    new_lines = [
        indent + (f"{start + k}. " if mode == "decimal" else "- ") + ln + eol
        for k, ln in enumerate(items)
    ]
    lines[r:end] = new_lines
    return "".join(full_raw[:fm]) + "".join(lines), ""


def _locate_plain_line(text: str, edit: dict) -> tuple[list[str], int, int, str]:
    """按可见正文（含前后邻居与 dupIndex）定位源文件行号。

    返回 ``(full_raw, fm, r, err)``，其中 ``r`` 是 ``full_raw[fm:]`` 里的下标，
    与 ``plain_view`` 的行号一一对应。
    """
    anchor = normalize(edit.get("anchor", ""))
    if not anchor:
        return [], 0, -1, "没有可插入的位置，请先点进一个正文段落"
    full_raw = text.splitlines(keepends=True)
    plain, _ = plain_view(text)
    plain_lines = plain.splitlines(keepends=True)
    fm = 0
    if full_raw and full_raw[0].startswith("---"):
        fm = 1
        while fm < len(full_raw) and full_raw[fm].strip() != "---":
            fm += 1
        fm += 1
    raw_lines = full_raw[fm:]
    if len(raw_lines) != len(plain_lines):
        return [], 0, -1, "页面与源文件结构不一致，请重启预览后再试"

    plain_norm = [normalize(pl.rstrip("\n")) for pl in plain_lines]
    # 一个 DOM 块可能含源码软换行（如第 5 条 templates 段占两行），前端序列化出的
    # anchor 带 \n，在 plain_view 里对应连续多行；逐行比对比中不了，要按连续行窗口匹配。
    parts = anchor.split("\n")
    span = len(parts)
    if span > 1:
        hits = [i for i in range(len(plain_norm) - span + 1)
                if plain_norm[i:i + span] == parts]
    else:
        hits = [i for i, pl in enumerate(plain_norm) if pl == anchor]
    if not hits:
        return [], 0, -1, "源文件里找不到这段正文（若页面与源文件不同步，请重启预览）"
    if len(hits) > 1:
        prev_txt = normalize(edit.get("prev", ""))
        next_txt = normalize(edit.get("next", ""))
        dup = edit.get("dupIndex")
        prev_parts = prev_txt.split("\n") if prev_txt else []
        next_parts = next_txt.split("\n") if next_txt else []

        def _ctx_score(i: int) -> int:
            s = 0
            if prev_parts:
                p = len(prev_parts)
                for j in range(i - p, max(-1, i - 5), -1):
                    if j >= 0 and plain_norm[j:j + p] == prev_parts:
                        s += 10
                        break
            if next_parts:
                n = len(next_parts)
                for j in range(i + span, min(len(plain_norm) - n + 1, i + span + 4)):
                    if plain_norm[j:j + n] == next_parts:
                        s += 10
                        break
            return s

        best = max(_ctx_score(i) for i in hits)
        hits = [i for i in hits if _ctx_score(i) == best]
        if isinstance(dup, int) and 0 <= dup < len(hits):
            hits = [hits[dup]]
    if len(hits) > 1:
        return [], 0, -1, f"源文件里有 {len(hits)} 处相同正文，无法确定位置"
    return full_raw, fm, hits[0], ""


def _apply_selection_copybox(text: str, edit: dict) -> tuple[str, str]:
    """把正文里扩选的一段文字**就地**换成行内一键复制框。

    语法 `` `TEXT`{: .ts-copybox-inline } ``（pymdownx.inlinehilite + attr_list），
    渲染成「文字 + 复制图标」的紧凑小块；前后文字留在同一段同一行，不拆段、
    不强制换行。before / old / after 是前端对原段落做的差分（old 即被选中文字，
    空串表示未扩选、在光标处插入占位框）。
    """
    before = (edit.get("before", "") or "").replace("\r\n", "\n")
    old_raw = (edit.get("old", "") or "").replace("\r\n", "\n")
    after = (edit.get("after", "") or "").replace("\r\n", "\n")
    body = (edit.get("body", "") or "").replace("\r\n", "\n").strip("\n")
    if not body.strip():
        return text, "复制框内容不能为空"
    if "\n" in body:
        return text, "行内复制框只支持单行文字"
    needle, rel_start, rel_end = inline_plain_segments([before, old_raw, after])
    old = needle[rel_start:rel_end]
    context = normalize(edit.get("context", ""))
    plain, idx = plain_view(text)
    at, err = _locate(
        plain, needle, context,
        before_len=rel_start,
        prev=edit.get("prev", ""), nxt=edit.get("next", ""),
        dup_index=edit.get("dupIndex"), hit_index=edit.get("_hit_index"),
    )
    if err:
        return text, err
    old_start, old_end = at + rel_start, at + rel_end
    span = idx[old_start:old_end]
    positions = [i for i in span if i >= 0]

    if not old.strip():
        # 未扩选：在光标处（before 之后、after 之前）就地插入占位框
        pos = at + rel_start
        if pos > 0 and pos - 1 < len(idx) and idx[pos - 1] >= 0:
            raw_start = raw_end = idx[pos - 1] + 1
        elif pos < len(idx) and idx[pos] >= 0:
            raw_start = raw_end = idx[pos]
        elif positions:
            raw_start = raw_end = positions[0]
        else:
            near = [i for i in idx[at:at + max(1, len(needle))] if i >= 0]
            if not near:
                return text, "这段选中文字无法定位，请重试"
            raw_start = raw_end = near[-1] + 1
    else:
        if not positions:
            return text, "这段选中文字无法定位，请重试"
        raw_start, raw_end = positions[0], positions[-1] + 1
        # 无条件扩到完整行内结构：选区落在已有复制框 / 行内代码 / 链接的文字上时，
        # 可见字下标只覆盖内部文字，直接替换会把外层的 `…`{: .ts-copybox-inline }
        # 留在原地，叠出双重围栏。_expand_inline_bounds 对普通正文是空操作。
        raw_start, raw_end = _expand_inline_bounds(text, raw_start, raw_end)
        gap = _gap_residual(text[raw_start:raw_end])
        if "<" in gap or ">" in gap or "](" in gap or "://" in gap:
            return text, "这段选中文字跨了链接或标签，请缩小选区"

    # 正文自带反引号时加长围栏；首尾空格或反引号时补空格（CommonMark 行内代码规则）
    ticks = max((len(m.group(0)) for m in re.finditer(r"`+", body)), default=0)
    tick = "`" * (ticks + 1)
    pad = " " if (body.startswith("`") or body.endswith("`")
                  or body.startswith(" ") or body.endswith(" ")) else ""
    replacement = f"{tick}{pad}{body}{pad}{tick}{{: .ts-copybox-inline }}"
    result = text[:raw_start] + replacement + text[raw_end:]
    if result and not result.endswith("\n"):
        result += "\n"
    return result, ""


def _insert_block(text: str, edit: dict) -> tuple[str, str]:
    """在指定正文块前/后插入一段 Markdown（普通段落，或 !!! / ??? / ???+ 提示框）。"""
    placement = "before" if edit.get("placement") == "before" else "after"
    if edit.get("kind") == "admonition":
        adm_type = (edit.get("type") or "note").strip().lower()
        if adm_type not in ADMONITION_TYPES:
            return text, "不支持的提示框类型"
        marker = edit.get("marker", "!!!")
        if marker not in ("!!!", "???", "???+"):
            return text, "不支持的折叠样式"
        title = edit.get("title") or ""
        body = (edit.get("body") or "    在这里写提示内容。").replace("\r\n", "\n")
        head = _adm_head_line("", marker, adm_type, title)
        block_lines = [head + "\n"] + [ln + "\n" for ln in body.split("\n")]
    else:
        body = (edit.get("body") or "").replace("\r\n", "\n").rstrip("\n")
        if not body.strip():
            return text, "请先输入要插入的正文内容"
        block_lines = [ln + "\n" for ln in body.split("\n")]

    full_raw, fm, r, err = _locate_plain_line(text, edit)
    if err:
        return text, err
    raw_lines = full_raw[fm:]
    # 锚点跨源码软换行时占连续多行，「插在之后」要落在整个块末尾，别把软换行拆成两段
    anchor_span = len(normalize(edit.get("anchor", "")).split("\n"))

    # 锚点是列表项首行时，插在「之后」必须带上列表项的续行缩进（通常 4 空格），
    # 否则顶格插入的图片/段落会跳出列表，把 <li> 连同后面的 /// caption 拆散。
    indent = ""
    if placement == "after" and r < len(raw_lines):
        line_r = raw_lines[r].rstrip("\r\n")
        if re.match(r"^\s*(?:[-*+]|\d+[.)])\s+", line_r):
            indent = "    "
            for k in range(r + 1, min(len(raw_lines), r + 16)):
                cur = raw_lines[k].rstrip("\r\n")
                if not cur.strip():
                    continue
                m_cont = re.match(r"^([ \t]+)\S", cur)
                if m_cont and not re.match(r"^\s*(?:[-*+]|\d+[.)])\s+", cur):
                    indent = m_cont.group(1)
                break
        else:
            indent = re.match(r"^[ \t]*", line_r).group(0)
    if indent:
        block_lines = [indent + ln if ln.strip() else ln for ln in block_lines]

    if placement == "before":
        at = _block_start(raw_lines, r)
        while at > 0 and not raw_lines[at - 1].strip():
            at -= 1
        prefix, suffix = raw_lines[:at], raw_lines[at:]
        new_lines = prefix + ["\n"] + block_lines + ["\n"] + suffix
    else:
        end = _block_end(raw_lines, min(r + anchor_span - 1, len(raw_lines) - 1))
        # prefix 尾部不留空行，空行统一由下面补一个，避免插出两个空行
        while end > 0 and not raw_lines[end - 1].strip():
            end -= 1
        prefix, suffix = raw_lines[:end], raw_lines[end:]
        new_lines = prefix + ["\n"] + block_lines
        if suffix and suffix[0].strip():
            new_lines += ["\n"]
        new_lines += suffix
    return "".join(full_raw[:fm]) + "".join(new_lines), ""


# ── 统一图片库：docs/assets/img/ ──────────────────────────────────────────

def _check_img_name(name: str) -> str:
    name = (name or "").strip()
    if not IMG_NAME_RE.match(name) or "/" in name or "\\" in name:
        raise ValueError("图片名不合法（只允许字母/数字/点/横杠/下划线，扩展名限 png/jpg/jpeg/webp/gif）")
    return name


def image_refs(name: str) -> int:
    """统计全站 content/ 里引用 ../assets/img/<name> 的次数（所有语言/版本）。"""
    needle = ("../assets/img/" + _check_img_name(name)).encode("utf-8")
    count = 0
    for path in CONTENT.rglob("*.md"):
        count += path.read_bytes().count(needle)
    return count


def list_images() -> dict:
    """返回统一图片库的清单与下一个顺延编号。"""
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    # 一次性读完 content/，避免每张图都把 33 篇源文件重读一遍
    corpus = b"\n".join(p.read_bytes() for p in CONTENT.rglob("*.md"))
    items = []
    max_num = 0
    width = 3
    for path in IMG_DIR.iterdir():
        if not path.is_file() or not IMG_NAME_RE.match(path.name):
            continue
        stem = path.stem
        if stem.isdigit():
            max_num = max(max_num, int(stem))
            width = max(width, len(stem))
        refs = corpus.count(("../assets/img/" + path.name).encode("utf-8"))
        items.append({"name": path.name, "size": path.stat().st_size, "refs": refs})
    def sort_key(it):
        s = Path(it["name"]).stem
        return (0, int(s), it["name"]) if s.isdigit() else (1, 0, it["name"])
    items.sort(key=sort_key)
    return {"images": items, "dir": "docs/assets/img",
            "next": f"{max_num + 1:0{width}d}.png"}


def save_image(name: str, data_b64: str, overwrite: bool = False) -> dict:
    """把前端上传的图片写进统一图片库，默认按编号顺延命名。"""
    name = _check_img_name(name)
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    dest = IMG_DIR / name
    if dest.exists() and not overwrite:
        raise ValueError(f"图片 {name} 已存在，请换一个名字")
    raw = base64.b64decode(data_b64 or "", validate=True)
    if not raw or len(raw) > 20 * 1024 * 1024:
        raise ValueError("图片为空或超过 20 MB")
    # 原子写盘，别让热更新看到半截文件
    tmp = IMG_DIR / (name + ".tmp")
    with tmp.open("wb") as fh:
        fh.write(raw)
    os.replace(tmp, dest)
    return {"ok": True, "name": name, "url": "/assets/img/" + name,
            "size": len(raw), "refs": 0}


def delete_image(name: str) -> dict:
    """仅在全站已无引用时删除图片文件。"""
    name = _check_img_name(name)
    n = image_refs(name)
    if n:
        return {"ok": False, "deleted": False, "refs": n,
                "error": f"该图片还有 {n} 处引用，文件未删除"}
    path = IMG_DIR / name
    if not path.is_file():
        return {"ok": True, "deleted": False, "refs": 0}
    path.unlink()
    return {"ok": True, "deleted": True, "refs": 0}


def _edit_needle(item: dict) -> tuple[str, int, bool]:
    """返回 (needle, before 的可见长度, 是否代码块原文)。"""
    if item.get("kind") == "code":
        before = (item.get("before", "") or "").replace("\r\n", "\n")
        old = (item.get("old", "") or "").replace("\r\n", "\n")
        after = (item.get("after", "") or "").replace("\r\n", "\n")
        return before + old + after, len(before), True
    needle, rel_start, _ = inline_plain_segments(
        [item.get("before", ""), item.get("old", "") or "", item.get("after", "")]
    )
    return needle, rel_start, False


def _plan_hits(edits: list[dict], plain: str) -> None:
    """按 DOM 顺序给同一批文本编辑做全局单调对齐，写入每条的 _hit_index。

    编辑块在页面上的先后顺序与源文件一致，因此它们落在 plain 里的命中位置
    必须严格递增。把所有候选做一次动态规划，就能在「4 处相同文字同时被改」
    这类场景下按顺序一一对应，而不是逐条各猜各的。
    """
    items = []
    for e in edits:
        if not isinstance(e, dict):
            continue
        kind = e.get("kind")
        if kind in ("insert", "admonition", "admonition-update", "adm-body"):
            continue
        if kind == "cell" and not (e.get("old") or ""):
            continue
        if (e.get("old", "") or "") == (e.get("new", "") or ""):
            continue
        if not isinstance(e.get("order"), int) or e["order"] < 0:
            continue
        items.append(e)
    if len(items) < 2:
        return
    items.sort(key=lambda e: e["order"])

    cands: list[list[tuple[int, int, int]]] = []
    for e in items:
        needle, before_len, raw = _edit_needle(e)
        hits = _all_hits(plain, needle)
        ctx = (e.get("context") or "") if raw else normalize(e.get("context", ""))
        ctx_hits = _block_hits(plain, ctx)
        prev = (e.get("prev") or "") if raw else normalize(e.get("prev", ""))
        nxt = (e.get("next") or "") if raw else normalize(e.get("next", ""))
        dup = e.get("dupIndex")
        dup = dup if isinstance(dup, int) else None
        cands.append([
            (i, _score_hit(plain, p, needle, before_len, ctx, ctx_hits, prev, nxt, dup), p)
            for i, p in enumerate(hits)
        ])
    if any(not c for c in cands):
        return

    dp: list[list[int | None]] = []
    par: list[list[int]] = []
    for i, cl in enumerate(cands):
        cur_dp: list[int | None] = []
        cur_par: list[int] = []
        for j, (_, sc, pos) in enumerate(cl):
            if i == 0:
                cur_dp.append(sc)
                cur_par.append(-1)
            else:
                best, bp = None, -1
                for k, psc in enumerate(dp[i - 1]):
                    if psc is None or cands[i - 1][k][2] >= pos:
                        continue
                    if best is None or psc > best:
                        best, bp = psc, k
                cur_dp.append(None if best is None else best + sc)
                cur_par.append(bp)
        dp.append(cur_dp)
        par.append(cur_par)

    last = max(range(len(dp[-1])),
               key=lambda j: dp[-1][j] if dp[-1][j] is not None else -10 ** 18)
    if dp[-1][last] is None:
        return
    j = last
    for i in range(len(items) - 1, -1, -1):
        items[i]["_hit_index"] = cands[i][j][0]
        j = par[i][j]
        if j < 0:
            break


def apply_edits(source_rel: str, edits: list[dict], delete_img: dict | None = None) -> dict:
    """把一组差分原子地写回同一个 content/ 源文件，可选顺带清掉无引用的图片文件。"""
    try:
        path = resolve_source(source_rel)
    except (ValueError, FileNotFoundError) as exc:
        return {"ok": False, "error": str(exc), "results": []}

    original = path.read_text(encoding="utf-8")
    current = original
    results: list[dict] = [{"ok": True, "error": ""}] * len(edits)
    structural = ("insert", "admonition", "admonition-update", "admonition-delete", "adm-body",
                  "list", "list-convert", "list-line", "align", "caption", "caption-add",
                  "selection-copybox", "delete-empty-p")
    text_indices: list[int] = []

    # ① 结构性编辑先按原顺序应用
    for idx, item in enumerate(edits):
        if not isinstance(item, dict):
            continue
        kind = item.get("kind")
        if kind in structural:
            if kind == "caption":
                current, err = _apply_caption(current, item)
            elif kind == "caption-add":
                current, err = _apply_caption_add(current, item)
            elif kind in ("admonition", "insert"):
                current, err = _insert_block(current, item)
            elif kind == "admonition-update":
                current, err = _update_admonition(current, item)
            elif kind == "admonition-delete":
                current, err = _delete_admonition(current, item)
            elif kind == "list":
                current, err = _apply_list(current, item)
            elif kind == "list-convert":
                current, err = _convert_list(current, item)
            elif kind == "list-line":
                current, err = _apply_list_line(current, item)
            elif kind == "align":
                current, err = _apply_align(current, item)
            elif kind == "selection-copybox":
                current, err = _apply_selection_copybox(current, item)
            elif kind == "delete-empty-p":
                current, err = _apply_delete_empty_p(current, item)
            else:
                current, err = _insert_adm_body(current, item)
            results[idx] = {"ok": not err, "error": err}
        else:
            text_indices.append(idx)

    # ② 基于当前文本做全局顺序对齐，消解重复文字的歧义
    text_edits = [edits[i] for i in text_indices]
    plain, _ = plain_view(current)
    _plan_hits(text_edits, plain)

    # ③ 文本编辑按文档顺序倒序应用：先改后面的，前面的命中序号不会漂移
    ordered = sorted(
        zip(text_indices, text_edits),
        key=lambda pair: pair[1].get("order", -1)
        if isinstance(pair[1].get("order"), int) else -1,
        reverse=True,
    )
    for idx, item in ordered:
        kind = item.get("kind")
        if kind == "code":
            current, err = _apply_code(current, item)
        elif kind == "cell" and not (item.get("old") or ""):
            current, err = _apply_cell(current, item)
        else:
            current, err = _apply_one(current, item)
        results[idx] = {"ok": not err, "error": err}

    failed = [r["error"] for r in results if not r["error"] == ""]
    if failed:
        # 整批放弃：不写半截改动。把失败差分落到本地诊断文件，便于复现定位
        # （只写在 tools/preview/，不进 content/，也不影响线上站点）。
        try:
            import datetime
            import json as _json
            plain_now, _ = plain_view(current)
            plain_orig, _ = plain_view(original)
            diag = {
                "time": datetime.datetime.now().isoformat(timespec="seconds"),
                "source": source_rel,
                "error": "；".join(dict.fromkeys(failed)),
                "originalLen": len(original),
                "currentLen": len(current),
                "priorDiff": (
                    "\n".join(
                        list(__import__("difflib").unified_diff(
                            original.splitlines(), current.splitlines(),
                            lineterm="", n=1,
                        ))[:40]
                    ) if current != original else ""
                ),
                "allEdits": [
                    {
                        "kind": (e.get("kind") if isinstance(e, dict) else None),
                        "order": (e.get("order") if isinstance(e, dict) else None),
                        "before": (e.get("before", "") or "")[:80] if isinstance(e, dict) else "",
                        "old": (e.get("old", "") or "")[:80] if isinstance(e, dict) else "",
                        "new": (e.get("new", "") or "")[:80] if isinstance(e, dict) else "",
                        "after": (e.get("after", "") or "")[:80] if isinstance(e, dict) else "",
                        "context": (e.get("context", "") or "")[:120] if isinstance(e, dict) else "",
                        "anchor": (e.get("anchor", "") or "")[:80] if isinstance(e, dict) else "",
                    }
                    for e in edits
                ],
                "failed": [],
            }
            for i, r in enumerate(results):
                if r["error"] == "":
                    continue
                item = edits[i] if isinstance(edits[i], dict) else {}
                needle, rs, re_ = inline_plain_segments(
                    [item.get("before", ""), item.get("old", ""), item.get("after", "")]
                )
                ctx_plain, _, _ = inline_plain_segments([item.get("context", "")])
                diag["failed"].append({
                    "kind": item.get("kind"),
                    "error": r["error"],
                    "before": (item.get("before", "") or "")[:200],
                    "old": (item.get("old", "") or "")[:200],
                    "after": (item.get("after", "") or "")[:200],
                    "context": (item.get("context", "") or "")[:300],
                    "needle": needle[:300],
                    "needleInPlain": needle in plain_now,
                    "needleInOriginal": bool(needle and needle in plain_orig),
                    "needleHitsOriginal": plain_orig.count(needle) if needle else 0,
                    "needleHitsNow": plain_now.count(needle) if needle else 0,
                    "contextInPlain": bool(ctx_plain and ctx_plain in plain_now),
                    "anchor": (item.get("anchor", "") or "")[:200],
                })
            Path(__file__).with_name("last_save_error.json").write_text(
                _json.dumps(diag, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        except Exception:
            pass
        return {"ok": False, "error": "；".join(dict.fromkeys(failed)), "results": results}

    if current != original:
        # 按 LF 写回（Windows 上 Path.write_text 默认会把 \n 变成 \r\n，弄脏 sha）
        with path.open("w", encoding="utf-8", newline="") as fh:
            fh.write(current)
    res = {"ok": True, "changed": current != original, "file": source_rel, "results": results}
    if delete_img and isinstance(delete_img, dict) and delete_img.get("confirm"):
        try:
            img = delete_image(name=delete_img.get("name", ""))
        except ValueError as exc:
            img = {"ok": False, "error": str(exc)}
        res["imageDeleted"] = bool(img.get("deleted"))
        res["imageRefs"] = img.get("refs", 0)
        if not img.get("ok"):
            res["imageError"] = img.get("error")
    return res
