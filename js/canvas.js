/* canvas.js — キャンバス：座標変換・描画（ボックス/矢印/グループの見た目） */

/* =========================================================
   変更履歴（今回のセッションで canvas.js に追加した機能）

   ・ドラッグ中プレビュー機能の追加：
     computeDragPreviewNodes / drawDragPreviewEdges /
     drawDragPreviewNodeGhosts / drawDragPreviewOverlay
     （ファイル末尾、"ドラッグ中のプレビュー" を検索）。

     これを追加する前は、ボックスをドラッグしている最中は
     動かしているボックス自身しか見えず、マウスを離した瞬間に
     初めて周辺のボックス・矢印がガクッと動くように見えていた。
     追加後は、ドラッグ中も「今ここで離したら周辺がどう落ち着くか」
     を薄い破線・半透明の矢印としてリアルタイムに重ねて表示する。

     仕組み：実際の state.nodes には一切触れず、複製した配列の上で
     （実際にドロップしたときと同じ）重なり解消・矢印の最低長さ確保
     の計算を行い、その結果だけを重ねて描画している。計算後は
     必ず state.nodes を元に戻すので、プレビュー計算がドラッグ中の
     実データに影響することはない。
   ========================================================= */

/* =========================================================
   Canvas / 座標
   ========================================================= */

function resizeCanvas() {
  const rect = workspace.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;

  canvas.width = rect.width * dpr;
  canvas.height = rect.height * dpr;
  canvas.style.width = rect.width + "px";
  canvas.style.height = rect.height + "px";

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function screenToWorld(screenX, screenY) {
  const rect = canvas.getBoundingClientRect();

  return {
    x: (screenX - rect.left - state.panX) / state.zoom,
    y: (screenY - rect.top - state.panY) / state.zoom
  };
}

function worldToScreen(x, y) {
  return {
    x: x * state.zoom + state.panX,
    y: y * state.zoom + state.panY
  };
}

function getNodeAt(worldX, worldY) {
  // 上にあるボックスから判定
  for (let i = state.nodes.length - 1; i >= 0; i--) {
    const n = state.nodes[i];

    if (
      worldX >= n.x &&
      worldX <= n.x + n.width &&
      worldY >= n.y &&
      worldY <= n.y + n.height
    ) {
      return n;
    }
    if (n.arrowBox) {
      const r = arrowBoxArrowRect(n);
      if (r && worldX >= r.x1 && worldX <= r.x2 && worldY >= r.y1 && worldY <= r.y2) return n;
    }
  }

  return null;
}

function getNodeCenter(node) {
  return {
    x: node.x + node.width / 2,
    y: node.y + node.height / 2
  };
}

function getNodeBoundaryPoint(node, targetX, targetY) {
  const center = getNodeCenter(node);
  const dx = targetX - center.x;
  const dy = targetY - center.y;

  if (dx === 0 && dy === 0) return center;

  const halfW = node.width / 2;
  const halfH = node.height / 2;

  const scaleX = halfW / Math.abs(dx || 0.0001);
  const scaleY = halfH / Math.abs(dy || 0.0001);
  const scale = Math.min(scaleX, scaleY);

  return {
    x: center.x + dx * scale,
    y: center.y + dy * scale
  };
}

/* =========================================================
   ボックス同士の重なり防止
   ========================================================= */

// ボックス同士に最低限これだけの間隔を空ける
const NODE_GAP = 0; // 枠同士が接するのはOK（重なりだけ避ける）

function rectsOverlap(a, b, gap = 0) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x &&
         a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

// node を、others のどれとも（NODE_GAP以上離れた状態で）重ならない
// 位置まで押し出す（重なった量が一番小さい方向へずらす、という
// 単純なAABB衝突解消）
function resolveNodeOverlap(node, others, gap = NODE_GAP) {
  // 複数のボックスに同時に囲まれていると、1件ずつ・軸ごとに
  // 押し出す方式では押し合いが噛み合わず、重なりが残ったり
  // 行ったり来たりして収束しないことがある。そこで、今重なって
  // いる相手「全員」を一度に見て、上下左右それぞれの方向へ
  // 完全に抜け出すために必要な移動量を求め、一番移動量が少ない
  // 方向へまとめて動かす（1回で確実にその時点の重なりを解消する）。
  const MAX_ITER = 20;

  const getOverlapping = () =>
    others.filter(o => o !== node && rectsOverlap(node, o, gap));

  let overlapping = getOverlapping();

  for (let iter = 0; iter < MAX_ITER && overlapping.length > 0; iter++) {
    const pushLeft = Math.max(
      ...overlapping.map(o => (node.x + node.width + gap) - o.x)
    );
    const pushRight = Math.max(
      ...overlapping.map(o => (o.x + o.width + gap) - node.x)
    );
    const pushUp = Math.max(
      ...overlapping.map(o => (node.y + node.height + gap) - o.y)
    );
    const pushDown = Math.max(
      ...overlapping.map(o => (o.y + o.height + gap) - node.y)
    );

    const candidates = [
      { amount: pushLeft, apply: () => { node.x -= pushLeft; } },
      { amount: pushRight, apply: () => { node.x += pushRight; } },
      { amount: pushUp, apply: () => { node.y -= pushUp; } },
      { amount: pushDown, apply: () => { node.y += pushDown; } }
    ];

    candidates.sort((a, b) => a.amount - b.amount);
    candidates[0].apply();

    overlapping = getOverlapping();
  }
}

/* =========================================================
   ボックスと矢印（線）の重なり防止

   新しく作った／動かしたボックスが、それ自身とは無関係な
   既存の矢印の上にたまたま乗ってしまう場合に、その矢印から
   離れる位置まで押し出す。矢印がそのボックスに接続されているか
   どうかに関係なく働く。
   ========================================================= */

function closestPointOnSegment(p, a, b) {
  const abx = b.x - a.x, aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;

  if (lenSq === 0) return { x: a.x, y: a.y };

  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq;
  t = Math.max(0, Math.min(1, t));

  return { x: a.x + abx * t, y: a.y + aby * t };
}

function segmentIntersectsNodeRect(p1, p2, node, margin) {
  const rx1 = node.x - margin, ry1 = node.y - margin;
  const rx2 = node.x + node.width + margin, ry2 = node.y + node.height + margin;

  if (p1.x === p2.x) {
    const x = p1.x;
    if (x < rx1 || x > rx2) return false;
    const y1 = Math.min(p1.y, p2.y), y2 = Math.max(p1.y, p2.y);
    return y2 > ry1 && y1 < ry2;
  }

  if (p1.y === p2.y) {
    const y = p1.y;
    if (y < ry1 || y > ry2) return false;
    const x1 = Math.min(p1.x, p2.x), x2 = Math.max(p1.x, p2.x);
    return x2 > rx1 && x1 < rx2;
  }

  // 直線モードなどの斜めの線は、間を細かく区切って簡易的に判定する
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = p1.x + (p2.x - p1.x) * t;
    const y = p1.y + (p2.y - p1.y) * t;
    if (x >= rx1 && x <= rx2 && y >= ry1 && y <= ry2) return true;
  }
  return false;
}

