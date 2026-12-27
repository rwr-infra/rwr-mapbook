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
_HEAD_ATTR_RE = re.compile(r"\s*\{\s*#[^}]*\}\s*$")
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
    r"|(?P<code>`(?P<codebody>[^`]*)`)"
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
            if kind in ("comment", "tag", "autolink"):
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
    """归一到 plain_view 的空间：\n（可见换行）转成 BR_SEP。"""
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
    text = (s or "").replace("\r\n", "\n").replace("\n", BR_SEP)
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
        if kind == "code":
            out.append(tok.group("codebody") or "")
            continue
        if kind == "esc":
            out.append(tok.group(0)[1:])
            continue
        if kind == "ws":
            out.append(" ")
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
        norm = (part or "").replace("\r\n", "\n").replace("\n", BR_SEP)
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

        if kind in ("comment", "tag", "autolink", "bold", "em", "pipe"):
            continue
        if kind == "br":
            emit(BR_SEP, -1, seg)
            continue
        if kind == "link" and tok.group(0).startswith("!"):
            token = _img_token(tok.group(0))
            for k, ch in enumerate(token):
                emit(ch, _img_indices(a, tok.end(), len(token))[k], seg)
            continue
        if kind in ("link", "code"):
            inner = (tok.group("label") if kind == "link" else tok.group("codebody")) or ""
            for k, ch in enumerate(inner):
                emit(ch, a + 1 + k, seg)
            continue
        if kind == "esc":
            emit(tok.group(0)[1:], a + 1, seg)
            continue
        if kind == "ws":
            emit(" ", a, seg)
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
    """前端序列化出的 markdown 片段：只把 \n 还原成 <br>，其余原样写入。"""
    return (new or "").replace("\r\n", "\n").replace("\n", "<br>")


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
            if i < 0 and plain[old_start + k] != BR_SEP:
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
        # 检查被吃掉的间隙里没有链接/其它标签（<br>、行内格式标签与图片除外）
        gap = re.sub(r"<br\s*/?>|</?(?:strong|em|del|code|b|i|s)\b[^>]*>", "",
                     text[raw_start:raw_end])
        gap = re.sub(r"!\[[^\]]*\]\([^)]*?assets/img/[^)]+\)", "", gap)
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
    replacement = render_replacement(new_raw)
    return text[:raw_start] + replacement + text[raw_end:], ""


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
        if normalize(title) != old_title:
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


def _insert_block(text: str, edit: dict) -> tuple[str, str]:
    """在指定正文块前/后插入一段 Markdown（普通段落，或 !!! / ??? / ???+ 提示框）。"""
    anchor = normalize(edit.get("anchor", ""))
    if not anchor:
        return text, "没有可插入的位置，请先点进一个正文段落"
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
        return text, "页面与源文件结构不一致，请重启预览后再试"

    hits = [i for i, pl in enumerate(plain_lines)
            if normalize(pl.rstrip("\n")) == anchor]
    if not hits:
        return text, "源文件里找不到这段正文（若页面与源文件不同步，请重启预览）"
    if len(hits) > 1:
        return text, f"源文件里有 {len(hits)} 处相同正文，无法确定插在哪一处"
    r = hits[0]

    if placement == "before":
        at = _block_start(raw_lines, r)
        while at > 0 and not raw_lines[at - 1].strip():
            at -= 1
        prefix, suffix = raw_lines[:at], raw_lines[at:]
        new_lines = prefix + ["\n"] + block_lines + ["\n"] + suffix
    else:
        end = _block_end(raw_lines, r)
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
    structural = ("insert", "admonition", "admonition-update", "adm-body")
    text_indices: list[int] = []

    # ① 结构性编辑先按原顺序应用
    for idx, item in enumerate(edits):
        if not isinstance(item, dict):
            continue
        kind = item.get("kind")
        if kind in structural:
            if kind in ("admonition", "insert"):
                current, err = _insert_block(current, item)
            elif kind == "admonition-update":
                current, err = _update_admonition(current, item)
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
        # 整批放弃：不写半截改动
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
