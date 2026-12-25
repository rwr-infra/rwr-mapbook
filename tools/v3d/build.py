#!/usr/bin/env python3
"""把 Vehicle Scatter 清单用到的载具 3D 资源提取到 docs/v3d/，供页面加载。

数据来源（不改动游戏目录，只读）：
    D:/steam/steamapps/common/RunningWithRifles/media/packages/vanilla/
        vehicles/*.vehicle        完好态 / key="broken" 残骸态的 visual 组合与坐标定位
        models/*.mesh             Ogre v1.41 二进制网格
        textures/*.png            贴图

坐标定位（.vehicle 里的关键字段，缺了轮子/炮塔就会堆在原点）：
    <vehicle file="base.vehicle"> 继承链：从最上层基类往下逐层合并属性
    <physics visual_offset="x y z">  车身/炮塔等视觉模型的偏移（**不作用于轮子**：轮胎在物理坐标系里，
                                     直接由 tire_set 定位；例如 lailv-002 的 visual_offset.y=-0.9，
                                     若叠加到轮子上，轮子会掉到车身下方 0.9m）
    <tire_set offset="x y z" radius="r"> 每条车轴左右各一个轮子的安装点。offset 是接地点
                                         （y=0 即地面，vanilla 全为 0），radius 是物理轮半径，
                                         轮心 = offset + (0, radius, 0)；视觉网格 1:1 绘制不缩放
    <turret offset="x y z" rotation="a"> 按出现顺序对应 turret_index，定位炮塔
    <turret weapon_key=".." weapon_offset=".."> 独立武器模型：x/z 按 weapon_offset 挂到炮塔，
                                         y 锚定到炮塔网格前脸的竖向中心（直接叠加 y 会让炮管浮空）
    <visual class="track" offset="...">  履带等自带偏移的部件
    <visual class="chassis" offset="..."> 底盘主体的 offset.y 忽略：tank_1/tank_2 写了 -0.8，
                                         叠加后车体会沉到履带底以下、比残骸低 0.54m，见下方注释
    <visual texture_atlas_cell="x y 4 4"> 4×4 图集格（左上起算，决定轿车配色）
    <visual><part texture_filename="..."/> 多材质网格的各 submesh 贴图

同一载具的多种样式（item.skins / item.sk0，默认样式仍是 item.normal / item.broken）：
    特殊载具表只写生成用的 key（jeep / tank_alt…），文件是 <key>.vehicle；三个阵营的
        factions/{green,grey,brown}_default.resources 按同样顺序各列一套（jeep / jeep_1 / jeep_2），
        模型与贴图随阵营不同 → 阵营涂装（绿皮带 / 灰衣领 / 棕裤子，名字取自 factions/*.xml 与 cn 译文）
    <name>_alt.vehicle 继承 <name>.vehicle 只换贴图，由 calls/*_alt.call 的 match_skinpack="supporter"
        或 access_tag="supporter" 选用 → 老兵包涂装（已经是独立条目的 tank_alt 除外）
    老虎机只有占位网格，外形来自地图物体 gj_slot_machine.mesh 的三种贴图（a/b/c）→ 见 FALLBACK_SKINS

产物（docs/v3d/）：
    data.json                     清单元数据 + 每个载具的完好/残骸部件实例
    meshes/<name>.mesh             原始 Ogre 网格（由浏览器端解析，零转换）
    textures/<name>.png            原始贴图
"""

from __future__ import annotations

import glob
import json
import math
import os
import re
import shutil
import struct
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VANILLA = Path(r"D:/steam/steamapps/common/RunningWithRifles/media/packages/vanilla")
MD = ROOT / "content" / "tables" / "vehicle.zh-hans.md"
OUT = ROOT / "docs" / "v3d"
MESH_DIR = OUT / "meshes"
TEX_DIR = OUT / "textures"

ROW_RE = re.compile(r"^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$")

# 引擎里 <visual mesh_filename="40mm.mesh"> 是占位：40mm 炮弹的弹丸网格（0.1m），
# 炮塔没有可显示的网格、或载具本身只是交互占位（座位 / 扳手点）时填它，实机不显形。
PLACEHOLDER_MESHES = {"40mm.mesh"}