function pushNodeAwayFromSegment(node, p1, p2, margin) {
  // 縦線・横線は、箱が線から出るのに必要な最小の距離だけ動かす
  // （中心からの円で押すと、横長の箱は必要以上に大きく弾き飛ばされるため）
  if (p1.x === p2.x || p1.y === p2.y) {
    const cands = [];
    if (p1.x === p2.x) {
      const X = p1.x, y1 = Math.min(p1.y, p2.y), y2 = Math.max(p1.y, p2.y);
      cands.push([X - margin - (node.x + node.width), 0]);
      cands.push([X + margin - node.x, 0]);
      cands.push([0, y1 - margin - (node.y + node.height)]);
      cands.push([0, y2 + margin - node.y]);
    } else {
      const Y = p1.y, x1 = Math.min(p1.x, p2.x), x2 = Math.max(p1.x, p2.x);
      cands.push([0, Y - margin - (node.y + node.height)]);
      cands.push([0, Y + margin - node.y]);
      cands.push([x1 - margin - (node.x + node.width), 0]);
      cands.push([x2 + margin - node.x, 0]);
    }
    cands.sort((a, b) => Math.abs(a[0]) + Math.abs(a[1]) - Math.abs(b[0]) - Math.abs(b[1]));
    node.x += cands[0][0] + Math.sign(cands[0][0]) * 0.01;
    node.y += cands[0][1] + Math.sign(cands[0][1]) * 0.01;
    return;
  }

  const center = getNodeCenter(node);
  const closest = closestPointOnSegment(center, p1, p2);

  let dx = center.x - closest.x;
  let dy = center.y - closest.y;
  let dist = Math.hypot(dx, dy);

  if (dist < 0.0001) {
    dx = 1;
    dy = 0;
    dist = 1;
  }

  const halfDiag = Math.hypot(node.width / 2, node.height / 2);
  const needed = halfDiag + margin - dist;
  if (needed <= 0) return;

  dx /= dist;
  dy /= dist;
  node.x += dx * needed;
  node.y += dy * needed;
}

// node を、他の矢印（node自身が繋がっていないもの）から離す。
// computeEdgePoints / buildEdgeSideAssignments は edge.js 側の定義だが、
// この関数はイベント発生時にしか呼ばれないので読み込み順は問題ない。
let resolveCache = null;
function resolveNodeVsEdges(node, margin, onlyEdgeId) {
  if (!state.edges || !state.edges.length) return;

  const effectiveMargin = margin !== undefined ? margin : EDGE_OBSTACLE_MARGIN;
  // まとめて確認している間は、ボックスが動かない限り矢印の計算結果を使い回す
  // （ボックス数×矢印数だけ全部を計算し直すと、ドラッグを離した瞬間に固まるため）
  const cache = resolveCache;
  // ボックスが（この関数の外で）動いていたら、影響を受ける矢印の計算結果だけ捨てる
  if (cache) syncResolveCache(cache);
  let sideAssignments;
  const getSides = () => {
    if (cache && cache.sides !== undefined) return cache.sides;
    const v = state.edgeStyle === "orthogonal" ? buildEdgeSideAssignments() : null;
    if (cache) cache.sides = v;
    return v;
  };
  sideAssignments = getSides();

  for (let iter = 0; iter < 4; iter++) {
    let moved = false;

    for (const edge of state.edges) {
      if (edge.from === node.id || edge.to === node.id) continue;
      if (onlyEdgeId && edge.id !== onlyEdgeId) continue;

      const from = state.nodes.find(n => n.id === edge.from);
      const to = state.nodes.find(n => n.id === edge.to);
      if (!from || !to) continue;

      let base = cache && cache.polys.get(edge.id);
      if (!base) {
        base = { main: computeEdgePoints(from, to, edge.id, sideAssignments), ext: { start: computeExtPolyline(edge, "start"), end: computeExtPolyline(edge, "end") } };
        if (cache) {
          base.from = edge.from; base.to = edge.to;
          base.box = polylinesBox([base.main, base.ext.start, base.ext.end]);
          cache.polys.set(edge.id, base);
        }
      }
      const polylines = [base.main];
      for (const side of ["start", "end"]) {
        // 離した端の線も、ボックスの下に入らないよう避ける（その端のボックス自身は除く）
        if (node.id === (side === "start" ? edge.from : edge.to)) continue;
        const ext = base.ext[side];
        if (ext) polylines.push(ext);
      }

      for (const points of polylines) {
        for (let i = 0; i < points.length - 1; i++) {
          const p1 = points[i], p2 = points[i + 1];
          if (!segmentIntersectsNodeRect(p1, p2, node, effectiveMargin)) continue;

          pushNodeAwayFromSegment(node, p1, p2, effectiveMargin);
          moved = true;
          if (cache) { syncResolveCache(cache); sideAssignments = getSides(); }
        }
      }
    }

    if (!moved) break;
  }
}

/* =========================================================
   Drawing
   ========================================================= */

// 描画を次のフレームにまとめて1回だけ行う（ドラッグ中、マウスが何度動いても描画は1フレーム1回）
let drawQueued = false;
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => { drawQueued = false; draw(); });
}

// 画面を動かせる範囲：PDF出力範囲の外側に、左右・上下とも一定の余白（画面上のpx）まで
const VIEW_MARGIN_X = 56;
const VIEW_MARGIN_Y = 31;
// これ以上は縮小できない（表示で90%まで。100%＝用紙全体が画面にほぼいっぱいに入る大きさ）
const VIEW_MIN_PERCENT = 90;
function viewMinZoom() {
  return Math.max(0.05, pageFitZoom() * VIEW_MIN_PERCENT / 100);
}
function clampViewPan(rect) {
  const z = state.zoom;
  const fit = (vp, m, origin, size, pan) => {
    const len = size * z;
    if (len + m * 2 <= vp) return (vp - len) / 2 - origin * z; // 小さいときは中央
    return Math.max(vp - m - (origin + size) * z, Math.min(m - origin * z, pan));
  };
  state.panX = fit(rect.width, VIEW_MARGIN_X, PAGE_RECT.x, PAGE_RECT.width, state.panX);
  state.panY = fit(rect.height, VIEW_MARGIN_Y, PAGE_RECT.y, PAGE_RECT.height, state.panY);
}

function draw() {
  if (typeof updateContextBar === "function") updateContextBar();
  syncArrowBoxes();
  const rect = canvas.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  if (width > 0 && height > 0) clampViewPan(rect);

  ctx.clearRect(0, 0, width, height);

  ctx.save();
  ctx.translate(state.panX, state.panY);
  ctx.scale(state.zoom, state.zoom);

  drawPageFrame(ctx, state.zoom);

  // 用紙の外には何も描かない（はみ出した分は見えない）
  ctx.save();
  ctx.beginPath();
  ctx.rect(PAGE_RECT.x, PAGE_RECT.y, PAGE_RECT.width, PAGE_RECT.height);
  ctx.clip();
  drawGroups(ctx, state.zoom);
  drawEdges(ctx, state.zoom);
  drawNodes(ctx, state.zoom);
  drawAllBoxFrames(ctx, state.zoom);
  ctx.restore();
  drawDragPreviewOverlay(ctx, state.zoom);
  drawBendPointPreview(ctx, state.zoom);
  drawBendPointMarkers(ctx, state.zoom);
  drawArrowDrawPreview(ctx, state.zoom);
  drawEdgeHandles(ctx, state.zoom);
  drawArrowBoxHandle(ctx, state.zoom);
  drawRangeMoveRect(ctx, state.zoom);

  ctx.restore();
}

// PDFに出力される範囲を、「用紙」として表示する（GoodNotesのように、用紙の外には何も置けない）。
// 点線の枠ではなく、影のついた白い紙に見せる。
// 用紙の内側は不透明な白で塗る：ここを塗らずに透明のままJPEG化すると、
// 多くのブラウザで透明部分が黒く変換されてしまうため（PDF出力側の
// 背景が黒くなる不具合の直接の原因）、画面表示でも同じように
// 白で塗っておき、見た目と出力結果を一致させている。
function drawPageFrame(ctx, scale) {
  ctx.save();

  // 紙の影（紙が少し浮いて見えるように）
  ctx.shadowColor = "rgba(40, 50, 70, 0.28)";
  ctx.shadowBlur = 18; // 影の大きさは画面上のpx（拡大縮小の影響を受けない）
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(PAGE_RECT.x, PAGE_RECT.y, PAGE_RECT.width, PAGE_RECT.height);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(PAGE_RECT.x, PAGE_RECT.y, PAGE_RECT.width, PAGE_RECT.height);
  // 紙の縁（ごく薄い線）
  ctx.strokeStyle = "rgba(60, 70, 90, 0.18)";
  ctx.lineWidth = 1 / scale;
  ctx.strokeRect(PAGE_RECT.x, PAGE_RECT.y, PAGE_RECT.width, PAGE_RECT.height);
  ctx.restore();
}

