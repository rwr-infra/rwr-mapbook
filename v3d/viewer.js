/*
 * Vehicle Scatter：载具 3D 模型 / 残骸预览（原生 WebGL，无外部库）
 *
 * 原来的 Vehicle ScatterTEST 已合并进 Vehicle Scatter 页：清单仍是页面里的三张
 * 表格（预览 / 名称 / 备注），本脚本把每行第一格（预览）换成两个槽位——模型与
 * 残骸；名称列的复制芯片、页内搜索仍由 javascripts/table-tools.js 负责。
 *
 * 全页只用**一个** WebGL 上下文：一张不进布局的离屏画布，把预览槽逐个渲染成
 * PNG dataURL，填进槽位自己的 <img>。这样图片随文档流一起滚动，由浏览器合成器
 * 直接拖动，彻底避免 fixed 画布 + scissor 方案在滚动时因主线程阻塞（解析 mesh /
 * 解码贴图）造成的「预览拖在页面后面」。
 *
 * 加载策略：一次全量加载
 * ----------------------
 * 页面打开时就把全部清单项（模型 normal 与残骸 key="broken"，连同各项的其它
 * 样式）的 mesh 与贴图一次取回、常驻显存：233 项共 300 多个 mesh、270 张贴图
 * （约 76 MB）。资源只增不减，没有引用计数释放，滚动、切换样式都不再发请求。
 * 代价是首屏要等 76 MB 下完；收益是滚到哪一行都是现成的图。
 *
 * 槽位仍按每帧 3 个分帧光栅化成 PNG：一次把 466 个槽全画完会长时间占住主线程。
 *
 * 资源来自 vanilla 原始文件（tools/v3d/build.py 提取到 docs/v3d/）：
 *   data.json             清单 + 每项的 visual 组合（97 KB，首屏一次读取）
 *   meshes/<name>.mesh    Ogre v1.41 二进制网格（浏览器端直接解析）
 *   textures/<name>.png   原始贴图
 */

