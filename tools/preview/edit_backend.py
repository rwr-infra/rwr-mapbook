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

import re
from pathlib import Path

import langs
import versions

ROOT = langs.ROOT
CONTENT = langs.CONTENT
DEFAULT_LANG = langs.DEFAULT_LANG

#: plain_view 里用来隔开行/单元格的哨兵。它们不会出现在 needle 里，
#: 因此 `plain.find(needle)` 天然不可能跨行或跨单元格误配。
LINE_SEP = "\n"
CELL_SEP = "\x00"
VOID_TAGS = {"br", "img", "hr", "input", "meta", "link", "source", "area", "col", "wbr"}

_TAG_RE = re.compile(r"<!--.*?-->|</?([A-Za-z][A-Za-z0-9-]*)\b[^>]*>", re.S)
_HR_RE = re.compile(r"^\s*(?:-{3,}|\*{3,}|_{3,})\s*$")
_TABLE_SEP_RE = re.compile(r"^\s*\|[\s:|-]+\|\s*$")
_HEAD_ATTR_RE = re.compile(r"\s*\{\s*#[^}]*\}\s*$")
_BLOCK_PREFIX_RE = re.compile(
    r"^(?P<indent>[ \t]*)"
    r"(?P<prefix>#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+|\[[ xX]\]\s+)?"
)
_FENCE_RE = re.compile(r"^(?P<indent>[ \t]*)(?P<fence>`{3,}|~{3,})(?P<info>.*)$")
_INLINE_RE = re.compile(
    r"(?P<comment><!--.*?-->)"
    r"|(?P<br><br\s*/?>)"
    r"|(?P<autolink><(?:https?://|mailto:)[^>]*>)"
    r"|(?P<tag><[^>]*>)"
    r"|(?P<link>!?\[(?P<label>[^\]]*)\]\([^)]*\))"
    r"|(?P<code>`(?P<codebody>[^`]*)`)"
    r"|(?P<esc>\\[\\`*_{}\[\]()#+\-.!|>~])"
    r"|(?P<bold>\*\*|__|~~)"
    r"|(?P<em>\*|_)"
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
            if kind in ("comment", "tag", "autolink"):
                continue
            if kind == "br":
                # 浏览器 textContent 会把 <br> 两侧直接连起来，plain 也照此处理
                continue
            if kind == "pipe":
                out.append(CELL_SEP)
                idx.append(-1)
                continue
            if kind == "link":
                if tok.group(0).startswith("!"):
                    continue  # 图片没有可见文字
                label = tok.group("label") or ""
                at = a + 1
                for ch in label:
                    out.append(ch)
                    idx.append(at)
                    at += 1
                continue
            if kind == "code":
                body_code = tok.group("codebody") or ""
                at = a + 1
                for ch in body_code:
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
    return collapse(s).strip()


def collapse(s: str) -> str:
    """只把空白串压成一个空格，不吞掉前后的空格（差分边界可能正好在空格上）。"""
    return re.sub(r"\s+", " ", s or "")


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


def escape_replacement(new: str, in_html: bool) -> str:
    if in_html:
        return new.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return _MD_ESCAPE_RE.sub(r"\\\1", new)


# ── 打补丁 ────────────────────────────────────────────────────────────────

def _locate(plain: str, needle: str, context: str, raw: bool = False) -> tuple[int, str]:
    if not needle:
        return -1, "没有可定位的文字"
    hits: list[int] = []
    at = plain.find(needle)
    while at >= 0:
        hits.append(at)
        at = plain.find(needle, at + 1)
    if not hits:
        return -1, "源文件里找不到这段文字（可能是自动生成的数量/按钮文案）"
    if len(hits) == 1:
        return hits[0], ""

    # 多处命中时，用整段原文的前后片段给附近窗口打分，挑出最贴的一处。
    ctx = context if raw else normalize(context)
    head, tail = ctx[:24], ctx[-24:]

    def score(pos: int) -> int:
        lo, hi = max(0, pos - 240), min(len(plain), pos + len(needle) + 240)
        win = plain[lo:hi]
        s = 0
        if head and head in win:
            s += 4
        if tail and tail in win:
            s += 4
        if ctx and ctx in win:
            s += 3
        return s

    ranked = sorted(((score(p), i, p) for i, p in enumerate(hits)), reverse=True)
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
    at, err = _locate(plain, needle, context, raw=True)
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


def _apply_one(text: str, edit: dict) -> tuple[str, str]:
    """对一篇文本应用单条差分，返回 (新文本, 错误信息)。"""
    if edit.get("kind") == "code":
        return _apply_code(text, edit)
    before = collapse(edit.get("before", ""))
    after = collapse(edit.get("after", ""))
    old = collapse(edit.get("old", ""))
    new = collapse(edit.get("new", ""))
    context = normalize(edit.get("context", ""))
    if old == new:
        return text, ""

    needle = before + old + after
    plain, idx = plain_view(text)
    at, err = _locate(plain, needle, context)
    if err:
        return text, err

    old_start = at + len(before)
    old_end = old_start + len(old)
    if old_start >= len(plain) or (old and old_end > len(plain)):
        return text, "定位越界，未修改"
    # 替换区间里每个可见字都必须有源下标（不能跨行/跨单元格）
    span = idx[old_start:old_end] if old else []
    if old and (any(i < 0 for i in span)
                or any(span[k + 1] <= span[k] for k in range(len(span) - 1))):
        return text, "这段修改跨了行或格式边界，请分小块改"

    if old:
        raw_start, raw_end = span[0], span[-1] + 1
        # 检查被吃掉的间隙里没有链接/标签等结构，避免误伤语法
        gap = text[raw_start:raw_end]
        if "<" in gap or "](" in gap or "://" in gap:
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

    line_start = text.rfind("\n", 0, raw_start) + 1
    line_end = text.find("\n", raw_end)
    line_end = len(text) if line_end < 0 else line_end
    in_html = _in_html_tag(text[line_start:raw_start])
    replacement = escape_replacement(new, in_html)
    return text[:raw_start] + replacement + text[raw_end:], ""


def apply_edits(source_rel: str, edits: list[dict]) -> dict:
    """把一组差分原子地写回同一个 content/ 源文件。"""
    try:
        path = resolve_source(source_rel)
    except (ValueError, FileNotFoundError) as exc:
        return {"ok": False, "error": str(exc), "results": []}

    original = path.read_text(encoding="utf-8")
    current = original
    results: list[dict] = []
    for item in edits:
        if not isinstance(item, dict):
            continue
        current, err = _apply_one(current, item)
        results.append({"ok": not err, "error": err})

    failed = [r["error"] for r in results if not r["error"] == ""]
    if failed:
        # 整批放弃：不写半截改动
        return {"ok": False, "error": "；".join(dict.fromkeys(failed)), "results": results}

    if current == original:
        return {"ok": True, "changed": False, "file": source_rel, "results": results}

    # 按 LF 写回（Windows 上 Path.write_text 默认会把 \n 变成 \r\n，弄脏 sha）
    with path.open("w", encoding="utf-8", newline="") as fh:
        fh.write(current)
    return {"ok": True, "changed": True, "file": source_rel, "results": results}