# 视觉只剩占位/空壳时，用游戏里真正承担外形的模型（来自游戏文件本身，不是猜的位置）：
#   xmas_slot_machine.vehicle 车体只是坐在老虎机上的交互点（40mm 占位 + visual_offset -6）；
#       实机模型是地图物体 gj_slot_machine_a/b/c（vanilla.winter/maps/map_xmas0/objects.svg
#       的 <desc>：mesh_name = gj_slot_machine.mesh; texture0 = gj_slot_a/b/c.png）。
#       三张 A/B/C 贴图就是滚轮停格的三种结果，同一个网格三种样式 → 三条 skin。
# 只有占位网格、也没有独立外形的（如 gj_gold_wheel.vehicle：手轮是金库车车门上的部件），
# 不在这里兜底，保持空 → 页面显示「无模型」。
# 每项：k = 样式名，normal/broken = [(mesh, texture, 绕 Y 的旋转), ...]；第一条是默认样式。
FALLBACK_SKINS: dict[str, list[dict]] = {
    "xmas_slot_machine.vehicle": [
        {"k": "A", "normal": [("gj_slot_machine.mesh", "gj_slot_a.png", 0.0)], "broken": []},
        {"k": "B", "normal": [("gj_slot_machine.mesh", "gj_slot_b.png", 0.0)], "broken": []},
        {"k": "C", "normal": [("gj_slot_machine.mesh", "gj_slot_c.png", 0.0)], "broken": []},
    ],
}

# 显式无模型的条目（页面显示「无模型」），覆盖掉文件里能解析出来的部件：
#   banana_car.vehicle  没有 key="broken" 的残骸网格；损毁时由 destroy 事件生成
#       banana_peel_spawner.vehicle（香蕉皮）顶替，残骸态不留车身也不应留共享的轮胎
#   guntruck_para.vehicle  武装卡车空投中介：max_health=0、落地的 destroy 事件生成
#       guntruck.vehicle，自身只是空中过渡体，地面展示里没有它的外形 → 完好/残骸都不画
# 每项：文件名 → 要清空的态（"normal" / "broken"）。
NO_MODEL: dict[str, tuple[str, ...]] = {
    "banana_car.vehicle": ("broken",),
    "guntruck_para.vehicle": ("normal", "broken"),
}


def parse_table() -> list[dict]:
    items = []
    section = ""
    for line in MD.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            raw = re.sub(r"\s*\{[^}]*\}\s*$", "", line[3:])
            section = re.sub(r"\s+", " ", re.sub(r"<[^>]*>|<!--.*?-->", "", raw)).strip()
            section = re.sub(r"\s*项$", "", section)
            continue
        m = ROW_RE.match(line)
        if not m:
            continue
        _preview, name_cell, note = m.groups()
        if not name_cell or name_cell.startswith("---") or name_cell == "名称":
            continue
        parts = [p.strip() for p in name_cell.split("<br>")]
        name = parts[0] if parts else ""
        ref = parts[-1] if parts else ""
        if not ref:
            continue
        # 普通载具表写完整文件名（jeep_xmas.vehicle）；特殊载具表写生成用的 key（jeep / tank_alt…），
        # 引擎按 key 生成、再按阵营落到 <key>.vehicle / <key>_1.vehicle / <key>_2.vehicle。
        vid = ref if ref.endswith(".vehicle") else ref + ".vehicle"
        items.append({"id": vid, "name": name, "ref": ref, "note": note.strip(),
                      "section": section})
    return items


# ── 皮肤（同一载具在游戏里的其它样式） ──────────────────────────────────────

FACTION_KEYS = ["green", "grey", "brown"]


def _faction_group() -> tuple[dict[str, str], dict[str, str]]:
    """特殊载具的阵营涂装：三个阵营的 *_default.resources 按相同顺序列出同一批 key。

    green_default: jeep / apc / tank / transport_truck / tank_alt / tank_denied_player
    grey_default : jeep_1 / …
    brown_default: jeep_2 / …
    返回 ({阵营显示名}, {阵营英文名: 中文名})；中文名取 languages/cn/misc_text_vanilla.xml。
    """
    cn: dict[str, str] = {}
    for f in sorted((VANILLA / "languages" / "cn").glob("*.xml")):
        try:
            root = ET.parse(f).getroot()
        except ET.ParseError:
            continue
        for t in root.iter("text"):
            k, v = t.get("key"), t.get("text")
            if k and v and k not in cn:
                cn[k] = v
    names: dict[str, str] = {}
    for key in FACTION_KEYS:
        try:
            head = (VANILLA / "factions" / (key + ".xml")).read_text(
                encoding="utf-8", errors="replace")[:1200]
        except OSError:
            continue
        # 这几个 faction xml 里有非法 & / 实体，ElementTree 会报 not well-formed，直接读标签属性
        m = re.search(r"<faction\b[^>]*\bname=\"([^\"]*)\"", head)
        n = m.group(1) if m else key
        names[key] = cn.get(n, n)
    return names


