"""给构建后的 `<ol>` 补上 `start` 属性，让源文里写的有序列表编号真正生效。

Python-Markdown 默认 `LAZY_OL = True`：有序列表一律从 1 开始编号，源文里写
`2.`、`3.`、`4.` 只在列表连续时用于计数，遇到图片/图注把列表拆成独立 `<ol>`
后，这些数字就被丢掉了（本站「准备工作」页就是如此，页面上会显示 1、1、1、1）。
Zensical 的嵌入式 Python 不从项目目录加载扩展，没法直接把 `LAZY_OL` 关掉，
因此在构建完成后按源文件把起始编号补回 HTML。

- 不改 zensical.toml，不需要任何自定义 Markdown 扩展；
- 只给 `<ol>` 加 `start="N"`，不改动其它 HTML；
- 用「每个列表块首行正文的指纹」把源列表和 HTML 的 `<ol>` 对齐，
  避免嵌套列表与多语页面造成顺序错位。

用法：`python tools/olist_start.py [site_dir] [docs_dir]`
"""

from __future__ import annotations

import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIST_START_RE = re.compile(r"^(?P<indent>[ \t]*)(?P<num>\d+)\.[ \t]+(?P<body>.*)$")
OL_OPEN_RE = re.compile(r"<ol\b(?P<attrs>[^>]*)>", re.I)
LI_OPEN_RE = re.compile(r"<li\b[^>]*>", re.I)
TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")


def fingerprint(text: str) -> str:
    """取正文前 24 个「字」做指纹，抹平行内 Markdown 记号与 HTML 标签差异。"""
    plain = html.unescape(TAG_RE.sub(" ", text))
    plain = re.sub(r"[^\w]+", "", plain, flags=re.UNICODE)
    return plain[:24]


def source_lists(md: str) -> list[tuple[int, str]]:
    """抽出源文里每个独立有序列表块的 (起始编号, 首行指纹)。"""
    lines = md.splitlines()
    out: list[tuple[int, str]] = []
    prev = ""
    for line in lines:
        m = LIST_START_RE.match(line)
        if m and not m.group("indent"):
            # 上一行若还是列表项或缩进子块，则是同一个列表的续行，不是新块
            if not prev or (not LIST_START_RE.match(prev) and not prev[:1].isspace()):
                num = int(m.group("num"))
                if num != 1:
                    out.append((num, fingerprint(m.group("body"))))
        prev = line
    return out


def html_lists(page: str) -> list[tuple[int, str, str]]:
    """抽出 HTML 里每个 `<ol>` 的 (起始位置, 属性串, 第一项正文指纹)。"""
    out: list[tuple[int, str, str]] = []
    for m in OL_OPEN_RE.finditer(page):
        tail = page[m.end():m.end() + 600]
        li = LI_OPEN_RE.search(tail)
        if not li:
            continue
        body = tail[li.end():li.end() + 400]
        # 截断到第一个块结束，避免把嵌套列表混进指纹
        for stop in ("</li>", "</p>", "</ol>"):
            idx = body.find(stop)
            if idx >= 0:
                body = body[:idx]
        out.append((m.start(), m.group("attrs"), fingerprint(body)))
    return out


def patch_html(page: str, starts: list[tuple[int, str]]) -> tuple[str, int]:
    """按指纹把 start 补到对应 `<ol>` 上；返回 (新 HTML, 补了几处)。"""
    ols = html_lists(page)
    if not ols or not starts:
        return page, 0
    pool = list(starts)
    edits: list[tuple[int, int, str]] = []
    for pos, attrs, fp in ols:
        if not fp or re.search(r"\bstart\s*=", attrs, re.I):
            continue
        # 从当前位置往后找第一个指纹吻合的源列表块（按顺序消耗，防重复套用）
        hit = next((i for i, (_, sfp) in enumerate(pool) if sfp and sfp[:12] == fp[:12]), None)
        if hit is None:
            continue
        num, _ = pool.pop(hit)
        edits.append((pos, pos + len(OL_OPEN_RE.match(page, pos).group(0)),
                      f'<ol start="{num}">'))
    for a, b, repl in reversed(edits):
        page = page[:a] + repl + page[b:]
    return page, len(edits)


def main() -> int:
    site = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / "site"
    docs = Path(sys.argv[2]).resolve() if len(sys.argv) > 2 else ROOT / "docs"
    if not site.is_dir() or not docs.is_dir():
        print(f"olist_start: 缺少目录 site={site} 或 docs={docs}")
        return 1
    total = 0
    for md in sorted(docs.rglob("*.md")):
        rel = md.relative_to(docs).as_posix()
        if rel.startswith("assets/"):
            continue
        starts = source_lists(md.read_text(encoding="utf-8"))
        if not starts:
            continue
        html_path = site / (rel[:-3] + ".html")
        if not html_path.is_file():
            # 目录形式 URL：docs/foo/index.md → site/foo/index.html（同上）
            continue
        page = html_path.read_text(encoding="utf-8")
        new, n = patch_html(page, starts)
        if n:
            with html_path.open("w", encoding="utf-8", newline="") as fh:
                fh.write(new)
            total += n
    print(f"olist_start: 补了 {total} 处 <ol start>")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