(function () {
  "use strict";

  if (document.documentElement.getAttribute("data-ts-page") !== "vehicle") return;

  var self = document.currentScript || document.querySelector('script[src*="v3d/viewer.js"]');
  var BASE = "";
  if (self && self.src) {
    BASE = new URL(self.src, location.href).pathname.replace(/v3d\/viewer\.js$/, "");
  }
  var V3D = BASE + "v3d/";
  var MESH_URL = V3D + "meshes/";
  var TEX_URL = V3D + "textures/";
  var MAX_CONCURRENT = 8; // 同时下载上限
  var SLOTS_PER_FRAME = 3; // 每帧最多光栅化几个槽，避免 PNG 编码卡顿

  var LANG = (document.documentElement.lang || "zh-hans").toLowerCase();
  var T = LANG.indexOf("en") === 0
    ? { model: "Model", wreck: "Wreck", none: "No model",
        loading: "Loading…", failed: "Load failed", hud: "Loaded",
        tex: "textures", geo: "meshes", items: "items",
        note: "All vehicles are loaded when the page opens.",
        drag: "Drag to rotate · click ↻ to reset",
        reset: "Reset view",
        def: "Default", skin: "Switch style" }
    : LANG.indexOf("hant") !== -1
    ? { model: "模型", wreck: "殘骸", none: "無模型",
        loading: "載入中…", failed: "載入失敗", hud: "已載入",
        tex: "貼圖", geo: "網格", items: "項",
        note: "開啟頁面時一次載入全部載具。",
        drag: "拖動旋轉 · 點 ↻ 復位",
        reset: "重設視角",
        def: "原版", skin: "切換樣式" }
    : { model: "模型", wreck: "残骸", none: "无模型",
        loading: "加载中…", failed: "加载失败", hud: "已加载",
        tex: "贴图", geo: "网格", items: "项",
        note: "打开页面时一次加载全部载具。",
        drag: "拖动旋转 · 点 ↻ 复位",
        reset: "复位视角",
        def: "原版", skin: "切换样式" };

  /* ── 数学：列主序 mat4 ─────────────────────────────────────────────── */

  function mul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] +
                       a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  }
  function perspective(fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * nf, -1,
      0, 0, 2 * far * near * nf, 0
    ]);
  }
  function lookAt(eye, at, up) {
    function norm(v) { var l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
    function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
    var z = norm([eye[0] - at[0], eye[1] - at[1], eye[2] - at[2]]);
    var x = norm(cross(up, z));
    var y = cross(z, x);
    return new Float32Array([
      x[0], y[0], z[0], 0,
      x[1], y[1], z[1], 0,
      x[2], y[2], z[2], 0,
      -(x[0] * eye[0] + x[1] * eye[1] + x[2] * eye[2]),
      -(y[0] * eye[0] + y[1] * eye[1] + y[2] * eye[2]),
      -(z[0] * eye[0] + z[1] * eye[1] + z[2] * eye[2]), 1
    ]);
  }
  function translate(x, y, z) {
    return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
  }
  function rotY(a) {
    var c = Math.cos(a), s = Math.sin(a);
    return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
  }
  function scale(s) {
    return new Float32Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]);
  }

  /* ── Ogre v1.41 二进制 .mesh 解析 ─────────────────────────────────────
     参考 OgreMeshFileFormat.h / OgreMeshSerializerImpl.cpp：
       chunk = uint16 id + uint32 len（含 6 字节头）
       0x1000 文件头（以 \n 结尾的版本串）
       0x3000 M_MESH → 1 字节骨架标志，然后 0x5000 共享几何 / 0x4000 submesh
       0x5000 M_GEOMETRY → uint32 vertexCount,
           0x5100 顶点声明 → 0x5110 (source,type,semantic,offset,index) × 5 uint16
           0x5200 顶点缓冲 → uint16 bind, uint16 stride, 0x5210 原始字节
       0x4000 M_SUBMESH → 材质名(\n 结尾), bool useShared,
           uint32 indexCount, bool idx32, 索引数组,
           若 !useShared 再跟一个 0x5000
     语义：POSITION=1, NORMAL=4, TEXCOORD=7；类型：FLOAT2=1, FLOAT3=2
     ⚠️ 少数文件（prison_hatch 等）顶层 chunk 的 len 超出文件尾，按文件长夹断。
  ─────────────────────────────────────────────────────────────────────── */

  function chunkList(dv, limit, pos, end) {
    var out = [];
    while (pos + 6 <= end) {
      var id = dv.getUint16(pos, true), len = dv.getUint32(pos + 2, true);
      if (len < 6) break;
      var stop = Math.min(pos + len, limit);
      out.push({ id: id, s: pos + 6, e: stop });
      if (pos + len > limit) break;
      pos += len;
    }
    return out;
  }

  function readGeometry(dv, limit, s, e) {
    var vc = dv.getUint32(s, true);
    var decl = [], bufs = {};
    var kids = chunkList(dv, limit, s + 4, e);
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.id === 0x5100) {
        var els = chunkList(dv, limit, k.s, k.e);
        for (var j = 0; j < els.length; j++) {
          if (els[j].id === 0x5110) {
            var q = els[j].s;
            decl.push({
              src: dv.getUint16(q, true), type: dv.getUint16(q + 2, true),
              sem: dv.getUint16(q + 4, true), off: dv.getUint16(q + 6, true),
              idx: dv.getUint16(q + 8, true)
            });
          }
        }
      } else if (k.id === 0x5200) {
        var bind = dv.getUint16(k.s, true), stride = dv.getUint16(k.s + 2, true);
        var subs = chunkList(dv, limit, k.s + 4, k.e);
        for (var m = 0; m < subs.length; m++) {
          if (subs[m].id === 0x5210) bufs[bind] = { stride: stride, s: subs[m].s, e: subs[m].e };
        }
      }
    }
    return { vc: vc, decl: decl, bufs: bufs };
  }

  function readAttr(dv, limit, geom, sem, wantType, idx) {
    for (var i = 0; i < geom.decl.length; i++) {
      var d = geom.decl[i];
      if (d.sem !== sem || d.type !== wantType || d.idx !== idx) continue;
      var buf = geom.bufs[d.src];
      if (!buf) continue;
      var comps = wantType === 1 ? 2 : 3;
      var out = new Float32Array(geom.vc * comps);
      for (var v = 0; v < geom.vc; v++) {
        var p = buf.s + v * buf.stride + d.off;
        if (p + comps * 4 > limit) break;
        for (var c = 0; c < comps; c++) out[v * comps + c] = dv.getFloat32(p + c * 4, true);
      }
      return out;
    }
    return null;
  }

  function parseOgre(arrayBuffer) {
    var dv = new DataView(arrayBuffer), limit = arrayBuffer.byteLength;
    var u8 = new Uint8Array(arrayBuffer);
    var pos = 2;
    while (pos < limit && u8[pos] !== 10) pos++;
    pos++;
    var tops = chunkList(dv, limit, pos, limit);
    var shared = null, subs = [];
    for (var t = 0; t < tops.length; t++) {
      if (tops[t].id !== 0x3000) continue;
      // 0x3000 的长度字段有时比实际内容短：用下一个顶层块起点兜底
      var hardEnd = Math.max(tops[t].e, t + 1 < tops.length ? tops[t + 1].s - 6 : limit);
      var kids = chunkList(dv, limit, tops[t].s + 1, hardEnd);
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (k.id === 0x5000) {
          shared = readGeometry(dv, limit, k.s, k.e);
        } else if (k.id === 0x4000) {
          var nl = k.s;
          while (nl < limit && u8[nl] !== 10) nl++;
          var p = nl + 1;
          var useShared = u8[p++];
          var ic = dv.getUint32(p, true); p += 4;
          var idx32 = u8[p++];
          var idx;
          if (idx32) {
            idx = new Uint32Array(ic);
            for (var a = 0; a < ic; a++) idx[a] = dv.getUint32(p + a * 4, true);
          } else {
            idx = new Uint16Array(ic);
            for (var b = 0; b < ic; b++) idx[b] = dv.getUint16(p + b * 2, true);
          }
          p += ic * (idx32 ? 4 : 2);
          var own = null;
          var sk = chunkList(dv, limit, p, k.e);
          for (var q = 0; q < sk.length; q++) {
            if (sk[q].id === 0x5000) own = readGeometry(dv, limit, sk[q].s, sk[q].e);
          }
          subs.push({ idx: idx, geom: useShared ? shared : own });
        }
      }
    }
    var out = [];
    for (var s = 0; s < subs.length; s++) {
      var g = subs[s].geom;
      if (!g || !g.vc || !subs[s].idx.length) continue;
      var posArr = readAttr(dv, limit, g, 1, 2, 0);
      var norArr = readAttr(dv, limit, g, 4, 2, 0);
      var uvArr = readAttr(dv, limit, g, 7, 1, 0);
      if (!posArr) continue;
      if (!norArr) norArr = new Float32Array(posArr.length); // 缺法线时由 shader 兜底
      if (!uvArr) uvArr = new Float32Array(g.vc * 2);
      out.push({ pos: posArr, nor: norArr, uv: uvArr, idx: subs[s].idx, vc: g.vc, ic: subs[s].idx.length });
    }
    return out;
  }

  /* ── WebGL 初始化（离屏画布，不进入 DOM 布局） ───────────────────────── */

  var canvas = document.createElement("canvas");
  var gl = canvas.getContext("webgl2", {
    alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true
  }) || canvas.getContext("webgl", {
    alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true
  });
  if (!gl) {
    var fail = document.createElement("p");
    fail.className = "v3d-hud";
    fail.textContent = "WebGL unavailable";
    document.body.appendChild(fail);
    return;
  }
  var AF = gl.getExtension("EXT_texture_filter_anisotropic") ||
           gl.getExtension("MOZ_EXT_texture_filter_anisotropic") ||
           gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
  var afMax = AF ? Math.min(8, gl.getParameter(AF.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 0;

  var VS = [
    "attribute vec3 aPos; attribute vec3 aNor; attribute vec2 aUV;",
    "uniform mat4 uMVP; uniform vec4 uAtlas;",
    "varying vec3 vN; varying vec2 vUV;",
    "void main(){ vN = aNor; vUV = (aUV + uAtlas.xy) / uAtlas.zw; gl_Position = uMVP * vec4(aPos,1.0); }"
  ].join("\n");
  var FS = [
    "precision mediump float;",
    "uniform sampler2D uTex;",
    "varying vec3 vN; varying vec2 vUV;",
    "void main(){",
    "  vec3 n = normalize(vN + vec3(0.0001));",
    "  float d = max(dot(n, normalize(vec3(0.45,0.82,0.55))), 0.0);",
    "  float b = max(dot(n, normalize(vec3(-0.5,0.25,-0.6))), 0.0);",
    "  vec4 tex = texture2D(uTex, vUV);",
    "  if (tex.a < 0.08) discard; // 游戏贴图大量使用 alpha 镂空（如 vfs_body.png）",
    "  vec3 c = pow(tex.rgb, vec3(0.88)) * 1.06; // 轻微提亮焦黑残骸的细节",
    "  gl_FragColor = vec4(c * (0.36 + 0.70*d + 0.14*b), tex.a);",
    "}"
  ].join("\n");

  function shader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  var prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  var A_POS = gl.getAttribLocation(prog, "aPos");
  var A_NOR = gl.getAttribLocation(prog, "aNor");
  var A_UV = gl.getAttribLocation(prog, "aUV");
  var U_MVP = gl.getUniformLocation(prog, "uMVP");
  var U_TEX = gl.getUniformLocation(prog, "uTex");
  var U_ATLAS = gl.getUniformLocation(prog, "uAtlas");
  var BLANK_TEX = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, BLANK_TEX);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
                new Uint8Array([190, 186, 178, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  /* ── 资源缓存：全量加载，取回后常驻（没有释放路径） ───────────────────── */

  var MESHES = Object.create(null); // name → { refs, state, parts, gpu, ctrl }
  var TEXS = Object.create(null);   // name → { refs, state, tex, ctrl }
  var MESH_ERRORS = Object.create(null);
  var queue = [], running = 0, bytesLoaded = 0;

  function pump() {
    while (running < MAX_CONCURRENT && queue.length) {
      var job = queue.shift();
      if (job.ctrl.signal.aborted) continue;
      running++;
      fetch(job.url, { signal: job.ctrl.signal }).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.arrayBuffer();
      }).then(function (buf) {
        running--;
        bytesLoaded += buf.byteLength;
        job.done(buf);
        pump();
      }).catch(function (e) {
        running--;
        if (e && e.name !== "AbortError") {
          if (job.fail) job.fail();
        }
        pump();
      });
    }
  }
  function enqueue(url, ctrl, done, fail) {
    queue.push({ url: url, ctrl: ctrl, done: done, fail: fail });
    pump();
  }

  function uploadMesh(rec) {
    var parts = rec.parts || [];
    var gpu = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var g = {
        idx: gl.createBuffer(), count: p.ic,
        type: p.vc > 65535 || p.ic > 65535 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
      };
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.type === gl.UNSIGNED_INT ? new Uint32Array(p.idx) : new Uint16Array(p.idx), gl.STATIC_DRAW);
      g.pos = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, g.pos);
      gl.bufferData(gl.ARRAY_BUFFER, p.pos, gl.STATIC_DRAW);
      g.nor = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, g.nor);
      gl.bufferData(gl.ARRAY_BUFFER, p.nor, gl.STATIC_DRAW);
      g.uv = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, g.uv);
      gl.bufferData(gl.ARRAY_BUFFER, p.uv, gl.STATIC_DRAW);
      gpu.push(g);
    }
    rec.gpu = gpu;
    rec.state = "ready";
  }

  function ensureMesh(name) {
    if (!name) return;
    var rec = MESHES[name];
    if (rec) { rec.refs++; return; }
    rec = MESHES[name] = { refs: 1, state: "loading", ctrl: new AbortController(), gpu: null, parts: null };
    enqueue(MESH_URL + encodeURIComponent(name), rec.ctrl, function (buf) {
      if (rec.refs <= 0) return;
      try {
        rec.parts = parseOgre(buf);
        uploadMesh(rec);
      } catch (e) {
        MESH_ERRORS[name] = String((e && e.message) || e);
        rec.state = "error";
      }
      invalidateResource(name);
    }, function () { rec.state = "error"; invalidateResource(name); });
  }

  function uploadTex(rec, blob) {
    return (typeof createImageBitmap === "function"
      ? createImageBitmap(blob)
      : new Promise(function (ok, no) {
          var u = URL.createObjectURL(blob), im = new Image();
          im.onload = function () { URL.revokeObjectURL(u); ok(im); };
          im.onerror = function () { URL.revokeObjectURL(u); no(); };
          im.src = u;
        })
    ).then(function (img) {
      if (rec.refs <= 0) return;
      var t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (AF && afMax) gl.texParameterf(gl.TEXTURE_2D, AF.TEXTURE_MAX_ANISOTROPY_EXT, afMax);
      if (img.close) img.close();
      rec.tex = t;
      rec.state = "ready";
    });
  }

  function ensureTex(name) {
    if (!name) return;
    var rec = TEXS[name];
    if (rec) { rec.refs++; return; }
    rec = TEXS[name] = { refs: 1, state: "loading", tex: null, ctrl: new AbortController() };
    enqueue(TEX_URL + encodeURIComponent(name), rec.ctrl, function (buf) {
      if (rec.refs <= 0) return;
      uploadTex(rec, new Blob([buf])).then(function () {
        invalidateResource(name);
      }).catch(function () {
        rec.state = "error";
        invalidateResource(name);
      });
    }, function () { rec.state = "error"; invalidateResource(name); });
  }

  function visualTexs(v) {
    var out = [];
    if (v.t) out.push(v.t);
    if (v.tp) for (var i = 0; i < v.tp.length; i++) if (v.tp[i]) out.push(v.tp[i]);
    return out;
  }
  function acquire(visuals) {
    for (var i = 0; i < visuals.length; i++) {
      ensureMesh(visuals[i].m);
      var ts = visualTexs(visuals[i]);
      for (var j = 0; j < ts.length; j++) ensureTex(ts[j]);
    }
  }

  function readyOf(visuals, kind) {
    if (!visuals.length) return { state: "none" };
    var pending = 0, error = 0;
    for (var i = 0; i < visuals.length; i++) {
      var v = visuals[i];
      var mr = MESHES[v.m], tr = TEXS[v.t];
      if (!mr || mr.state === "loading") pending++;
      var ts = visualTexs(v);
      for (var j = 0; j < ts.length; j++) {
        var t2 = TEXS[ts[j]];
        if (t2 && t2.state === "loading") pending++;
        if (t2 && t2.state === "error") error++;
      }
      if (mr && mr.state === "error") error++;
      if (tr && tr.state === "error") error++;
    }
    if (error) return { state: "error" };
    if (pending) return { state: "loading" };
    return { state: "ready", kind: kind };
  }

  /* ── 绘制一个预览槽到离屏画布，再把 PNG 填进槽位内的 <img> ─────────────── */

  function boundsOf(visuals) {
    // 同一组 visual 的取景只算一次：拖动旋转、切换样式、窗口缩放都会重画同一个槽，
    // 而这里要把全部顶点堆起来排序求分位数，几百个槽重复算会明显拖慢拖动。
    if (visuals._box) return visuals._box;
    var xs = [], ys = [], zs = [], complete = true;
    for (var i = 0; i < visuals.length; i++) {
      var rec = MESHES[visuals[i].m];
      if (!rec || !rec.parts) { complete = false; continue; }
      var o = visuals[i].o || [0, 0, 0];
      var sc = visuals[i].s || 1, rt = visuals[i].r || 0;
      var cr = Math.cos(rt), sr = Math.sin(rt);
      for (var p = 0; p < rec.parts.length; p++) {
        var a = rec.parts[p].pos;
        for (var v = 0; v < a.length; v += 3) {
          var px = a[v] * sc, py = a[v + 1] * sc, pz = a[v + 2] * sc;
          // 绕 Y 旋转后再平移（与绘制时的 model 矩阵一致）
          xs.push(cr * px + sr * pz + o[0]);
          ys.push(py + o[1]);
          zs.push(-sr * px + cr * pz + o[2]);
        }
      }
    }
    if (!ys.length) return null;
    // 取景范围按各轴去掉两端 2% 的极值（分位数）来算：天线、细杆这类顶点很少的
    // 突出物会把包围盒整个拉高/拉长，按 0..100% 取景会让车身主体被挤到画面下方
    // （坦克炮塔顶上一根只有 24 个顶点的天线就能把车压到槽位底边且缩得很小）。
    // 裁掉的只是这些稀疏尖刺；相机距离仍留有余量，天线不会被裁出画面。
    function q(arr, t) {
      var s = arr.slice().sort(function (a, b) { return a - b; });
      var i = t * (s.length - 1), lo = Math.floor(i), hi = Math.min(lo + 1, s.length - 1);
      return s[lo] + (s[hi] - s[lo]) * (i - lo);
    }
    var CUT = 0.02;
    var c = [(q(xs, CUT) + q(xs, 1 - CUT)) / 2,
             (q(ys, CUT) + q(ys, 1 - CUT)) / 2,
             (q(zs, CUT) + q(zs, 1 - CUT)) / 2];
    // 半径仍取「离中心最远的顶点距离」：任何部件（包括天线尖）都落在取景球里，不会被裁掉
    var r = 0.5, dx, dy, dz;
    for (var j = 0; j < ys.length; j++) {
      dx = xs[j] - c[0]; dy = ys[j] - c[1]; dz = zs[j] - c[2];
      var d = dx * dx + dy * dy + dz * dz;
      if (d > r * r) r = Math.sqrt(d);
    }
    var box = { center: c, radius: r };
    if (complete) visuals._box = box; // 有 mesh 还没解析完时先不缓存，免得把半截结果留下
    return box;
  }

  function drawVisuals(visuals, w, h, yaw, pitch) {
    var box = boundsOf(visuals);
    if (!box || w < 4 || h < 4) return null;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    var c = box.center, r = box.radius;
    // 默认 30° 俯角，pitch 在此基础上自由上下旋转；yaw 绕载具中心原地转，画面不跳动。
    // 上下不设限，只在正上/正下方留一点余量，避免视线与 up 向量共线时 lookAt 退化。
    var bx = 0.78, by = 0.52, bz = 0.86;
    var hlen = Math.hypot(bx, bz), a0 = Math.atan2(by, hlen);
    var a = Math.max(-Math.PI / 2 + 0.02, Math.min(Math.PI / 2 - 0.02, a0 + (pitch || 0)));
    // 越接近正上/正下方，载具长轴越铺满竖向视野，稍拉远相机避免裁切
    var dist = r * (2.95 + 1.6 * Math.max(0, Math.abs(Math.sin(a)) - 0.42));
    var eye = [c[0] + dist * Math.cos(a) * (bx / hlen),
               c[1] + dist * Math.sin(a),
               c[2] + dist * Math.cos(a) * (bz / hlen)];
    var proj = perspective(0.62, w / h, Math.max(0.05, dist / 30), dist * 8);
    var view = lookAt(eye, c, [0, 1, 0]);
    var vp = mul(proj, view);
    var pivot = mul(translate(c[0], c[1], c[2]),
                    mul(rotY(yaw || 0), translate(-c[0], -c[1], -c[2])));

    gl.useProgram(prog);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1i(U_TEX, 0);
    gl.activeTexture(gl.TEXTURE0);

    for (var i = 0; i < visuals.length; i++) {
      var v = visuals[i];
      var rec = MESHES[v.m];
      if (!rec || !rec.gpu) continue;
      var model = mul(pivot, mul(translate(v.o[0], v.o[1], v.o[2]),
                                 mul(rotY(v.r || 0), scale(v.s || 1))));
      gl.uniformMatrix4fv(U_MVP, false, mul(vp, model));
      var at = v.a || [0, 0, 1, 1];
      gl.uniform4f(U_ATLAS, at[0], at[1], at[2], at[3]);
      for (var g = 0; g < rec.gpu.length; g++) {
        var texName = (v.tp && v.tp[g]) || v.t;
        var tr = TEXS[texName];
        gl.bindTexture(gl.TEXTURE_2D, tr && tr.tex ? tr.tex : BLANK_TEX);
        var x = rec.gpu[g];
        gl.bindBuffer(gl.ARRAY_BUFFER, x.pos);
        gl.enableVertexAttribArray(A_POS); gl.vertexAttribPointer(A_POS, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, x.nor);
        gl.enableVertexAttribArray(A_NOR); gl.vertexAttribPointer(A_NOR, 3, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, x.uv);
        gl.enableVertexAttribArray(A_UV); gl.vertexAttribPointer(A_UV, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, x.idx);
        gl.drawElements(gl.TRIANGLES, x.count, x.type, 0);
      }
    }
    return canvas.toDataURL("image/png");
  }

  function drawSlot(slot, dpr) {
    var rect = slot.getBoundingClientRect();
    var w = Math.round(rect.width * dpr), h = Math.round(rect.height * dpr);
    var img = slot.querySelector(".v3d-slot__img");
    var yaw = +(slot._yaw || 0).toFixed(3), pitch = +(slot._pitch || 0).toFixed(3);
    var key = slot.dataset.idx + ":" + slot.dataset.kind + ":" + w + "x" + h +
              ":" + yaw + ":" + pitch + ":" + (slot._ver || 0);
    if (slot.dataset.rendered === key) return false;
    if (w < 4 || h < 4) return false;

    var idx = +slot.dataset.idx;
    var item = ITEMS[idx];
    var kind = slot.dataset.kind;
    var skins = skinsOf(item);
    var visuals = (skins[slot._skin || 0] || skins[0])[kind];
    var st = readyOf(visuals, kind);
    slotMsg(slot, st);
    if (st.state !== "ready") {
      if (img && img.hasAttribute("src")) img.removeAttribute("src");
      slot.dataset.rendered = key;
      return false;
    }
    var url = drawVisuals(visuals, w, h, yaw, pitch);
    if (!url) return false;
    if (img) img.src = url;
    slot.dataset.rendered = key;
    return true;
  }

  /* ── 列表构建与全量加载 ─────────────────────────────────────────────── */

  var ITEMS = [], ROWS = [], SLOTS = [], active = [];
  var hud = null, canvasReady = false;
  var pendingSlots = [], pendingSet = new Set(), renderFrame = false;

  function esc(s) {
    return String(s || "").replace(/[&<>"]/g, function (c) {
      return c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;";
    });
  }

  function invalidateSlot(slot) {
    if (!slot) return;
    slot._ver = (slot._ver || 0) + 1;
    if (!pendingSet.has(slot)) {
      pendingSet.add(slot);
      pendingSlots.push(slot);
    }
    scheduleRender();
  }
  function invalidateItem(idx) {
    for (var k = 0; k < SLOTS.length; k++) {
      if (+SLOTS[k].dataset.idx === idx) invalidateSlot(SLOTS[k]);
    }
  }
  function invalidateResource(name) {
    // 只重画「当前显示的那份 visual 真正用到这个资源」的槽：全量加载时 577 个资源
    // 陆续到位，若按项判断会把同一槽反复标脏（别的样式到位也算命中），多画很多遍。
    for (var k = 0; k < SLOTS.length; k++) {
      var slot = SLOTS[k], it = ITEMS[+slot.dataset.idx];
      if (!it) continue;
      var sk = skinsOf(it)[slot._skin || 0] || skinsOf(it)[0];
      var vis = sk[slot.dataset.kind] || [];
      for (var vi = 0; vi < vis.length; vi++) {
        var v = vis[vi];
        if (v.m === name || v.t === name || (v.tp && v.tp.indexOf(name) !== -1)) {
          invalidateSlot(slot);
          break;
        }
      }
    }
    updateHud();
  }

  /* 皮肤（样式）：默认样式是 item.normal / item.broken，其它样式在 item.skins 里；
     item.sk0 是默认样式的名字（如「绿皮带」「A」），没有就显示「原版」。 */
  function skinsOf(it) {
    if (!it._skins) {
      var list = [{ k: it.sk0 || T.def, normal: it.normal, broken: it.broken }];
      if (it.skins) for (var i = 0; i < it.skins.length; i++) list.push(it.skins[i]);
      it._skins = list;
    }
    return it._skins;
  }
  function eachVisual(it, fn) {
    var sk = skinsOf(it);
    for (var i = 0; i < sk.length; i++) { fn(sk[i].normal); fn(sk[i].broken); }
  }

  function skinUi(idx, skins, kind) {
    var opts = [];
    for (var s = 0; s < skins.length; s++) {
      opts.push('<button type="button" class="v3d-skin__opt' + (s === 0 ? ' is-on' : '') +
                '" data-skin="' + s + '">' + esc(skins[s].k) + '</button>');
    }
    return '<details class="v3d-skin" data-kind="' + kind + '">' +
      '<summary class="v3d-skin__chip" title="' + esc(T.skin) + '">' +
        '<span class="v3d-skin__label">' + esc(skins[0].k) + '</span>' +
        '<svg class="v3d-skin__arrow" viewBox="0 0 10 10" aria-hidden="true">' +
          '<path d="M2 3.4 5 6.6 8 3.4" fill="none" stroke="currentColor" stroke-width="1.6" ' +
          'stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      '</summary>' +
      '<div class="v3d-skin__list">' + opts.join("") + '</div></details>';
  }

  // 单行的两个槽位（模型 + 残骸）。结构与合并前 TEST 列表里的槽位一致，
  // 只是从 .v3d-item 挪进了表格的第一格。
  function slotHtml(i, label, kind, has, item) {
    var skins = skinsOf(item);
    return '<div class="v3d-slot" data-idx="' + i + '" data-kind="' + kind + '" title="' + T.drag + '">' +
      '<img class="v3d-slot__img" alt="">' +
      '<div class="v3d-slot__head">' +
        '<span class="v3d-slot__tag">' + label + '</span>' +
        (skins.length > 1 ? skinUi(i, skins, kind) : '') +
      '</div>' +
      '<button type="button" class="v3d-slot__hint" title="' + esc(T.reset) +
        '" aria-label="' + esc(T.reset) + '">↻</button>' +
      '<span class="v3d-slot__msg">' + (has ? T.loading : T.none) + '</span>' +
      '</div>';
  }

  // 行 → 引用值：名称列（第二格）最后一行的那个值。table-tools.js 先跑，
  // 已把值包成 code.ts-tpl（data-ts-value）；万一它没跑成，退回到「最后一个
  // <br> 之后」的文本。
  function refOfRow(tr) {
    var cell = tr.cells[1];
    if (!cell) return "";
    var code = cell.querySelector("code.ts-tpl");
    if (code) return (code.getAttribute("data-ts-value") || "").trim();
    var text = "";
    for (var n = cell.childNodes.length - 1; n >= 0; n--) {
      var node = cell.childNodes[n];
      if (node.nodeType === 1 && node.tagName === "BR") break;
      text = (node.textContent || "") + text;
    }
    return text.trim();
  }

  function buildTable(items) {
    ITEMS = items;
    var root = document.querySelector("article.md-content__inner") || document;
    var byRef = Object.create(null);
    for (var i = 0; i < items.length; i++) byRef[items[i].ref] = i;
    ROWS = new Array(items.length);
    var tables = root.querySelectorAll("table");
    for (var t = 0; t < tables.length; t++) {
      var table = tables[t];
      // 与 table-tools.js / extra.css 同一判据：折叠块、提示框、.ts-plain 里的表不是清单
      if (table.closest("details, .admonition, .ts-plain")) continue;
      var trs = table.querySelectorAll("tbody > tr");
      for (var r = 0; r < trs.length; r++) {
        var tr = trs[r];
        if (tr.cells.length < 2) continue;
        var idx = byRef[refOfRow(tr)];
        if (idx == null || ROWS[idx]) continue;
        var it = items[idx];
        // 第一格（预览）换成 3D 槽位：模型 + 残骸
        tr.cells[0].innerHTML =
          slotHtml(idx, T.model, "normal", it.normal.length > 0, it) +
          slotHtml(idx, T.wreck, "broken", it.broken.length > 0, it);
        tr.classList.add("v3d-row");
        tr.setAttribute("data-idx", idx);
        ROWS[idx] = tr;
      }
    }
    SLOTS = Array.prototype.slice.call(root.querySelectorAll(".v3d-slot"));
    bindDrag(root);
    bindSkin(root);
    canvasReady = true;
    loadAll();
  }

  /* ── 样式抽屉：点标签右侧的小按钮展开，选一项即切换（模型/残骸两个槽同步） ── */
  function syncSkinUi(slot) {
    var skins = skinsOf(ITEMS[+slot.dataset.idx]);
    var s = slot._skin || 0, chip = slot.querySelector(".v3d-skin__label");
    if (chip && skins[s] && chip.textContent !== skins[s].k) chip.textContent = skins[s].k;
    var opts = slot.querySelectorAll(".v3d-skin__opt");
    for (var k = 0; k < opts.length; k++) {
      opts[k].classList.toggle("is-on", +opts[k].dataset.skin === s);
      opts[k].setAttribute("aria-pressed", +opts[k].dataset.skin === s ? "true" : "false");
    }
  }
  function setSkin(idx, s) {
    var it = ITEMS[idx];
    if (!it) return;
    var n = skinsOf(it).length;
    s = Math.max(0, Math.min(n - 1, s | 0));
    for (var k = 0; k < SLOTS.length; k++) {
      var slot = SLOTS[k];
      if (+slot.dataset.idx !== idx) continue;
      slot._skin = s;
      syncSkinUi(slot);
      invalidateSlot(slot);
    }
  }
  function bindSkin(list) {
    list.addEventListener("click", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var opt = t.closest(".v3d-skin__opt");
      if (opt) {
        var slot = opt.closest(".v3d-slot");
        if (slot) setSkin(+slot.dataset.idx, +opt.dataset.skin);
        var d = opt.closest("details");
        if (d) d.open = false;
        e.preventDefault();
        return;
      }
      var sum = t.closest("details.v3d-skin > summary");
      if (sum) {
        // 展开一个抽屉时收起其它抽屉
        var all = list.querySelectorAll("details.v3d-skin[open]");
        for (var k = 0; k < all.length; k++) {
          if (all[k] !== sum.parentNode) all[k].open = false;
        }
      }
    });
    list.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var all = list.querySelectorAll("details.v3d-skin[open]");
      for (var k = 0; k < all.length; k++) all[k].open = false;
    });
    // toggle 事件不冒泡，用捕获挂在容器上；展开/收起都同步槽位的抬升类，
    // 让下拉列表盖过右侧相邻的预览槽位（见 extra.css 的 .v3d-slot.is-skin-open）。
    list.addEventListener("toggle", function (e) {
      var d = e.target;
      if (!d || !d.classList || !d.classList.contains("v3d-skin")) return;
      var slot = d.closest(".v3d-slot");
      if (slot) slot.classList.toggle("is-skin-open", !!d.open);
    }, true);
  }

  /* ── 按住槽位拖动旋转（鼠标 / 触屏统一 Pointer Events） ───────────────── */
  function bindDrag(list) {
    var drag = null;
    list.addEventListener("pointerdown", function (e) {
      if (e.target.closest && e.target.closest(".v3d-skin, .v3d-slot__hint")) return; // 抽屉按钮/列表、复位按钮不触发拖动
      var slot = e.target.closest ? e.target.closest(".v3d-slot") : null;
      if (!slot || e.button !== 0) return;
      drag = { slot: slot, id: e.pointerId, x: e.clientX, y: e.clientY,
               yaw: slot._yaw || 0, pitch: slot._pitch || 0 };
      slot.classList.add("is-dragging");
      if (slot.setPointerCapture) slot.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    list.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var slot = drag.slot;
      slot._yaw = drag.yaw + (e.clientX - drag.x) * 0.012;
      slot._pitch = drag.pitch + (e.clientY - drag.y) * 0.006;
      invalidateSlot(slot);
    });
    function endDrag(e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag.slot.classList.remove("is-dragging");
      if (drag.slot.releasePointerCapture) {
        try { drag.slot.releasePointerCapture(e.pointerId); } catch (_) {}
      }
      drag = null;
    }
    list.addEventListener("pointerup", endDrag);
    list.addEventListener("pointercancel", endDrag);
    list.addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest(".v3d-slot__hint") : null;
      if (!btn) return;
      var slot = btn.closest(".v3d-slot");
      if (!slot) return;
      slot._yaw = 0; slot._pitch = 0;
      invalidateSlot(slot);
      e.preventDefault();
      e.stopPropagation();
    });
  }

  function slotMsg(slot, st) {
    var msg = slot.querySelector(".v3d-slot__msg");
    if (!msg) return;
    var text = st.state === "none" ? T.none
             : st.state === "loading" ? T.loading
             : st.state === "error" ? T.failed : "";
    if (msg.textContent !== text) msg.textContent = text;
  }

  // 全量加载：清单里出现过的每一项（连同它的其它样式）一次全部取回并常驻显存。
  // 没有「中心行 ±2」的滑动窗口，也没有释放路径；滚动交给浏览器原生完成，
  // 槽位图片随文档流一起动，不再需要任何跟帧同步的定位。
  function loadAll() {
    active = [];
    for (var i = 0; i < ITEMS.length; i++) {
      if (!ROWS[i]) continue; // 没出现在表里的项不加载
      active.push(i);
      eachVisual(ITEMS[i], acquire);
      invalidateItem(i);
    }
    updateHud();
  }

  function updateHud() {
    if (!hud) return;
    var ready = 0;
    for (var i = 0; i < active.length; i++) {
      var it = ITEMS[active[i]], sk = skinsOf(it), ok = true;
      for (var si = 0; si < sk.length && ok; si++) {
        for (var ki = 0; ki < 2 && ok; ki++) {
          var vis = sk[si][ki ? "broken" : "normal"];
          if (vis.length && readyOf(vis).state !== "ready") ok = false;
        }
      }
      if (ok) ready++;
    }
    hud.innerHTML =
      '<span class="v3d-hud__dot"></span>' +
      '<strong>' + T.hud + ' ' + ready + '/' + active.length + ' ' + T.items + '</strong>' +
      '<span>' + T.tex + ' ' + Object.keys(TEXS).length + ' · ' + T.geo + ' ' + Object.keys(MESHES).length +
      ' · ↓ ' + (bytesLoaded / 1048576).toFixed(1) + ' MB</span>' +
      '<span class="v3d-hud__note">' + T.note + ' · ' + T.drag + '</span>';
  }

  function scheduleRender() {
    if (renderFrame) return;
    renderFrame = true;
    requestAnimationFrame(function () {
      renderFrame = false;
      if (!canvasReady) return;
      var dpr = Math.min(devicePixelRatio || 1, 2);
      var n = 0;
      while (pendingSlots.length && n < SLOTS_PER_FRAME) {
        var slot = pendingSlots.shift();
        pendingSet.delete(slot);
        if (drawSlot(slot, dpr)) n++;
      }
      if (pendingSlots.length) scheduleRender();
    });
  }

  // 滚动不再参与数据处理：只由浏览器原生滚动。窗口跨过断点（如 719px）时槽位
  // 尺寸变了，把全部槽位重画一遍即可。
  addEventListener("resize", function () {
    for (var i = 0; i < SLOTS.length; i++) invalidateSlot(SLOTS[i]);
  }, { passive: true });

  function boot() {
    hud = document.getElementById("v3dHud");
    fetch(V3D + "data.json").then(function (r) { return r.json(); })
      .then(function (d) { buildTable(d.items); })
      .catch(function () {
        if (hud) hud.textContent = "data.json load failed";
      });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  // 调试探针：给自动化检查读取当前窗口与缓存状态
  window.__v3d = function () {
    var detail = [];
    for (var i = 0; i < active.length; i++) {
      var it = ITEMS[active[i]];
      detail.push({ idx: active[i], ref: it.ref,
        normal: readyOf(it.normal), broken: readyOf(it.broken),
        skins: skinsOf(it).length });
    }
    var ms = {}, ts = {};
    Object.keys(MESHES).forEach(function (k) { ms[k] = MESHES[k].state; });
    Object.keys(TEXS).forEach(function (k) { ts[k] = TEXS[k].state; });
    return { active: active.slice(),
             meshes: Object.keys(MESHES).length, tex: Object.keys(TEXS).length,
             bytes: bytesLoaded, ready: canvasReady, detail: detail, ms: ms, ts: ts,
             errors: MESH_ERRORS,
             glErr: gl.getError(), imgCount: document.querySelectorAll(".v3d-slot__img[src]").length,
             glParams: { depth: gl.getParameter(gl.DEPTH_BITS), blend: gl.isEnabled(gl.BLEND), cull: gl.isEnabled(gl.CULL_FACE) },
             renderIdx: function (idx, kind, yaw, pitch, w, h, skin) {
               var item = ITEMS[idx];
               if (!item) return null;
               var sk = skinsOf(item)[skin || 0] || skinsOf(item)[0];
               var vis = sk && sk[kind || "normal"];
               if (!vis || !vis.length || readyOf(vis, kind).state !== "ready") return null;
               return drawVisuals(vis, w || 220, h || 146, yaw || 0, pitch || 0);
             } };
  };
})();