def faction_skins() -> dict[str, list[tuple[str, str]]]:
    """{载具文件: [(样式名, 载具文件), …]}：同一条 key 在绿/灰/棕三个阵营的模型与贴图各不相同。"""
    lists: list[list[str]] = []
    for key in FACTION_KEYS:
        p = VANILLA / "factions" / (key + "_default.resources")
        if not p.is_file():
            lists.append([])
            continue
        root = ET.parse(p).getroot()
        lists.append([(e.get("key") or "").strip() for e in root.iter("vehicle")
                      if (e.get("key") or "").strip()])
    names = _faction_group()
    out: dict[str, list[tuple[str, str]]] = {}
    n = min(len(x) for x in lists) if lists else 0
    for i in range(n):
        ids = [lists[k][i] for k in range(len(FACTION_KEYS))]
        if not all(ids):
            continue
        group = [(names.get(FACTION_KEYS[k], FACTION_KEYS[k]), ids[k])
                 for k in range(len(FACTION_KEYS))]
        for vid in ids:
            out[vid] = group
    return out


def _support_alt(vid: str, vdir: Path, table_ids: set[str]) -> str | None:
    """老兵包（支持者）皮肤里的替换涂装：<name>_alt.vehicle，继承自 <name>.vehicle 只换贴图。

    依据是文件本身：<vehicle file="<name>.vehicle">；这些 *_alt 由 calls/*_alt.call
    （match_skinpack="supporter"）或带 access_tag="supporter" 的条目在游戏里选用。
    已经是独立条目的（如 tank_alt 是「老兵包坦克」）不算别人的皮肤。
    """
    alt = vid[:-8] + "_alt.vehicle"
    if alt == vid or alt in table_ids:
        return None
    p = vdir / alt
    if not p.is_file():
        return None
    try:
        root = ET.parse(p).getroot()
    except ET.ParseError:
        return None
    if (root.get("file") or "").strip() != vid:
        return None
    return alt


# ── Ogre v1.41 顶点包围盒（炮塔前脸高度锚定 / 武器和炮塔定位用） ──────────────

def _chunks(b: bytes, pos: int, end: int):
    while pos + 6 <= end:
        cid, ln = struct.unpack_from("<HI", b, pos)
        if ln < 6:
            break
        stop = min(pos + ln, len(b))
        yield cid, pos + 6, stop
        if pos + ln > len(b):
            break
        pos += ln


def _read_geom(b: bytes, s: int, e: int):
    vc = struct.unpack_from("<I", b, s)[0]
    decl, bufs = [], {}
    for cid, s2, e2 in _chunks(b, s + 4, e):
        if cid == 0x5100:
            for c3, s3, e3 in _chunks(b, s2, e2):
                if c3 == 0x5110:
                    decl.append(struct.unpack_from("<5H", b, s3))
        elif cid == 0x5200:
            bind, stride = struct.unpack_from("<HH", b, s2)
            for c3, s3, e3 in _chunks(b, s2 + 4, e2):
                if c3 == 0x5210:
                    bufs[bind] = (stride, s3, e3)
    return vc, decl, bufs


def mesh_points(name: str, mdir: Path) -> list[tuple[float, float, float]] | None:
    """返回网格全部 POSITION 顶点（semantic=1, FLOAT3=2）。"""
    p = mdir / name
    if not p.is_file():
        return None
    b = p.read_bytes()
    if b[:2] != b"\x00\x10":
        return None
    pos = b.index(b"\n", 2) + 1
    tops = list(_chunks(b, pos, len(b)))
    pts: list[tuple[float, float, float]] = []
    for ti, (cid, s, e) in enumerate(tops):
        if cid != 0x3000:
            continue
        hard_end = max(e, tops[ti + 1][1] - 6 if ti + 1 < len(tops) else len(b))
        geoms = []
        for c2, s2, e2 in _chunks(b, s + 1, hard_end):
            if c2 == 0x5000:
                geoms.append(_read_geom(b, s2, e2))
            elif c2 == 0x4000:
                nl = s2
                while nl < len(b) and b[nl] != 10:
                    nl += 1
                p2 = nl + 1
                use_shared = b[p2]
                p2 += 1
                ic, idx32 = struct.unpack_from("<IB", b, p2)
                p2 += 5 + ic * (4 if idx32 else 2)
                if not use_shared:
                    for c3, s3, e3 in _chunks(b, p2, e2):
                        if c3 == 0x5000:
                            geoms.append(_read_geom(b, s3, e3))
        for vc, decl, bufs in geoms:
            for src, typ, sem, off, idx in decl:
                if sem != 1 or typ != 2 or src not in bufs:
                    continue
                stride, start, end = bufs[src]
                for v in range(vc):
                    q = start + v * stride + off
                    if q + 12 > len(b):
                        break
                    pts.append(struct.unpack_from("<3f", b, q))
    return pts or None


