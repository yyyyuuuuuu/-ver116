/* pdf.js — PDF出力（外部ライブラリ不使用・自前でPDFバイト列を構築） */

/* =========================================================
   PDF 出力

   外部ライブラリに依存せず、画面に表示されている「PDF出力範囲」
   （PAGE_RECT）をそのままJPEG化し、PDFファイル内に直接埋め込む
   （PDFはJPEGを /DCTDecode でそのまま格納できる仕様になっている）。
   ネットワーク接続が無い環境でも動作する。

   ・保存前に必ずファイル名を確認するモーダルを挟む
   ・File System Access API に対応したブラウザ（Chrome/Edgeなど）
     では、一度保存したファイルへの参照を覚えておき、
     「上書き保存」で同じファイルに書き戻せる
   ・対応していないブラウザ（Firefox/Safariなど）では、保存の
     たびに保存ダイアログが出る通常のダウンロードにフォールバックする
   ========================================================= */

function dataURLToUint8Array(dataURL) {
  const base64 = dataURL.split(",")[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

function buildPdfFromJpeg(jpegBytes, pxWidth, pxHeight) {
  // A4横向き（pt）。基本的に横向きで保存する。
  const PAGE_W = 841.89;
  const PAGE_H = 595.28;
  const margin = 18;

  const maxW = PAGE_W - margin * 2;
  const maxH = PAGE_H - margin * 2;

  const ratio = pxWidth / pxHeight;
  let drawW = maxW;
  let drawH = drawW / ratio;

  if (drawH > maxH) {
    drawH = maxH;
    drawW = drawH * ratio;
  }

  const offsetX = (PAGE_W - drawW) / 2;
  const offsetY = (PAGE_H - drawH) / 2;

  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [];
  let pos = 0;

  function push(data) {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    parts.push(bytes);
    pos += bytes.length;
  }

  function beginObj(num) {
    offsets[num] = pos;
    push(num + " 0 obj\n");
  }

  push("%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n");

  beginObj(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  beginObj(2);
  push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  beginObj(3);
  push(
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " +
      PAGE_W.toFixed(2) + " " + PAGE_H.toFixed(2) +
      "] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n"
  );

  beginObj(4);
  push(
    "<< /Type /XObject /Subtype /Image /Width " + pxWidth +
      " /Height " + pxHeight +
      " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " +
      jpegBytes.length + " >>\nstream\n"
  );
  push(jpegBytes);
  push("\nendstream\nendobj\n");

  const content =
    "q " + drawW.toFixed(2) + " 0 0 " + drawH.toFixed(2) + " " +
    offsetX.toFixed(2) + " " + offsetY.toFixed(2) + " cm /Im0 Do Q";

  beginObj(5);
  push("<< /Length " + content.length + " >>\nstream\n" + content + "\nendstream\nendobj\n");

  const xrefStart = pos;
  const objCount = 6;

  push("xref\n0 " + objCount + "\n");
  push("0000000000 65535 f \n");

  for (let i = 1; i < objCount; i++) {
    push(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
  }

  push("trailer\n<< /Size " + objCount + " /Root 1 0 R >>\nstartxref\n" + xrefStart + "\n%%EOF");

  return new Blob(parts, { type: "application/pdf" });
}

// PAGE_RECT（画面に表示されている印刷枠）の中身だけを、専用のオフスクリーン
// キャンバスに描き直してJPEG化する。表示中のズーム・パン位置に左右されず、
// 常に枠の中身がそのまま出力される。背景は不透明な白で塗ってから描くので、
// 透明部分がJPEG変換時に黒くなる問題も起きない。
function renderPageToJpeg(pixelScale) {
  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = Math.round(PAGE_RECT.width * pixelScale);
  exportCanvas.height = Math.round(PAGE_RECT.height * pixelScale);

  const exportCtx = exportCanvas.getContext("2d");

  exportCtx.fillStyle = "#ffffff";
  exportCtx.fillRect(0, 0, exportCanvas.width, exportCanvas.height);

  exportCtx.save();
  exportCtx.scale(pixelScale, pixelScale);
  exportCtx.translate(-PAGE_RECT.x, -PAGE_RECT.y);

  // ページ枠の点線やラベルは画面表示用のガイドなので、PDFには含めない。
  // 選択の青い表示も出さず、矢印は黒で描く（exportMode）
  state.exportMode = true;
  const keepEdges = state.renderedEdgePoints, keepExt = state.renderedExtPoints;
  try {
    drawGroups(exportCtx, pixelScale);
    drawEdges(exportCtx, pixelScale);
    drawNodes(exportCtx, pixelScale);
  } finally {
    state.exportMode = false;
    state.renderedEdgePoints = keepEdges;
    state.renderedExtPoints = keepExt;
  }

  exportCtx.restore();

  return exportCanvas.toDataURL("image/jpeg", 0.97);
}

/* =========================================================
   ベクター出力
   線・矢印・ボックスの枠は「図形」としてPDFに書き込み（印刷してもギザギザに
   ならない）、文字だけは高解像度の透明な画像として重ねる（日本語のフォントを
   PDFに埋め込めないため）。
   ========================================================= */

// canvas 2D と同じ呼び出しを受け取って、PDFの描画命令に変換する入れ物
function createPdfVectorContext() {
  const scratch = document.createElement("canvas").getContext("2d");
  const out = [];
  const alphaKeys = new Map(); // "0.45" -> "GS1"
  let path = [];
  let hasPoint = false;
  let stack = [];

  const num = (v) => (Math.round(v * 1000) / 1000).toString();
  const st = {
    strokeStyle: "#000000", fillStyle: "#000000", lineWidth: 1, lineJoin: "miter", lineCap: "butt",
    globalAlpha: 1, dash: [], dashOffset: 0, font: "10px sans-serif"
  };

  function parseColor(css) {
    scratch.fillStyle = "#000000";
    scratch.fillStyle = css;
    const v = scratch.fillStyle;
    if (v[0] === "#") {
      return { r: parseInt(v.slice(1, 3), 16) / 255, g: parseInt(v.slice(3, 5), 16) / 255, b: parseInt(v.slice(5, 7), 16) / 255, a: 1 };
    }
    const m = v.match(/rgba?\(([^)]+)\)/);
    if (!m) return { r: 0, g: 0, b: 0, a: 1 };
    const p = m[1].split(",").map(x => parseFloat(x));
    return { r: p[0] / 255, g: p[1] / 255, b: p[2] / 255, a: p.length > 3 ? p[3] : 1 };
  }

  function gsName(alpha) {
    const key = Math.max(0, Math.min(1, Math.round(alpha * 100) / 100)).toString();
    if (!alphaKeys.has(key)) alphaKeys.set(key, "GS" + alphaKeys.size);
    return alphaKeys.get(key);
  }

  function emitPaint(kind) {
    // kind: "S"（線）／ "f"（塗り）
    if (!path.length) return;
    const isStroke = kind === "S";
    const c = parseColor(isStroke ? st.strokeStyle : st.fillStyle);
    if (c.a <= 0 && st.globalAlpha > 0 && (isStroke ? st.strokeStyle : st.fillStyle) === "transparent") return;
    if (c.a <= 0) return;
    out.push("q");
    const al = st.globalAlpha * c.a;
    if (al < 0.995) out.push("/" + gsName(al) + " gs"); // 不透明なら透明度の指定をしない（プリンタ側の処理を軽くするため）
    if (isStroke) {
      out.push(num(c.r) + " " + num(c.g) + " " + num(c.b) + " RG");
      out.push(num(st.lineWidth) + " w");
      out.push(({ round: 1, bevel: 2 }[st.lineJoin] || 0) + " j");
      out.push(({ round: 1, square: 2 }[st.lineCap] || 0) + " J");
      out.push(st.dash.length ? "[" + st.dash.map(num).join(" ") + "] " + num(st.dashOffset) + " d" : "[] 0 d");
    } else {
      out.push(num(c.r) + " " + num(c.g) + " " + num(c.b) + " rg");
    }
    out.push(path.join("\n"));
    out.push(kind);
    out.push("Q");
  }

  function bezierArc(cx, cy, r, a0, a1, ccw) {
    let delta = a1 - a0;
    if (ccw) { while (delta > 0) delta -= Math.PI * 2; if (delta < -Math.PI * 2) delta = -Math.PI * 2; }
    else { while (delta < 0) delta += Math.PI * 2; if (delta > Math.PI * 2) delta = Math.PI * 2; }
    const n = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
    const step = delta / n;
    const k = (4 / 3) * Math.tan(step / 4);
    let a = a0;
    for (let i = 0; i < n; i++) {
      const b = a + step;
      const x1 = cx + r * Math.cos(a), y1 = cy + r * Math.sin(a);
      const x4 = cx + r * Math.cos(b), y4 = cy + r * Math.sin(b);
      const x2 = x1 - k * r * Math.sin(a), y2 = y1 + k * r * Math.cos(a);
      const x3 = x4 + k * r * Math.sin(b), y3 = y4 - k * r * Math.cos(b);
      path.push([x2, y2, x3, y3, x4, y4].map(num).join(" ") + " c");
      a = b;
    }
  }

  const ctx = {
    // 描画の設定
    set strokeStyle(v) { st.strokeStyle = v; }, get strokeStyle() { return st.strokeStyle; },
    set fillStyle(v) { st.fillStyle = v; }, get fillStyle() { return st.fillStyle; },
    set lineWidth(v) { st.lineWidth = v; }, get lineWidth() { return st.lineWidth; },
    set lineJoin(v) { st.lineJoin = v; }, get lineJoin() { return st.lineJoin; },
    set lineCap(v) { st.lineCap = v; }, get lineCap() { return st.lineCap; },
    set globalAlpha(v) { st.globalAlpha = v; }, get globalAlpha() { return st.globalAlpha; },
    set lineDashOffset(v) { st.dashOffset = v; }, get lineDashOffset() { return st.dashOffset; },
    set font(v) { st.font = v; }, get font() { return st.font; },
    textAlign: "left", textBaseline: "alphabetic",
    setLineDash(a) { st.dash = (a || []).slice(); },
    getLineDash() { return st.dash.slice(); },
    save() { stack.push(JSON.parse(JSON.stringify(st))); out.push("q"); },
    restore() { const s = stack.pop(); if (s) Object.assign(st, s); out.push("Q"); },
    // 経路
    beginPath() { path = []; hasPoint = false; },
    moveTo(x, y) { path.push(num(x) + " " + num(y) + " m"); hasPoint = true; },
    lineTo(x, y) { path.push(num(x) + " " + num(y) + (hasPoint ? " l" : " m")); hasPoint = true; },
    closePath() { path.push("h"); },
    rect(x, y, w, h) { path.push([x, y, w, h].map(num).join(" ") + " re"); hasPoint = true; },
    arc(cx, cy, r, a0, a1, ccw) {
      const sx = cx + r * Math.cos(a0), sy = cy + r * Math.sin(a0);
      path.push(num(sx) + " " + num(sy) + (hasPoint ? " l" : " m"));
      hasPoint = true;
      bezierArc(cx, cy, r, a0, a1, !!ccw);
    },
    roundRect(x, y, w, h, rad) {
      let r = Array.isArray(rad) ? rad[0] : (rad || 0);
      r = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
      if (!r) { ctx.rect(x, y, w, h); return; }
      path.push(num(x + r) + " " + num(y) + " m");
      path.push(num(x + w - r) + " " + num(y) + " l");
      bezierArc(x + w - r, y + r, r, -Math.PI / 2, 0, false);
      path.push(num(x + w) + " " + num(y + h - r) + " l");
      bezierArc(x + w - r, y + h - r, r, 0, Math.PI / 2, false);
      path.push(num(x + r) + " " + num(y + h) + " l");
      bezierArc(x + r, y + h - r, r, Math.PI / 2, Math.PI, false);
      path.push(num(x) + " " + num(y + r) + " l");
      bezierArc(x + r, y + r, r, Math.PI, Math.PI * 1.5, false);
      path.push("h");
      hasPoint = true;
    },
    stroke() { emitPaint("S"); },
    fill() { emitPaint("f"); },
    fillRect(x, y, w, h) { const keep = path; path = [[x, y, w, h].map(num).join(" ") + " re"]; emitPaint("f"); path = keep; },
    strokeRect(x, y, w, h) { const keep = path; path = [[x, y, w, h].map(num).join(" ") + " re"]; emitPaint("S"); path = keep; },
    clearRect() {},
    // 文字は別の画像で重ねるので、ここでは描かない（幅の計測だけ行う）
    fillText() {},
    strokeText() {},
    measureText(t) { scratch.font = st.font; return scratch.measureText(t); },
    scale() {}, translate() {}, setTransform() {}, transform() {}
  };

  return {
    ctx,
    content() { return out.join("\n"); },
    alphaStates() { return [...alphaKeys].map(([a, n]) => ({ name: n, alpha: parseFloat(a) })); }
  };
}

// ctxのうち、文字だけを描く（線・塗りは何もしない）
function createTextOnlyContext(real) {
  const skip = new Set(["stroke", "fill", "fillRect", "strokeRect", "clearRect", "drawImage"]);
  return new Proxy(real, {
    get(t, p) {
      if (skip.has(p)) return () => {};
      const v = t[p];
      return typeof v === "function" ? v.bind(t) : v;
    },
    set(t, p, v) { t[p] = v; return true; }
  });
}

async function deflateBytes(u8) {
  if (typeof CompressionStream === "undefined") return null;
  const cs = new CompressionStream("deflate");
  const w = cs.writable.getWriter();
  w.write(u8);
  w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

// 文字だけを、色ごとの「白黒の型(ステンシル)」画像にする。透明度を使わない不透明な
// 画像なので、プリンタでも文字が崩れにくい。印刷用に約600dpiで作る。
async function renderTextLayer() {
  // ページ幅いっぱいに印刷したとき約600dpiになる倍率
  const pixelScale = 4.8;
  const W = Math.round(PAGE_RECT.width * pixelScale), H = Math.round(PAGE_RECT.height * pixelScale);
  const rowBytes = Math.ceil(W / 8);
  const scratch = document.createElement("canvas").getContext("2d");
  const norm = (css) => { scratch.fillStyle = "#000000"; scratch.fillStyle = css; return String(scratch.fillStyle).toLowerCase(); };

  // 使われている文字色を集める
  const colors = new Set([norm(NODE_TEXT_DEFAULT_COLOR)]);
  state.nodes.forEach(n => {
    (n.colorRuns || []).forEach(r => { if (r && r.color) colors.add(norm(r.color)); });
    if (n.fixed) colors.add(norm("#6373d2"));
  });

  const BAND = 800;
  const layers = [];
  for (const target of colors) {
    const bits = new Uint8Array(rowBytes * H).fill(0xff);
    let any = false;
    for (let y0 = 0; y0 < H; y0 += BAND) {
      const h = Math.min(BAND, H - y0);
      const cv = document.createElement("canvas");
      cv.width = W; cv.height = h;
      const real = cv.getContext("2d", { willReadFrequently: true });
      real.save();
      real.translate(0, -y0);
      real.scale(pixelScale, pixelScale);
      real.translate(-PAGE_RECT.x, -PAGE_RECT.y);
      const ctxProxy = new Proxy(real, {
        get(t, p) {
          if (p === "fillText") return (...args) => { if (norm(t.fillStyle) === target) t.fillText(...args); };
          if (["stroke", "fill", "fillRect", "strokeRect", "clearRect", "drawImage"].includes(p)) return () => {};
          const v = t[p];
          return typeof v === "function" ? v.bind(t) : v;
        },
        set(t, p, v) { t[p] = v; return true; }
      });
      drawNodes(ctxProxy, pixelScale);
      real.restore();
      const d = real.getImageData(0, 0, W, h).data;
      for (let y = 0; y < h; y++) {
        const rowBase = (y0 + y) * rowBytes;
        for (let x = 0; x < W; x++) {
          if (d[(y * W + x) * 4 + 3] >= 100) { bits[rowBase + (x >> 3)] &= ~(0x80 >> (x & 7)); any = true; }
        }
      }
    }
    if (!any) continue;
    const z = await deflateBytes(bits);
    const m = target.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/);
    const rgb = m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [0, 0, 0];
    layers.push({ W, H, rgb, data: z || bits, flate: !!z });
  }
  return layers;
}

function buildPdfVector(contentStr, alphaStates, layer) {
  const PAGE_W = 841.89, PAGE_H = 595.28, margin = 18;
  const maxW = PAGE_W - margin * 2, maxH = PAGE_H - margin * 2;
  const ratio = PAGE_RECT.width / PAGE_RECT.height;
  let drawW = maxW, drawH = drawW / ratio;
  if (drawH > maxH) { drawH = maxH; drawW = drawH * ratio; }
  const offsetX = (PAGE_W - drawW) / 2, offsetY = (PAGE_H - drawH) / 2;
  const k = drawW / PAGE_RECT.width;
  const f = (v) => (Math.round(v * 1000) / 1000).toString();

  // 図形：世界座標 → PDFの座標（上下を反転）
  const tx = offsetX - PAGE_RECT.x * k, ty = PAGE_H - offsetY + PAGE_RECT.y * k;
  let content = "q\n" + f(k) + " 0 0 " + f(-k) + " " + f(tx) + " " + f(ty) + " cm\n" + contentStr + "\nQ\n";
  const layers = layer || [];
  layers.forEach((L, i) => {
    content += "q\n" + f(L.rgb[0]) + " " + f(L.rgb[1]) + " " + f(L.rgb[2]) + " rg\n" +
      f(drawW) + " 0 0 " + f(drawH) + " " + f(offsetX) + " " + f(PAGE_H - offsetY - drawH) + " cm\n/Im" + i + " Do\nQ\n";
  });

  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [];
  let pos = 0;
  const push = (data) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    parts.push(bytes); pos += bytes.length;
  };
  const beginObj = (n) => { offsets[n] = pos; push(n + " 0 obj\n"); };
  const stream = (dict, bytes) => {
    push("<< " + dict + " /Length " + bytes.length + " >>\nstream\n");
    push(bytes);
    push("\nendstream\nendobj\n");
  };

  push("%PDF-1.4\n%âãÏÓ\n");
  beginObj(1); push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  beginObj(2); push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  const gs = alphaStates.map(a => "/" + a.name + " << /CA " + a.alpha + " /ca " + a.alpha + " >>").join(" ");
  beginObj(3);
  push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + f(PAGE_W) + " " + f(PAGE_H) + "] /Resources << " +
    "/ExtGState << " + gs + " >> " + (layers.length ? "/XObject << " + layers.map((L, i) => "/Im" + i + " " + (5 + i) + " 0 R").join(" ") + " >> " : "") + ">> /Contents 4 0 R >>\nendobj\n");

  beginObj(4);
  stream("", encoder.encode(content));

  let count = 5;
  layers.forEach((L, i) => {
    beginObj(5 + i);
    stream("/Type /XObject /Subtype /Image /Width " + L.W + " /Height " + L.H +
      " /ImageMask true /BitsPerComponent 1 /Decode [0 1]" + (L.flate ? " /Filter /FlateDecode" : ""), L.data);
    count++;
  });

  const xrefStart = pos;
  push("xref\n0 " + count + "\n0000000000 65535 f \n");
  for (let i = 1; i < count; i++) push(String(offsets[i]).padStart(10, "0") + " 00000 n \n");
  push("trailer\n<< /Size " + count + " /Root 1 0 R >>\nstartxref\n" + xrefStart + "\n%%EOF");
  return new Blob(parts, { type: "application/pdf" });
}

async function buildPdfBlob() {
  const keepEdges = state.renderedEdgePoints, keepExt = state.renderedExtPoints;
  try {
    state.exportMode = true; // 選択の青を出さない／矢印は黒
    const vec = createPdfVectorContext();
    drawGroups(vec.ctx, 1);
    drawEdges(vec.ctx, 1);
    drawNodes(vec.ctx, 1);

    const layer = await renderTextLayer();
    return buildPdfVector(vec.content(), vec.alphaStates(), layer);
  } catch (error) {
    console.error(error);
    showToast("PDFの作成に失敗しました");
    return null;
  } finally {
    state.exportMode = false;
    state.renderedEdgePoints = keepEdges;
    state.renderedExtPoints = keepExt;
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");

  a.href = url;
  a.download = filename;
  a.click();

  URL.revokeObjectURL(url);
}

function normalizePdfFileName(name) {
  const trimmed = (name || "").trim() || "kangorelatedmap";
  return trimmed.toLowerCase().endsWith(".pdf") ? trimmed : trimmed + ".pdf";
}

/* =========================================================
   ファイル名を決めるモーダル
   ========================================================= */

function openPdfSaveModal() {
  if (state.nodes.length === 0) {
    showToast("ボックスがありません");
    return;
  }

  document.getElementById("pdfFileNameInput").value = state.pdfFileName;
  document.getElementById("pdfModal").classList.add("show");

  setTimeout(() => {
    const input = document.getElementById("pdfFileNameInput");
    input.focus();
    input.select();
  }, 50);
}

function closePdfSaveModal() {
  document.getElementById("pdfModal").classList.remove("show");
}

async function confirmPdfSave() {
  const name = document.getElementById("pdfFileNameInput").value.trim();
  if (!name) {
    showToast("ファイル名を入力してください");
    document.getElementById("pdfFileNameInput").focus();
    return;
  }

  state.pdfFileName = name;
  closePdfSaveModal();

  await savePdfAs(name);
}

/* =========================================================
   保存 / 上書き保存
   ========================================================= */

async function savePdfAs(rawName) {
  const filename = normalizePdfFileName(rawName);
  const blob = await buildPdfBlob();
  if (!blob) return;

  // Claudeのアーティファクトとして開かれている場合は、そちら経由での
  // 保存になる（ファイルへの参照を覚えておく「上書き保存」は使えない
  // ため、File System Access API 側の分岐には進まない）。
  if (typeof window !== "undefined" && window.claude && typeof window.claude.use === "function") {
    const saved = await saveFileForUser(blob, filename);
    if (saved) showToast("PDFを保存しました");
    return;
  }

  if ("showSaveFilePicker" in window) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }]
      });

      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();

      state.pdfFileHandle = handle;
      updateOverwriteButtonState();
      showToast("PDFを保存しました");
    } catch (error) {
      if (error && error.name === "AbortError") return; // ユーザーがキャンセル
      console.error(error);
      showToast("PDFの保存に失敗しました");
    }
    return;
  }

  // File System Access API 非対応ブラウザ向けフォールバック：
  // 通常のダウンロードとして保存する（保存先はブラウザのダイアログで選ぶ）
  downloadBlob(blob, filename);
  showToast("PDFをダウンロードしました");
}

async function overwritePdf() {
  if (!state.pdfFileHandle) {
    showToast("先に「名前を付けて保存」で一度保存してください");
    return;
  }

  if (state.nodes.length === 0) {
    showToast("ボックスがありません");
    return;
  }

  try {
    const blob = await buildPdfBlob();
    if (!blob) return;

    const writable = await state.pdfFileHandle.createWritable();
    await writable.write(blob);
    await writable.close();

    showToast("上書き保存しました");
  } catch (error) {
    console.error(error);
    showToast("上書き保存に失敗しました。もう一度「名前を付けて保存」からやり直してください");
    state.pdfFileHandle = null;
    updateOverwriteButtonState();
  }
}

function updateOverwriteButtonState() {
  const btn = document.getElementById("pdfOverwriteBtn");
  if (!btn) return;
  btn.disabled = !state.pdfFileHandle;
}