function drawGroups(ctx, scale) {
  for (const group of state.groups) {
    ctx.save();

    ctx.strokeStyle = group.fixed ? "#7b8ce8" : "#b9c0cc";
    ctx.lineWidth = 1.5 / scale;
    ctx.setLineDash([7 / scale, 5 / scale]);

    ctx.fillStyle = group.fixed
      ? "rgba(99, 115, 210, 0.04)"
      : "rgba(150, 160, 175, 0.03)";

    ctx.beginPath();
    ctx.roundRect(
      group.x,
      group.y,
      group.width,
      group.height,
      12
    );
    ctx.fill();
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = "#7b8491";
    ctx.font = (11 / scale) + "px sans-serif";
    ctx.fillText(
      group.fixed ? "🔒 固定グループ" : "グループ",
      group.x + 10,
      group.y + 18
    );

    ctx.restore();
  }
}

function drawNodes(ctx, scale) {
  for (const node of state.nodes) {
    const isSelected = !state.exportMode && state.selectedNodeIds.includes(node.id);

    if (node.arrowBox) drawArrowBoxArrow(ctx, scale, node, isSelected);

    ctx.save();

    // 固定ボックスの薄い背景
    ctx.fillStyle = node.fixed ? "#f4f6ff" : node.color;
    // 枠は基本は透明（文字だけが見える）。選択したときは青。
    // ボックスに黒枠マークが付いている場合は、選択の有無に関係なく
    // 常に黒で表示する（矢印キーで付けた黒枠は、選択を外したり
    // 他をクリックしたりしても消えずに残る）。
    const hasBlack = nodeHasBlackBorder(node);
    const showBorder = isSelected || hasBlack;

    ctx.strokeStyle = hasBlack
      ? "#000000"
      : (isSelected ? "#4f6bed" : "transparent");
    // 黒枠の太さは文字の線の太さと同じ（画面を拡大縮小すると文字と同じように変わる）。
    // 選択中だけの青い枠は、見やすいよう画面上で一定の太さのまま
    ctx.lineWidth = hasBlack ? nodeBorderWidth(node) : (showBorder ? 1.25 : 0.6) / scale;

    const radius = node.rounded ? 12 : 0;

    ctx.beginPath();
    ctx.roundRect(node.x, node.y, node.width, node.height, radius);
    ctx.fill();
    if (showBorder) ctx.stroke();
    if (node.arrowBox) eraseArrowBoxSeam(ctx, scale, node);


    // 固定マーク
    if (node.fixed) {
      ctx.fillStyle = "#6373d2";
      ctx.font = "12px sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      ctx.fillText("🔒", node.x + 6, node.y + 15);
    }

    // 文字（ボックスと同じ比率で拡大縮小されるよう、
    // ズームに応じたフォントサイズの補正は行わない。
    // node.scale があれば、その倍率で文字自体も拡大縮小する）
    const nodeScale = node.scale || 1;

    ctx.font = nodeFontString(nodeScale);
    ctx.textBaseline = "middle";

    const lines = node.lines && node.lines.length
      ? node.lines
      : measureNodeLines(node.text, nodeScale);

    const lineOffsets = node.lineOffsets && node.lineOffsets.length === lines.length
      ? node.lineOffsets
      : null;

    const lineHeight = NODE_LINE_HEIGHT * nodeScale;
    const startY = node.y + node.height / 2 -
      ((lines.length - 1) * lineHeight) / 2;

    lines.forEach((line, index) => {
      const lineStart = lineOffsets ? lineOffsets[index][0] : null;

      drawNodeLineText(
        ctx,
        line,
        lineStart,
        node.colorRuns,
        node.x + node.width / 2,
        startY + index * lineHeight
      );
    });

    ctx.restore();
  }

  if (!state.exportMode) drawSelectionResizeHandles(ctx, scale);
}

// 選択中のボックスの4隅に、拡大縮小用のつまみを描く
const RESIZE_HANDLE_SCREEN_SIZE = 7; // 画面上での一辺の長さ（px）

// 基本の文字色（黒）
const NODE_TEXT_DEFAULT_COLOR = "#000000";

// 1行分の文字を描く。colorRuns（文字ごとの色指定）があれば、
// その行の中で色が変わる場所ごとに区切って描画する。
// ctx.font はあらかじめ呼び出し側で設定しておくこと。
function drawNodeLineText(ctx, line, lineStart, colorRuns, centerX, y) {
  if (!colorRuns || colorRuns.length === 0 || lineStart === null) {
    ctx.fillStyle = NODE_TEXT_DEFAULT_COLOR;
    ctx.textAlign = "center";
    ctx.fillText(line, centerX, y);
    return;
  }

  const segments = [];
  let curColor = null;
  let curText = "";

  for (let i = 0; i < line.length; i++) {
    const absPos = lineStart + i;
    const run = colorRuns.find(r => absPos >= r.start && absPos < r.end);
    const color = run ? run.color : NODE_TEXT_DEFAULT_COLOR;

    if (color === curColor) {
      curText += line[i];
    } else {
      if (curText) segments.push({ text: curText, color: curColor });
      curText = line[i];
      curColor = color;
    }
  }
  if (curText) segments.push({ text: curText, color: curColor });

  if (segments.length <= 1) {
    ctx.fillStyle = segments.length ? segments[0].color : NODE_TEXT_DEFAULT_COLOR;
    ctx.textAlign = "center";
    ctx.fillText(line, centerX, y);
    return;
  }

  const totalWidth = segments.reduce(
    (w, seg) => w + ctx.measureText(seg.text).width,
    0
  );

  let x = centerX - totalWidth / 2;
  ctx.textAlign = "left";

  segments.forEach(seg => {
    ctx.fillStyle = seg.color;
    ctx.fillText(seg.text, x, y);
    x += ctx.measureText(seg.text).width;
  });
}

function getNodeCorners(node) {
  return {
    nw: { x: node.x, y: node.y },
    ne: { x: node.x + node.width, y: node.y },
    sw: { x: node.x, y: node.y + node.height },
    se: { x: node.x + node.width, y: node.y + node.height }
  };
}

// 選択中のボックス（固定は除く）の外接矩形を求める。
// 1個だけ選択している場合は、そのボックス自身の矩形になる。
function getSelectionBounds() {
  const nodes = state.nodes.filter(
    n => state.selectedNodeIds.includes(n.id) && !n.fixed
  );
  if (nodes.length === 0) return null;

  const minX = Math.min(...nodes.map(n => n.x));
  const minY = Math.min(...nodes.map(n => n.y));
  const maxX = Math.max(...nodes.map(n => n.x + n.width));
  const maxY = Math.max(...nodes.map(n => n.y + n.height));

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY, count: nodes.length };
}

function getRectCorners(rect) {
  return {
    nw: { x: rect.x, y: rect.y },
    ne: { x: rect.x + rect.width, y: rect.y },
    sw: { x: rect.x, y: rect.y + rect.height },
    se: { x: rect.x + rect.width, y: rect.y + rect.height }
  };
}

// 選択中のボックスの外接矩形の4隅に、拡大縮小用のつまみを描く。
// 複数選択しているときは、全体を囲む点線の枠も一緒に表示する。
function drawSelectionResizeHandles(ctx, scale) {
  // 選択中のボックスは、1個でも複数でも、それぞれの四隅につまみを出す
  // （見た目を単体選択のときと同じにするため）
  const half = RESIZE_HANDLE_SCREEN_SIZE / 2 / scale;

  ctx.save();
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#4f6bed";
  ctx.lineWidth = 1.5 / scale;

  state.nodes.forEach(n => {
    if (!state.selectedNodeIds.includes(n.id) || n.fixed) return;
    Object.values(getNodeCorners(n)).forEach(pt => {
      ctx.beginPath();
      ctx.rect(pt.x - half, pt.y - half, half * 2, half * 2);
      ctx.fill();
      ctx.stroke();
    });
  });

  ctx.restore();
}