def mesh_bbox(name: str, mdir: Path) -> tuple[list[float], list[float]] | None:
    """返回网格的 (min_xyz, max_xyz)。"""
    pts = mesh_points(name, mdir)
    if not pts:
        return None
    mn = [min(p[k] for p in pts) for k in range(3)]
    mx = [max(p[k] for p in pts) for k in range(3)]
    return mn, mx


def front_face_center_y(points: list[tuple[float, float, float]], wx: float) -> float | None:
    """炮塔网格前脸的竖向中心高度（炮塔局部坐标），用于锚定独立武器模型。

    只看武器安装位置附近的一列（|x - wx| 在带宽内），从最前端 z 往内按 0.2m
    间隙切成若干层，取最靠前、且有实际高度的一层，再截到前缘 0.35m 深的薄片：
    横向扁平的孤立部件（sev90 炮塔前伸的横杆，高度 0）会被跳过，落到真正的炮盾前脸。
    """
    if not points:
        return None
    xs = [p[0] for p in points]
    hw = (max(xs) - min(xs)) / 2
    band = max(0.3, hw * 0.5)
    sel = [p for p in points if abs(p[0] - wx) <= band] or points
    ordered = sorted(sel, key=lambda p: -p[2])
    clusters: list[list[tuple[float, float, float]]] = [[ordered[0]]]
    for p in ordered[1:]:
        if clusters[-1][-1][2] - p[2] <= 0.2:
            clusters[-1].append(p)
        else:
            clusters.append([p])
    for cl in clusters:
        ys = [p[1] for p in cl]
        if max(ys) - min(ys) < 0.06:
            continue  # 横杆/天线一类的扁平突出物，不是前脸
        ztop = max(p[2] for p in cl)
        slab = [p[1] for p in cl if p[2] >= ztop - 0.35]
        return (min(slab) + max(slab)) / 2
    return None


def mesh_size(name: str, mdir: Path) -> list[float] | None:
    bb = mesh_bbox(name, mdir)
    return [bb[1][k] - bb[0][k] for k in range(3)] if bb else None


def _vec3(s: str | None) -> list[float]:
    try:
        v = [float(x) for x in (s or "").split()]
        return v if len(v) == 3 else [0.0, 0.0, 0.0]
    except ValueError:
        return [0.0, 0.0, 0.0]


def _r3(v: list[float]) -> list[float]:
    return [round(x, 3) for x in v]


def _chain(path: Path) -> list[ET.Element]:
    """从最上层基类到当前文件，返回 <vehicle> 根元素列表。

    例如 vfs_at.vehicle → vfs_base.vehicle → vehicle_base.vehicle，
    合并后才有 vfs_body.mesh 底盘、tire_set 与 visual_offset。
    """
    chain: list[ET.Element] = []
    seen: set[str] = set()
    cur = path
    while cur.is_file() and cur.name not in seen:
        seen.add(cur.name)
        try:
            root = ET.parse(cur).getroot()
        except ET.ParseError:
            break
        chain.append(root)
        parent = root.get("file")
        if not parent:
            break
        cur = cur.parent / parent
    chain.reverse()
    return chain


def _vis_key(v: dict[str, str], occ: int = 0) -> tuple[str, str, str, str, int]:
    """同一条 visual 在派生文件里按这四项匹配并逐属性覆盖；occ 区分同文件内重复项。

    例如 <visual class="track" offset="-1.4 ..."> 与 <visual class="track" offset="+1.4 ...">
    四项完全相同，若不带出现序号会被合并成一条，导致履带车只剩一侧履带。
    """
    return (v.get("class", ""), v.get("key", ""),
            v.get("turret_index", ""), v.get("index", ""), occ)


