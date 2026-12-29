#!/usr/bin/env python3
"""盯着手写层，改了就把 `docs/` 重新生成一遍。

为什么要有它
------------
`make serve`（`zensical serve`）只盯 `docs/`——那是**生成物**目录。
于是改 `content/` 下的源文件，预览一声不响：读者以为「改了没生效」，
实际是少了「content/ → docs/」这一步。以前得自己想起来再敲一次 `make gen`。

这个脚本把这一步自动接上：轮询手写层的修改时间，一变就跑 docsgen + navgen。
`zensical serve` 会看见 `docs/` 变了，自己重建、自己刷新浏览器——两边各管一段。

盯哪些
------
  content/            唯一手写内容层（命根子）
  tools/*.py          生成器自身（改了生成器要立刻看到结果）
  zensical.toml       站点配置
  overrides/          主题模板覆盖
  docs/               里**手写的那几样**：stylesheets/、javascripts/、assets/

不盯 `docs/` 下的 .md 与 .nav.yml：那是本脚本自己生成的，盯了会自己触发自己。

用法
----
    uv run python tools/watch.py            # 前台跑，Ctrl-C 停
    make watch                              # 同上
    make serve                              # 另开一个终端跑预览（推荐两个一起开）

⚠️ 它只负责「重新生成」，不负责构建与体检：预览里看到的就是 `zensical serve`
   当场构建的那一份。要跑完整流水线（构建 + 链接体检 + 翻译度体检）用 `make build`。
"""

from __future__ import annotations

import os
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

#: 盯梢的根：目录整个递归看，文件只看它自己。
WATCH_DIRS = (
    ROOT / "content",
    ROOT / "overrides",
    ROOT / "docs" / "stylesheets",
    ROOT / "docs" / "javascripts",
    ROOT / "docs" / "assets",
    ROOT / "docs" / "b3d",       # 3D 预览的脚本/数据/图集：不盯的话改了只会
                                 # 更新 site/ 文件、版本号不涨，浏览器永远
                                 # 拿缓存的旧 viewer.js（踩过：填充逻辑明明
                                 # 生效，用户那边却一直是旧版渲染）。
    ROOT / "docs" / "v3d",       # Vehicle Scatter 的 3D 脚本与模型/贴图，同上。
)
#: 本地预览编辑器的注入脚本/样式：serve.py 每次读文件，但页面不重建就不 reload，
#: 不盯的话改了工具栏/复制框交互，用户那边永远是旧脚本（踩过：图标点了没反应）。
WATCH_GLOBS = (
    (ROOT / "tools", "*.py"),
    (ROOT / "tools" / "preview", "*.js"),
    (ROOT / "tools" / "preview", "*.css"),
)
WATCH_FILES = (
    ROOT / "zensical.toml",
)

#: 生成链。顺序固定：先出页面，再出导航（导航要读生成后的树）。
#:
#: ⚠️ 用 `sys.executable` 而不是裸写 `"python"`：裸写取的是 PATH 上的那一个，
#:    而 PATH 上未必是装了 pyyaml / zhconv 的那一个（这台机器上就踩过——
#:    解析到 WindowsApps 的 python 桩，子进程当场失败，而 watch 只会重复打印
#:    「生成失败」，看起来像「改了不生效」）。用 sys.executable 时，
#:    `uv run python tools/watch.py` 与 `make watch` 的行为一个字都没变。
STEPS = (
    [sys.executable, "tools/docsgen.py"],
    [sys.executable, "tools/navgen.py"],
)

#: 轮询间隔。生成一次不到一秒；`stamp()` 走 scandir 一次只要 8 毫秒左右，所以
#: 这里敢按 0.25 秒一次——「存盘到动手」那段白等从最多 1 秒压到最多 0.25 秒。
#: （早先用 `Path.rglob` 一次要 220 毫秒，间隔才不得不留在 1 秒。）
INTERVAL = 0.25


def _newest_under(root) -> float:
    """`root` 这棵树里最新的修改时间。用 scandir 而不是 `Path.rglob`。

    为什么要手写：`rglob` 每层都要建 `Path` 对象、再 `stat`，本站手写层有 811
    个文件（其中 759 张图），实测**一次 220 毫秒**；换成 scandir 后整个
    `stamp()` 只要 8 毫秒（同一份结果，实测 25 倍以上）。那 200 毫秒原本是
    每一轮都要付的，直接变成预览的延迟。
    """
    newest = 0.0
    stack = [str(root)]
    while stack:
        directory = stack.pop()
        try:
            with os.scandir(directory) as entries:
                for entry in entries:
                    try:
                        if entry.is_dir(follow_symlinks=False):
                            stack.append(entry.path)
                        else:
                            mtime = entry.stat(follow_symlinks=False).st_mtime
                            if mtime > newest:
                                newest = mtime
                    except OSError:
                        pass  # 当场消失的那个文件跳过就是，见 stamp() 的说明
        except OSError:
            pass
    return newest


def stamp() -> float:
    """手写层里最新的一个修改时间。

    ⚠️ 取时间要**容忍文件当场消失**：编辑器与 agent 保存文件时，常见做法是
    「写一个临时文件再改名覆盖」，两件事之间的那一瞬间，原文件名是不存在的。
    早先这里直接 `path.stat()`，正好撞上那一刻就抛 FileNotFoundError、整个监视器
    当场退出——表现是「改着改着预览就不刷新了」，而且看不出为什么（踩过）。
    少一个文件不影响「有没有东西被改过」这个判断，跳过就是。
    """
    newest = 0.0
    for directory in WATCH_DIRS:
        if directory.is_dir():
            newest = max(newest, _newest_under(directory))
    for directory, glob in WATCH_GLOBS:
        if directory.is_dir():
            for path in directory.glob(glob):
                try:
                    newest = max(newest, path.stat().st_mtime)
                except OSError:
                    pass
    for path in WATCH_FILES:
        if path.is_file():
            try:
                newest = max(newest, path.stat().st_mtime)
            except OSError:
                pass
    return newest


def regenerate() -> None:
    # ⚠️ 子进程的输出**显式按 UTF-8 收**：不写这两行的话，Windows 上
    #    `capture_output=True, text=True` 会拿系统区域编码（简中机器上是 GBK）
    #    去解生成器打的 UTF-8 中文，读线程直接抛 UnicodeDecodeError——
    #    结果是**生成器报的错一个字也看不到**（正是这个函数留 stdout/stderr 的用意）。
    #    环境变量一并给子进程，保证它确实按 UTF-8 写。
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    for step in STEPS:
        done = subprocess.run(step, cwd=ROOT, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", env=env)
        if done.returncode != 0:
            # 生成器报错多半是刚写坏了一页；把原因原样打出来，别吞掉。
            sys.stdout.write(done.stdout)
            sys.stderr.write(done.stderr)
            print("✗ 生成失败，等你改好再自动重试", flush=True)
            return
    print("✓ 已重新生成 docs/（预览会自己刷新）", flush=True)


def main() -> int:
    print(f"盯着手写层，改了就跑 {' + '.join(' '.join(s) for s in STEPS)}", flush=True)
    print("停止：Ctrl-C", flush=True)
    seen = stamp()
    try:
        while True:
            time.sleep(INTERVAL)
            now = stamp()
            if now != seen:
                seen = now
                regenerate()
    except KeyboardInterrupt:
        print("\n停了。", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