// クリック位置が、選択中のボックスのいずれかの角のつまみに近いかどうかを判定する。
// どのボックスのつまみかも返す（つまみは、そのボックスだけを拡大縮小する）。
function getResizeHandleAt(worldX, worldY) {
  const tolerance = 9 / state.zoom;
  let best = null, bestD = Infinity;

  state.nodes.forEach(n => {
    if (!state.selectedNodeIds.includes(n.id) || n.fixed) return;
    const corners = getNodeCorners(n);
    for (const key of Object.keys(corners)) {
      const d = Math.hypot(worldX - corners[key].x, worldY - corners[key].y);
      if (d <= tolerance && d <= bestD) { best = { corner: key, nodeId: n.id }; bestD = d; }
    }
  });

  return best;
}

/* =========================================================
   矢印の最低の長さを確保する

   ボックス同士の間隔だけを最小限にすると、直接つながる2つの
   ボックスの間隔が矢印の三角（9px）より短くなり、矢印が
   つぶれて見えなくなることがある。矢印でつながっている
   ボックス同士は、矢印の先端がつぶれない程度の間隔を保つように
   ここで押し出す。
   ========================================================= */

const MIN_ARROW_LENGTH = 8;

// ドロップ直後の整え直しで「動かしてはいけないボックス」のID集合。
// 直接動かしたボックスだけを押し戻し、つながっている他のボックスは
// 動かさないために使う（null のときは従来どおり両方が動く）。
let pinnedNodeIds = null;
function isNodeMovable(n) {
  return !n.fixed && !(n.arrowBox && n.arrowPartnerId) && !(pinnedNodeIds && pinnedNodeIds.has(n.id));
}

function enforceMinimumEdgeLength(fromNode, toNode) {
  const fromCenter = getNodeCenter(fromNode);
  const toCenter = getNodeCenter(toNode);
  const dx = toCenter.x - fromCenter.x;
  const dy = toCenter.y - fromCenter.y;

  // 横方向・縦方向それぞれのボックス間の隙間を測り、広いほうの軸を矢印の
  // 向きとみなす（斜めに並ぶ2つのボックスは、どちらかの軸に隙間があれば
  // 矢印は潰れないので、中心の位置関係だけで軸を決めない）
  const gapX = dx >= 0
    ? toNode.x - (fromNode.x + fromNode.width)
    : fromNode.x - (toNode.x + toNode.width);
  const gapY = dy >= 0
    ? toNode.y - (fromNode.y + fromNode.height)
    : fromNode.y - (toNode.y + toNode.height);
  const horizontal = gapX > gapY || (gapX === gapY && Math.abs(dx) >= Math.abs(dy));
  const shortfall = MIN_ARROW_LENGTH - (horizontal ? gapX : gapY);

  if (shortfall <= 0) return;

  const half = shortfall / 2;
  const canMoveFrom = isNodeMovable(fromNode);
  const canMoveTo = isNodeMovable(toNode);

  if (horizontal) {
    const dir = dx >= 0 ? 1 : -1;
    if (canMoveFrom && canMoveTo) {
      fromNode.x -= dir * half;
      toNode.x += dir * half;
    } else if (canMoveTo) {
      toNode.x += dir * shortfall;
    } else if (canMoveFrom) {
      fromNode.x -= dir * shortfall;
    }
  } else {
    const dir = dy >= 0 ? 1 : -1;
    if (canMoveFrom && canMoveTo) {
      fromNode.y -= dir * half;
      toNode.y += dir * half;
    } else if (canMoveTo) {
      toNode.y += dir * shortfall;
    } else if (canMoveFrom) {
      fromNode.y -= dir * shortfall;
    }
  }
}

/* =========================================================
   PDF出力範囲（PAGE_RECT）の外にはボックスも矢印も置かない

   ボックス：作成・ドラッグ・拡大縮小・文字変更・読み込みのどの場合も、
   最後に clampNodeIntoPage で範囲内へ収める（範囲より大きい場合は
   左上に揃える）。
   矢印：ドラッグでの移動量（manualOffset）と、切り替えポイントの
   位置は範囲内に限る。読み込み時に範囲外へ出てしまう手動指定は
   取り消して自動の経路に戻す（clampEdgesIntoPage）。
   ========================================================= */
function clampNodeIntoPage(node) {
  const maxX = PAGE_RECT.x + PAGE_RECT.width - node.width;
  const maxY = PAGE_RECT.y + PAGE_RECT.height - node.height;
  node.x = Math.max(PAGE_RECT.x, Math.min(node.x, Math.max(PAGE_RECT.x, maxX)));
  node.y = Math.max(PAGE_RECT.y, Math.min(node.y, Math.max(PAGE_RECT.y, maxY)));
}

function clampAllNodesIntoPage() {
  state.nodes.forEach(clampNodeIntoPage);
}

// 点の集まりが範囲内に収まるために必要な移動量（収まっていれば 0,0）
function pageOverflowShift(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  points.forEach(p => {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  });
  const L = PAGE_RECT.x, T = PAGE_RECT.y;
  const R = PAGE_RECT.x + PAGE_RECT.width, B = PAGE_RECT.y + PAGE_RECT.height;
  let dx = 0, dy = 0;
  if (minX < L) dx = L - minX; else if (maxX > R) dx = R - maxX;
  if (minY < T) dy = T - minY; else if (maxY > B) dy = B - maxY;
  return { dx, dy };
}

function isPointInPage(x, y) {
  return x >= PAGE_RECT.x && x <= PAGE_RECT.x + PAGE_RECT.width &&
    y >= PAGE_RECT.y && y <= PAGE_RECT.y + PAGE_RECT.height;
}

// いまの経路（手動オフセット込み）が範囲からはみ出している分を返す
function edgePageOverflow(edge) {
  const from = state.nodes.find(n => n.id === edge.from);
  const to = state.nodes.find(n => n.id === edge.to);
  if (!from || !to) return { dx: 0, dy: 0 };
  const sa = state.edgeStyle === "orthogonal" ? buildEdgeSideAssignments() : null;
  return pageOverflowShift(computeEdgePoints(from, to, edge.id, sa));
}

// 読み込み時：手動指定のせいで範囲外に出る矢印は、その指定を取り消す
function clampEdgesIntoPage() {
  // 直線・直角のどちらの表示でも範囲内に収まるよう、両方で確認する
  const originalStyle = state.edgeStyle;
  try {
    ["orthogonal", "straight"].forEach(style => {
      state.edgeStyle = style;
      state.edges.forEach(edge => {
        const o = edgePageOverflow(edge);
        if (o.dx === 0 && o.dy === 0) return;
        if (edge.manualOffsetX || edge.manualOffsetY) {
          edge.manualOffsetX = (edge.manualOffsetX || 0) + o.dx;
          edge.manualOffsetY = (edge.manualOffsetY || 0) + o.dy;
        }
        const o2 = edgePageOverflow(edge);
        if ((o2.dx !== 0 || o2.dy !== 0) && (edge.manualBendPoint || edge.manualBendPoints || edge.customPoints || edge.extStart || edge.extEnd)) {
          delete edge.manualBendPoint;
          delete edge.manualBendPoints;
          delete edge.customPoints;
          delete edge.extStart;
          delete edge.extEnd;
        }
        edge.savedPoints = null;
      });
    });
  } finally {
    state.edgeStyle = originalStyle;
  }
}

// ボックス同士の重なり回避・矢印との重なり回避・矢印の最低長さ確保を
// まとめて行う。ボックスを作った／動かした／サイズが変わった際は
// これを呼べばよい。
function resolveNodeConstraints(node, others) {
  resolveNodeOverlap(node, others);
  resolveNodeVsEdges(node);

  if (state.edges && state.edges.length) {
    const connected = state.edges.filter(
      e => e.from === node.id || e.to === node.id
    );

    connected.forEach(edge => {
      const otherId = edge.from === node.id ? edge.to : edge.from;
      const otherNode = state.nodes.find(n => n.id === otherId);
      if (!otherNode) return;

      const fromNode = edge.from === node.id ? node : otherNode;
      const toNode = edge.to === node.id ? node : otherNode;
      enforceMinimumEdgeLength(fromNode, toNode);
    });

    // 押し出した結果、別のボックスや別の矢印と新たに重なることがあるための保険
    resolveNodeOverlap(node, others);
    resolveNodeVsEdges(node);
  }

  // 押し出された結果もPDF出力範囲の外には出さない
  clampNodeIntoPage(node);
}