def _merge_visuals(chain: list[ET.Element]) -> list[dict]:
    merged: list[dict] = []
    index_of: dict[tuple[str, str, str, str, int], int] = {}
    for root in chain:
        seen: dict[tuple[str, str, str, str], int] = {}
        for v in root.findall("visual"):
            attrs = dict(v.attrib)
            parts = []
            for p in v.findall("part"):
                pa = dict(p.attrib)
                if not pa.get("index"):
                    pa["index"] = str(len(parts))
                parts.append(pa)
            base = _vis_key(attrs, 0)[:4]
            occ = seen.get(base, 0)
            seen[base] = occ + 1
            k = _vis_key(attrs, occ)
            if k in index_of:
                entry = merged[index_of[k]]
                entry["attrs"].update(attrs)
                pidx = {p["index"]: i for i, p in enumerate(entry["parts"])}
                for pa in parts:
                    if pa["index"] in pidx:
                        entry["parts"][pidx[pa["index"]]].update(pa)
                    else:
                        pidx[pa["index"]] = len(entry["parts"])
                        entry["parts"].append(pa)
            else:
                index_of[k] = len(merged)
                merged.append({"attrs": attrs, "parts": parts})
    return merged


def instances_of(path: Path, mdir: Path, size_cache: dict[str, list[float] | None]) -> tuple[list[dict], list[dict]]:
    """把一个 .vehicle（含继承链）展开成可直接绘制的部件实例（完好态、残骸态）。"""
    normal: list[dict] = []
    broken: list[dict] = []
    chain = _chain(path)
    if not chain:
        return normal, broken

    # 整车视觉原点偏移：最后一个显式给出 visual_offset 的文件为准
    visual_offset = [0.0, 0.0, 0.0]
    for root in chain:
        ph = root.find("physics")
        if ph is not None and ph.get("visual_offset") is not None:
            visual_offset = _vec3(ph.get("visual_offset"))

    # 炮塔按 <turret> 出现顺序编号，对应 <visual turret_index="N">
    # rotation 是炮塔初始朝向（弧度），必须一起带上，否则炮管会转到背面看不见
    # weapon_key / weapon_offset 指向独立武器模型（主炮管、导弹架等，定义在 weapons/*.weapon）
    turrets = []
    for root in chain:
        found = [t for t in root.iter("turret") if t.get("offset") is not None]
        for t in found:
            try:
                rot = float(t.get("rotation") or 0)
            except ValueError:
                rot = 0.0
            parent = t.get("parent_turret_index")
            turrets.append({
                "o": _vec3(t.get("offset")),
                "r": rot,
                "parent": int(parent) if parent is not None and parent.isdigit() else None,
                "weapon_key": (t.get("weapon_key") or "").strip(),
                "weapon_offset": _vec3(t.get("weapon_offset")),
            })

    def turret_pos(idx: int, depth: int = 0) -> tuple[list[float], float]:
        if idx < 0 or idx >= len(turrets) or depth > 4:
            return [0.0, 0.0, 0.0], 0.0
        t = turrets[idx]
        o = list(t["o"])
        rot = t["r"]
        # 子炮塔挂在父炮塔下：先按父炮塔朝向旋转局部偏移，再叠加父坐标与旋转
        if t["parent"] is not None and t["parent"] != idx:
            po, pr = turret_pos(t["parent"], depth + 1)
            c, s = math.cos(pr), math.sin(pr)
            lo = [c * o[0] + s * o[2], o[1], -s * o[0] + c * o[2]]
            o = [lo[k] + po[k] for k in range(3)]
            rot += pr
        return o, rot

    weapon_cache: dict[str, list[tuple[str, str]]] = {}

    def weapon_models(key: str) -> list[tuple[str, str]]:
        """读取 weapons/<key> 里的 <model mesh_filename texture_filename>（独立炮管/发射架）。"""
        if key in weapon_cache:
            return weapon_cache[key]
        out: list[tuple[str, str]] = []
        if key.lower().startswith("chute"):
            weapon_cache[key] = out  # 空投伞：只在空中打开，地面展示不画
            return out
        wp = VANILLA / "weapons" / key
        if wp.is_file():
            try:
                wroot = ET.parse(wp).getroot()
                for m in wroot.findall("model"):
                    mm = (m.get("mesh_filename") or "").strip()
                    if mm:
                        out.append((mm, (m.get("texture_filename") or "").strip()))
            except ET.ParseError:
                pass
        weapon_cache[key] = out
        return out

    # 每条车轴一组 tire_set；同一轴左右各装一个轮子
    tire_sets = []
    for root in chain:
        found = []
        for t in root.iter("tire_set"):
            try:
                radius = float(t.get("radius") or 0)
            except ValueError:
                radius = 0.0
            if radius <= 0.01:
                continue  # 占位/禁用轮轴
            o = _vec3(t.get("offset"))
            found.append({"x": abs(o[0]), "y": o[1], "z": o[2], "r": radius})
        if found:
            tire_sets = found

    def bbox_of(mesh):
        if not mesh:
            return None
        if mesh not in size_cache:
            size_cache[mesh] = mesh_bbox(mesh, mdir)
        return size_cache[mesh]

    merged = _merge_visuals(chain)

    pt_cache: dict[str, list[tuple[float, float, float]] | None] = {}

    def points_of(mesh: str | None):
        if not mesh:
            return None
        if mesh not in pt_cache:
            pt_cache[mesh] = mesh_points(mesh, mdir)
        return pt_cache[mesh]

    # turret_index → 完好态炮塔网格（武器高度要锚定到炮塔前脸，见下方独立武器循环）
    # 以及该网格底部的世界 y（残骸炮塔对齐用：原版 20 辆带残骸炮塔的车里 19 辆
    # 残骸炮塔底与完好态相差 ≤0.2m，只有 legion 的网格原点凭空低了 0.67m）
    turret_meshes: dict[int, str] = {}
    turret_floors: dict[int, float] = {}
    for entry in merged:
        v = entry["attrs"]
        if (v.get("class") or "") != "turret":
            continue
        if (v.get("key") or "").lower().startswith("broken"):
            continue
        tm = v.get("mesh_filename") or ""
        if not tm:
            continue
        try:
            ti = int(v.get("turret_index") or 0)
        except ValueError:
            ti = 0
        turret_meshes.setdefault(ti, tm)
        pts = points_of(tm)
        if pts and ti not in turret_floors:
            to, _ = turret_pos(ti)
            yo = _vec3(v.get("offset"))
            turret_floors[ti] = to[1] + visual_offset[1] + yo[1] + min(q[1] for q in pts)

    def rec(mesh: str, tex: str, off: list[float], atlas: list[float],
            scale: float = 1.0, rot: float = 0.0,
            part_texs: list[str] | None = None) -> dict:
        out = {"m": os.path.basename(mesh) if mesh else "",
               "t": os.path.basename(tex) if tex else "",
               "o": _r3(off), "a": atlas,
               "s": round(scale, 3), "r": round(rot, 3)}
        if part_texs:
            out["tp"] = [os.path.basename(x) if x else "" for x in part_texs]
        return out

    for entry in merged:
        v = entry["attrs"]
        mesh = v.get("mesh_filename") or ""
        tex = v.get("texture_filename") or ""
        if not mesh and not tex and not entry["parts"]:
            continue
        cls = v.get("class") or ""
        off = _vec3(v.get("offset"))
        cell = (v.get("texture_atlas_cell") or "").split()
        atlas = [float(x) for x in cell] if len(cell) == 4 else [0.0, 0.0, 1.0, 1.0]
        dest = broken if (v.get("key") or "").lower().startswith("broken") else normal
        part_texs = [p.get("texture_filename", "") for p in entry["parts"]]

        try:
            vis_rot = float(v.get("rotation") or 0)
        except ValueError:
            vis_rot = 0.0

        if cls in ("tire", "front_tire", "rear_tire"):
            # 游戏数据语义（来自 .vehicle 与引擎行为）：
            #   tire_set.offset 是轮胎**接地点**（y=0 即地面，vanilla 全为 0），
            #   tire_set.radius 是物理轮胎半径（轮轴中心 = offset.y + radius）。
            #   轮子直接放在物理坐标系里，不叠加 physics visual_offset ——
            #   visual_offset 只偏移车身/炮塔等视觉模型（例如 lailv-002 visual_offset.y=-0.9，
            #   若也作用到轮子，轮子会掉到车身底下 0.9m）。
            # 视觉网格按原尺寸 1:1 绘制（不按 radius 拉伸）。
            for ts in tire_sets:
                if cls == "front_tire" and ts["z"] < 0:
                    continue
                if cls == "rear_tire" and ts["z"] > 0:
                    continue
                for side in (-1, 1):
                    o = [side * ts["x"], ts["y"] + ts["r"], ts["z"]]
                    inst = rec(mesh, tex, o, atlas, 1.0, vis_rot, part_texs)
                    dest.append(inst)
                    # 无 key="broken" 的 tire 视效：游戏完好/残骸态共用
                    if dest is normal:
                        broken.append(rec(mesh, tex, o, atlas, 1.0, vis_rot, part_texs))
            continue

        if cls == "turret":
            try:
                ti = int(v.get("turret_index") or 0)
            except ValueError:
                ti = 0
            to, tr = turret_pos(ti)
            off = [off[k] + to[k] + visual_offset[k] for k in range(3)]
            if dest is broken:
                # 残骸炮塔：网格底对齐同车完好炮塔的网格底。
                # legion_turret_broken 局部 y[-0.65,2.18] vs legion_turret y[0.02,3.56]，
                # 按 turret.offset 原样摆放时底部沉到残骸车体座圈下 0.65m（整个炮塔
                # 埋进车体只露顶盖）；其余残骸炮塔本来就和完好态对齐（差 ≤0.2m），不动。
                fl = turret_floors.get(ti)
                bpts = points_of(mesh)
                if fl is not None and bpts:
                    dy = fl - (off[1] + min(q[1] for q in bpts))
                    if dy > 0.3:
                        off[1] += dy
            dest.append(rec(mesh, tex, off, atlas, 1.0, tr + vis_rot, part_texs))
            for p in entry["parts"]:
                pm = p.get("mesh_filename") or ""
                if not pm:
                    continue
                po = [off[k] + _vec3(p.get("offset"))[k] for k in range(3)]
                dest.append(rec(pm, p.get("texture_filename", ""), po, atlas,
                                1.0, tr + vis_rot, part_texs))
            continue

        # 底盘主体（chassis）不吃自己的 offset.y：
        # tank_1.vehicle / tank_2.vehicle 的 chassis 写了 offset="0 -0.8 0"，
        # 但按它落位车体世界底面 0.09 会沉到履带底 0.48 以下、贴住地面，
        # 且比同车残骸网格低 0.54m、与炮塔底（2.84）脱开 0.75m；
        # 忽略后车体 [0.89,2.89] 正坐在履带 [0.48,1.93] 上、车顶与炮塔底接合，
        # 与绿皮带坦克一致。原版其余 chassis offset 为 0，不影响其它车。
        if cls == "chassis":
            off[1] = 0.0
        off = [off[k] + visual_offset[k] for k in range(3)]
        if mesh:
            dest.append(rec(mesh, tex, off, atlas, 1.0, 0.0, part_texs))
        # <visual class="track"> 下可能有多个独立 <part mesh_filename=...>
        for p in entry["parts"]:
            pm = p.get("mesh_filename") or ""
            if not pm:
                continue
            po = [off[k] + _vec3(p.get("offset"))[k] for k in range(3)]
            dest.append(rec(pm, p.get("texture_filename", ""), po, atlas,
                            1.0, 0.0, part_texs))

    # 独立武器模型（主炮管、导弹架、吊钩等）：挂在各自 <turret> 的 weapon_offset 上，
    # 随炮塔朝向旋转；只在完好态出现（损毁后炮管脱落）。
    for ti, t in enumerate(turrets):
        wk = t["weapon_key"]
        if not wk:
            continue
        wm = weapon_models(wk)
        if not wm:
            continue
        to, tr = turret_pos(ti)
        wo = t["weapon_offset"]
        c, s = math.cos(tr), math.sin(tr)
        # 武器高度：不能直接叠加 weapon_offset.y —— 武器网格自身已按安装高度建模，
        # 再加一次 y 偏移会让炮管浮在炮塔上方（SEV90 / Legion / Wiesel / 巡逻艇等）。
        # 改为锚定到炮塔网格前脸的竖向中心；拿不到炮塔网格（empty.mesh 占位、
        # 固定三脚架武器）时退回原始公式。
        wy = wo[1]
        anchor = front_face_center_y(points_of(turret_meshes.get(ti)), wo[0])
        if anchor is not None:
            wy = anchor
        pos = [to[0] + visual_offset[0] + c * wo[0] + s * wo[2],
               to[1] + visual_offset[1] + wy,
               to[2] + visual_offset[2] - s * wo[0] + c * wo[2]]
        for mesh, tex in wm:
            normal.append(rec(mesh, tex, pos, [0.0, 0.0, 1.0, 1.0], 1.0, tr))

    # 40mm.mesh 是占位网格（见 PLACEHOLDER_MESHES），实机不显形，丢掉
    normal = [x for x in normal if x["m"] not in PLACEHOLDER_MESHES]
    broken = [x for x in broken if x["m"] not in PLACEHOLDER_MESHES]
    return normal, broken