// ボックスを動かす／サイズを変えると、そのボックス自身につながって
// いない矢印のルートも変わることがある（迂回のしかたが変わるなど）。
// そのせいで、今回は直接動かしていない別のボックスと新しく重なって
// しまうことがあるため、操作の最後に全ボックス×全矢印の重なりを
// まとめて確認し直す。
function resolveAllNodesVsEdges(onlyEdgeId) {
  if (!state.edges || !state.edges.length) return;

  withResolveCache(() => {
    for (let pass = 0; pass < 2; pass++) {
      state.nodes.forEach(node => {
        if (!isNodeMovable(node)) return;
        resolveNodeVsEdges(node, undefined, onlyEdgeId);
      });
    }
  });
}

// 全ボックスの位置・大きさをひとまとめにした文字列（動いたかどうかの目印）
function nodesSignature() {
  let s = "";
  for (const n of state.nodes) s += n.x + "," + n.y + "," + n.width + "," + n.height + ";";
  return s;
}

// 折れ線（複数）をすべて含む外接矩形
function polylinesBox(lines) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const pts of lines) {
    if (!pts) continue;
    for (const p of pts) {
      if (p.x < x1) x1 = p.x; if (p.x > x2) x2 = p.x;
      if (p.y < y1) y1 = p.y; if (p.y > y2) y2 = p.y;
    }
  }
  return { x1, y1, x2, y2 };
}

// 使い回している矢印の計算結果のうち、動いたボックスの影響を受けるものだけを捨てる。
// 影響を受けるもの＝そのボックスにつながる矢印、および、動く前／動いた後の
// ボックスの周り（余白つき）を通っている矢印。ほかの矢印は、そのまま使い回す。
function syncResolveCache(cache) {
  const AREA = 14;
  const pos = new Map();
  const changed = [];
  for (const n of state.nodes) {
    const key = n.x + "," + n.y + "," + n.width + "," + n.height;
    pos.set(n.id, key);
    if (cache.pos && cache.pos.get(n.id) !== key) {
      const prev = cache.pos.get(n.id);
      changed.push({ id: n.id, prev: prev ? prev.split(",").map(Number) : null,
                     now: [n.x, n.y, n.width, n.height] });
    }
  }
  const first = !cache.pos;
  cache.pos = pos;
  if (first || !changed.length) return;

  cache.sides = undefined;
  const hits = (box, r) => r && !(box.x2 < r[0] - AREA || box.x1 > r[0] + r[2] + AREA ||
                                   box.y2 < r[1] - AREA || box.y1 > r[1] + r[3] + AREA);
  for (const [id, entry] of cache.polys) {
    for (const ch of changed) {
      if (entry.from === ch.id || entry.to === ch.id ||
          hits(entry.box, ch.prev) || hits(entry.box, ch.now)) {
        cache.polys.delete(id);
        break;
      }
    }
  }
}

// 関数 fn の間は、ボックスが動かない限り矢印の計算結果を使い回す
// （ボックスが動いたら、自動で計算し直す）。すでに使い回し中なら、そのまま実行する。
function withResolveCache(fn) {
  if (resolveCache) return fn();
  resolveCache = { polys: new Map(), sides: undefined, pos: null };
  try {
    return fn();
  } finally {
    resolveCache = null;
  }
}

// 矢印の最低長さ（MIN_ARROW_LENGTH）は、直接動かした／サイズを変えた
// ボックスにつながる矢印については resolveNodeConstraints の中で
// 確認しているが、それだけでは足りないケースがある。例えば「別の
// ボックスの重なりを解消するために押し出された」結果、そのボックスと
// 元々繋がっていた別のボックスとの間隔が矢印の最低長さより短くなって
// しまっても、そちらは今回直接操作した対象ではないため確認されない。
// そのため、操作の最後に全ての矢印について改めてまとめて確認し直す。
//
// 「間隔を確保するために押す」→「押した先でボックス同士や別の矢印と
// 重なるので押し返す」という綱引きが起きて収束しないケースがあるため、
// “間隔確保”と“重なり解消”を何往復か繰り返したうえで、最後は必ず
// 間隔確保（matchMinimumEdgeLength）で終わるようにする。こうすることで、
// 重なり解消のほうが優先されて間隔がまた狭まってしまう、ということが
// 起きないようにする（多少ボックスの重なりが残る可能性はあるが、矢印が
// つぶれて見えなくなるよりはましなため、こちらを優先する）。
function enforceAllMinimumEdgeLengths() {
  if (!state.edges || !state.edges.length) return;

  function convergeLengths() {
    const MAX_PASSES = 10;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      let anyMoved = false;

      state.edges.forEach(edge => {
        const fromNode = state.nodes.find(n => n.id === edge.from);
        const toNode = state.nodes.find(n => n.id === edge.to);
        if (!fromNode || !toNode) return;

        const beforeFX = fromNode.x, beforeFY = fromNode.y;
        const beforeTX = toNode.x, beforeTY = toNode.y;

        enforceMinimumEdgeLength(fromNode, toNode);
        clampNodeIntoPage(fromNode);
        clampNodeIntoPage(toNode);

        if (
          fromNode.x !== beforeFX || fromNode.y !== beforeFY ||
          toNode.x !== beforeTX || toNode.y !== beforeTY
        ) {
          anyMoved = true;
        }
      });

      if (!anyMoved) break;
    }
  }

  const ROUNDS = 3;
  for (let round = 0; round < ROUNDS; round++) {
    convergeLengths();

    // 押し出した結果、ボックス同士が重なってしまうことがあるための保険
    // （矢印との重なり回避はあえて行わない：resolveNodeVsEdges は押し戻す
    // 力が強く、間隔確保との綱引きで収束しなくなりやすいため）
    state.nodes.forEach(node => {
      if (!isNodeMovable(node)) return;
      resolveNodeOverlap(node, state.nodes.filter(n => n !== node));
      clampNodeIntoPage(node);
    });
  }

  // 重なり解消で間隔がまた狭まっている可能性があるため、最後に必ず
  // もう一度、間隔確保で締めくくる
  convergeLengths();
}

/* =========================================================
   ドラッグ中のプレビュー（最終的な配置の先読み表示）

   ボックスをドラッグしている間、実際の state.nodes はドラッグ
   対象のボックスだけを動かし、周辺への影響（重なり回避・矢印の
   最低長さ確保）はドロップ時（mouseup）にまとめて適用している
   （毎フレーム適用すると、カーソル位置と押し出しが引っ張り合って
   ボックスや線が揺れて見えるため）。

   そのままだと「ドロップした瞬間に周辺が急に動いて見える」ので、
   ドラッグ中はこの関数で「今ここでドロップしたら周辺がどう
   落ち着くか」を state.nodes の“複製”の上で計算し、実際の
   state.nodes には触れずに結果だけを返す。呼び出し側（draw）は
   これを薄い破線のプレビューとして重ねて描く。
   ========================================================= */
function computeDragPreviewNodes(movedIds) {
  const realNodes = state.nodes;

  // x/y以外の値は変更しないので、参照を共有したまま
  // 浅いコピーで十分（配列を書き換えるのはx/yだけ）
  const previewNodes = realNodes.map(n => ({ ...n }));

  state.nodes = previewNodes;

  try {
    const movedNodes = previewNodes.filter(n => movedIds.includes(n.id));
    const staticNodes = previewNodes.filter(n => !movedIds.includes(n.id));

    // 実際のドロップと同じく、直接動かしたボックスだけを押し戻す
    withOnlyMovingNodes(movedIds, () => {
      movedNodes.forEach(n => resolveNodeConstraints(n, staticNodes));
      resolveAllNodesVsEdges();
      enforceAllMinimumEdgeLengths();
    });
  } finally {
    state.nodes = realNodes;
  }

  return previewNodes;
}

// プレビューの矢印（薄く半透明で重ねる）。drawEdges は内部で
// state.nodes を見て矢印の経路を計算するため、描画する一瞬だけ
// state.nodes をプレビュー用の配列に差し替える。
const drawPreviewCache = new WeakMap(); // 同じプレビュー配置なら、経路の計算を繰り返さない
function drawDragPreviewEdges(ctx, scale, previewNodes) {
  const realNodes = state.nodes;
  const realPoints = state.renderedEdgePoints;
  const realExt = state.renderedExtPoints;

  try {
    state.nodes = previewNodes;
    // 先に経路だけ計算し、「今の矢印」と比べて、ルートが変わるものだけを薄く重ねる
    // （少し動かすだけで元の位置との差がわずかなときは、重ねて表示しない）
    let cached = drawPreviewCache.get(previewNodes);
    if (!cached) {
      const out = {};
      drawEdges(ctx, scale, { dry: true, out });
      cached = { points: state.renderedEdgePoints, list: out.list };
      drawPreviewCache.set(previewNodes, cached);
    }
    const prevPoints = cached.points;
    // 大きくルートが変わるものだけ薄く重ねる。長さを伸ばした／縮めた、少しずれた
    // だけ（線の向きの並びが同じで、途中の折れ点があまり動かない）なら重ねない
    const dirSig = (pts) => {
      const out = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const dx = pts[i + 1].x - pts[i].x, dy = pts[i + 1].y - pts[i].y;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
        out.push(Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? "R" : "L") : (dy > 0 ? "D" : "U"));
      }
      return out.join("");
    };
    const BEND_TOL = 40;
    const changed = new Set();
    for (const [id, pp] of prevPoints) {
      const rp = realPoints && realPoints.get(id);
      let diff = !rp || dirSig(rp) !== dirSig(pp);
      if (!diff && rp.length === pp.length) {
        for (let i = 1; i < pp.length - 1; i++) {
          if (Math.hypot(pp[i].x - rp[i].x, pp[i].y - rp[i].y) > BEND_TOL) { diff = true; break; }
        }
      }
      if (diff) changed.add(id);
    }
    if (changed.size) {
      ctx.save();
      ctx.globalAlpha = 0.45;
      try {
        drawEdges(ctx, scale, { only: changed, useList: cached.list });
      } finally {
        ctx.restore();
      }
    }
  } finally {
    state.nodes = realNodes;
    state.renderedEdgePoints = realPoints;
    state.renderedExtPoints = realExt;
  }
}

// プレビューのボックス（実際に位置が変わる予定のものだけ、
// 破線の枠で示す。ドラッグ中のボックス自身はカーソルに追従して
// はっきり表示済みなので、ここでは重ねて描かない）。
function drawDragPreviewNodeGhosts(ctx, scale, previewNodes) {
  ctx.save();
  ctx.globalAlpha = 0.6;
  ctx.setLineDash([5 / scale, 4 / scale]);
  ctx.strokeStyle = "#4f6bed";
  ctx.lineWidth = 1.25 / scale;

  for (const pn of previewNodes) {
    if (pn.id === state.dragNodeId) continue;

    const real = state.nodes.find(n => n.id === pn.id);
    if (!real) continue;

    const moved = Math.abs(real.x - pn.x) > 0.5 || Math.abs(real.y - pn.y) > 0.5;
    if (!moved) continue;

    const radius = pn.rounded ? 12 : 0;
    ctx.beginPath();
    ctx.roundRect(pn.x, pn.y, pn.width, pn.height, radius);
    ctx.stroke();
  }

  ctx.setLineDash([]);
  ctx.restore();
}

// ボックスを動かしている間、動かしているボックスの近くにあるボックスの枠を
// 薄い灰色の点線で示す（どこまで動かすと他のボックスに当たるかの目安）
// 「ボックスの枠を表示」ボタン：全ボックスの枠を同じ薄い点線で示す（空きスペースの確認用）
function drawAllBoxFrames(ctx, scale) {
  if (!state.showBoxFrames) return;
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.setLineDash([4 / scale, 3 / scale]);
  ctx.strokeStyle = "#4f6bed";
  ctx.lineWidth = 1 / scale;
  for (const n of state.nodes) {
    ctx.beginPath();
    ctx.roundRect(n.x, n.y, n.width, n.height, n.rounded ? 12 : 0);
    ctx.stroke();
  }
  ctx.restore();
}

const DRAG_NEIGHBOR_RANGE = 25; // ワールド座標（ボックス同士の枠の間隔がこれ以内のものだけ表示。画面の拡大率に関係なく同じ）
function drawDragNeighborOutlines(ctx, scale) {
  const ids = new Set(state.selectedNodeIds.includes(state.dragNodeId) ? state.selectedNodeIds : [state.dragNodeId]);
  const moving = state.nodes.filter(n => ids.has(n.id));
  if (!moving.length) return;
  const range = DRAG_NEIGHBOR_RANGE;
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.setLineDash([4 / scale, 3 / scale]);
  ctx.strokeStyle = "#4f6bed";
  ctx.lineWidth = 1 / scale;
  for (const n of state.nodes) {
    if (ids.has(n.id)) continue;
    const near = moving.some(m => rectsOverlap(m, n, range));
    if (!near) continue;
    ctx.beginPath();
    ctx.roundRect(n.x, n.y, n.width, n.height, n.rounded ? 12 : 0);
    ctx.stroke();
  }
  ctx.restore();
}

function drawDragPreviewOverlay(ctx, scale) {
  if (!state.dragging || !state.dragMoved || !state.dragPreviewNodes) return;

  drawDragNeighborOutlines(ctx, scale);
  drawDragPreviewEdges(ctx, scale, state.dragPreviewNodes);
  drawDragPreviewNodeGhosts(ctx, scale, state.dragPreviewNodes);
}

// 「●切り替えポイント」モード中、今カーソルがある位置でクリックしたら
// 矢印がどう曲がるかを、オレンジの破線で薄く重ねて見せる
// （state.bendPointPreviewPoints は interactions.js 側の
// updateBendPointPreview がマウス移動のたびに計算している）。
// 反映されない位置（ボックスのすぐ近くなど）のときは、はっきり
// 見分けられるよう点線を細く・薄くする。
function drawBendPointPreview(ctx, scale) {
  if (!state.bendPointMode || !state.bendPointPreviewPoints) return;

  const points = state.bendPointPreviewPoints;
  const valid = state.bendPointPreviewValid;

  ctx.save();
  ctx.globalAlpha = valid ? 0.85 : 0.35;
  ctx.strokeStyle = "#e08a3b";
  ctx.lineWidth = (valid ? 1.6 : 1) / scale;
  ctx.setLineDash([6 / scale, 4 / scale]);
  ctx.lineJoin = "round";

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.stroke();

  // 吸着したときのガイド線（同じ高さ／同じ左右位置）
  const snap = state.bendSnap;
  if (snap) {
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = "#4f6bed";
    ctx.lineWidth = 1 / scale;
    ctx.setLineDash([2 / scale, 3 / scale]);
    ctx.beginPath();
    if (snap.sy !== null) { ctx.moveTo(PAGE_RECT.x, snap.sy); ctx.lineTo(PAGE_RECT.x + PAGE_RECT.width, snap.sy); }
    if (snap.sx !== null) { ctx.moveTo(snap.sx, PAGE_RECT.y); ctx.lineTo(snap.sx, PAGE_RECT.y + PAGE_RECT.height); }
    ctx.stroke();
  }

  ctx.restore();
}