def _fallback_recs(entries: list[tuple[str, str, float]]) -> list[dict]:
    """把 FALLBACK_SKINS 里的 (mesh, texture, 绕 Y 旋转) 展开成实例记录。"""
    out = []
    for mesh, tex, rot in entries:
        out.append({"m": os.path.basename(mesh), "t": os.path.basename(tex),
                    "o": [0.0, 0.0, 0.0], "a": [0.0, 0.0, 1.0, 1.0],
                    "s": 1.0, "r": round(rot, 3)})
    return out


def main() -> None:
    items = parse_table()
    vdir = VANILLA / "vehicles"
    mdir = VANILLA / "models"
    tdir = VANILLA / "textures"
    table_ids = {it["id"] for it in items}
    fgroup = faction_skins()

    meshes: set[str] = set()
    texs: set[str] = set()
    usable = 0
    size_cache: dict[str, list[float] | None] = {}
    for it in items:
        p = vdir / it["id"]
        if not p.is_file():
            it["normal"], it["broken"] = [], []
            continue
        normal, broken = instances_of(p, mdir, size_cache)
        # 显式无模型（见 NO_MODEL）
        hide = NO_MODEL.get(p.name, ())
        if "normal" in hide:
            normal = []
        if "broken" in hide:
            broken = []
        # 视觉只剩占位/空壳时，换游戏里真正承担外形的模型（老虎机，见 FALLBACK_SKINS）
        fb = FALLBACK_SKINS.get(p.name)
        placeholder_only = bool(fb) and not normal and not broken
        if placeholder_only:
            normal = _fallback_recs(fb[0].get("normal", []))
            broken = _fallback_recs(fb[0].get("broken", []))
        it["normal"], it["broken"] = normal, broken
        if normal or broken:
            usable += 1

        # 皮肤：同一载具在游戏里的其它样式（normal/broken 是默认样式，这里放其余样式）
        skins: list[dict] = []
        if placeholder_only:
            # 占位载具（老虎机）：默认样式 = fb[0]（名字 A/B/C），其余样式换成各自贴图
            it["sk0"] = fb[0]["k"]
            for sk in fb[1:]:
                skins.append({"k": sk["k"],
                              "normal": _fallback_recs(sk.get("normal", [])),
                              "broken": _fallback_recs(sk.get("broken", []))})
        else:
            # 阵营涂装（特殊载具）
            if it["id"] in fgroup:
                for label, vid in fgroup[it["id"]]:
                    if vid == it["id"]:
                        it["sk0"] = label
                        continue
                    sp = vdir / vid
                    if not sp.is_file():
                        continue
                    sn, sb = instances_of(sp, mdir, size_cache)
                    if sn or sb:
                        skins.append({"k": label, "normal": sn, "broken": sb})
            # 老兵包涂装
            alt = _support_alt(it["id"], vdir, table_ids)
            if alt:
                an, ab = instances_of(vdir / alt, mdir, size_cache)
                if an or ab:
                    skins.append({"k": "老兵包", "normal": an, "broken": ab})
        if skins:
            it["skins"] = skins

        for v in normal + broken + [x for sk in skins for x in sk["normal"] + sk["broken"]]:
            if v["m"]:
                meshes.add(v["m"])
            if v["t"]:
                texs.add(v["t"])
            for t in v.get("tp", []):
                if t:
                    texs.add(t)

    MESH_DIR.mkdir(parents=True, exist_ok=True)
    TEX_DIR.mkdir(parents=True, exist_ok=True)
    copied = 0
    for name in sorted(meshes):
        src = mdir / name
        dst = MESH_DIR / name
        if src.is_file() and (not dst.is_file() or src.stat().st_size != dst.stat().st_size):
            shutil.copy2(src, dst)
            copied += 1
    for name in sorted(texs):
        src = tdir / name
        dst = TEX_DIR / name
        if src.is_file() and (not dst.is_file() or src.stat().st_size != dst.stat().st_size):
            shutil.copy2(src, dst)
            copied += 1

    payload = {"items": items}
    (OUT / "data.json").write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"items={len(items)} with_visuals={usable} meshes={len(meshes)} "
          f"textures={len(texs)} copied={copied}")
    print(f"data.json={(OUT / 'data.json').stat().st_size / 1024:.1f} KB")
    print(f"mesh bytes={sum((MESH_DIR / m).stat().st_size for m in meshes) / 1048576:.1f} MB")
    print(f"tex  bytes={sum((TEX_DIR / t).stat().st_size for t in texs) / 1048576:.1f} MB")


if __name__ == "__main__":
    main()