// 指定した折れ点を「黒枠・中白の丸」で表示する。
// ボックスをドラッグ中や、その矢印を選択している間、また指定作業中は
// 常に表示し、「この点は動かない（固定されている）」と分かるようにする。
function drawMarkerCircle(ctx, x, y, scale) {
  ctx.beginPath();
  ctx.arc(x, y, 4.5 / scale, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.lineWidth = 1.8 / scale;
  ctx.strokeStyle = "#000000";
  ctx.stroke();
}

function drawBendPointMarkers(ctx, scale) {
  const showAll = state.dragging && state.dragMoved;
  ctx.save();
  ctx.setLineDash([]);
  for (const edge of state.edges) {
    if (!edge.manualBendPoints || !edge.manualBendPoints.length || edge.customPoints) continue;
    const editing = state.bendPointMode && state.bendDraft &&
      state.bendDraft.mode === "edit" && state.bendDraft.edgeId === edge.id;
    if (!(showAll || edge.id === state.selectedEdgeId || editing)) continue;
    if (editing) continue; // 編集中は下書きの点だけを見せる
    const dx = edge.manualOffsetX || 0;
    const dy = edge.manualOffsetY || 0;
    edge.manualBendPoints.forEach(p => drawMarkerCircle(ctx, p.x + dx, p.y + dy, scale));
  }
  if (state.bendPointMode && state.bendDraft) {
    state.bendDraft.points.forEach(p => drawMarkerCircle(ctx, p.x, p.y, scale));
  }
  ctx.restore();
}

// 選択中の矢印の「端」と「折れ点」に丸を表示する。
// 丸をドラッグして、矢印の長さや折れ位置を自由に整えられる。
function drawEdgeHandles(ctx, scale) {
  if (state.bendPointMode || state.arrowDraw) return;
  const handles = getEdgeHandles(state.selectedEdgeId);
  if (!handles.length) return;
  ctx.save();
  ctx.setLineDash([]);
  handles.forEach(h => {
    ctx.beginPath();
    ctx.arc(h.x, h.y, (h.kind === "end" ? 3.7 : 3.0) / scale, 0, Math.PI * 2);
    ctx.fillStyle = h.kind === "end" ? "#4f6bed" : "#ffffff";
    ctx.fill();
    ctx.lineWidth = 1.6 / scale;
    ctx.strokeStyle = "#4f6bed";
    ctx.stroke();
  });
  ctx.restore();
}

function drawRangeMoveRect(ctx, scale) {
  if (!state.rangeMoveMode || !state.rangeMoveRect || !rangeRectIsValid()) return;
  const r = state.rangeMoveRect;
  ctx.save();
  ctx.fillStyle = "rgba(79,107,237,0.06)";
  ctx.fillRect(r.x, r.y, r.width, r.height);
  ctx.strokeStyle = "#4f6bed";
  ctx.lineWidth = 1.5 / scale;
  ctx.setLineDash([6 / scale, 4 / scale]);
  ctx.strokeRect(r.x, r.y, r.width, r.height);
  ctx.restore();
}

// fn を実行する間だけ、movedIds 以外のボックスを「動かさない」扱いにする
function withOnlyMovingNodes(movedIds, fn) {
  const prev = pinnedNodeIds;
  pinnedNodeIds = new Set(state.nodes.filter(n => !movedIds.includes(n.id)).map(n => n.id));
  try { fn(); } finally { pinnedNodeIds = prev; }
}


/* =========================================================
   矢印付きボックス（ボックスと白抜きの太い矢印が1つになった図形）

   ・相手のボックスの枠に矢印の先端がぴったり付き、矢印の反対側に
     文字のボックスが付く（上下左右のどれか1方向）。
   ・矢印の長さ・太さ・矢じりの大きさは標準の寸法で固定。全体の拡大縮小は
     ボックスの倍率（node.scale）で、矢印もいっしょに行われる。
   ・位置は「相手のどの辺か（arrowSide）」と「その辺の中心からのずれ
     （arrowOff）」だけで決まる。相手を動かしても付いてくる。
   ========================================================= */
const ARROWBOX_NECK = 15;   // 軸（細い部分）の長さ（倍率1のとき）
const ARROWBOX_HEAD = 16;   // 矢じりの長さ
const ARROWBOX_SHAFT = 12;  // 軸の太さ
const ARROWBOX_HEADW = 28;  // 矢じりの幅
const ARROWBOX_MINLEN = 20; // 矢印の最短の長さ（矢じり＋少し）

// 枠線の太さ（世界座標）。文字の線の太さ（文字サイズの約8%）と同じにして、
// 画面の拡大縮小・ボックスの倍率に合わせて文字と同じように変わるようにする
function nodeBorderWidth(node) {
  return NODE_FONT_SIZE * (node.scale || 1) * 0.08;
}

// 黒枠かどうか。矢印付きボックスは、特に指定がなければ黒枠
function nodeHasBlackBorder(node) {
  return node.blackBorder !== undefined ? !!node.blackBorder : !!node.arrowBox;
}

function arrowBoxPartner(node) {
  if (!node || !node.arrowBox || !node.arrowPartnerId) return null;
  return state.nodes.find(n => n.id === node.arrowPartnerId) || null;
}

// 矢印部分の寸法と向き。side は「相手から見てどちら側にあるか」
// arrowGap: 相手の枠からボックスの辺までの距離、arrowLen: ボックスの辺から先端までの矢印の長さ
// （どちらも倍率1のときの値。先端が相手の枠に付いているときは arrowLen = arrowGap）
function arrowBoxDefaults(node) {
  const gap = node.arrowGap !== undefined ? node.arrowGap : ARROWBOX_NECK + ARROWBOX_HEAD;
  const len = node.arrowLen !== undefined ? node.arrowLen : gap;
  return { gap, len: Math.max(ARROWBOX_MINLEN, Math.min(len, gap)) };
}

function arrowBoxGeometry(node) {
  const partner = arrowBoxPartner(node);
  if (!partner) return null;
  const side = node.arrowSide || "right";
  const k = node.scale || 1;
  const horiz = side === "left" || side === "right";
  // 写真の形：細い軸（標準の太さ）が、ボックスの辺の真ん中に付き、先に矢じりが付く。
  // 太さ・矢じりは標準の寸法（倍率 k で全体が拡大縮小）。長さだけは変えられる
  // 1行のボックスなど細いボックスでは、軸・矢じりの太さもそれに合わせて細くする
  const span0 = horiz ? node.height : node.width;
  const ts = Math.min(1, Math.max(0.45, (span0 * 0.45) / (ARROWBOX_SHAFT * k)));
  const thick = ARROWBOX_SHAFT * k * ts;
  const { gap, len } = arrowBoxDefaults(node);
  const Lw = len * k;
  const gapW = gap * k;
  const headLen = Math.min(ARROWBOX_HEAD * k, Lw * 0.8);
  const headW = ARROWBOX_HEADW * k * ts;
  const d = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[side];
  const t = [-d[1], d[0]];
  const span = horiz ? partner.height : partner.width;
  const lim = Math.max(0, span / 2 - 4);
  const off = Math.max(-lim, Math.min(lim, node.arrowOff || 0));
  const pc = getNodeCenter(partner);
  // 相手の枠の上の点 F、ボックスの辺の真ん中 E、矢印の先端 tip
  const F = horiz
    ? { x: side === "right" ? partner.x + partner.width : partner.x, y: pc.y + off }
    : { x: pc.x + off, y: side === "bottom" ? partner.y + partner.height : partner.y };
  const E = { x: F.x + d[0] * gapW, y: F.y + d[1] * gapW };
  const tip = { x: E.x - d[0] * Lw, y: E.y - d[1] * Lw };
  return { partner, side, horiz, thick, Lw, gapW, headLen, headW, d, t, tip, E, F, off, k, gap, len };
}

// 相手の位置・辺・ずれから、ボックスの位置を決める
function layoutArrowBox(node) {
  const g = arrowBoxGeometry(node);
  if (!g) return;
  node.arrowOff = g.off;
  const { E, side } = g;
  if (side === "right") { node.x = E.x; node.y = E.y - node.height / 2; }
  else if (side === "left") { node.x = E.x - node.width; node.y = E.y - node.height / 2; }
  else if (side === "bottom") { node.x = E.x - node.width / 2; node.y = E.y; }
  else { node.x = E.x - node.width / 2; node.y = E.y - node.height; }
}

// 今のボックスの位置から、相手のどの辺に付くか・辺の上のどこかを決め直す
function retargetArrowBox(node, resetLength) {
  const partner = arrowBoxPartner(node);
  if (!partner) return;
  const c = getNodeCenter(node), pc = getNodeCenter(partner);
  const ex = (c.x - pc.x) / (partner.width / 2 + 10);
  const ey = (c.y - pc.y) / (partner.height / 2 + 10);
  const kk = node.scale || 1;
  const before = arrowBoxDefaults(node);
  let dist; // 相手の枠からボックスの辺までの距離
  if (Math.abs(ex) >= Math.abs(ey)) {
    node.arrowSide = ex >= 0 ? "right" : "left";
    node.arrowOff = c.y - pc.y;
    dist = ex >= 0 ? node.x - (partner.x + partner.width) : partner.x - (node.x + node.width);
  } else {
    node.arrowSide = ey >= 0 ? "bottom" : "top";
    node.arrowOff = c.x - pc.x;
    dist = ey >= 0 ? node.y - (partner.y + partner.height) : partner.y - (node.y + node.height);
  }
  const std = ARROWBOX_NECK + ARROWBOX_HEAD;
  if (resetLength || node.arrowGap === undefined) {
    node.arrowGap = std;
    node.arrowLen = std;
  } else {
    // ボックスを相手から遠ざけた・近づけた分だけ、間隔（と、先端が枠に付いているなら矢印）を変える。
    // 標準の長さの近くでは標準に吸い付けて、辺に沿って滑らせたときに長さが変わらないようにする
    let gap = Math.max(ARROWBOX_MINLEN, dist / kk);
    if (Math.abs(gap - std) < 8) gap = std;
    node.arrowGap = gap;
    // 先端は相手の枠からの距離を保つ（枠に付いていれば付いたまま）。
    // ボックスを遠ざけた分は、矢印が伸びる
    const tipOff = Math.max(0, before.gap - before.len);
    node.arrowLen = Math.max(ARROWBOX_MINLEN, Math.min(gap, gap - tipOff));
  }
  layoutArrowBox(node);
}

function syncArrowBoxes() {
  if (!state.nodes.some(n => n.arrowBox)) return;
  for (let pass = 0; pass < 2; pass++) {
    state.nodes.forEach(n => { if (n.arrowBox) layoutArrowBox(n); });
  }
}

// 太い矢印部分の外接の四角（クリックでつかむ範囲）
function arrowBoxArrowRect(node) {
  const g = arrowBoxGeometry(node);
  if (!g) return null;
  const e = { x: g.tip.x + g.d[0] * g.Lw, y: g.tip.y + g.d[1] * g.Lw };
  const hw = g.headW / 2;
  const xs = g.horiz ? [g.tip.x, e.x] : [g.tip.x - hw, g.tip.x + hw];
  const ys = g.horiz ? [g.tip.y - hw, g.tip.y + hw] : [g.tip.y, e.y];
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}

// 白抜きの太い矢印（ボックスの下に描いて、つなぎ目はボックスで隠す）
function drawArrowBoxArrow(ctx, scale, node, isSelected) {
  const g = arrowBoxGeometry(node);
  if (!g) return;
  const P = (u, v) => ({
    x: g.tip.x + g.d[0] * u + g.t[0] * v,
    y: g.tip.y + g.d[1] * u + g.t[1] * v
  });
  const h = g.thick / 2, hw = g.headW / 2;
  const pts = [P(g.Lw, h), P(g.headLen, h), P(g.headLen, hw), P(0, 0),
               P(g.headLen, -hw), P(g.headLen, -h), P(g.Lw, -h)];
  ctx.save();
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.lineWidth = nodeBorderWidth(node);
  ctx.lineJoin = "miter";
  ctx.strokeStyle = isSelected ? "#4f6bed" : "#000000";
  ctx.stroke();
  ctx.restore();
}


// ボックスの辺のうち、軸（矢印の細い部分）が付く幅のぶんは線を引かず、
// 軸がそのままボックスの中へつながって見えるようにする
function eraseArrowBoxSeam(ctx, scale, node) {
  const g = arrowBoxGeometry(node);
  if (!g) return;
  const lw = nodeBorderWidth(node);
  const h = g.thick / 2 - lw / 2;
  if (h <= 0) return;
  const { E, d, t } = g;
  const P = (u, v) => ({ x: E.x + d[0] * u + t[0] * v, y: E.y + d[1] * u + t[1] * v });
  const a = P(-lw, -h), b = P(lw, h);
  ctx.save();
  ctx.fillStyle = node.fixed ? "#f4f6ff" : node.color;
  ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  ctx.restore();
}

// 矢印の長さを変えるつまみ（先端の丸）
function getArrowBoxHandle(node) {
  const g = node && node.arrowBox ? arrowBoxGeometry(node) : null;
  return g ? { g, x: g.tip.x, y: g.tip.y } : null;
}

function drawArrowBoxHandle(ctx, scale) {
  if (state.selectedNodeIds.length !== 1) return;
  const node = state.nodes.find(n => n.id === state.selectedNodeIds[0]);
  const h = getArrowBoxHandle(node);
  if (!h) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(h.x, h.y, 3.7 / scale, 0, Math.PI * 2);
  ctx.fillStyle = "#4f6bed";
  ctx.fill();
  ctx.lineWidth = 1 / scale;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  ctx.restore();
}

function getArrowBoxHandleAt(wx, wy) {
  if (state.selectedNodeIds.length !== 1) return null;
  const node = state.nodes.find(n => n.id === state.selectedNodeIds[0]);
  const h = getArrowBoxHandle(node);
  if (!h) return null;
  return Math.hypot(wx - h.x, wy - h.y) <= 9 / state.zoom ? { node, handle: h } : null;
}


// 「➡ 矢印を作る」：ここまで引いた線と、今のカーソル位置まで引いた場合の線を見せる
function drawArrowDrawPreview(ctx, scale) {
  const d = state.arrowDraw;
  if (!d) return;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.setLineDash([]);
  // 確定した部分
  if (d.points.length && d.S) {
    ctx.strokeStyle = "#4f6bed";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(d.S.x, d.S.y);
    d.points.forEach(p => ctx.lineTo(p.x, p.y));
    ctx.stroke();
  }
  // これから引く部分（カーソル位置まで／終点のボックスまで）
  if (d.preview && d.preview.length > 1) {
    ctx.globalAlpha = d.valid ? 0.9 : 0.4;
    ctx.strokeStyle = d.valid ? "#4f6bed" : "#e08a3b";
    ctx.lineWidth = 1.2;
    ctx.setLineDash(d.hoverNode ? [] : [5, 3]);
    ctx.beginPath();
    ctx.moveTo(d.preview[0].x, d.preview[0].y);
    for (let i = 1; i < d.preview.length; i++) ctx.lineTo(d.preview[i].x, d.preview[i].y);
    ctx.stroke();
    ctx.setLineDash([]);
    if (d.hoverNode) {
      // 終点に着く矢じり
      const p2 = d.preview[d.preview.length - 1], p1 = d.preview[d.preview.length - 2];
      const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      ctx.beginPath();
      ctx.moveTo(p2.x - 6 * Math.cos(ang) + 3 * Math.sin(ang), p2.y - 6 * Math.sin(ang) - 3 * Math.cos(ang));
      ctx.lineTo(p2.x, p2.y);
      ctx.lineTo(p2.x - 6 * Math.cos(ang) - 3 * Math.sin(ang), p2.y - 6 * Math.sin(ang) + 3 * Math.cos(ang));
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  d.points.forEach(p => drawMarkerCircle(ctx, p.x, p.y, scale));
  ctx.restore();
}
