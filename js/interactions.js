/* interactions.js — マウス／キーボード操作（選択・ドラッグ・パン・ズーム・矢印作成） */

/* =========================================================
   変更履歴（今回のセッションで追加した操作）

   ・ドラッグ中プレビュー：ボックスをドラッグしている最中に、周辺の
     ボックス・矢印が最終的にどう落ち着くかを薄い点線・半透明表示で
     先読み表示する（state.dragPreviewNodes、canvas.js側の
     computeDragPreviewNodes/drawDragPreviewOverlay と連動）。

   ・「●切り替えポイント」：矢印を選択→ボタン押下→矢印上をクリックで、
     その位置基準で1回だけ90度に曲がる経路に手動変更できる
     （enterBendPointMode/handleBendPointClick、edge.manualBendPoint、
     edge.js側の computeManualBendPoints と連動）。

   ・上記2つのいずれか、または矢印そのものをドラッグして位置調整
     （manualOffsetX/Y）した場合は、JSON保存時に記録される
     「保存時の見た目を再現する」ためのキャッシュ（edge.savedPoints）
     はその時点で古くなるため、その場で破棄している
     （"savedPointsはこの手動指定より古い情報になるため" を検索）。
   ========================================================= */

/* =========================================================
   Mouse Interaction

   矢印は「モード切り替え」を使わず、
   1回目のクリック＝始点（選択状態＝青）、
   2回目に別のボックスをクリック＝終点、で作成する。
   Alt＋クリックで終点を指定すると点線になる。
   空白をドラッグすると囲んだボックスをまとめて選択、
   Shift＋クリックで1個ずつ追加／解除。
   画面の移動は、手のひら・スペースキー＋ドラッグ・二本指スワイプ。
   ========================================================= */

/* =========================================================
   「●切り替えポイント」：矢印を手動で1回だけ90度に曲げる

   ①矢印を選択 → ②「●切り替えポイント」ボタンを押す
   → ③カーソルが小さい丸に変わる → ④矢印の近くをクリック
   → その位置に近い側で90度に曲がった経路になる。
   ========================================================= */

// 「●切り替えポイント」のカーソルは3種類使い分ける：
// ・通常（白丸）　　　　　…直線モードなど、今すぐは操作できない位置
// ・有効（青丸）　　　　　…ここでクリックすればその通りに矢印が曲がる
// ・無効（グレーの丸に斜線）…ボックスのすぐ近くなど、クリックしても
//   　　　　　　　　　　　　自動計算にフォールバックして反映されない位置
// （どこまで持っていけば操作できるかを分かりやすくするため、
//   マウス移動のたびに切り替える。"BEND_POINT_CURSOR_ACTIVE" を検索）
function buildBendPointCursorSvg(fillColor, showSlash) {
  const slash = showSlash
    ? '<line x1="5" y1="15" x2="15" y2="5" stroke="black" stroke-width="1.5"/>'
    : "";
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20">' +
    '<circle cx="10" cy="10" r="6" fill="' + fillColor + '" stroke="black" stroke-width="2"/>' +
    slash +
    '</svg>';
  return "url('data:image/svg+xml," + encodeURIComponent(svg) + "') 10 10, crosshair";
}

const BEND_POINT_CURSOR = buildBendPointCursorSvg("white", false);
const BEND_POINT_CURSOR_ACTIVE = buildBendPointCursorSvg("#4f6bed", false);
const BEND_POINT_CURSOR_DISABLED = buildBendPointCursorSvg("#cccccc", true);

/* =========================================================
   どの操作がオンかの管理

   サイドバーの「選択」「手のひら」「ボックス」「矢印付きボックス」
   「矢印を作る」「切り替えポイント」は、必ずどれか1つだけがオンになる。
   作る操作（後ろの4つ）が終わる・やめると「選択」に戻る。
   ========================================================= */
function isCreating() {
  return !!(state.nodeArmed || state.arrowBoxArmed || state.arrowBoxPick || state.arrowDraw || state.bendPointMode);
}

function isHandActive() {
  return state.spaceDown || state.tool === "hand";
}

// クリックしたボックスを、今の選択に追加／解除する操作か（自動配置の「動かしたくないボックス」選びも同じ）
function isAddingToSelection(e) {
  return e.shiftKey || layoutPrepActive;
}

function isTypingOrModalOpen() {
  const ae = document.activeElement;
  return !!(document.querySelector(".modal-backdrop.show") ||
    (ae && (ae.tagName === "TEXTAREA" || ae.tagName === "INPUT" || ae.isContentEditable)));
}

// 「選択」「手のひら」に切り替える。作る操作の途中なら、それをやめる
function setTool(tool) {
  state.tool = tool;
  if (state.nodeArmed) cancelNodePlacement();
  if (state.arrowBoxArmed || state.arrowBoxPick) cancelArrowBoxPlacement();
  if (state.arrowDraw) exitArrowDraw();
  if (state.bendPointMode) exitBendPointMode();
  updateToolButtons();
  updateSelectionInfo();
  draw();
}

function resetCursor() {
  canvas.style.cursor = isHandActive() ? "grab" : "default";
}

// ボタンの見た目を、今オンの操作に合わせる
function updateToolButtons() {
  const on = {
    selectToolBtn: state.tool === "select" && !isCreating(),
    handToolBtn: state.tool === "hand",
    addNodeBtn: !!state.nodeArmed,
    addArrowBoxBtn: !!(state.arrowBoxArmed || state.arrowBoxPick),
    drawArrowBtn: !!state.arrowDraw,
    bendPointBtn: !!state.bendPointMode
  };
  for (const id in on) document.getElementById(id).classList.toggle("active", on[id]);
  resetCursor();
}

// 「●切り替えポイント」の流れ
//  ・矢印を選択してから押す　　→「編集」：折れ点を1つ以上クリック→もう一度押して確定
//  ・新しい矢印は「➡ 矢印を作る」ボタンで作る（下の arrowDraw の流れ）
//  ・Escで中止（何も変更しない）／Backspaceで直前の点を取り消し
//  ・0点のまま確定：新規なら何も作らず中止、編集なら指定済みの折れ点を解除
function enterBendPointMode() {
  setTool("select");
  const edge = state.edges.find(e => e.id === state.selectedEdgeId);
  if (edge) {
    state.bendDraft = { mode: "edit", edgeId: edge.id, fromId: edge.from, toId: edge.to, points: [], stage: "points" };
    showToast("折れ曲げたい位置を順にクリック→もう一度ボタンで確定（0点で確定すると解除）");
  } else {
    showToast("矢印を1本だけ選んでから押してください（新しい矢印は「➡ 矢印を作る」で作れます）");
    return;
  }

  state.bendPointMode = true;
  state.bendPointModeEdgeId = state.bendDraft.edgeId;
  updateToolButtons();
  canvas.style.cursor = BEND_POINT_CURSOR;
  draw();
}

function exitBendPointMode() {
  state.bendPointMode = false;
  state.bendPointModeEdgeId = null;
  state.bendDraft = null;
  state.bendPointPreviewPoints = null;
  state.bendPointPreviewValid = false;
  updateToolButtons();
}

// 経路が、両端以外のボックスの中を通ってしまうか
function routeCrossesOtherBoxes(points, fromId, toId) {
  const obs = state.nodes.filter(n => n.id !== fromId && n.id !== toId);
  for (let i = 0; i < points.length - 1; i++) {
    if (findBodyBlockingRect(points[i], points[i + 1], obs)) return true;
  }
  return false;
}

function bendPointInsideAnyNode(x, y) {
  return state.nodes.some(n => pointStrictlyInsideRect({ x, y }, n));
}

// 折れ点を置くとき、直線になる位置の近くなら、その位置へ吸着させる。
// 吸着先：直前の点（最初は始点）・始点・終点の接続位置と、同じ高さ／同じ左右位置。
// 吸着した軸は state.bendSnap に入れ、ガイド線として表示する。
const BEND_SNAP_PX = 8;
function snapBendPoint(wx, wy) {
  const d = state.bendDraft;
  state.bendSnap = null;
  if (!d || d.stage !== "points") return { x: wx, y: wy };
  const from = state.nodes.find(n => n.id === d.fromId);
  const to = state.nodes.find(n => n.id === d.toId);
  if (!from || !to) return { x: wx, y: wy };

  const sides = getEdgeSide(from, to);
  const sa = buildEdgeSideAssignments();
  const S = getSideAnchorPoint(from, sides.fromSide, d.edgeId, sa);
  const E = getSideAnchorPoint(to, sides.toSide, d.edgeId, sa);
  const prev = d.points.length ? d.points[d.points.length - 1] : S;

  const tol = BEND_SNAP_PX / state.zoom;
  // ボックスの辺の中央（接続位置）には吸着させない。直前に置いた点とだけ揃える。
  const xs = d.points.length ? [prev.x] : [];
  const ys = d.points.length ? [prev.y] : [];
  let x = wx, y = wy, sx = null, sy = null;
  let bx = tol, by = tol;
  xs.forEach(c => { const dd = Math.abs(c - wx); if (dd <= bx) { bx = dd; x = c; sx = c; } });
  ys.forEach(c => { const dd = Math.abs(c - wy); if (dd <= by) { by = dd; y = c; sy = c; } });
  if (sx !== null || sy !== null) state.bendSnap = { sx, sy };
  return { x, y };
}

// 今のカーソル位置を次の折れ点にした場合の経路をプレビュー用に計算する
function updateBendPointPreview(worldX, worldY) {
  const d = state.bendDraft;
  state.bendPointPreviewPoints = null;
  state.bendPointPreviewValid = false;
  state.bendSnap = null;
  if (!d || d.stage !== "points" || state.edgeStyle !== "orthogonal") return;
  const sp = snapBendPoint(worldX, worldY);
  worldX = sp.x; worldY = sp.y;

  const from = state.nodes.find(n => n.id === d.fromId);
  const to = state.nodes.find(n => n.id === d.toId);
  if (!from || !to) return;

  const sideAssignments = buildEdgeSideAssignments();
  const pts = [...d.points, { x: worldX, y: worldY }];
  const preview = computeManualBendPointsMulti(from, to, d.edgeId, sideAssignments, pts);
  const fellBackToAuto = manualRouteFellBack;

  state.bendPointPreviewPoints = preview;
  state.bendPointPreviewValid = !fellBackToAuto &&
    !routeCrossesOtherBoxes(preview, d.fromId, d.toId) &&
    isPointInPage(worldX, worldY) && !bendPointInsideAnyNode(worldX, worldY);
}

// ボタンを押した時：作業中でなければ開始、作業中なら確定
function toggleBendPointMode() {
  if (!state.bendPointMode) {
    enterBendPointMode();
    return;
  }
  finishBendDraft();
}

function finishBendDraft() {
  const d = state.bendDraft;
  if (!d) { exitBendPointMode(); draw(); return; }

  if (d.mode === "new") {
    if (d.stage !== "points" || d.points.length === 0) {
      exitBendPointMode();
      draw();
      showToast("折れ点が無いため、矢印は作成しませんでした");
      return;
    }
    const points = d.points;
    const before = state.edges.length;
    exitBendPointMode();
    if (state.edgeStyle !== "orthogonal") {
      state.edgeStyle = "orthogonal";
      const btn = document.getElementById("edgeStyleBtn");
      if (btn) btn.textContent = "📐 矢印：直角";
    }
    addEdge(d.fromId, d.toId, state.dashedMode, points);
    if (state.edges.length > before) {
      state.selectedNodeIds = [];
      state.selectedEdgeId = state.edges[state.edges.length - 1].id;
      updateUI();
    }
    draw();
    return;
  }

  // 編集
  const edge = state.edges.find(e => e.id === d.edgeId);
  exitBendPointMode();
  if (!edge) { draw(); return; }

  if (d.points.length > 0) {
    edge.manualBendPoints = d.points.map(p => ({ x: p.x, y: p.y }));
    delete edge.manualBendPoint;
    // 丸で手直しした経路（customPoints）が残っていると、新しく指定した点が
    // 無視されて「点だけ表示され線が通らない」ことになるので、手直しは破棄する
    delete edge.customPoints;
    edge.manualOffsetX = 0;
    edge.manualOffsetY = 0;
    edge.savedPoints = null;
    saveHistory();
    showToast("折れ点を指定しました");
  } else if (edge.manualBendPoints || edge.manualBendPoint) {
    delete edge.manualBendPoints;
    delete edge.manualBendPoint;
    edge.savedPoints = null;
    saveHistory();
    showToast("切り替えポイントを解除しました");
  }
  draw();
}

function undoLastBendPoint() {
  const d = state.bendDraft;
  if (!d) return;
  if (d.points.length > 0) {
    d.points.pop();
  } else if (d.mode === "new" && d.stage === "points") {
    d.toId = null; d.stage = "pickB";
  } else if (d.mode === "new" && d.stage === "pickB") {
    d.fromId = null; d.stage = "pickA";
  }
  state.bendPointPreviewPoints = null;
  draw();
}

function handleBendPointClick(worldX, worldY) {
  const d = state.bendDraft;
  if (!d) {
    exitBendPointMode();
    return;
  }
  if (!isInPaper({ x: worldX, y: worldY })) return; // 用紙の外には置けない

  if (d.stage === "pickA" || d.stage === "pickB") {
    const node = getNodeAt(worldX, worldY);
    if (!node) {
      showToast(d.stage === "pickA" ? "始点のボックスをクリックしてください" : "終点のボックスをクリックしてください");
      return;
    }
    if (d.stage === "pickA") {
      d.fromId = node.id;
      d.stage = "pickB";
      state.selectedNodeIds = [node.id];
      updateUI();
      showToast("終点にするボックスをクリックしてください");
    } else {
      if (node.id === d.fromId) {
        showToast("同じボックスには接続できません");
        return;
      }
      if (state.edges.some(e => e.from === d.fromId && e.to === node.id)) {
        showToast("この矢印はすでに存在します");
        return;
      }
      d.toId = node.id;
      d.stage = "points";
      showToast("折れ曲げたい位置を順にクリック→もう一度ボタンで確定");
    }
    draw();
    return;
  }

  {
    const sp = snapBendPoint(worldX, worldY);
    worldX = sp.x; worldY = sp.y;
    state.bendSnap = null;
  }

  if (!isPointInPage(worldX, worldY)) {
    showToast("PDF出力範囲の外は指定できません");
    return;
  }
  if (bendPointInsideAnyNode(worldX, worldY)) {
    showToast("ボックスの上は指定できません");
    return;
  }
  if (state.edgeStyle !== "orthogonal" && d.mode === "edit") {
    showToast("矢印を「直角」にしてから指定してください");
    return;
  }

  // この点を足して自動経路にフォールバックしてしまう場合は受け付けない
  const from = state.nodes.find(n => n.id === d.fromId);
  const to = state.nodes.find(n => n.id === d.toId);
  if (from && to) {
    const sa = buildEdgeSideAssignments();
    const pts = [...d.points, { x: worldX, y: worldY }];
    const r = computeManualBendPointsMulti(from, to, d.edgeId, sa, pts);
    if (manualRouteFellBack) {
      showToast("その位置を通る経路が作れないため指定できません（別の位置を試してください）");
      return;
    }
    if (routeCrossesOtherBoxes(r, d.fromId, d.toId)) {
      showToast("その位置だと矢印が別のボックスの上を通ってしまうため指定できません");
      return;
    }
  }

  d.points.push({ x: worldX, y: worldY });
  draw();
}

// クリック位置に十分近い矢印があれば、その矢印を返す
// （直線・直角どちらのモードでも、実際に描かれている経路で判定する）
function getEdgeAt(worldX, worldY) {
  // 画面に実際に描かれている線（並べて離した後の位置）で判定し、
  // 複数の矢印が近くにあるときは、いちばん近い矢印を選ぶ
  const sideAssignments = state.edgeStyle === "orthogonal"
    ? buildEdgeSideAssignments()
    : null;

  const tolerance = 7 / state.zoom; // 画面上で一定の太さになるようズームで割る
  const point = { x: worldX, y: worldY };
  let best = null, bestDist = Infinity;

  for (const edge of state.edges) {
    const from = state.nodes.find(n => n.id === edge.from);
    const to = state.nodes.find(n => n.id === edge.to);
    if (!from || !to) continue;

    const rendered = state.renderedEdgePoints && state.renderedEdgePoints.get(edge.id);
    const polylines = [rendered && rendered.length >= 2 ? rendered : computeEdgePoints(from, to, edge.id, sideAssignments)];
    ["start", "end"].forEach(side => {
      const ext = computeExtPolyline(edge, side);
      if (ext) polylines.push(ext);
    });

    for (const points of polylines) {
      for (let i = 0; i < points.length - 1; i++) {
        const c = closestPointOnSegment(point, points[i], points[i + 1]);
        const dist = Math.hypot(point.x - c.x, point.y - c.y);
        // 選択中の矢印は、ほぼ同じ距離なら優先（つかみ直しやすくする）
        const adj = edge.id === state.selectedEdgeId ? dist - 0.5 / state.zoom : dist;
        if (dist <= tolerance && adj < bestDist) { best = edge; bestDist = adj; }
      }
    }
  }

  return best;
}

function handleDragStart(pos, node, e) {
  state.dragging = true;
  state.dragNodeId = node.id;
  state.dragOffsetX = pos.x - node.x;
  state.dragOffsetY = pos.y - node.y;
  state.dragStartClientX = e.clientX;
  state.dragStartClientY = e.clientY;
  state.dragMoved = false;
  state.dragEdgeCache = null;
  state.dragThreshold = isAddingToSelection(e) ? 12 : 3; // Shift＋クリック（複数選択）のときは、手がぶれても動かしたことにしない
  state.dragPreviewNodes = null;

  canvas.style.cursor = "grabbing";
}

// 矢印をつまんでドラッグ移動を始める（ボックスのドラッグと同じ考え方）
function handleEdgeDragStart(pos, edge, e) {
  state.edgeDragging = true;
  state.dragEdgeId = edge.id;
  state.edgeDragStartWorldX = pos.x;
  state.edgeDragStartWorldY = pos.y;
  state.edgeDragStartOffsetX = edge.manualOffsetX || 0;
  state.edgeDragStartOffsetY = edge.manualOffsetY || 0;
  // 手で整えた経路（customPoints）は manualOffset では動かないので、
  // ドラッグ開始時の形を覚えておいて、その形ごと動かす
  state.edgeDragStartCustom = edge.customPoints && state.edgeStyle === "orthogonal"
    ? edge.customPoints.map(p => ({ x: p.x, y: p.y }))
    : null;
  state.edgeDragStartFaces = edge.customFaces ? { ...edge.customFaces } : null;
  // つかんだ区間だけを横に動かす準備（3点以上の経路）。2点の一直線は従来どおり平行移動
  state.edgeDragSegBase = null;
  state.edgeDragSegIdx = null;
  state.edgeDragSegLastDd = null;
  if (state.edgeStyle === "orthogonal") {
    const rp = state.renderedEdgePoints && state.renderedEdgePoints.get(edge.id);
    if (rp && rp.length >= 3) {
      let base = edge.customPoints && edge.customPoints.length === rp.length
        ? edge.customPoints.map(p => ({ x: p.x, y: p.y }))
        : (edge.customPoints ? null : simplifyOrthogonalPoints(rp.map(p => ({ x: p.x, y: p.y }))));
      if (base && base.length === rp.length) {
        let bi = -1, bd = Infinity;
        for (let i = 0; i < rp.length - 1; i++) {
          const a = rp[i], b = rp[i + 1];
          const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
          const t = L2 ? Math.max(0, Math.min(1, ((pos.x - a.x) * (b.x - a.x) + (pos.y - a.y) * (b.y - a.y)) / L2)) : 0;
          const dd = Math.hypot(pos.x - (a.x + (b.x - a.x) * t), pos.y - (a.y + (b.y - a.y) * t));
          if (dd < bd) { bd = dd; bi = i; }
        }
        const f0 = state.nodes.find(n => n.id === edge.from), t0 = state.nodes.find(n => n.id === edge.to);
        const fa = f0 && faceOfPoint(f0, base[0], 1.5), fb = t0 && faceOfPoint(t0, base[base.length - 1], 1.5);
        state.edgeDragSegBase = base;
        state.edgeDragSegIdx = bi;
        state.edgeDragSegFaces = edge.customFaces ? { ...edge.customFaces }
          : { start: fa && fa.dir, end: fb && fb.dir };
      }
    }
  }
  state.edgeDragStartClientX = e.clientX;
  state.edgeDragStartClientY = e.clientY;
  state.edgeDragMoved = false;

  canvas.style.cursor = "grabbing";
}

function handlePanStart(e) {
  state.panning = true;
  state.panStartClientX = e.clientX;
  state.panStartClientY = e.clientY;
  state.panStartPanX = state.panX;
  state.panStartPanY = state.panY;

  canvas.style.cursor = "grabbing";
}

// 空白をドラッグ：四角で囲んだ中に完全に入っているボックスをまとめて選択する。
// additive（Shiftを押しながら）のときは、今の選択に追加する
function handleMarqueeStart(e, additive) {
  state.marqueeSelecting = true;
  state.marqueeAdditive = additive;
  state.marqueeStartClientX = e.clientX;
  state.marqueeStartClientY = e.clientY;
  state.marqueeCurrentClientX = e.clientX;
  state.marqueeCurrentClientY = e.clientY;

  updateMarqueeOverlay();
  document.getElementById("selectMarquee").style.display = "block";
}

function cancelMarquee() {
  state.marqueeSelecting = false;
  document.getElementById("selectMarquee").style.display = "none";
}

function updateMarqueeOverlay() {
  const el = document.getElementById("selectMarquee");
  const rect = canvas.getBoundingClientRect();

  const x1 = Math.min(state.marqueeStartClientX, state.marqueeCurrentClientX) - rect.left;
  const y1 = Math.min(state.marqueeStartClientY, state.marqueeCurrentClientY) - rect.top;
  const x2 = Math.max(state.marqueeStartClientX, state.marqueeCurrentClientX) - rect.left;
  const y2 = Math.max(state.marqueeStartClientY, state.marqueeCurrentClientY) - rect.top;

  el.style.left = x1 + "px";
  el.style.top = y1 + "px";
  el.style.width = (x2 - x1) + "px";
  el.style.height = (y2 - y1) + "px";
}

function finishMarqueeSelect() {
  cancelMarquee();

  // ほぼ動かしていない場合は、ただのクリックとして扱う
  if (Math.abs(state.marqueeCurrentClientX - state.marqueeStartClientX) < 4 &&
      Math.abs(state.marqueeCurrentClientY - state.marqueeStartClientY) < 4) return;
  state.marqueeJustFinished = true; // 直後のclickで選択が変わらないように

  const w1 = screenToWorld(state.marqueeStartClientX, state.marqueeStartClientY);
  const w2 = screenToWorld(state.marqueeCurrentClientX, state.marqueeCurrentClientY);
  const ids = nodeIdsInRect({
    x: Math.min(w1.x, w2.x),
    y: Math.min(w1.y, w2.y),
    width: Math.abs(w2.x - w1.x),
    height: Math.abs(w2.y - w1.y)
  });
  if (state.marqueeAdditive) addNodesToSelection(ids);
  else setNodeSelection(ids);
}

// 範囲の中に完全に入っているボックスのid
function nodeIdsInRect(rect) {
  return state.nodes.filter(n =>
    n.x >= rect.x &&
    n.y >= rect.y &&
    n.x + n.width <= rect.x + rect.width &&
    n.y + n.height <= rect.y + rect.height
  ).map(n => n.id);
}

// ボックスの選択を ids に置き換える（その間の矢印も選ぶ）
function setNodeSelection(ids) {
  state.selectedNodeIds = ids;
  state.selectedEdgeIds = state.edges.filter(isEdgeBetweenSelected).map(e => e.id);
  updateUI();
  draw();
}

// 両端のボックスがどちらも選ばれている矢印か
function isEdgeBetweenSelected(edge) {
  return state.selectedNodeIds.includes(edge.from) && state.selectedNodeIds.includes(edge.to);
}

// 今の選択に、ボックスを追加する（「矢印も含める」なら、追加したボックスとの間の矢印も）
function addNodesToSelection(ids) {
  const added = new Set(ids.filter(id => !state.selectedNodeIds.includes(id)));
  const edgeIds = state.selectedEdgeIds, include = state.includeEdges;
  state.selectedNodeIds = [...state.selectedNodeIds, ...added];
  const between = include
    ? state.edges.filter(e => isEdgeBetweenSelected(e) && (added.has(e.from) || added.has(e.to))).map(e => e.id)
    : [];
  state.selectedEdgeIds = [...new Set([...edgeIds, ...between])];
  state.includeEdges = include;
  updateUI();
  draw();
}

// Shift＋クリック：ボックスを1個だけ選択に追加／解除する
function toggleNodeSelection(id) {
  if (!state.selectedNodeIds.includes(id)) {
    addNodesToSelection([id]);
    return;
  }
  // 外すボックスにつながる「間の矢印」も、いっしょに外す
  const dropped = new Set(state.edges
    .filter(e => isEdgeBetweenSelected(e) && (e.from === id || e.to === id)).map(e => e.id));
  const edgeIds = state.selectedEdgeIds.filter(x => !dropped.has(x)), include = state.includeEdges;
  state.selectedNodeIds = state.selectedNodeIds.filter(x => x !== id);
  state.selectedEdgeIds = edgeIds;
  state.includeEdges = include;
  updateUI();
  draw();
}

// Shift＋クリック：矢印を1本だけ選択に追加／解除する
function toggleEdgeSelection(id) {
  state.selectedEdgeIds = state.selectedEdgeIds.includes(id)
    ? state.selectedEdgeIds.filter(x => x !== id)
    : [...state.selectedEdgeIds, id];
  updateUI();
  draw();
}

// すべてのボックスと、その間の矢印を選択する（「全選択」ボタン／Ctrl（⌘）＋A）
function selectAll() {
  setTool("select");
  if (!state.nodes.length) {
    showToast("ボックスがありません");
    return;
  }
  setNodeSelection(state.nodes.map(n => n.id));
  showToast(state.nodes.length + "個のボックスと" + state.edges.length + "本の矢印を選択しました");
}

// 「矢印も含める」の切り替え：選んだボックスの間の矢印を、選択に含めるかどうか
function toggleSelectionEdges() {
  const between = state.edges.filter(isEdgeBetweenSelected).map(e => e.id);
  const others = state.selectedEdgeIds.filter(id => !between.includes(id));
  state.includeEdges = !state.includeEdges;
  state.selectedEdgeIds = state.includeEdges ? [...others, ...between] : others;
  updateUI();
  draw();
}

/* ---------- コピー＆ペースト ----------
   Ctrl+C：選択中のボックスと、その両端が選択に含まれる矢印をコピー
   （「矢印も含める」を外しているときはボックスのみ）。Ctrl+V：貼り付け。
   クリップボードにJSONテキストを入れるので、別のHTMLファイルとして
   開いた関連図アプリにもそのまま貼り付けられる。 */
const CLIP_APP = "kanri-zu-clipboard";
let lastClipPayload = null;
let pasteCount = 0;
let pasteFloatArmed = false; // コピーした直後の「次のクリック」だけ、貼り付けボタンを出す
let pasteAnchor = null; // クリックして決めた貼り付け位置（ワールド座標）。null ならずらして貼る

const CLIP_STORAGE_KEY = "kanri-zu-clipboard";

// クリップボードが使えない環境の保険：同じブラウザで開いた別のHTMLにも
// 渡せるよう、ブラウザ内の保存領域にも控えを残す
function stashClipPayload(payload) {
  try { localStorage.setItem(CLIP_STORAGE_KEY, JSON.stringify(payload)); } catch (err) { /* 使えない環境 */ }
}
function readStashedClipPayload() {
  try {
    const d = JSON.parse(localStorage.getItem(CLIP_STORAGE_KEY));
    if (d && d.app === CLIP_APP && Array.isArray(d.nodes)) return d;
  } catch (err) { /* なし */ }
  return null;
}

async function copySelectionToClipboard() {
  const payload = buildClipPayload();
  if (!payload) { showToast("コピーするボックスを選択してください"); return; }
  lastClipPayload = payload;
  pasteCount = 0;
  pasteAnchor = null;
  pasteFloatArmed = true;
  stashClipPayload(payload);
  try { await navigator.clipboard.writeText(JSON.stringify(payload)); } catch (err) { /* 控えは保存済み */ }
  showToast(payload.nodes.length + "個のボックス・" + payload.edges.length + "本の矢印をコピーしました");
}

async function pasteFromClipboard() {
  let payload = null;
  try {
    const d = JSON.parse(await navigator.clipboard.readText());
    if (d && d.app === CLIP_APP && Array.isArray(d.nodes)) payload = d;
  } catch (err) { /* 読めない・関連図のデータではない */ }
  if (!payload) payload = readStashedClipPayload() || lastClipPayload;
  if (!payload) { showToast("貼り付けるデータがありません（先にコピーしてください）"); return; }
  pasteClipPayload(payload);
}

function buildClipPayload() {
  const ids = new Set(state.selectedNodeIds);
  if (ids.size === 0) return null;
  const nodes = state.nodes.filter(n => ids.has(n.id));
  const edges = state.edges.filter(e => state.selectedEdgeIds.includes(e.id) && isEdgeBetweenSelected(e));
  const clean = JSON.parse(JSON.stringify({ nodes, edges }));
  clean.edges.forEach(e => {
    delete e.savedPoints; delete e.savedFromRect; delete e.savedToRect; delete e.savedEdgeStyle; delete e.savedAsIs;
  });
  return { app: CLIP_APP, version: 1, nodes: clean.nodes, edges: clean.edges };
}

document.addEventListener("copy", function(e) {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === "TEXTAREA" || tag === "INPUT" || (document.activeElement && document.activeElement.isContentEditable)) return;
  const payload = buildClipPayload();
  if (!payload) return;
  e.clipboardData.setData("text/plain", JSON.stringify(payload));
  e.preventDefault();
  clipEventFired = true;
  lastClipPayload = payload;
  stashClipPayload(payload);
  pasteCount = 0;
  pasteAnchor = null;
  pasteFloatArmed = true;
  showToast(payload.nodes.length + "個のボックス・" + payload.edges.length + "本の矢印をコピーしました");
});

document.addEventListener("paste", function(e) {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === "TEXTAREA" || tag === "INPUT" || (document.activeElement && document.activeElement.isContentEditable)) return;
  let payload = null;
  try {
    const t = e.clipboardData.getData("text/plain");
    const d = JSON.parse(t);
    if (d && d.app === CLIP_APP && Array.isArray(d.nodes)) payload = d;
  } catch (err) { /* 関連図のデータではない */ }
  if (!payload) {
    // クリップボードに関連図のデータが無い場合は、控え（同じブラウザ内）を使う
    payload = readStashedClipPayload();
    if (!payload) return;
  }
  e.preventDefault();
  clipEventFired = true;
  pasteClipPayload(payload);
});

// ブラウザによっては、選択中のテキストが無いとcopy/pasteイベント自体が
// 発生しない。その場合に備え、キー操作から直接クリップボードを扱う。
let clipEventFired = false;
document.addEventListener("keydown", function(e) {
  if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k !== "c" && k !== "v") return;
  const ae = document.activeElement;
  if (ae && (ae.tagName === "TEXTAREA" || ae.tagName === "INPUT" || ae.isContentEditable)) return;
  clipEventFired = false;
  setTimeout(function() {
    if (clipEventFired) return;
    if (k === "c") copySelectionToClipboard(); else pasteFromClipboard();
  }, 80);
});

function pasteClipPayload(payload) {
  if (!payload.nodes.length) return;
  // クリックして場所を決めてあれば、その場所に（図の中心を合わせて）貼る。
  // クリックしていなければ、コピーした場所から少しずらして貼る。
  const anchor = pasteAnchor;
  pasteAnchor = null;
  hidePasteFloat();
  const same = lastClipPayload && JSON.stringify(lastClipPayload) === JSON.stringify(payload);
  pasteCount = same ? pasteCount + 1 : 1;
  // 同じ図の中への貼り付けは、元と重ならないよう少しずつずらす
  const off = same ? 30 * pasteCount : 0;
  let dx = off, dy = off;
  if (anchor) {
    let ax1 = Infinity, ay1 = Infinity, ax2 = -Infinity, ay2 = -Infinity;
    payload.nodes.forEach(n => {
      ax1 = Math.min(ax1, n.x); ay1 = Math.min(ay1, n.y);
      ax2 = Math.max(ax2, n.x + n.width); ay2 = Math.max(ay2, n.y + n.height);
    });
    dx = anchor.x - (ax1 + ax2) / 2;
    dy = anchor.y - (ay1 + ay2) / 2;
  }

  // 全体がPDF範囲内に収まるよう平行移動する
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  payload.nodes.forEach(n => {
    minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width); maxY = Math.max(maxY, n.y + n.height);
  });
  if (minX + dx < PAGE_RECT.x) dx += PAGE_RECT.x - (minX + dx);
  if (minY + dy < PAGE_RECT.y) dy += PAGE_RECT.y - (minY + dy);
  if (maxX + dx > PAGE_RECT.x + PAGE_RECT.width) dx -= (maxX + dx) - (PAGE_RECT.x + PAGE_RECT.width);
  if (maxY + dy > PAGE_RECT.y + PAGE_RECT.height) dy -= (maxY + dy) - (PAGE_RECT.y + PAGE_RECT.height);

  const idMap = new Map();
  const newIds = [];
  payload.nodes.forEach(n => {
    const id = "node-" + nodeIdCounter++;
    idMap.set(n.id, id);
    newIds.push(id);
    const node = { ...n, id, x: n.x + dx, y: n.y + dy };
    node.lines = measureNodeLines(node.text || "");
    state.nodes.push(node);
  });
  payload.edges.forEach(e => {
    if (!idMap.has(e.from) || !idMap.has(e.to)) return;
    const edge = { ...e, id: "edge-" + edgeIdCounter++, from: idMap.get(e.from), to: idMap.get(e.to) };
    if (edge.manualBendPoints) {
      edge.manualBendPoints = edge.manualBendPoints.map(p => ({ x: p.x + dx, y: p.y + dy }));
    }
    if (edge.manualBendPoint) {
      edge.manualBendPoint = { x: edge.manualBendPoint.x + dx, y: edge.manualBendPoint.y + dy };
    }
    if (edge.customPoints) {
      edge.customPoints = edge.customPoints.map(p => ({ x: p.x + dx, y: p.y + dy }));
    }
    if (edge.extStart) edge.extStart = { x: edge.extStart.x + dx, y: edge.extStart.y + dy };
    if (edge.extEnd) edge.extEnd = { x: edge.extEnd.x + dx, y: edge.extEnd.y + dy };
    state.edges.push(edge);
  });
  clampEdgesIntoPage();

  setNodeSelection(newIds);
  saveHistory();
  showToast(payload.nodes.length + "個のボックスを貼り付けました");
}

canvas.addEventListener("dblclick", function(e) {
  if (isCreating() || isHandActive()) return; // 矢印を作っている間などは、ダブルクリックでボックスを作らない
  const pos = screenToWorld(e.clientX, e.clientY);
  const node = getNodeAt(pos.x, pos.y);

  // ボックス上でダブルクリック：文字編集
  if (node) {
    editNode(node);
    return;
  }

  // 空白でダブルクリック：新規作成（用紙の中だけ）
  if (!isInPaper(pos)) return;
  state.modalMode = "create";
  state.pendingNodePosition = pos;

  document.getElementById("modalTitle").textContent = "新しいボックス";
  document.getElementById("nodeTextInput").innerHTML = "";

  openModal();
});

// 用紙（PDF出力範囲）の中の点かどうか。用紙の外には何も置けない・描けない
function isInPaper(pos) {
  return pos.x >= PAGE_RECT.x && pos.x <= PAGE_RECT.x + PAGE_RECT.width &&
         pos.y >= PAGE_RECT.y && pos.y <= PAGE_RECT.y + PAGE_RECT.height;
}

// ボックスの「置く場所を選ぶ」状態をやめる
function cancelNodePlacement() {
  state.nodeArmed = false;
  updateToolButtons();
}

canvas.addEventListener("click", function(e) {
  // 手のひら（スペースキーを押しながらも同じ）は画面を動かすだけ。クリックでは何もしない
  if (state.handPressed) {
    state.handPressed = false;
    return;
  }

  if (state.nodeArmed) {
    const pos = screenToWorld(e.clientX, e.clientY);
    cancelNodePlacement();
    if (!isInPaper(pos)) return; // 用紙の外をクリックしたら、置く操作をやめる
    state.modalMode = "create";
    state.pendingNodePosition = pos;
    document.getElementById("modalTitle").textContent = "新しいボックス";
    document.getElementById("nodeTextInput").innerHTML = "";
    openModal();
    return;
  }

  if (state.arrowBoxPick) {
    const pos = screenToWorld(e.clientX, e.clientY);
    const partner = getNodeAt(pos.x, pos.y);
    if (!partner || partner.arrowBox) {
      // ボックス以外をクリックしたら、矢印付きボックスを作る操作をやめる
      cancelArrowBoxPlacement();
      return;
    }
    const pick = state.arrowBoxPick;
    cancelArrowBoxPlacement();
    const created = addNode(pick.pos.x, pick.pos.y, pick.text, pick.runs);
    if (created) {
      created.arrowBox = true;
      created.blackBorder = true;
      created.arrowPartnerId = partner.id;
      // 最初に置いた場所を中心に戻してから、相手のどの辺に付けるかを決める
      created.x = pick.pos.x - created.width / 2;
      created.y = pick.pos.y - created.height / 2;
      retargetArrowBox(created, true);
      state.selectedNodeIds = [created.id];
      saveHistory();
      updateUI();
      draw();
    }
    return;
  }

  if (state.arrowBoxArmed) {
    const pos = screenToWorld(e.clientX, e.clientY);
    cancelArrowBoxPlacement();
    if (!isInPaper(pos)) return; // 用紙の外をクリックしたら、置く操作をやめる
    state.modalMode = "create";
    state.pendingNodePosition = pos;
    state.pendingArrowBox = { partnerId: null };
    document.getElementById("modalTitle").textContent = "新しい矢印付きボックス";
    document.getElementById("nodeTextInput").innerHTML = "";
    openModal();
    return;
  }

  if (state.arrowDraw) {
    const pos = screenToWorld(e.clientX, e.clientY);
    handleArrowDrawClick(pos.x, pos.y);
    return;
  }

  if (state.marqueeJustFinished) {
    state.marqueeJustFinished = false;
    return;
  }

  // 丸のドラッグの終わりに発生するclickは無視する
  if (state.handleJustFinished) {
    state.handleJustFinished = false;
    return;
  }

  // 「●切り替えポイント」モード中は、クリックを通常の選択操作
  // ではなく「曲げたい位置の指定」として扱う
  if (state.bendPointMode) {
    const pos = screenToWorld(e.clientX, e.clientY);
    handleBendPointClick(pos.x, pos.y);
    return;
  }

  // リサイズ操作の終わりに発生するclickは無視する
  if (state.resizeJustFinished) {
    state.resizeJustFinished = false;
    return;
  }

  // ドラッグ操作の終わりに発生するclickは無視する
  if (state.dragMoved) {
    state.dragMoved = false;
    return;
  }

  // 押した瞬間に複数選択の処理を済ませたclickは、何もしない
  if (state.multiClickHandled) {
    state.multiClickHandled = false;
    return;
  }

  // 矢印ドラッグの終わりに発生するclickは無視する
  if (state.edgeDragMoved) {
    state.edgeDragMoved = false;
    return;
  }

  const pos = screenToWorld(e.clientX, e.clientY);
  const node = getNodeAt(pos.x, pos.y);

  // 空白クリック：近くに矢印があれば選択、無ければ選択解除
  if (!node) {
    if (!isAddingToSelection(e)) {
      const edge = getEdgeAt(pos.x, pos.y);

      if (edge) {
        const again = state.selectedEdgeId === edge.id; // 1本だけ選んでいる矢印をもう一度クリック：解除
        state.selectedNodeIds = [];
        state.selectedEdgeId = again ? null : edge.id;
        updateUI();
        draw();
        return;
      }

      state.selectedNodeIds = [];
      state.selectedEdgeId = null;
      updateUI();
      draw();
    } else if (!layoutPrepActive) {
      // Shift＋矢印をクリック：その矢印を選択に追加／解除
      const edge = getEdgeAt(pos.x, pos.y);
      if (edge) toggleEdgeSelection(edge.id);
    }
    return;
  }

  // 1つだけ選択中のボックスがあり、それとは別のボックスをクリック
  // → 矢印を作成する（Alt＋クリックなら点線）
  // （矢印もいっしょに選んでいるときは作らない）
  if (
    state.selectedNodeIds.length === 1 &&
    !state.selectedEdgeIds.length &&
    state.selectedNodeIds[0] !== node.id
  ) {
    const startId = state.selectedNodeIds[0];
    addEdge(startId, node.id, e.altKey || state.dashedMode);

    // 続けて矢印を伸ばせるよう、終点を次の始点にする
    state.selectedNodeIds = [node.id];
    updateUI();
    draw();
    return;
  }

  // 選択中のボックスをもう一度クリック：選択解除
  if (
    state.selectedNodeIds.length === 1 &&
    state.selectedNodeIds[0] === node.id
  ) {
    state.selectedNodeIds = [];
    state.selectedEdgeId = null;
    updateUI();
    draw();
    return;
  }

  // 通常の単一選択
  state.selectedNodeIds = [node.id];
  state.selectedEdgeId = null;
  updateUI();
  draw();
});

function cancelArrowBoxPlacement() {
  state.arrowBoxArmed = false;
  state.arrowBoxPartnerId = null;
  state.arrowBoxPick = null;
  const bn = document.getElementById("arrowPickBanner");
  if (bn) bn.classList.remove("show");
  updateToolButtons();
}

canvas.addEventListener("mousedown", function(e) {
  // 前の操作で消えずに残った印があっても、今回の操作に影響しないようにする
  state.dragMoved = false;
  state.edgeDragMoved = false;
  state.resizeJustFinished = false;
  state.handleJustFinished = false;
  state.multiClickHandled = false;
  state.multiPendingToggle = null;
  state.marqueeJustFinished = false;
  state.handPressed = false;

  // 手のひら、またはスペースキーを押している間は、どこを押しても画面を動かす
  if (isHandActive()) {
    state.handPressed = true;
    handlePanStart(e);
    return;
  }

  // 「矢印付きボックス」の置き場所を待っている間は、clickで場所を受け取る
  if (state.arrowBoxArmed || state.arrowBoxPick) return;
  if (state.arrowDraw) return; // 「矢印を作る」中は、clickだけで処理する

  // 「●切り替えポイント」モード中は、ドラッグや範囲選択を始めず
  // clickイベント側（曲げたい位置の指定）だけで処理する
  if (state.bendPointMode) return;

  const pos = screenToWorld(e.clientX, e.clientY);

  // 選択中の矢印の端・折れ点の丸を掴んだ場合
  const eh = getEdgeHandleAt(pos.x, pos.y);
  if (eh) {
    startEdgeHandleDrag(eh, e);
    return;
  }

  // 矢印付きボックスの矢印の先端の丸：ドラッグで長さを変える
  const abh = getArrowBoxHandleAt(pos.x, pos.y);
  if (abh) {
    startArrowBoxLengthDrag(abh.node);
    return;
  }

  // 選択に追加する操作中（Shiftを押しているなど）は、角のつまみよりボックスの選択を優先する
  const multiKey = isAddingToSelection(e);
  const handle = multiKey ? null : getResizeHandleAt(pos.x, pos.y);
  if (handle) {
    handleResizeStart(handle, e);
    return;
  }

  const node = getNodeAt(pos.x, pos.y);

  // 矢印の上を掴んだ場合はドラッグで動かせるようにする
  // （Shift／Ctrl（⌘）が押されている時は範囲選択の操作を優先する）
  const edge = (!node && !e.shiftKey && !e.ctrlKey && !e.metaKey)
    ? getEdgeAt(pos.x, pos.y)
    : null;

  if (node && multiKey) {
    // 複数選択：押した瞬間に、選択へ追加する（すでに選択中のものは、
    // ドラッグせずに離したときに外す）。clickイベントには頼らない
    if (!state.selectedNodeIds.includes(node.id)) {
      toggleNodeSelection(node.id);
    } else {
      state.multiPendingToggle = node.id;
    }
    state.multiClickHandled = true;
    handleDragStart(pos, node, e);
  } else if (node) {
    handleDragStart(pos, node, e);
  } else if (edge) {
    // まとめて選択した中の矢印を掴んだときは、選択全体を動かす
    const ref = isEdgeBetweenSelected(edge) && state.selectedEdgeIds.includes(edge.id) &&
      state.nodes.find(n => state.selectedNodeIds.includes(n.id) && !n.fixed);
    if (ref) handleDragStart(pos, ref, e);
    else handleEdgeDragStart(pos, edge, e);
  } else {
    handleMarqueeStart(e, multiKey);
  }
});

// ボックスの角のつまみをドラッグして拡大縮小する
// （選択中のボックスが1個でも複数でも同じ仕組みで動く）
function handleResizeStart(handle, e) {
  const { corner } = handle;
  const pos = screenToWorld(e.clientX, e.clientY);

  const target = handle.nodeId ? state.nodes.find(n => n.id === handle.nodeId) : null;
  // 複数選択しているときは、どれか1つのボックスの角を動かすと、選択中のボックスが全部
  // （位置関係ごと）同じ倍率で拡大縮小される。掴んだ角の反対側の角が動かない基準点になる。
  const selectedMovable = state.nodes.filter(n => state.selectedNodeIds.includes(n.id) && !n.fixed);
  const groupResize = !!target && selectedMovable.length > 1 && selectedMovable.includes(target);
  const bounds = target
    ? { x: target.x, y: target.y, width: target.width, height: target.height }
    : getSelectionBounds();
  if (!bounds) return;

  const corners = getRectCorners(bounds);
  const anchorKey = { nw: "se", ne: "sw", sw: "ne", se: "nw" }[corner];
  const anchor = corners[anchorKey];

  const nodes = groupResize
    ? selectedMovable
    : (target ? [target] : selectedMovable);

  state.resizeInfos = nodes.map(n => ({
    id: n.id,
    scale: n.scale || 1,
    x: n.x,
    y: n.y,
    width: n.width,
    height: n.height,
    text: n.text
  }));
  state.resizeCorner = corner;
  state.resizeAnchorX = anchor.x;
  state.resizeAnchorY = anchor.y;
  state.resizeStartDist = Math.max(1, Math.hypot(pos.x - anchor.x, pos.y - anchor.y));

  canvas.style.cursor = (corner === "nw" || corner === "se") ? "nwse-resize" : "nesw-resize";
}

canvas.addEventListener("mousemove", function(e) {
  if (state.edgeHandleDrag) {
    const hd = state.edgeHandleDrag;
    // 押した位置から少し(4px)動かすまでは何も変えない（クリックしただけで形が変わらないように）
    if (!hd.armed) {
      if (Math.hypot(e.clientX - hd.sx, e.clientY - hd.sy) < 4) return;
      hd.armed = true;
    }
    const p = screenToWorld(e.clientX, e.clientY);
    moveEdgeHandleDrag(p.x, p.y);
    return;
  }

  // 丸の上ではカーソルを変えて、掴めることが分かるようにする
  if (!state.dragging && !state.panning && !state.edgeDragging && !state.bendPointMode && state.selectedEdgeId) {
    const p = screenToWorld(e.clientX, e.clientY);
    if (getEdgeHandleAt(p.x, p.y)) canvas.style.cursor = "grab";
  }

  if (state.resizeInfos && state.resizeInfos.length) {
    const pos = screenToWorld(e.clientX, e.clientY);
    const anchor = { x: state.resizeAnchorX, y: state.resizeAnchorY };
    const dist = Math.hypot(pos.x - anchor.x, pos.y - anchor.y);
    const ratio = dist / state.resizeStartDist;

    // 掴んだ角が右（e）なら、アンカーは反対の左側（min）にある
    const xAnchorIsMin = state.resizeCorner === "se" || state.resizeCorner === "ne";
    // 掴んだ角が下（s）なら、アンカーは反対の上側（min）にある
    const yAnchorIsMin = state.resizeCorner === "se" || state.resizeCorner === "sw";

    state.resizeInfos.forEach(info => {
      const node = state.nodes.find(n => n.id === info.id);
      if (!node) return;

      const newScale = Math.max(
        NODE_SCALE_MIN,
        Math.min(NODE_SCALE_MAX, info.scale * ratio)
      );
      const size = calcNodeSize(info.text, newScale);

      let newX, newY;

      if (xAnchorIsMin) {
        newX = anchor.x + (info.x - anchor.x) * ratio;
      } else {
        const oldRight = info.x + info.width;
        const newRight = anchor.x + (oldRight - anchor.x) * ratio;
        newX = newRight - size.width;
      }

      if (yAnchorIsMin) {
        newY = anchor.y + (info.y - anchor.y) * ratio;
      } else {
        const oldBottom = info.y + info.height;
        const newBottom = anchor.y + (oldBottom - anchor.y) * ratio;
        newY = newBottom - size.height;
      }

      node.scale = newScale;
      node.lines = size.lines;
      node.lineOffsets = size.lineOffsets;
      node.width = size.width;
      node.height = size.height;
      node.x = newX;
      node.y = newY;
      clampNodeIntoPage(node);
    });

    draw();
    return;
  }

  if (state.marqueeSelecting) {
    state.marqueeCurrentClientX = e.clientX;
    state.marqueeCurrentClientY = e.clientY;
    updateMarqueeOverlay();
    return;
  }

  if (state.panning) {
    const dx = e.clientX - state.panStartClientX;
    const dy = e.clientY - state.panStartClientY;

    state.panX = state.panStartPanX + dx;
    state.panY = state.panStartPanY + dy;

    draw();
    return;
  }

  if (state.edgeDragging) {
    const pos = screenToWorld(e.clientX, e.clientY);

    if (!state.edgeDragMoved) {
      const movedX = Math.abs(e.clientX - state.edgeDragStartClientX);
      const movedY = Math.abs(e.clientY - state.edgeDragStartClientY);

      if (movedX > 8 || movedY > 8) {
        state.edgeDragMoved = true;
        // しきい値を越えた位置から動かし始める（越えた瞬間に矢印がポンと飛ばないように）
        state.edgeDragStartWorldX = pos.x;
        state.edgeDragStartWorldY = pos.y;
      }
    }
    // クリックのつもりで手がぶれただけのときは、矢印を動かさない
    if (!state.edgeDragMoved) return;

    const edge = state.edges.find(ed => ed.id === state.dragEdgeId);
    if (edge && state.edgeDragSegBase && state.edgeDragSegIdx != null) {
      // つかんだ区間だけを、線に直角の向きに動かす（ほかの部分はそのまま。
      // 両端はボックスの面の上をすべる）。動かせる所までついていく
      const B = state.edgeDragSegBase, i = state.edgeDragSegIdx, last = B.length - 1;
      const vertical = Math.abs(B[i].x - B[i + 1].x) < 0.01;
      const want = vertical ? pos.x - state.edgeDragStartWorldX : pos.y - state.edgeDragStartWorldY;
      const M = ANCHOR_EDGE_MARGIN, MINLEN = 6;
      const f0 = state.nodes.find(n => n.id === edge.from), t0 = state.nodes.find(n => n.id === edge.to);
      const build = (dd) => {
        const P = B.map(p => ({ x: p.x, y: p.y }));
        const ax = vertical ? "x" : "y";
        // 端の区間は、面の範囲の中だけ
        if (i === 0 && f0) {
          const lo = (vertical ? f0.x : f0.y) + M, hi = (vertical ? f0.x + f0.width : f0.y + f0.height) - M;
          if (B[0][ax] + dd < lo || B[0][ax] + dd > hi) return null;
        }
        if (i + 1 === last && t0) {
          const lo = (vertical ? t0.x : t0.y) + M, hi = (vertical ? t0.x + t0.width : t0.y + t0.height) - M;
          if (B[last][ax] + dd < lo || B[last][ax] + dd > hi) return null;
        }
        P[i][ax] += dd; P[i + 1][ax] += dd;
        // 前後の区間が折り返したり、短くなりすぎたりしない
        for (const k of [i - 1, i + 1]) {
          if (k < 0 || k + 1 > last) continue;
          const a = B[k], b = B[k + 1], na = P[k], nb = P[k + 1];
          const before = vertical ? b.x - a.x : b.y - a.y;
          const after = vertical ? nb.x - na.x : nb.y - na.y;
          if (Math.sign(before) !== Math.sign(after) || Math.abs(after) < MINLEN) return null;
        }
        if (!routeIsClean(P)) return null;
        return P;
      };
      let best = build(want);
      let usedDd = want;
      if (!best) {
        // 間にボックスがあっても操作できるよう、手元の位置にいちばん近い「置ける位置」を探す。
        // （ボックスの手前で止まらず、ボックスを越えた先にも置ける。直前にいた側を優先）
        const prevDd = state.edgeDragSegLastDd != null ? state.edgeDragSegLastDd : 0;
        const stepW = 2, maxR = 700;
        for (let d = stepW; d <= maxR && !best; d += stepW) {
          const order = prevDd >= want ? [want + d, want - d] : [want - d, want + d];
          for (const cand of order) {
            const r = build(cand);
            if (r) { best = r; usedDd = cand; break; }
          }
        }
      }
      state.edgeDragSegLastDd = best ? usedDd : state.edgeDragSegLastDd;
      if (best) {
        setCustomRoute(edge, best, state.edgeDragSegFaces);
        edge.manualOffsetX = 0;
        edge.manualOffsetY = 0;
        edge.savedPoints = null;
      }
      draw();
      return;
    }
    if (edge && state.edgeDragStartCustom) {
      // 手で整えた経路：形ごと平行移動し、両端は枠につなぎ直す。
      // そのまま動かせない位置なら、動かせる所まで進む
      const dx = pos.x - state.edgeDragStartWorldX;
      const dy = pos.y - state.edgeDragStartWorldY;
      const orig = state.edgeDragStartCustom;
      const tryT = (t) => {
        const moved = orig.map(p => ({ x: p.x + dx * t, y: p.y + dy * t }));
        const fixed = repairCustomEnds(moved, edge, state.edgeDragStartFaces);
        if (!fixed || !routeIsClean(fixed)) return null;
        // 一直線の矢印を平行に動かすときは、直線のまま動かせる範囲で止める
        // （範囲を越えたら、勝手に段差のある形へ変わらず、動かせる端で止まる）
        if (orig.length === 2 && (fixed.length !== 2 || !routeEndsOnFrames(edge, fixed))) return null;
        // 端をつなぎ直した結果、動かした向きと逆側へ線が飛ぶ（反対側へ入れ替わる）形は採用しない
        if (fixed.length === orig.length) {
          for (let i = 0; i < orig.length; i++) {
            if (dx * t * (fixed[i].x - orig[i].x) < -0.5 || dy * t * (fixed[i].y - orig[i].y) < -0.5) return null;
          }
        }
        return fixed;
      };
      let best = tryT(1);
      if (!best) {
        let lo = 0, hi = 1;
        for (let i = 0; i < 8; i++) {
          const mid = (lo + hi) / 2;
          const r = tryT(mid);
          if (r) { lo = mid; best = r; } else hi = mid;
        }
      }
      if (best) {
        setCustomRoute(edge, best, state.edgeDragStartFaces);
        edge.manualOffsetX = 0;
        edge.manualOffsetY = 0;
        edge.savedPoints = null;
      }
      draw();
      return;
    }
    if (edge) {
      let dx = pos.x - state.edgeDragStartWorldX;
      let dy = pos.y - state.edgeDragStartWorldY;
      // 自動の矢印が一直線のときは、直線のまま動かせる範囲で止める
      if (state.edgeStyle === "orthogonal") {
        const f0 = state.nodes.find(n => n.id === edge.from), t0 = state.nodes.find(n => n.id === edge.to);
        if (f0 && t0) {
          const sa = buildEdgeSideAssignments();
          const ox0 = edge.manualOffsetX, oy0 = edge.manualOffsetY, sp0 = edge.savedPoints;
          const lenAt = (t) => {
            edge.manualOffsetX = state.edgeDragStartOffsetX + dx * t;
            edge.manualOffsetY = state.edgeDragStartOffsetY + dy * t;
            edge.savedPoints = null;
            const rr = computeEdgePointsRaw(f0, t0, edge.id, sa); return (rr.length === 2 && routeEndsOnFrames(edge, rr)) ? 2 : 0;
          };
          const baseLen = (() => { edge.manualOffsetX = 0; edge.manualOffsetY = 0; edge.savedPoints = null; return computeEdgePointsRaw(f0, t0, edge.id, sa).length; })();
          if (baseLen === 2 && lenAt(1) !== 2) {
            let lo = 0, hi = 1;
            for (let i = 0; i < 8; i++) { const mid = (lo + hi) / 2; if (lenAt(mid) === 2) lo = mid; else hi = mid; }
            dx *= lo; dy *= lo;
          }
          edge.manualOffsetX = ox0; edge.manualOffsetY = oy0; edge.savedPoints = sp0;
        }
      }
      edge.manualOffsetX = state.edgeDragStartOffsetX + dx;
      edge.manualOffsetY = state.edgeDragStartOffsetY + dy;
      // （元の自動の位置・辺の中心への吸着は行わない）
      // 経路全体がPDF出力範囲の外へ出ないよう、はみ出した分だけ戻す
      const over = edgePageOverflow(edge);
      edge.manualOffsetX += over.dx;
      edge.manualOffsetY += over.dy;
      // 保存されていた経路（savedPoints）はこのドラッグより古い情報に
      // なるため、破棄して通常の自動計算（手動オフセットを反映した
      // もの）に戻す。
      edge.savedPoints = null;
      draw();
    }

    return;
  }

  if (!state.dragging) {
    if (isHandActive()) {
      canvas.style.cursor = "grab";
      return;
    }
    if (state.arrowDraw) {
      const pos = screenToWorld(e.clientX, e.clientY);
      updateArrowDrawPreview(pos.x, pos.y);
      canvas.style.cursor = state.arrowDraw.valid ? BEND_POINT_CURSOR_ACTIVE : BEND_POINT_CURSOR_DISABLED;
      draw();
      return;
    }
    // 「●切り替えポイント」モード中：今の位置でクリックしたら
    // 実際に矢印が曲がるかどうかで、カーソルの見た目を変える
    // （青＝ここでクリックすれば反映される、グレー＝反映されない）。
    // 併せて、その場合の見た目を薄い線でプレビュー表示する。
    if (state.bendPointMode) {
      const pos = screenToWorld(e.clientX, e.clientY);
      updateBendPointPreview(pos.x, pos.y);
      canvas.style.cursor = state.bendPointPreviewValid
        ? BEND_POINT_CURSOR_ACTIVE
        : BEND_POINT_CURSOR_DISABLED;
      draw();
      return;
    }

    // 何もドラッグしていない時は、角のつまみや矢印の上にカーソルが
    // 来たら見た目でわかるようにポインターの形を変える
    const pos = screenToWorld(e.clientX, e.clientY);
    const handle = getResizeHandleAt(pos.x, pos.y);

    if (handle) {
      canvas.style.cursor =
        (handle.corner === "nw" || handle.corner === "se") ? "nwse-resize" : "nesw-resize";
    } else if (getNodeAt(pos.x, pos.y)) {
      canvas.style.cursor = "grab";
    } else {
      canvas.style.cursor = getEdgeAt(pos.x, pos.y) ? "grab" : "default";
    }

    return;
  }

  if (!state.dragMoved) {
    const movedX = Math.abs(e.clientX - state.dragStartClientX);
    const movedY = Math.abs(e.clientY - state.dragStartClientY);

    if (movedX > (state.dragThreshold || 3) || movedY > (state.dragThreshold || 3)) {
      state.dragMoved = true;
    }
  }

  const pos = screenToWorld(e.clientX, e.clientY);
  const node = state.nodes.find(n => n.id === state.dragNodeId);

  if (!node || node.fixed) return;

  const dx = pos.x - state.dragOffsetX - node.x;
  const dy = pos.y - state.dragOffsetY - node.y;

  // 複数選択中で、かつドラッグ対象がその選択に含まれる場合は
  // 選択されている全ボックスを一緒に動かす。
  // そうでなければドラッグしているボックス単体だけを動かす
  // （クリックで選択されていなくてもドラッグできるようにするため）。
  const isMultiDrag =
    state.selectedNodeIds.length > 1 &&
    state.selectedNodeIds.includes(node.id);

  const nodesToMove = isMultiDrag
    ? state.nodes.filter(n => state.selectedNodeIds.includes(n.id) && !n.fixed)
    : [node];
  // ドラッグ中は、動かしていないボックスにつながる矢印の経路を使い回す
  if (!state.dragEdgeCache) state.dragEdgeCache = { moving: new Set(), realNodes: state.nodes, map: new Map() };
  state.dragEdgeCache.moving = new Set(nodesToMove.map(n => n.id));

  // 選択中のボックス全体がPDF出力範囲の外へ出ないよう、移動量を制限する
  let moveDx = dx, moveDy = dy;
  if (nodesToMove.length) {
    const L = Math.min(...nodesToMove.map(n => n.x));
    const T = Math.min(...nodesToMove.map(n => n.y));
    const R = Math.max(...nodesToMove.map(n => n.x + n.width));
    const B = Math.max(...nodesToMove.map(n => n.y + n.height));
    moveDx = Math.max(PAGE_RECT.x - L, Math.min(moveDx, PAGE_RECT.x + PAGE_RECT.width - R));
    moveDy = Math.max(PAGE_RECT.y - T, Math.min(moveDy, PAGE_RECT.y + PAGE_RECT.height - B));
  }

  nodesToMove.forEach(n => {
    n.x += moveDx;
    n.y += moveDy;
  });
  // 矢印付きボックスは、相手の枠にくっついたまま、辺に沿って滑る
  // （相手もいっしょに動かしているときは、相手に付いていくだけ）
  nodesToMove.forEach(n => {
    if (n.arrowBox && n.arrowPartnerId && !nodesToMove.some(m => m.id === n.arrowPartnerId)) retargetArrowBox(n);
  });
  syncArrowBoxes();

  // 両端のボックスがどちらも動く矢印は、手動で整えた形（折れ点・丸で
  // 調整した経路）も同じだけ平行移動して、形が崩れないようにする
  if (moveDx || moveDy) {
    const movedSet = new Set(nodesToMove.map(n => n.id));
    state.edges.forEach(ed => {
      // 片方のボックスだけ動くとき：手で整えた経路は、動く側の端だけを一緒に動かして
      // 矢印を伸び縮みさせる（ボックスにつながったまま。もう一方の端は動かさない）
      const mf = movedSet.has(ed.from), mt = movedSet.has(ed.to);
      if (mf !== mt && ed.customPoints && ed.customPoints.length >= 3 && state.edgeStyle === "orthogonal") {
        const pts = ed.customPoints;
        const idx = mf ? 0 : pts.length - 1;
        ed.customPoints = moveVertexKeepingOrthogonal(pts, idx, { x: pts[idx].x + moveDx, y: pts[idx].y + moveDy });
        ed.savedPoints = null;
        return;
      }
      if (!mf || !mt) return;
      const sh = p => ({ x: p.x + moveDx, y: p.y + moveDy });
      if (ed.customPoints) ed.customPoints = ed.customPoints.map(sh);
      if (ed.manualBendPoints) ed.manualBendPoints = ed.manualBendPoints.map(sh);
      if (ed.manualBendPoint) ed.manualBendPoint = sh(ed.manualBendPoint);
      if (ed.extStart) ed.extStart = sh(ed.extStart);
      if (ed.extEnd) ed.extEnd = sh(ed.extEnd);
      ed.savedPoints = null;
    });
  }

  // ドラッグ中のボックス自身は制約（重なり回避・矢印の最低距離）を
  // 毎フレームかけない。カーソルの位置と押し出しが毎フレーム
  // 引っ張り合い、ボックスや線が揺れて見える原因になっていたため。
  // 実際の反映はドロップした瞬間（mouseup）にまとめて適用する。
  //
  // ただし、それだと「ドロップした瞬間に周辺が急に動いて見える」ため、
  // ドラッグ中は毎フレーム、複製の上で「今ドロップしたら周辺が
  // どう落ち着くか」だけを計算し、薄いプレビューとして重ねて表示する
  // （実際の state.nodes は書き換えない）。
  // プレビュー計算が重い図（矢印が多い図）では、計算にかかった時間の
  // 数倍あけて間引き、ドラッグ中の動きがカクつかないようにする
  // 間引いた場合も、少しあとに必ず最新の位置で計算し直す（間引いたまま手を止めると、
  // 通り過ぎた場所でのプレビュー＝押しのけられたボックスや矢印が残って見えてしまうため）
  updateDragPreview(nodesToMove.map(n => n.id));

  requestDraw(); // 1フレームに何度もマウスが動いても、描画は1回にまとめる（滑らかにするため）
});

function updateDragPreview(movedIds) {
  clearTimeout(state.previewTimer);
  state.previewTimer = null;
  const wait = Math.max(50, (state.previewCost || 0) * 3);
  const nowMs = performance.now();
  const elapsed = state.previewLastAt ? nowMs - state.previewLastAt : Infinity;
  if (elapsed >= wait) {
    state.dragPreviewNodes = computeDragPreviewNodes(movedIds);
    state.previewCost = performance.now() - nowMs;
    state.previewLastAt = performance.now();
    return;
  }
  state.previewTimer = setTimeout(() => {
    state.previewTimer = null;
    if (!state.dragging || !state.dragMoved) return;
    const t0 = performance.now();
    state.dragPreviewNodes = computeDragPreviewNodes(movedIds);
    state.previewCost = performance.now() - t0;
    state.previewLastAt = performance.now();
    requestDraw();
  }, wait - elapsed);
}

canvas.addEventListener("mouseup", function() {
  state.sepOrderMemory = null;
  if (state.edgeHandleDrag) {
    finishEdgeHandleDrag();
    return;
  }

  if (state.resizeInfos && state.resizeInfos.length) {
    finishNodeResize();
    return;
  }

  if (state.marqueeSelecting) {
    finishMarqueeSelect();
    return;
  }

  if (state.panning) {
    state.panning = false;
  }

  if (state.multiPendingToggle) {
    if (!state.dragMoved) {
      toggleNodeSelection(state.multiPendingToggle);
    }
    state.multiPendingToggle = null;
  }

  if (state.dragging) {
    finishNodeDrag();
  }

  if (state.edgeDragging) {
    finishEdgeDrag();
  }

  resetCursor();
});

// 矢印のドラッグが終わったときに1回だけ呼ぶ：ボックスと同じく、
// 掴んでいた分だけ経路全体を動かした状態を確定し、他のボックス・
// 矢印との重なりを解消してから履歴に保存する。
function finishEdgeDrag() {
  const edgeId = state.dragEdgeId;

  state.edgeDragging = false;
  state.dragEdgeId = null;

  if (!state.edgeDragMoved) return;

  const edge = state.edges.find(ed => ed.id === edgeId);
  if (edge) {
    // 動かした矢印とぶつかるボックスだけ押しのける（ほかの矢印・ボックスは動かさない）
    resolveAllNodesVsEdges(edge.id);

    state.selectedNodeIds = [];
    state.selectedEdgeId = edge.id;
    updateUI();
  }

  saveHistory();
  draw();
}

// 角つまみでのリサイズが終わったときに1回だけ呼ぶ
function finishNodeResize() {
  const resizedIds = state.resizeInfos.map(info => info.id);

  state.resizeInfos = null;
  state.resizeCorner = null;
  state.resizeJustFinished = true;

  const resizedNodes = state.nodes.filter(n => resizedIds.includes(n.id));
  const staticNodes = state.nodes.filter(n => !resizedIds.includes(n.id));

  resizedNodes.forEach(node => resolveNodeConstraints(node, staticNodes));
  resolveAllNodesVsEdges();
  enforceAllMinimumEdgeLengths();

  if (resizedNodes.length) {
    saveHistory();
    updateUI();
  }

  draw();
  canvas.style.cursor = "default";
}

// ドラッグが終わったときに1回だけ呼ぶ：制約（重なり回避・矢印の
// 最低距離）をまとめて適用してから履歴に保存する。
function finishNodeDrag() {
  state.dragEdgeCache = null;
  clearTimeout(state.previewTimer);
  state.previewTimer = null;
  state.previewLastAt = 0;
  const draggedId = state.dragNodeId;
  const wasMultiDrag =
    state.selectedNodeIds.length > 1 &&
    state.selectedNodeIds.includes(draggedId);

  state.dragging = false;
  state.dragNodeId = null;
  state.dragPreviewNodes = null;

  if (!state.dragMoved) return;

  const movedIds = wasMultiDrag ? state.selectedNodeIds : [draggedId];
  const movedNodes = state.nodes.filter(n => movedIds.includes(n.id));
  const staticNodes = state.nodes.filter(n => !movedIds.includes(n.id));

  // 直接動かしたボックスだけを押し戻し、つながっている他のボックスは動かさない
  withOnlyMovingNodes(movedIds, () => {
    movedNodes.forEach(n => resolveNodeConstraints(n, staticNodes));
    resolveAllNodesVsEdges();
    enforceAllMinimumEdgeLengths();
  });
  dropUncleanCustomRoutes();

  if (!wasMultiDrag) {
    state.selectedNodeIds = [draggedId];
    state.selectedEdgeId = null;
    updateUI();
  }

  saveHistory();
  draw();
}

canvas.addEventListener("mouseleave", function() {
  if (state.resizeInfos && state.resizeInfos.length) {
    finishNodeResize();
    return;
  }

  // 囲んでいる途中でキャンバスの外へ出ても、囲む操作は続ける（下の window 側で受け取る）
  if (state.marqueeSelecting) return;

  if (state.panning) {
    state.panning = false;
  }

  if (state.dragging) {
    finishNodeDrag();
  }

  if (state.edgeDragging) {
    finishEdgeDrag();
  }

  resetCursor();
});

// 囲んでいる途中でキャンバスの外へ出たとき
window.addEventListener("mousemove", function(e) {
  if (!state.marqueeSelecting || e.target === canvas) return;
  state.marqueeCurrentClientX = e.clientX;
  state.marqueeCurrentClientY = e.clientY;
  updateMarqueeOverlay();
});
window.addEventListener("mouseup", function(e) {
  if (state.marqueeSelecting && e.target !== canvas) finishMarqueeSelect();
});

// スペースキーを押している間だけ、手のひらになる
window.addEventListener("keydown", function(e) {
  if (e.code !== "Space" || isTypingOrModalOpen()) return;
  e.preventDefault(); // 直前に押したボタンが、スペースキーでもう一度押されるのを防ぐ
  if (state.spaceDown) return;
  if (document.activeElement) document.activeElement.blur();
  state.spaceDown = true;
  canvas.style.cursor = "grab";
});
function releaseSpace() {
  if (!state.spaceDown) return;
  state.spaceDown = false;
  resetCursor();
}
window.addEventListener("keyup", function(e) { if (e.code === "Space") releaseSpace(); });
window.addEventListener("blur", releaseSpace);

// キーボード操作
document.addEventListener("keydown", function(e) {
  const tag = document.activeElement.tagName;

  // 文字入力の画面が開いている間は、Escでもキャンセルしない
  // （キャンセルは「キャンセル」ボタンだけ）。入力中のキーが
  // 図の操作（Deleteなど）として働かないよう、ここで止める。
  const textModal = document.getElementById("textModal");
  if (textModal && textModal.classList.contains("show")) return;

  if (tag === "TEXTAREA" || tag === "INPUT") {
    return;
  }

  // Ctrl（⌘）＋A：全部選択
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && !isTypingOrModalOpen()) {
    e.preventDefault();
    selectAll();
    return;
  }

  if (state.arrowDraw && (e.key === "Backspace" || e.key === "Delete")) {
    e.preventDefault();
    undoArrowDrawPoint();
    return;
  }

  if (state.bendPointMode && e.key === "Backspace") {
    e.preventDefault();
    undoLastBendPoint();
    return;
  }

  if (e.key === "Delete" || e.key === "Backspace") {
    deleteSelected();
  }

  if ((e.metaKey || e.ctrlKey) && e.key === "z") {
    e.preventDefault();
    if (state.arrowDraw) { undoArrowDrawPoint(); return; }
    undo();
  }

  if ((e.metaKey || e.ctrlKey) && e.key === "y") {
    e.preventDefault();
    redo();
  }

  if (
    state.selectedEdgeIds.length && !state.selectedNodeIds.length &&
    (e.key === "ArrowLeft" || e.key === "ArrowRight")
  ) {
    e.preventDefault();
    toggleSelectedEdgeDashed();
  }

  if (
    state.selectedNodeIds.length === 1 &&
    !state.selectedEdgeIds.length &&
    (e.key === "ArrowLeft" || e.key === "ArrowRight")
  ) {
    e.preventDefault();
    const node = state.nodes.find(n => n.id === state.selectedNodeIds[0]);
    if (node) {
      node.blackBorder = !nodeHasBlackBorder(node);
      saveHistory();
      draw();
    }
  }

  if (e.key === "Escape") {
    if (state.nodeArmed) {
      cancelNodePlacement();
      return;
    }
    if (state.arrowBoxArmed || state.arrowBoxPick) {
      cancelArrowBoxPlacement();
      return;
    }
    if (state.marqueeSelecting) {
      cancelMarquee();
      state.marqueeJustFinished = true; // 離したときのclickで選択が変わらないように
      return;
    }
    if (state.arrowDraw) {
      exitArrowDraw();
      draw();
      showToast("矢印を作るのをやめました");
      return;
    }
    if (state.bendPointMode) {
      exitBendPointMode();
      draw();
      return;
    }

    state.selectedNodeIds = [];
    state.selectedEdgeId = null;
    updateUI();
    draw();
  }
});

/* =========================================================
   Zoom（すぐに切り替わる）

   ホイール／ピンチ／ボタンの操作は、アニメーションを挟まず
   その場で拡大率を確定させて描き直す（パッと縮尺が変わる）。
   ========================================================= */

const ZOOM_MIN = 0.3;
const ZOOM_MAX = 2.5;

// ＋−ボタンのときだけ使う、ごく短いズームの動き（ミリ秒）。
// 以前のなめらか表示（約300ms）を10としたとき、2くらいの速さにしてある。
// 0にすると、パッと切り替わる。ホイール／ピンチは常にパッと切り替わる。
const ZOOM_BUTTON_ANIM_MS = 120;
let zoomAnimId = 0;

function updateZoomLabel() {
  // 表示は「用紙全体が収まる大きさ」を100%とした割合
  document.getElementById("zoomLabel").textContent =
    Math.round(state.zoom / pageFitZoom() * 100) + "%";
}

// アンカー（screenX, screenY）位置のワールド座標を保ったまま
// 新しい拡大率にすぐ切り替える。screenX/screenYを省略した場合は
// キャンバス中央を基準にする。
function zoomTo(newZoom, screenX, screenY) {
  cancelZoomAnim(); // 動いている途中のボタンズームがあれば、そこで止める
  const rect = canvas.getBoundingClientRect();
  const sx = screenX !== undefined ? screenX - rect.left : rect.width / 2;
  const sy = screenY !== undefined ? screenY - rect.top : rect.height / 2;

  const worldX = (sx - state.panX) / state.zoom;
  const worldY = (sy - state.panY) / state.zoom;

  state.zoom = Math.max(viewMinZoom(), Math.min(ZOOM_MAX, newZoom));
  state.targetZoom = state.zoom;
  state.panX = sx - worldX * state.zoom;
  state.panY = sy - worldY * state.zoom;

  updateZoomLabel();
  draw();
}

// 拡大率だけを確定させる（全体表示 showPageView や初期化など、位置は呼び出し側で計算する場合に使う）
function setZoomInstant(newZoom) {
  cancelZoomAnim();
  state.zoom = Math.max(viewMinZoom(), Math.min(ZOOM_MAX, newZoom));
  state.targetZoom = state.zoom;
  updateZoomLabel();
}

// Macでは Ctrl＋クリック がブラウザ上「右クリック」として扱われ、
// コンテキストメニューが割り込んでCtrl＋ドラッグの選択が
// カクついていた。ここで右クリックメニュー自体を封じる。
canvas.addEventListener("contextmenu", function(e) {
  e.preventDefault();
});

canvas.addEventListener("wheel", function(e) {
  e.preventDefault();

  // トラックパッドのピンチ操作は、ブラウザ上では
  // ctrlKey付きのwheelイベントとして送られてくる
  // （Macだけでなく主要ブラウザ共通の仕様）。
  // それ以外のwheelイベント（二本指スワイプ／マウスホイール）は
  // 画面移動（パン）として扱う。
  if (e.ctrlKey) {
    // deltaYの大きさに応じて拡大率を連続的に変化させる。
    // 固定の割合（例：常に10%）で飛ばすと、一回ごとの
    // イベントが多いトラックパッドではガクガクした動きになるため。
    const factor = Math.exp(-e.deltaY * 0.003);
    zoomTo(state.targetZoom * factor, e.clientX, e.clientY);
    return;
  }

  state.panX -= e.deltaX;
  state.panY -= e.deltaY;

  draw();
}, { passive: false });

// 「100%」の大きさ＝白い用紙（PDF出力範囲）全体が入って、画面の高さの約97.67%を使う大きさ
// （ファイルを開いたときの初期表示と、全体表示ボタンの大きさ）
const PAGE_FIT_FILL = 0.9767;
function pageFitZoom() {
  const rect = canvas.getBoundingClientRect();
  return Math.min(rect.height * PAGE_FIT_FILL / PAGE_RECT.height,
                  rect.width * PAGE_FIT_FILL / PAGE_RECT.width);
}

// 用紙全体を100%の大きさで、画面の中央に置く（左右・上下の余白はそれぞれ等しい）
function showPageView() {
  const rect = canvas.getBoundingClientRect();
  setZoomInstant(pageFitZoom());
  state.panX = rect.width / 2 - (PAGE_RECT.x + PAGE_RECT.width / 2) * state.zoom;
  state.panY = rect.height / 2 - (PAGE_RECT.y + PAGE_RECT.height / 2) * state.zoom;
  draw();
  pageViewUntouched = true;
}

// 100%の表示のまま、まだ画面を操作していなければ true。
// この間に画面の大きさが変わったら、100%の大きさに合わせ直す
// （開いた直後に画面の大きさが変わっても、100%の表示を保つため）
let pageViewUntouched = false;
["pointerdown", "wheel", "touchstart"].forEach(type => {
  workspace.addEventListener(type, () => { pageViewUntouched = false; }, true);
});
function refitIfUntouched() {
  if (pageViewUntouched) showPageView();
  else updateZoomLabel();
}

// 画面の中央を基準に、短い時間（ZOOM_BUTTON_ANIM_MS）で新しい拡大率へ切り替える。
// 1コマごとに図を描き直すと、ボックスが多いときにコマの間隔がばらついて
// ガタついて見える。そこで動いている間は、いまの絵をそのまま拡大・縮小して見せ
// （ブラウザの描画なので一定の速さで滑らか）、終わったときに一度だけ描き直す。
let zoomAnimBase = null; // 動いている最中だけ入る：{ z, panX, panY }
function cancelZoomAnim() {
  zoomAnimId++;
  if (!zoomAnimBase) return;
  zoomAnimBase = null;
  canvas.style.transform = "";
  canvas.style.transformOrigin = "";
  draw();
}

function animateZoomTo(newZoom) {
  cancelZoomAnim();
  const rect = canvas.getBoundingClientRect();
  const sx = rect.width / 2;
  const sy = rect.height / 2;
  const from = state.zoom;
  const to = Math.max(viewMinZoom(), Math.min(ZOOM_MAX, newZoom));
  if (Math.abs(to - from) < 1e-9) return;
  const worldX = (sx - state.panX) / from;
  const worldY = (sy - state.panY) / from;
  const base = { z: from, panX: state.panX, panY: state.panY };
  const id = ++zoomAnimId;
  const t0 = performance.now();
  state.targetZoom = to;
  zoomAnimBase = base;
  canvas.style.transformOrigin = "0 0";

  function frame(now) {
    if (id !== zoomAnimId) return; // 別の操作で止められた（止めた側が描き直す）
    const t = ZOOM_BUTTON_ANIM_MS <= 0 ? 1 : Math.min(1, Math.max(0, (now - t0) / ZOOM_BUTTON_ANIM_MS));
    const eased = 1 - Math.pow(1 - t, 3);
    state.zoom = from + (to - from) * eased;
    state.panX = sx - worldX * state.zoom;
    state.panY = sy - worldY * state.zoom;
    updateZoomLabel();
    if (t < 1) {
      const k = state.zoom / base.z;
      canvas.style.transform = "translate(" + (state.panX - base.panX * k) + "px," + (state.panY - base.panY * k) + "px) scale(" + k + ")";
      requestAnimationFrame(frame);
    } else {
      zoomAnimBase = null;
      canvas.style.transform = "";
      canvas.style.transformOrigin = "";
      draw();
    }
  }
  requestAnimationFrame(frame);
}

// 拡大・縮小ボタン：表示中の%（100%＝上の大きさ）を10%ずつ増減する
const ZOOM_STEP_PERCENT = 10;
function stepZoomPercent(dir) {
  const base = pageFitZoom();
  const pct = state.targetZoom / base * 100;
  const step = ZOOM_STEP_PERCENT;
  const next = dir > 0
    ? Math.floor(pct / step + 1e-6) * step + step
    : Math.ceil(pct / step - 1e-6) * step - step;
  animateZoomTo(next / 100 * base);
}

/* =========================================================
   矢印の「端」と「折れ点」の丸（選択中の矢印だけ）

   丸をドラッグすると、その頂点を動かして経路を整える。
   ・端の丸：端だけが自由に動く（矢印の長さを変えられる）
   ・折れ点の丸：前後の線が直角を保つように動く
   ・動かした結果、両端のボックスを結ぶ一直線にできる位置まで
     近づけたら、段差をなくして直線に吸着する
   整えた経路は edge.customPoints に保存され、ボックスを動かしても
   画面上の位置のまま残る（「↺ 矢印を自動に戻す」で解除）。
   ========================================================= */

const EDGE_HANDLE_HIT = 8;     // 画面上のpx
const STRAIGHT_PULL_PX = 6;        // 直線へ吸着し始める距離（画面上のpx）
const STRAIGHT_SNAP_RANGE = 14; // 直線に吸着する段差の大きさ（ワールド座標）

function getEdgeHandles(edgeId) {
  if (!edgeId || !state.renderedEdgePoints) return [];
  const pts = state.renderedEdgePoints.get(edgeId);
  if (!pts || pts.length < 2) return [];
  const edge = state.edges.find(e => e.id === edgeId);
  const orth = state.edgeStyle === "orthogonal";
  const out = [];
  const last = pts.length - 1;
  pts.forEach((p, i) => {
    if (i === 0 || i === last) {
      const side = i === 0 ? "start" : "end";
      // 端を離している側は、離した端の丸だけを出す
      if (edge && (side === "start" ? edge.extStart : edge.extEnd)) return;
      out.push({ index: i, x: p.x, y: p.y, kind: "end", side });
    } else if (orth) {
      out.push({ index: i, x: p.x, y: p.y, kind: "bend" });
    }
  });
  if (edge) {
    if (edge.extStart) out.push({ index: -1, x: edge.extStart.x, y: edge.extStart.y, kind: "end", side: "start" });
    if (edge.extEnd) out.push({ index: -2, x: edge.extEnd.x, y: edge.extEnd.y, kind: "end", side: "end" });
  }
  return out;
}

function getEdgeHandleAt(x, y) {
  if (state.bendPointMode) return null;
  const tol = EDGE_HANDLE_HIT / state.zoom;
  let best = null, bestD = Infinity;
  for (const h of getEdgeHandles(state.selectedEdgeId)) {
    const d = Math.hypot(h.x - x, h.y - y);
    if (d <= tol && d < bestD) { best = h; bestD = d; }
  }
  return best ? { edgeId: state.selectedEdgeId, index: best.index, kind: best.kind, side: best.side, baseIndex: best.baseIndex } : null;
}

function startEdgeHandleDrag(h, ev) {
  const pts = state.renderedEdgePoints.get(h.edgeId);
  const baseRaw = pts.map(p => ({ x: p.x, y: p.y }));
  const original = state.edgeStyle === "orthogonal" ? simplifyOrthogonalPoints(baseRaw) : baseRaw;
  let index;
  if (h.kind === "end") {
    index = h.side === "start" ? 0 : original.length - 1;
  } else {
    const src = pts[h.index];
    let bd = Infinity; index = 0;
    original.forEach((p, k) => {
      const d = Math.hypot(p.x - src.x, p.y - src.y);
      if (d < bd) { bd = d; index = k; }
    });
  }
  state.edgeHandleDrag = {
    edgeId: h.edgeId,
    index,
    side: h.kind === "end" ? h.side : null,
    original,
    lastBase: null,
    faces: null,
    sx: ev ? ev.clientX : 0,
    sy: ev ? ev.clientY : 0,
    armed: false,
    start: captureEdgeStartState(state.edges.find(e => e.id === h.edgeId)),
    moved: false
  };
  {
    const eg = state.edges.find(e => e.id === h.edgeId);
    const f0 = state.nodes.find(n => n.id === eg.from), f1 = state.nodes.find(n => n.id === eg.to);
    const a = f0 && faceOfPoint(f0, original[0], 1.5), b = f1 && faceOfPoint(f1, original[original.length - 1], 1.5);
    state.edgeHandleDrag.faces = {
      start: (eg.customFaces && eg.customFaces.start) || (a && a.dir) || null,
      end: (eg.customFaces && eg.customFaces.end) || (b && b.dir) || null
    };
  }
  canvas.style.cursor = "grabbing";
}

const SEG_EPS = 0.01;
function segIsHoriz(a, b) { return Math.abs(a.y - b.y) < SEG_EPS; }

// 頂点 index を pos へ動かし、前後の線が直角のままになるよう隣の頂点を追従させる
function moveVertexKeepingOrthogonal(orig, index, pos) {
  const pts = orig.map(p => ({ x: p.x, y: p.y }));
  const n = pts.length;
  const follow = (j) => {
    // 頂点 j は index の隣：index との線の向きを保つ
    const horiz = segIsHoriz(orig[index], orig[j]);
    if (horiz) pts[j].y = pos.y; else pts[j].x = pos.x;
  };

  if (n === 2) {
    // 一直線の矢印：線の向きに沿って端だけ動かす（長さを変える）
    const other = index === 0 ? 1 : 0;
    if (segIsHoriz(orig[0], orig[1])) pts[index].x = pos.x; else pts[index].y = pos.y;
    pts[other] = { x: orig[other].x, y: orig[other].y };
    return pts;
  }

  pts[index] = { x: pos.x, y: pos.y };
  if (index > 0) follow(index - 1);
  if (index < n - 1) follow(index + 1);
  return pts;
}

function lineBlockedByOtherBoxes(a, b, fromId, toId) {
  const obs = state.nodes.filter(n => n.id !== fromId && n.id !== toId);
  return !!findBodyBlockingRect(a, b, obs);
}

// 段差を消して、両端のボックスをつなぐ一直線にできるなら、その直線を返す
function tryStraightenCustom(pts, edge, dragCoord) {
  const n = pts.length;
  if (n < 3) return null;
  const from = state.nodes.find(nn => nn.id === edge.from);
  const to = state.nodes.find(nn => nn.id === edge.to);
  if (!from || !to) return null;

  const firstH = segIsHoriz(pts[0], pts[1]);
  const lastH = segIsHoriz(pts[n - 2], pts[n - 1]);
  if (firstH !== lastH) return null;

  // 両端のボックスの辺が重なる範囲（辺の両端から2だけ内側）
  const INSET = ANCHOR_EDGE_MARGIN;
  const lo = firstH
    ? Math.max(from.y, to.y) + INSET
    : Math.max(from.x, to.x) + INSET;
  const hi = firstH
    ? Math.min(from.y + from.height, to.y + to.height) - INSET
    : Math.min(from.x + from.width, to.x + to.width) - INSET;
  if (hi < lo) return null;

  // 途中の同じ向きの線が、直線にできる高さ（位置）に十分近いか
  const target = Math.min(hi, Math.max(lo, dragCoord));
  for (let k = 0; k < n - 1; k++) {
    if (segIsHoriz(pts[k], pts[k + 1]) === firstH) {
      const lv = firstH ? pts[k].y : pts[k].x;
      if (Math.abs(lv - target) > STRAIGHT_SNAP_RANGE) return null;
    }
  }
  // つかんでいる点が直線の位置のすぐ近くにあるときだけ吸着する
  // （遠いのに急に形が変わって、動きがカクつくのを防ぐ）
  if (Math.abs(dragCoord - target) > STRAIGHT_PULL_PX / state.zoom) return null;

  // ほかのボックスにかからない位置を、目標に近い順に探す
  for (let d = 0; d <= hi - lo; d += 0.5) {
    for (const cand of [target + d, target - d]) {
      if (cand < lo || cand > hi) continue;
      const a = firstH ? { x: pts[0].x, y: cand } : { x: cand, y: pts[0].y };
      const b = firstH ? { x: pts[n - 1].x, y: cand } : { x: cand, y: pts[n - 1].y };
      if (!lineBlockedByOtherBoxes(a, b, edge.from, edge.to)) return [a, b];
    }
  }
  return null;
}

// 点が枠から snapTol 以内か（枠の外側・内側どちらでも）
function distToRectFrame(nd, p) {
  const dx = Math.max(nd.x - p.x, 0, p.x - (nd.x + nd.width));
  const dy = Math.max(nd.y - p.y, 0, p.y - (nd.y + nd.height));
  if (dx > 0 || dy > 0) return Math.hypot(dx, dy); // 外側
  return Math.min(p.x - nd.x, nd.x + nd.width - p.x, p.y - nd.y, nd.y + nd.height - p.y); // 内側
}

/* =========================================================
   矢印の両端は、必ずボックスの面（枠）につながっている
   ---------------------------------------------------------
   手で整えた経路（customPoints）でも、
     ・端がボックスの枠の上にある
     ・端の線が、その面に直角に、ボックスの外から入っている
   を常に満たす。折れ点を動かした・ボックスを動かしたなどで崩れたら、
   端を面に戻し、小さな段差で受けて直角につなぎ直す（repairCustomEnds）。
   どうしても無理なときは null（呼び出し側が動かさない／自動の経路に戻す）。
   ========================================================= */
// 矢印の両端が、それぞれのボックスの枠の上にあるか
function routeEndsOnFrames(edge, pts) {
  const f = state.nodes.find(n => n.id === edge.from), t = state.nodes.find(n => n.id === edge.to);
  if (!f || !t || !pts || pts.length < 2) return true;
  const a = faceOfPoint(f, pts[0], 0.3), b = faceOfPoint(t, pts[pts.length - 1], 0.3);
  return !!a && !!b && a.d < 0.6 && b.d < 0.6;
}

function faceOfPoint(nd, p, tol, anyRange) {
  const cs = [
    { dir: "left", d: Math.abs(p.x - nd.x), ok: p.y >= nd.y - tol && p.y <= nd.y + nd.height + tol },
    { dir: "right", d: Math.abs(p.x - (nd.x + nd.width)), ok: p.y >= nd.y - tol && p.y <= nd.y + nd.height + tol },
    { dir: "top", d: Math.abs(p.y - nd.y), ok: p.x >= nd.x - tol && p.x <= nd.x + nd.width + tol },
    { dir: "bottom", d: Math.abs(p.y - (nd.y + nd.height)), ok: p.x >= nd.x - tol && p.x <= nd.x + nd.width + tol }
  ].filter(c => anyRange || c.ok).sort((a, b) => a.d - b.d);
  return cs.length ? cs[0] : null;
}

// arr[0] が端。端が枠の上にあり、面に直角で外から入っているか
function endIsValid(nd, arr) {
  if (!nd || arr.length < 2) return false;
  const E = arr[0], nb = arr[1];
  const TOL = 1.5;
  const x2 = nd.x + nd.width, y2 = nd.y + nd.height;
  const inY = E.y >= nd.y - TOL && E.y <= y2 + TOL;
  const inX = E.x >= nd.x - TOL && E.x <= x2 + TOL;
  let best = TOL + 1, dir = 0; // 1:left 2:right 3:top 4:bottom
  let d;
  if (inY) {
    d = Math.abs(E.x - nd.x); if (d < best) { best = d; dir = 1; }
    d = Math.abs(E.x - x2); if (d < best) { best = d; dir = 2; }
  }
  if (inX) {
    d = Math.abs(E.y - nd.y); if (d < best) { best = d; dir = 3; }
    d = Math.abs(E.y - y2); if (d < best) { best = d; dir = 4; }
  }
  if (!dir || best > TOL) return false;
  const dx = nb.x - E.x, dy = nb.y - E.y;
  if (dir <= 2) {
    if (Math.abs(dy) >= 0.01 || Math.abs(dx) < 0.01) return false;
    return dir === 1 ? dx < 0 : dx > 0;
  }
  if (Math.abs(dx) >= 0.01 || Math.abs(dy) < 0.01) return false;
  return dir === 3 ? dy < 0 : dy > 0;
}

/* 手で整えた経路が「ありえない形」になっていないかの確認：
   ・自分自身と交差／接触している（輪っか・コの字の引っかけ）
   ・来た道を折り返している
   ・ボックスの中を通っている
   のどれかなら false。 */
// 手で整えた経路のうち、今のボックス配置では「ありえない形」になるものを自動の経路に戻す
function dropUncleanCustomRoutes() {
  if (state.edgeStyle !== "orthogonal") return;
  state.edges.forEach(ed => {
    if (!ed.customPoints) return;
    const fixed = repairCustomEnds(ed.customPoints, ed, ed.customFaces);
    if (fixed && routeIsClean(fixed)) { ed.customPoints = fixed; return; }
    delete ed.customPoints;
    delete ed.customFaces;
    ed.savedPoints = null;
  });
}

function routeIsClean(pts) {
  if (!pts || pts.length < 2) return false;
  for (let i = 0; i < pts.length - 1; i++) {
    if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) < 0.5) return false;
    if (Math.abs(pts[i + 1].x - pts[i].x) > 0.01 && Math.abs(pts[i + 1].y - pts[i].y) > 0.01) return false;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    if (Math.abs(cross) < 0.01 && dot < 0) return false;
  }
  const T = 0.3;
  const bb = (p, q) => ({ x1: Math.min(p.x, q.x) - T, x2: Math.max(p.x, q.x) + T, y1: Math.min(p.y, q.y) - T, y2: Math.max(p.y, q.y) + T });
  for (let i = 0; i < pts.length - 1; i++) {
    const A = bb(pts[i], pts[i + 1]);
    for (let j = i + 2; j < pts.length - 1; j++) {
      const B = bb(pts[j], pts[j + 1]);
      if (A.x1 <= B.x2 && B.x1 <= A.x2 && A.y1 <= B.y2 && B.y1 <= A.y2) return false;
    }
  }
  for (let i = 0; i < pts.length - 1; i++) {
    for (const nn of state.nodes) {
      const shrunk = { x: nn.x + 1, y: nn.y + 1, width: nn.width - 2, height: nn.height - 2 };
      if (segmentIntersectsNodeRect(pts[i], pts[i + 1], shrunk, 0)) return false;
    }
  }
  return true;
}

function facesOfRoute(edge, pts, fallback) {
  const from = state.nodes.find(n => n.id === edge.from);
  const to = state.nodes.find(n => n.id === edge.to);
  const fs = from && faceOfPoint(from, pts[0], 0.6);
  const fe = to && faceOfPoint(to, pts[pts.length - 1], 0.6);
  return {
    start: (fs && fs.d <= 0.6) ? fs.dir : (fallback && fallback.start) || null,
    end: (fe && fe.d <= 0.6) ? fe.dir : (fallback && fallback.end) || null
  };
}

function repairCustomEndsRaw(pts, edge, faces) {
  const M = ANCHOR_EDGE_MARGIN;
  const cl = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  let cur = pts.map(p => ({ x: p.x, y: p.y }));
  for (const side of ["start", "end"]) {
    const nd = state.nodes.find(n => n.id === (side === "start" ? edge.from : edge.to));
    if (!nd) return null;
    const arr = side === "start" ? cur : cur.slice().reverse();
    if (endIsValid(nd, arr)) continue;
    let dir = faces && faces[side];
    if (!dir) { const f = faceOfPoint(nd, arr[0], 0, true); dir = f && f.dir; }
    if (!dir) return null;
    const E0 = arr[0];
    // 元の位置が面の範囲の外（ボックスが動いた後など）なら、角に寄せず面の真ん中につなぐ
    const along = (v, lo, hi) => (v >= lo + M && v <= hi - M) ? v : (lo + hi) / 2;
    const anchorFor = (dr) => (dr === "left" || dr === "right")
      ? { x: dr === "left" ? nd.x : nd.x + nd.width, y: along(E0.y, nd.y, nd.y + nd.height) }
      : { x: along(E0.x, nd.x, nd.x + nd.width), y: dr === "top" ? nd.y : nd.y + nd.height };
    // まず元の面で試し、無理なら近い順に別の面でも試す
    const order = [dir, ...["left", "right", "top", "bottom"].filter(x => x !== dir).sort((p, q) => {
      const dist = (dr) => { const a = anchorFor(dr); return Math.hypot(a.x - E0.x, a.y - E0.y); };
      return dist(p) - dist(q);
    })];
    let r = null;
    for (const dr of order) {
      r = rerouteEndToFace(cur, side, { dir: dr, anchor: anchorFor(dr) }, edge);
      if (r) break;
    }
    if (!r) return null;
    cur = r;
  }
  return cur;
}

// 同じ入力なら同じ結果になるので、結果を覚えておく（拡大縮小などで描き直すたびに
// 重い経路探索をやり直さないため）
const repairEndsMemo = new Map();
function repairCustomEnds(pts, edge, faces) {
  const A = state.nodes.find(n => n.id === edge.from);
  const B = state.nodes.find(n => n.id === edge.to);
  if (A && B && pts.length >= 2 && endIsValid(A, pts) && endIsValid(B, pts.slice().reverse())) {
    return pts.map(p => ({ x: p.x, y: p.y }));
  }
  const r1 = (v) => Math.round(v * 100) / 100;
  const key = edge.id + "|" + edge.from + ">" + edge.to + "|" +
    pts.map(p => r1(p.x) + "," + r1(p.y)).join(" ") + "|" +
    (faces ? faces.start + "/" + faces.end : "") + "|" +
    state.nodes.map(n => r1(n.x) + "," + r1(n.y) + "," + r1(n.width) + "," + r1(n.height)).join(";");
  if (repairEndsMemo.has(key)) {
    const c = repairEndsMemo.get(key);
    return c ? c.map(p => ({ x: p.x, y: p.y })) : null;
  }
  const r = repairCustomEndsRaw(pts, edge, faces);
  if (repairEndsMemo.size > 400) repairEndsMemo.clear();
  repairEndsMemo.set(key, r ? r.map(p => ({ x: p.x, y: p.y })) : null);
  return r;
}

function setCustomRoute(edge, pts, fallbackFaces) {
  edge.customPoints = pts.map(p => ({ x: p.x, y: p.y }));
  edge.customFaces = facesOfRoute(edge, pts, fallbackFaces);
}

// pos に一番近い面（上下左右）と、その面の上の接続位置
function nearestFaceOf(nd, pos, tol, prefer, slack) {
  const M = ANCHOR_EDGE_MARGIN;
  const cl = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const cands = [];
  if (pos.y >= nd.y - tol && pos.y <= nd.y + nd.height + tol) {
    const ay = cl(pos.y, nd.y + M, nd.y + nd.height - M);
    cands.push({ dir: "left", dist: Math.abs(pos.x - nd.x), anchor: { x: nd.x, y: ay } });
    cands.push({ dir: "right", dist: Math.abs(pos.x - (nd.x + nd.width)), anchor: { x: nd.x + nd.width, y: ay } });
  }
  if (pos.x >= nd.x - tol && pos.x <= nd.x + nd.width + tol) {
    const ax = cl(pos.x, nd.x + M, nd.x + nd.width - M);
    cands.push({ dir: "top", dist: Math.abs(pos.y - nd.y), anchor: { x: ax, y: nd.y } });
    cands.push({ dir: "bottom", dist: Math.abs(pos.y - (nd.y + nd.height)), anchor: { x: ax, y: nd.y + nd.height } });
  }
  const blocked = arrowBoxBlockedFace(nd);
  if (blocked) { const i = cands.findIndex(c => c.dir === blocked); if (i >= 0 && cands.length > 1) cands.splice(i, 1); }
  cands.sort((p, q) => p.dist - q.dist);
  // 今の面を少し優先する（角の近くで、面がパッと切り替わって矢印が飛ぶのを防ぐ）
  if (prefer && cands.length > 1 && cands[0].dir !== prefer) {
    const keep = cands.find(c => c.dir === prefer);
    if (keep && keep.dist <= cands[0].dist + (slack || 0) && keep.dist <= tol) return keep;
  }
  return cands.length && cands[0].dist <= tol ? cands[0] : null;
}

/* 経路の良し悪しを調べる道具 --------------------------------------- */
// 同じ点の連続を除く
function dedupePoints(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i === 0) { out.push(p); continue; }
    const q = pts[i - 1];
    const dx = p.x - q.x, dy = p.y - q.y;
    if (dx * dx + dy * dy > 0.0001) out.push(p);
  }
  return out;
}

// 来た道を戻る（折り返し）部分があるか
function routeHasFold(pts) {
  const raw = dedupePoints(pts);
  for (let i = 1; i < raw.length - 1; i++) {
    const a = raw[i - 1], b = raw[i], c = raw[i + 1];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    if (Math.abs(cross) < 0.01 && dot < 0) return true;
  }
  return false;
}

// 離れた区間同士が交わったり重なったりしているか（ぐるっと回る無駄な輪など）
function routeSelfOverlaps(pts) {
  const raw = dedupePoints(pts);
  const T = 0.01;
  const box = (a, b) => ({ x1: Math.min(a.x, b.x) - T, x2: Math.max(a.x, b.x) + T, y1: Math.min(a.y, b.y) - T, y2: Math.max(a.y, b.y) + T });
  for (let i = 0; i < raw.length - 1; i++) {
    const A = box(raw[i], raw[i + 1]);
    for (let j = i + 2; j < raw.length - 1; j++) {
      const B = box(raw[j], raw[j + 1]);
      if (A.x1 <= B.x2 && B.x1 <= A.x2 && A.y1 <= B.y2 && B.y1 <= A.y2) return true;
    }
  }
  return false;
}

// 経路が通り抜けるボックスのid（枠に触れるだけは数えない）。fromIdx から先の区間だけ調べる
function boxesCrossedBy(pts, fromIdx, stopAtFirst) {
  const hit = new Set();
  const nodes = state.nodes;
  for (let i = Math.max(0, fromIdx || 0); i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y), maxY = Math.max(a.y, b.y);
    for (let k = 0; k < nodes.length; k++) {
      const nn = nodes[k];
      // 線の外接矩形と重ならないボックスは詳しく調べない（結果は同じで速い）
      if (maxX < nn.x + 1 || minX > nn.x + nn.width - 1 || maxY < nn.y + 1 || minY > nn.y + nn.height - 1) continue;
      const shrunk = { x: nn.x + 1, y: nn.y + 1, width: nn.width - 2, height: nn.height - 2 };
      if (shrunk.width > 0 && shrunk.height > 0 && segmentIntersectsNodeRect(a, b, shrunk, 0)) { hit.add(nn.id); if (stopAtFirst) return hit; }
    }
  }
  return hit;
}

function routeCost(pts) {
  const raw = simplifyOrthogonalPoints(dedupePoints(pts));
  let len = 0;
  for (let i = 0; i < raw.length - 1; i++) len += Math.abs(raw[i].x - raw[i + 1].x) + Math.abs(raw[i].y - raw[i + 1].y);
  return len + 15 * Math.max(0, raw.length - 2);
}

// Q から S へ直角だけでつなぐ、途中の点の候補（直線・L字・Z字）
function tailCandidates(Q, S) {
  const c = [];
  if (Math.abs(Q.x - S.x) < 0.01 || Math.abs(Q.y - S.y) < 0.01) c.push([]);
  c.push([{ x: S.x, y: Q.y }]);
  c.push([{ x: Q.x, y: S.y }]);
  const ms = [(Q.x + S.x) / 2, Q.x - 20, Q.x + 20, S.x - 20, S.x + 20, Q.x - 50, Q.x + 50, S.x - 50, S.x + 50];
  const ns = [(Q.y + S.y) / 2, Q.y - 20, Q.y + 20, S.y - 20, S.y + 20, Q.y - 50, Q.y + 50, S.y - 50, S.y + 50];
  ms.forEach(m => c.push([{ x: m, y: Q.y }, { x: m, y: S.y }]));
  ns.forEach(m => c.push([{ x: Q.x, y: m }, { x: S.x, y: m }]));
  // 回り込み（曲がり角3つ）：ボックスの上や横を通れないとき、少し離れた
  // 通り道を作って、近くのボックスを避けて面に直角につなぐ
  const xs = new Set([(Q.x + S.x) / 2, Q.x - 20, Q.x + 20, S.x - 20, S.x + 20]);
  const ys = new Set([(Q.y + S.y) / 2, Q.y - 20, Q.y + 20, S.y - 20, S.y + 20]);
  for (const nd of state.nodes) {
    [nd.x - 14, nd.x + nd.width + 14].forEach(v => xs.add(v));
    [nd.y - 14, nd.y + nd.height + 14].forEach(v => ys.add(v));
  }
  const xl = [...xs].filter(v => Math.abs(v - Q.x) < 400 && Math.abs(v - S.x) < 400);
  const yl = [...ys].filter(v => Math.abs(v - Q.y) < 400 && Math.abs(v - S.y) < 400);
  for (const n of yl) for (const m of [(Q.x + S.x) / 2, Q.x + (S.x > Q.x ? 1 : -1) * 30]) {
    c.push([{ x: m, y: Q.y }, { x: m, y: n }, { x: S.x, y: n }]);
  }
  for (const m of xl) for (const n of [(Q.y + S.y) / 2, Q.y + (S.y > Q.y ? 1 : -1) * 30]) {
    c.push([{ x: Q.x, y: n }, { x: m, y: n }, { x: m, y: S.y }]);
  }
  return c;
}

// 端を別の面へつなぎ替える／端を面に直角につなぎ直す：その面に直角に入る、
// 余計な回り道のない経路を探す。見つからなければ null
function rerouteEndToFace(orig, side, face, edge) {
  let pts = orig.map(p => ({ x: p.x, y: p.y }));
  if (side === "start") pts.reverse();
  const E = face.anchor;
  const GAP = 14;
  const o = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[face.dir];
  const S = { x: E.x + o[0] * GAP, y: E.y + o[1] * GAP };

  // 候補をまず費用の安い順に並べ、条件を満たす最初のものを採る
  // （同じ費用なら元の順番が先。重い検査は安い候補から順に、通った時点で打ち切る）
  const cands = [];
  for (let k = 1; k <= 3; k++) {
    const rem = pts.slice(0, pts.length - k);
    if (rem.length < 1) break;
    const Q = rem[rem.length - 1];
    for (const mids of tailCandidates(Q, S)) {
      const raw = dedupePoints([...rem, ...mids, S, E]);
      if (raw.length < 2) continue;
      cands.push({ raw, remLen: rem.length, cost: routeCost(raw), order: cands.length });
    }
  }
  cands.sort((p, q) => p.cost - q.cost || p.order - q.order);
  let best = null;
  for (const c of cands) {
    const raw = c.raw;
    if (routeHasFold(raw)) continue;
    if (routeSelfOverlaps(raw)) continue;
    if (boxesCrossedBy(raw, c.remLen - 1, true).size) continue;
    if (c.remLen === 1) {
      const other = state.nodes.find(nn => nn.id === (side === "start" ? edge.to : edge.from));
      if (other && raw.length >= 2) {
        const f = faceOfPoint(other, raw[0], 1.5);
        if (f && f.d <= 1.5) {
          const horizFace = f.dir === "left" || f.dir === "right";
          const segH = Math.abs(raw[0].y - raw[1].y) < 0.01;
          if (horizFace !== segH) continue;
        }
      }
    }
    best = raw;
    break;
  }
  if (!best) return null;
  let out = simplifyOrthogonalPoints(best);
  if (side === "start") out.reverse();
  return out;
}

// 折れ点が隣の点（端を含む）と同じ位置になったり、一直線上に乗ったりして
// 要らなくなったものを消す
function pruneRedundantPoints(pts) {
  const EPS = 0.75;
  let a = pts.map(p => ({ x: p.x, y: p.y }));
  let changed = true;
  while (changed && a.length > 2) {
    changed = false;
    for (let i = 0; i < a.length - 1; i++) {
      if (Math.hypot(a[i].x - a[i + 1].x, a[i].y - a[i + 1].y) < EPS) {
        const rm = (i === 0) ? 1 : (i + 1 === a.length - 1 ? i : i + 1);
        a.splice(rm, 1); changed = true; break;
      }
    }
    if (changed) continue;
    for (let i = 1; i < a.length - 1; i++) {
      const p = a[i - 1], c = a[i], q = a[i + 1];
      if ((Math.abs(p.x - c.x) < EPS && Math.abs(c.x - q.x) < EPS) ||
          (Math.abs(p.y - c.y) < EPS && Math.abs(c.y - q.y) < EPS)) {
        a.splice(i, 1); changed = true; break;
      }
    }
  }
  return a;
}

// 端のドラッグ中に「元に戻す」ための、ドラッグ開始時の矢印の状態
function captureEdgeStartState(e) {
  const cp = (a) => a ? a.map(p => ({ x: p.x, y: p.y })) : a;
  return {
    from: e.from, to: e.to,
    customPoints: cp(e.customPoints),
    customFaces: e.customFaces ? { ...e.customFaces } : e.customFaces,
    manualBendPoints: cp(e.manualBendPoints),
    manualBendPoint: e.manualBendPoint ? { ...e.manualBendPoint } : e.manualBendPoint,
    manualOffsetX: e.manualOffsetX, manualOffsetY: e.manualOffsetY,
    extStart: e.extStart ? { ...e.extStart } : e.extStart,
    extEnd: e.extEnd ? { ...e.extEnd } : e.extEnd,
    savedPoints: cp(e.savedPoints)
  };
}

function restoreEdgeStartState(e, st) {
  const cp = (a) => a ? a.map(p => ({ x: p.x, y: p.y })) : a;
  e.from = st.from; e.to = st.to;
  const put = (k, v) => { if (v === undefined) delete e[k]; else e[k] = v; };
  put("customPoints", cp(st.customPoints));
  put("customFaces", st.customFaces ? { ...st.customFaces } : st.customFaces);
  put("manualBendPoints", cp(st.manualBendPoints));
  put("manualBendPoint", st.manualBendPoint ? { ...st.manualBendPoint } : st.manualBendPoint);
  put("manualOffsetX", st.manualOffsetX); put("manualOffsetY", st.manualOffsetY);
  put("extStart", st.extStart ? { ...st.extStart } : st.extStart);
  put("extEnd", st.extEnd ? { ...st.extEnd } : st.extEnd);
  e.savedPoints = cp(st.savedPoints) || null;
}


/* =========================================================
   ボックスの大きさだけが変わったとき（文字サイズ変更など）の矢印の追従。
   矢印の形（曲がり角の数・向き・通り道）は変えず、ボックスにつながるように
   端の区間を少し伸ばす／縮めるだけにする。
   ========================================================= */
function snapshotEdgesForResize(nodeIds) {
  const snap = [];
  if (state.edgeStyle !== "orthogonal") return snap;
  for (const e of state.edges) {
    if (!nodeIds.has(e.from) && !nodeIds.has(e.to)) continue;
    const pts = state.renderedEdgePoints && state.renderedEdgePoints.get(e.id);
    if (!pts || pts.length < 2 || e.extStart || e.extEnd) continue;
    const A = state.nodes.find(n => n.id === e.from);
    const B = state.nodes.find(n => n.id === e.to);
    if (!A || !B) continue;
    if (!endIsValid(A, pts) || !endIsValid(B, pts.slice().reverse())) continue;
    const fa = faceOfPoint(A, pts[0], 3), fb = faceOfPoint(B, pts[pts.length - 1], 3);
    if (!fa || !fb) continue;
    snap.push({
      id: e.id,
      pts: pts.map(p => ({ x: p.x, y: p.y })),
      fromDir: fa.dir, toDir: fb.dir,
      crossed: [...boxesCrossedBy(pts, 0)]
    });
  }
  return snap;
}

// 経路 pts の始点を、ボックス nd の今の枠の上に合わせる（線の位置と形は変えず、
// 端の線を縮める／延ばすだけ）。延ばしてもボックスに届かないときは null。
function fitRouteStartToBox(pts, nd) {
  const inside = p => p.x >= nd.x && p.x <= nd.x + nd.width && p.y >= nd.y && p.y <= nd.y + nd.height;
  let k = 1;
  while (k < pts.length && inside(pts[k])) k++;
  if (k >= pts.length) return pts; // 全部がボックスの下に入っている：そのまま
  const q = pts[k], dx = pts[k - 1].x - q.x, dy = pts[k - 1].y - q.y;
  let t0 = 0, t1 = Infinity;
  for (const [o, d, lo, hi] of [[q.x, dx, nd.x, nd.x + nd.width], [q.y, dy, nd.y, nd.y + nd.height]]) {
    if (Math.abs(d) < 1e-6) {
      if (o < lo || o > hi) return null;
      continue;
    }
    t0 = Math.max(t0, Math.min((lo - o) / d, (hi - o) / d));
    t1 = Math.min(t1, Math.max((lo - o) / d, (hi - o) / d));
  }
  if (t0 > t1) return null;
  return [{ x: q.x + dx * t0, y: q.y + dy * t0 }, ...pts.slice(k)];
}

// 今表示している矢印の経路を、そのままの形で固定する（edge.savedAsIs）。
// 両端のボックスを動かす・矢印を手で直すなどすると、固定は自然に外れる。
// 固定できなかった（端がボックスに届かない）矢印のidを返す。
function freezeEdgeRoutes() {
  syncArrowBoxes(); // 矢印付きボックスの位置を先に確定させる（あとで動くと固定が外れるため）
  const notFrozen = new Set();
  const rectOf = n => ({ x: n.x, y: n.y, width: n.width, height: n.height });
  for (const e of state.edges) {
    const pts = state.renderedEdgePoints && state.renderedEdgePoints.get(e.id);
    const A = state.nodes.find(n => n.id === e.from);
    const B = state.nodes.find(n => n.id === e.to);
    if (!pts || pts.length < 2 || !A || !B) continue;
    let out = fitRouteStartToBox(pts, A);
    out = out && fitRouteStartToBox(out.slice().reverse(), B);
    if (!out) {
      notFrozen.add(e.id);
      e.savedPoints = null;
      continue;
    }
    e.savedPoints = out.reverse().map(p => ({ x: p.x, y: p.y }));
    e.savedFromRect = rectOf(A);
    e.savedToRect = rectOf(B);
    e.savedEdgeStyle = state.edgeStyle;
    e.savedAsIs = true;
  }
  return notFrozen;
}

function refitEdgesAfterResize(snap) {
  const M = ANCHOR_EDGE_MARGIN;
  const cl = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  for (const sn of snap) {
    const e = state.edges.find(x => x.id === sn.id);
    if (!e) continue;
    const A = state.nodes.find(n => n.id === e.from);
    const B = state.nodes.find(n => n.id === e.to);
    if (!A || !B) continue;
    const pts = sn.pts.map(p => ({ x: p.x, y: p.y }));
    const n = pts.length;
    // 面の上の接続位置（面に沿った方向は元の位置をできるだけ保つ）
    const anchorOn = (nd, dir, p) => {
      if (dir === "left" || dir === "right") {
        return { x: dir === "left" ? nd.x : nd.x + nd.width, y: cl(p.y, nd.y + M, nd.y + nd.height - M), tang: "y" };
      }
      return { x: cl(p.x, nd.x + M, nd.x + nd.width - M), y: dir === "top" ? nd.y : nd.y + nd.height, tang: "x" };
    };
    const a0 = anchorOn(A, sn.fromDir, pts[0]);
    const a1 = anchorOn(B, sn.toDir, pts[n - 1]);
    let ok = true;
    if (n === 2) {
      if (a0.tang !== a1.tang) { ok = false; }
      else {
        const t = a0.tang;
        // 両端の面が重なる範囲の中で、元の位置にいちばん近い所に線を引く
        let lo = 1, hi = 0;
        for (const m of [M, 1.5, 0.5]) {
          const r0 = t === "x" ? [A.x + m, A.x + A.width - m] : [A.y + m, A.y + A.height - m];
          const r1 = t === "x" ? [B.x + m, B.x + B.width - m] : [B.y + m, B.y + B.height - m];
          lo = Math.max(r0[0], r1[0]); hi = Math.min(r0[1], r1[1]);
          if (hi >= lo) break;
        }
        if (hi < lo) ok = false;
        else {
          const v = cl(pts[0][t], lo, hi);
          pts[0] = { x: a0.x, y: a0.y }; pts[1] = { x: a1.x, y: a1.y };
          pts[0][t] = v; pts[1][t] = v;
        }
      }
    } else {
      pts[0] = { x: a0.x, y: a0.y };
      pts[n - 1] = { x: a1.x, y: a1.y };
      // 隣の点は、端と同じ線の上（面に直角な線）に保つ
      if (a0.tang === "x") pts[1].x = a0.x; else pts[1].y = a0.y;
      if (a1.tang === "x") pts[n - 2].x = a1.x; else pts[n - 2].y = a1.y;
    }
    if (!ok) continue;
    let out = pts;
    // 極端に短くなった区間や、同一直線上の余分な点だけを整理する
    out = pruneRedundantPoints(out);
    if (!routeIsClean(out)) continue;
    if (!endIsValid(A, out) || !endIsValid(B, out.slice().reverse())) continue;
    const now = boxesCrossedBy(out, 0);
    if ([...now].some(i => !sn.crossed.includes(i))) continue;
    setCustomRoute(e, out, { start: sn.fromDir, end: sn.toDir });
    delete e.manualBendPoints;
    delete e.manualBendPoint;
    e.manualOffsetX = 0;
    e.manualOffsetY = 0;
    e.savedPoints = null;
  }
}

let lastCannotMoveToast = 0;
function notifyCannotMove() {
  const now = Date.now();
  if (now - lastCannotMoveToast < 2000) return;
  lastCannotMoveToast = now;
  showToast("そこへ動かすと矢印の端をボックスにつなげられないため、動かせません");
}

function moveEdgeHandleDrag(wx, wy) {
  const d = state.edgeHandleDrag;
  const edge = state.edges.find(e => e.id === d.edgeId);
  if (!edge) return;

  const pos = {
    x: Math.min(PAGE_RECT.x + PAGE_RECT.width, Math.max(PAGE_RECT.x, wx)),
    y: Math.min(PAGE_RECT.y + PAGE_RECT.height, Math.max(PAGE_RECT.y, wy))
  };

  const tol = 5 / state.zoom; // 画面上5px以内で吸着
  const n = d.original.length;
  const orth = state.edgeStyle === "orthogonal";
  const isEnd = d.side != null;
  let customResult = null;

  if (!isEnd) {
    // 折れ点：他の頂点と同じ高さ／左右位置に近ければ揃える
    let bx = tol, by = tol;
    d.original.forEach((p, k) => {
      if (k === d.index) return;
      const dx = Math.abs(p.x - pos.x), dy = Math.abs(p.y - pos.y);
      if (dx <= bx) { bx = dx; pos.x = p.x; }
      if (dy <= by) { by = dy; pos.y = p.y; }
    });
    customResult = pos;
  } else {
    // 端：ボックスの枠の上でだけ動かせる。
    //  ・元のボックスの枠に近づく／内側へ入れる → 枠の上にとどめる（内側には入らない）
    //  ・別のボックスの枠に近づく／上に重ねる → そのボックスにつなぎ替える
    //  ・どのボックスにも触れない場所 → 元のボックスの元の位置に戻す
    const ownId = d.side === "start" ? d.start.from : d.start.to;
    const otherId = d.side === "start" ? d.start.to : d.start.from;
    const own = state.nodes.find(nn => nn.id === ownId);
    const snapTol = 14 / state.zoom; // 枠から画面上14px以内に離せば、そのボックスにつながる
    const nearNode = (nn) => !!nn && (
      (pos.x > nn.x && pos.x < nn.x + nn.width && pos.y > nn.y && pos.y < nn.y + nn.height) ||
      distToRectFrame(nn, pos) <= snapTol);
    const insideOf = (nn) => pos.x > nn.x && pos.x < nn.x + nn.width && pos.y > nn.y && pos.y < nn.y + nn.height;

    let target = null;
    if (nearNode(own)) {
      target = own;
    } else {
      for (let i = state.nodes.length - 1; i >= 0; i--) {
        const nn = state.nodes[i];
        if (nn.id === ownId || nn.id === otherId || !nearNode(nn)) continue;
        const fromId = d.side === "start" ? nn.id : edge.from === otherId ? otherId : d.start.from;
        const toId = d.side === "start" ? d.start.to : nn.id;
        if (state.edges.some(e => e !== edge && e.from === fromId && e.to === toId)) continue; // すでに同じ矢印がある
        target = nn;
        break;
      }
    }

    // いったん、ドラッグ開始時の状態に戻してから、今の位置に合わせて作り直す
    restoreEdgeStartState(edge, d.start);

    if (!target) {
      d.moved = true;
      draw();
      return; // 元の位置のまま
    }

    const prefDir = d.lastFaceTarget === target.id ? d.lastFaceDir : null;
    const face = orth ? nearestFaceOf(target, pos, insideOf(target) ? Infinity : snapTol, prefDir, 10 / state.zoom) : { dir: "top", anchor: pos };
    d.lastFaceTarget = target.id;
    d.lastFaceDir = face ? face.dir : null;
    if (target.id !== ownId) {
      // 別のボックスへつなぎ替える
      if (d.side === "start") edge.from = target.id; else edge.to = target.id;
      if (orth && face) {
        const r = rerouteEndToFace(d.original, d.side, face, edge);
        if (r && routeIsClean(r)) {
          setCustomRoute(edge, r, d.faces);
        } else {
          delete edge.customPoints;
          delete edge.customFaces;
        }
      } else {
        delete edge.customPoints;
        delete edge.customFaces;
      }
      delete edge.manualBendPoints;
      delete edge.manualBendPoint;
      edge.manualOffsetX = 0;
      edge.manualOffsetY = 0;
      edge.savedPoints = null;
      d.moved = true;
      draw();
      return;
    }

    // 元のボックスの枠の上にとどめる
    if (orth && face) {
      const curF = faceOfPoint(own, d.original[d.index], 3);
      const sameFace = !!curF && curF.dir === face.dir;
      if (n >= 3 && sameFace) {
        pos.x = face.anchor.x;
        pos.y = face.anchor.y;
        customResult = pos;
      } else if (n >= 2 && !sameFace) {
        const rr = rerouteEndToFace(d.original, d.side, face, edge);
        if (!rr || !routeIsClean(rr)) return; // その面へはきれいにつなげない：今のまま
        setCustomRoute(edge, rr, d.faces);
        delete edge.manualBendPoints;
        delete edge.manualBendPoint;
        edge.manualOffsetX = 0;
        edge.manualOffsetY = 0;
        edge.savedPoints = null;
        d.moved = true;
        draw();
        return;
      }
    }
  }

  if (!customResult) {
    // 形はそのまま（何も変えない）
    return;
  }

  if (!orth) { edge.savedPoints = null; d.moved = true; draw(); return; }

  // 指定の位置に動かした場合の経路（両端はボックスの面につなぎ、ありえない形ならnull）
  const tryPos = (p, detour) => {
    const moved = moveVertexKeepingOrthogonal(d.original, d.index, p);
    let simplified = pruneRedundantPoints(simplifyOrthogonalPoints(moved));
    if (detour) {
      // 間にボックスがあっても、ボックスを避けて回り込む経路にして動かせるようにする
      const obs = state.nodes.filter(nn => nn.id !== edge.from && nn.id !== edge.to);
      simplified = pruneRedundantPoints(enforceNoBodyIntersections(simplified, obs, 8));
    }
    const firstH = moved.length > 1 ? segIsHoriz(moved[0], moved[1]) : true;
    const straight = (edge.extStart || edge.extEnd) ? null
      : tryStraightenCustom(simplified, edge, firstH ? p.y : p.x);
    const fx = repairCustomEnds(straight || simplified, edge, d.faces);
    return fx && routeIsClean(fx) ? fx : null;
  };

  let fixed = tryPos(customResult);
  if (!fixed) fixed = tryPos(customResult, true);
  if (!fixed) {
    // その位置へは動かせない：前に動かせた位置から目的地へ向かって、動かせる所まで
    // 進む（引っかかって止まるのではなく、行ける所までなめらかについていく）
    const from = d.lastPos || { x: d.original[d.index].x, y: d.original[d.index].y };
    let lo = 0, hi = 1, best = null, bestPos = null;
    for (let i = 0; i < 7; i++) {
      const mid = (lo + hi) / 2;
      const p = { x: from.x + (customResult.x - from.x) * mid, y: from.y + (customResult.y - from.y) * mid };
      const r = tryPos(p) || tryPos(p, true);
      if (r) { lo = mid; best = r; bestPos = p; } else hi = mid;
    }
    if (!best) return;
    fixed = best;
    d.lastPos = bestPos;
  } else {
    d.lastPos = { x: customResult.x, y: customResult.y };
  }
  setCustomRoute(edge, fixed, d.faces);
  // 手で整えた経路になったので、古い切り替えポイントの印は消す（線が通らない点が残らないように）
  delete edge.manualBendPoints;
  delete edge.manualBendPoint;
  if (isEnd) { d.lastBase = edge.customPoints; d.lastBaseFaces = edge.customFaces; }
  edge.manualOffsetX = 0;
  edge.manualOffsetY = 0;
  edge.savedPoints = null;
  d.moved = true;
  draw();
}

function finishEdgeHandleDrag() {
  const d = state.edgeHandleDrag;
  state.edgeHandleDrag = null;
  state.sepOrderMemory = null;
  canvas.style.cursor = "default";
  if (!d || !d.moved) return;
  state.handleJustFinished = true;
  saveHistory();
  draw();
}

// 選択中の矢印の手動調整（折れ点指定・丸でのドラッグ・平行移動）を全部やめて自動の経路に戻す
// 選択した矢印の向き（始点と終点）を入れ替える。
// 手で整えた経路・端の位置は、そのまま逆順にして引き継ぐ。
function reverseSelectedEdge() {
  const edges = state.edges.filter(e => state.selectedEdgeIds.includes(e.id));
  if (!edges.length) {
    showToast("矢印を選択してください");
    return;
  }
  edges.forEach(edge => {
    const t = edge.from; edge.from = edge.to; edge.to = t;
    if (Array.isArray(edge.customPoints)) edge.customPoints = edge.customPoints.slice().reverse();
    if (Array.isArray(edge.manualBendPoints)) edge.manualBendPoints = edge.manualBendPoints.slice().reverse();
    const es = edge.extStart; edge.extStart = edge.extEnd; edge.extEnd = es;
    if (!edge.extStart) delete edge.extStart;
    if (!edge.extEnd) delete edge.extEnd;
    // 保存してある見た目の経路は、向きが変わると合わなくなるので捨てる
    delete edge.savedPoints; delete edge.savedFromRect; delete edge.savedToRect; delete edge.savedEdgeStyle;
  });
  saveHistory();
  updateUI();
  draw();
  showToast(edges.length > 1 ? edges.length + "本の矢印の向きを入れ替えました" : "矢印の向きを入れ替えました");
}

function resetSelectedEdgeToAuto() {
  const edge = state.edges.find(e => e.id === state.selectedEdgeId);
  if (!edge) {
    showToast("矢印を選択してください");
    return;
  }
  delete edge.customPoints;
  delete edge.extStart;
  delete edge.extEnd;
  delete edge.manualBendPoints;
  delete edge.manualBendPoint;
  delete edge.manualOffsetX;
  delete edge.manualOffsetY;
  edge.savedPoints = null;
  saveHistory();
  draw();
  showToast("矢印を自動の経路に戻しました");
}

// 矢印付きボックスの矢印の長さを、先端の丸をつかんで変える（ボックスの位置は動かない）。
// 先端は、ボックスから相手の枠までの間で動かせる
function startArrowBoxLengthDrag(node) {
  let moved = false;
  const onMove = (ev) => {
    const g = arrowBoxGeometry(node);
    if (!g) return;
    const p = screenToWorld(ev.clientX, ev.clientY);
    // ボックスの辺から相手の方向へ測った距離
    const u = ((p.x - g.E.x) * -g.d[0] + (p.y - g.E.y) * -g.d[1]) / g.k;
    node.arrowGap = g.gap;
    node.arrowLen = Math.max(ARROWBOX_MINLEN, Math.min(g.gap, u));
    moved = true;
    draw();
  };
  const onUp = () => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
    if (moved) { saveHistory(); updateUI(); }
    state.handleJustFinished = true; // 直後のclickで選択が変わらないように
    draw();
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
}


/* =========================================================
   ➡ 矢印を作る
   ---------------------------------------------------------
   始点のボックスを選ぶ → ボタンを押す →「切り替えポイントをクリック」
   → 曲げたい場所を順にクリック（矢印がそこまで引かれていく）
   → 終点のボックスをクリックすると、そこまで引いて終わり。
   ・直角モードでは、線は必ず縦か横にだけ引ける（クリックした場所は、
     今の線の向きに沿った位置に吸着し、次の線は直角に曲がる）
   ・切り替えポイントを置かずに終点のボックスをクリックすると、
     ふつうの自動の矢印になる
   ・Escでやめる／Backspaceで1つ戻る
   ========================================================= */
const ARROWDRAW_MIN_SEG = 8; // 1本の線の最短の長さ

function arrowDrawBanner(text) {
  const b = document.getElementById("arrowDrawBanner");
  if (!b) return;
  if (text) { b.textContent = text; b.classList.add("show"); } else b.classList.remove("show");
}

function toggleArrowDraw() {
  if (state.arrowDraw) { exitArrowDraw(); draw(); return; }
  setTool("select");
  if (state.selectedNodeIds.length > 1) {
    showToast("始点のボックスは1つだけ選んでください");
    return;
  }
  const from = state.nodes.find(n => n.id === state.selectedNodeIds[0]) || null;
  if (state.edgeStyle !== "orthogonal") {
    state.edgeStyle = "orthogonal";
    const eb = document.getElementById("edgeStyleBtn");
    if (eb) eb.textContent = "📐 矢印：直角";
    showToast("矢印を直角にしました");
  }
  state.selectedEdgeId = null;
  state.arrowDraw = { fromId: from ? from.id : null, S: null, points: [], axes: [], cursor: null, preview: null, valid: false, hoverNode: null };
  arrowDrawBanner(from
    ? "切り替えポイント（曲げたい場所）をクリックしてください。最後に終点のボックスをクリック　［Backspace／Ctrl+Z：1つ戻る］"
    : "矢印の始点にするボックスをクリックしてください");
  updateToolButtons();
  canvas.style.cursor = BEND_POINT_CURSOR;
  updateUI();
  draw();
}

function exitArrowDraw() {
  state.arrowDraw = null;
  arrowDrawBanner(null);
  updateToolButtons();
}

function undoArrowDrawPoint() {
  const d = state.arrowDraw;
  if (!d) return;
  if (d.points.length) {
    d.points.pop();
    d.axes.pop();
    if (!d.points.length) { d.S = null; }
  } else if (d.fromId) {
    // 切り替えポイントが無いときは、始点のボックス選びまで戻る
    d.fromId = null;
    state.selectedNodeIds = [];
    updateUI();
    arrowDrawBanner("矢印の始点にするボックスをクリックしてください");
  } else {
    // 始点のボックスも解除したあと、さらに戻す操作をしたら、矢印を作るモード自体をやめる
    exitArrowDraw();
    draw();
    return;
  }
  d.preview = null;
  d.candidate = null;
  draw();
}

// 始点のボックスから、最初の切り替えポイント（カーソル位置）までの1本目の線を決める。
// 戻り値：{ S: 枠の上の出発点, P: 最初の点, axis: "h"|"v", face }。引けない位置なら null
function arrowDrawFirstSegment(from, cur) {
  const M = ANCHOR_EDGE_MARGIN;
  const x2 = from.x + from.width, y2 = from.y + from.height;
  if (cur.x > from.x && cur.x < x2 && cur.y > from.y && cur.y < y2) return null;
  const cx = from.x + from.width / 2, cy = from.y + from.height / 2;
  const inY = cur.y >= from.y + M && cur.y <= y2 - M;
  const inX = cur.x >= from.x + M && cur.x <= x2 - M;
  let axis;
  if (inY && (cur.x < from.x || cur.x > x2)) axis = "h";
  else if (inX && (cur.y < from.y || cur.y > y2)) axis = "v";
  else {
    const ex = (cur.x - cx) / (from.width / 2), ey = (cur.y - cy) / (from.height / 2);
    axis = Math.abs(ex) >= Math.abs(ey) ? "h" : "v";
  }
  let S, P, face;
  if (axis === "h") {
    const y = inY ? cur.y : cy;
    face = cur.x >= cx ? "right" : "left";
    S = { x: face === "right" ? x2 : from.x, y };
    P = { x: cur.x, y };
    if (Math.abs(P.x - S.x) < ARROWDRAW_MIN_SEG || (face === "right" ? P.x < S.x : P.x > S.x)) return null;
  } else {
    const x = inX ? cur.x : cx;
    face = cur.y >= cy ? "bottom" : "top";
    S = { x, y: face === "bottom" ? y2 : from.y };
    P = { x, y: cur.y };
    if (Math.abs(P.y - S.y) < ARROWDRAW_MIN_SEG || (face === "bottom" ? P.y < S.y : P.y > S.y)) return null;
  }
  if (arrowBoxBlockedFace(from) === face) return null;
  return { S, P, axis, face };
}

// 今のカーソル位置を次の切り替えポイントにした場合の点を決める（引けなければ null）
function arrowDrawNextPoint(d, cur) {
  const from = state.nodes.find(n => n.id === d.fromId);
  if (!from) return null;
  if (!d.points.length) {
    const f = arrowDrawFirstSegment(from, cur);
    return f ? { point: f.P, axis: f.axis, S: f.S } : null;
  }
  const prev = d.points[d.points.length - 1];
  const axis = d.axes[d.axes.length - 1] === "h" ? "v" : "h";
  const P = axis === "h" ? { x: cur.x, y: prev.y } : { x: prev.x, y: cur.y };
  if (Math.hypot(P.x - prev.x, P.y - prev.y) < ARROWDRAW_MIN_SEG) return null;
  return { point: P, axis, S: d.S };
}

// 最後の切り替えポイントから終点のボックス T までの線を足した、完成形の経路（無理なら null）
function arrowDrawFinalRoute(d, T) {
  const from = state.nodes.find(n => n.id === d.fromId);
  if (!from || !T || T.id === from.id || !d.points.length) return null;
  const last = d.points[d.points.length - 1];
  const nextAxis = d.axes[d.axes.length - 1] === "h" ? "v" : "h";
  const M = ANCHOR_EDGE_MARGIN;
  const tx2 = T.x + T.width, ty2 = T.y + T.height;
  const tcx = T.x + T.width / 2, tcy = T.y + T.height / 2;
  let tail = [], E = null;
  if (nextAxis === "v") {
    const inX = last.x >= T.x + M && last.x <= tx2 - M;
    if (inX && (last.y <= T.y - ARROWDRAW_MIN_SEG || last.y >= ty2 + ARROWDRAW_MIN_SEG)) {
      E = { x: last.x, y: last.y < T.y ? T.y : ty2 };
    } else if (last.x < T.x || last.x > tx2) {
      tail = [{ x: last.x, y: tcy }];
      E = { x: last.x < T.x ? T.x : tx2, y: tcy };
    } else return null;
  } else {
    const inY = last.y >= T.y + M && last.y <= ty2 - M;
    if (inY && (last.x <= T.x - ARROWDRAW_MIN_SEG || last.x >= tx2 + ARROWDRAW_MIN_SEG)) {
      E = { x: last.x < T.x ? T.x : tx2, y: last.y };
    } else if (last.y < T.y || last.y > ty2) {
      tail = [{ x: tcx, y: last.y }];
      E = { x: tcx, y: last.y < T.y ? T.y : ty2 };
    } else return null;
  }
  let route = simplifyOrthogonalPoints([d.S, ...d.points, ...tail, E]);
  if (!endIsValid(from, route) || !endIsValid(T, route.slice().reverse())) return null;
  const blocked = arrowBoxBlockedFace(T);
  if (blocked) {
    const f = faceOfPoint(T, E, 1.5);
    if (f && f.dir === blocked) return null;
  }
  for (let i = 0; i < route.length - 1; i++) {
    if (Math.hypot(route[i + 1].x - route[i].x, route[i + 1].y - route[i].y) < ARROWDRAW_MIN_SEG - 0.5 && i > 0) return null;
  }
  if (!routeIsClean(route)) return null;
  return route;
}

function updateArrowDrawPreview(wx, wy) {
  const d = state.arrowDraw;
  if (!d) return;
  d.cursor = { x: wx, y: wy };
  d.preview = null;
  d.valid = false;
  d.hoverNode = null;
  if (!d.fromId) {
    const h0 = getNodeAt(wx, wy);
    d.valid = !!h0;
    return;
  }
  const hover = getNodeAt(wx, wy);
  if (hover && hover.id !== d.fromId) {
    d.hoverNode = hover;
    if (!d.points.length) {
      d.valid = true; // 自動の矢印になる
      return;
    }
    let r = arrowDrawFinalRoute(d, hover);
    if (r && (routeCrossesOtherBoxes(r, d.fromId, hover.id) || routeOverlapsExistingEdge(r))) r = null;
    if (!r) r = arrowDrawDetourToBox(d, hover); // まっすぐ引けないときは、ボックスを避けて引く
    if (r) { d.preview = r; d.valid = true; }
    return;
  }
  if (hover) return; // 始点のボックスの上
  if (!isPointInPage(wx, wy)) return;
  const nx = arrowDrawNextPoint(d, d.cursor);
  if (nx) {
    const poly = [nx.S, ...d.points, nx.point];
    d.preview = poly;
    d.valid = !routeCrossesOtherBoxes(poly, d.fromId, null) && pathSelfClean(poly) && !routeOverlapsExistingEdge(poly);
    d.candidate = nx;
    if (d.valid) return;
  }
  // まっすぐ引けないときは、ボックスを避けてカーソルの位置まで引く
  const dt = arrowDrawDetourToPoint(d, d.cursor);
  if (dt) {
    const poly = [dt.S, ...d.points, ...dt.add];
    if (pathSelfClean(poly) && !routeOverlapsExistingEdge(poly)) {
      d.preview = poly; d.valid = true; d.candidate = null; d.detour = dt;
    }
  }
}

// 引こうとしている線が、すでにある矢印と重なる（ほぼ同じ線の上を並んで通る）か
function routeOverlapsExistingEdge(poly) {
  const TOL = 3, MINOV = 2;
  for (let i = 0; i < poly.length - 1; i++) {
    const p = poly[i], q = poly[i + 1];
    const ph = Math.abs(p.y - q.y) < 0.01, pv = Math.abs(p.x - q.x) < 0.01;
    for (const pts of state.renderedEdgePoints.values()) {
      for (let j = 0; j < pts.length - 1; j++) {
        const r = pts[j], t = pts[j + 1];
        if (ph && Math.abs(r.y - t.y) < 0.01 && Math.abs(p.y - r.y) < TOL) {
          const ov = Math.min(Math.max(p.x, q.x), Math.max(r.x, t.x)) - Math.max(Math.min(p.x, q.x), Math.min(r.x, t.x));
          if (ov > MINOV) return true;
        } else if (pv && Math.abs(r.x - t.x) < 0.01 && Math.abs(p.x - r.x) < TOL) {
          const ov = Math.min(Math.max(p.y, q.y), Math.max(r.y, t.y)) - Math.max(Math.min(p.y, q.y), Math.min(r.y, t.y));
          if (ov > MINOV) return true;
        }
      }
    }
  }
  return false;
}

function pathSelfClean(poly) {
  // 自分自身の線と交わらないか（隣り合う線は除く）
  const T = 0.3;
  const bb = (p, q) => ({ x1: Math.min(p.x, q.x) - T, x2: Math.max(p.x, q.x) + T, y1: Math.min(p.y, q.y) - T, y2: Math.max(p.y, q.y) + T });
  for (let i = 0; i < poly.length - 1; i++) {
    const A = bb(poly[i], poly[i + 1]);
    for (let j = i + 2; j < poly.length - 1; j++) {
      const B = bb(poly[j], poly[j + 1]);
      if (A.x1 <= B.x2 && B.x1 <= A.x2 && A.y1 <= B.y2 && B.y1 <= A.y2) return false;
    }
  }
  return true;
}

function handleArrowDrawClick(wx, wy) {
  const d = state.arrowDraw;
  if (!d) return;
  const node = getNodeAt(wx, wy);

  // 用紙の外には切り替えポイントを置けない（始点選びの途中は、外をクリックしたら終わる）
  if (d.fromId && !node && !isInPaper({ x: wx, y: wy })) return;

  // 始点のボックスがまだ決まっていないとき：クリックしたボックスを始点にする
  if (!d.fromId) {
    if (!node) { exitArrowDraw(); draw(); return; } // ボックス以外をクリックしたら、矢印を作る操作をやめる
    d.fromId = node.id;
    state.selectedNodeIds = [node.id];
    state.selectedEdgeId = null;
    updateUI();
    draw();
    arrowDrawBanner("切り替えポイント（曲げたい場所）をクリックしてください。最後に終点のボックスをクリック　［Backspace／Ctrl+Z：1つ戻る］");
    return;
  }

  // ボックスをクリック：そこまで引いて終わり
  if (node) {
    if (node.id === d.fromId) {
      showToast("始点のボックスには戻れません。切り替えたい場所をクリックしてください");
      return;
    }
    if (state.edges.some(e => e.from === d.fromId && e.to === node.id)) {
      showToast("この矢印はすでに存在します");
      return;
    }
    if (!d.points.length) {
      const fromId = d.fromId;
      exitArrowDraw();
      addEdge(fromId, node.id, state.dashedMode);
      const ne = state.edges.find(e => e.from === fromId && e.to === node.id);
      if (ne) { state.selectedNodeIds = []; state.selectedEdgeId = ne.id; updateUI(); }
      draw();
      return;
    }
    let route = arrowDrawFinalRoute(d, node);
    if (route && (routeCrossesOtherBoxes(route, d.fromId, node.id) || routeOverlapsExistingEdge(route))) route = null;
    if (!route) route = arrowDrawDetourToBox(d, node); // ボックスを避けて引く
    if (!route) {
      showToast("その向きからはそのボックスにつなげません。別の場所で曲げるか、別の面から入れるよう切り替えポイントを置いてください");
      return;
    }
    const fromId = d.fromId;
    exitArrowDraw();
    // 逆向きの矢印があれば、向きを入れ替える（addEdgeと同じ扱い）
    const ri = state.edges.findIndex(e => e.from === node.id && e.to === fromId);
    if (ri !== -1) state.edges.splice(ri, 1);
    const edge = { id: "edge-" + edgeIdCounter++, from: fromId, to: node.id, dashed: state.dashedMode, label: "" };
    state.edges.push(edge);
    setCustomRoute(edge, route, null);
    state.selectedNodeIds = [];
    state.selectedEdgeId = edge.id;
    saveHistory();
    updateUI();
    draw();
    showToast("矢印を作成しました");
    return;
  }

  // 空白をクリック：切り替えポイントを置く
  if (!isPointInPage(wx, wy)) { showToast("PDF出力範囲の外は指定できません"); return; }
  const cur = { x: wx, y: wy };
  const nx = arrowDrawNextPoint(d, cur);
  let add = null, addAxes = null, newS = null;
  if (nx) {
    const poly = [nx.S, ...d.points, nx.point];
    if (!routeCrossesOtherBoxes(poly, d.fromId, null) && pathSelfClean(poly) && !routeOverlapsExistingEdge(poly)) {
      add = [nx.point]; addAxes = [nx.axis]; newS = nx.S;
    }
  }
  if (!add) {
    // まっすぐ引けないときは、ボックスや既存の矢印を避けて、クリックした場所まで引く
    const dt = arrowDrawDetourToPoint(d, cur);
    if (dt) {
      const poly = [dt.S, ...d.points, ...dt.add];
      if (pathSelfClean(poly) && !routeOverlapsExistingEdge(poly)) { add = dt.add; addAxes = dt.axes; newS = dt.S; }
    }
  }
  if (!add) {
    showToast(nx
      ? "そこへは、ボックスや矢印を避けて引けませんでした。別の場所をクリックしてください"
      : (d.points.length ? "今の線の向きに沿って、もう少し離れた場所をクリックしてください" : "始点のボックスから離れた場所をクリックしてください（その向きには出せません）"));
    return;
  }
  if (!d.points.length) d.S = newS;
  d.points.push(...add);
  d.axes.push(...addAxes);
  d.preview = null;
  draw();
  arrowDrawBanner("次の切り替えポイントをクリック。または終点のボックスをクリックで完成　［Backspace／Ctrl+Z：1つ戻る］");
}

/* =========================================================
   「➡ 矢印を作る」：まっすぐ引けないとき、ボックスを避けて目的の場所まで引く
   （縦横だけの経路を、曲がる回数が少なく、ボックスや既存の矢印を避けるように探す）
   ========================================================= */
const DETOUR_BEND_COST = 30;
const DETOUR_OVERLAP_COST = 400;

// 経路探索（A*）。start から、最初は firstDirs の向きに出て、goals のどれかに着くまでの最短経路
function arrowDetourSearch(start, firstDirs, goals, obstacles, margin, own) {
  own = own || [];
  const rects = obstacles.map(o => {
    const m = o.noMargin ? 0 : margin;
    return { x1: o.x - m, y1: o.y - m, x2: o.x + o.width + m, y2: o.y + o.height + m };
  });
  const xsSet = new Set([start.x]), ysSet = new Set([start.y]);
  goals.forEach(g => { xsSet.add(g.x); ysSet.add(g.y); });
  rects.forEach(r => { xsSet.add(r.x1); xsSet.add(r.x2); ysSet.add(r.y1); ysSet.add(r.y2); });
  // 周りを回り込めるよう、出発点・目的地・自分の線の少し外側と、全体の外側にも線を足す
  const seeds = [start, ...goals, ...own.flatMap(o => [o.a, o.b])];
  for (const q of seeds) for (const k of [-24, -12, 12, 24]) { xsSet.add(q.x + k); ysSet.add(q.y + k); }
  if (rects.length) {
    const bx1 = Math.min(...rects.map(r => r.x1)), bx2 = Math.max(...rects.map(r => r.x2));
    const by1 = Math.min(...rects.map(r => r.y1)), by2 = Math.max(...rects.map(r => r.y2));
    [bx1 - 15, bx2 + 15].forEach(v => xsSet.add(v)); [by1 - 15, by2 + 15].forEach(v => ysSet.add(v));
  }
  const xs = [...xsSet].sort((a, b) => a - b), ys = [...ysSet].sort((a, b) => a - b);
  const NX = xs.length, NY = ys.length;
  const ix0 = xs.indexOf(start.x), iy0 = ys.indexOf(start.y);
  const goalMap = new Map(goals.map(g => [xs.indexOf(g.x) * NY + ys.indexOf(g.y), g]));
  const existing = [...state.renderedEdgePoints.values()];
  const DIRS = [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { dx: 0, dy: 1 }, { dx: 0, dy: -1 }];
  const E = 0.001;

  const blocked = (x1, y1, x2, y2) => {
    // 自分がここまでに引いた線とは、交わらない・重ならない
    for (const o of own) {
      const ox1 = Math.min(o.a.x, o.b.x), ox2 = Math.max(o.a.x, o.b.x), oy1 = Math.min(o.a.y, o.b.y), oy2 = Math.max(o.a.y, o.b.y);
      const lx1 = Math.min(x1, x2), lx2 = Math.max(x1, x2), ly1 = Math.min(y1, y2), ly2 = Math.max(y1, y2);
      if (lx2 < ox1 - E || lx1 > ox2 + E || ly2 < oy1 - E || ly1 > oy2 + E) continue;
      // 触れているのが出発点だけなら許す
      const sameStart = Math.abs(x1 - start.x) < E && Math.abs(y1 - start.y) < E;
      if (sameStart) {
        // 出発点から出る線が、出発点以外で触れるか
        const ix1 = Math.max(lx1, ox1), ix2 = Math.min(lx2, ox2), iy1 = Math.max(ly1, oy1), iy2 = Math.min(ly2, oy2);
        if (ix2 - ix1 < E && iy2 - iy1 < E && Math.abs(ix1 - start.x) < E && Math.abs(iy1 - start.y) < E) continue;
      }
      return true;
    }
    for (const r of rects) {
      if (y1 === y2) {
        if (y1 > r.y1 + E && y1 < r.y2 - E && Math.max(x1, x2) > r.x1 + E && Math.min(x1, x2) < r.x2 - E) return true;
      } else {
        if (x1 > r.x1 + E && x1 < r.x2 - E && Math.max(y1, y2) > r.y1 + E && Math.min(y1, y2) < r.y2 - E) return true;
      }
    }
    return false;
  };
  const overlapCost = (x1, y1, x2, y2) => {
    for (const pts of existing) {
      for (let j = 0; j < pts.length - 1; j++) {
        const r = pts[j], t = pts[j + 1];
        if (y1 === y2 && Math.abs(r.y - t.y) < 0.01 && Math.abs(y1 - r.y) < 3) {
          if (Math.min(Math.max(x1, x2), Math.max(r.x, t.x)) - Math.max(Math.min(x1, x2), Math.min(r.x, t.x)) > 1) return DETOUR_OVERLAP_COST;
        } else if (x1 === x2 && Math.abs(r.x - t.x) < 0.01 && Math.abs(x1 - r.x) < 3) {
          if (Math.min(Math.max(y1, y2), Math.max(r.y, t.y)) - Math.max(Math.min(y1, y2), Math.min(r.y, t.y)) > 1) return DETOUR_OVERLAP_COST;
        }
      }
    }
    return 0;
  };

  // 簡単な二分ヒープ
  const heap = [];
  const push = (it) => { heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p].f <= heap[i].f) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, s = i; if (l < heap.length && heap[l].f < heap[s].f) s = l; if (r < heap.length && heap[r].f < heap[s].f) s = r; if (s === i) break; [heap[s], heap[i]] = [heap[i], heap[s]]; i = s; } } return top; };

  const key = (ix, iy, d) => (ix * NY + iy) * 4 + d;
  const best = new Map(), parent = new Map();
  const h = (ix, iy) => { let m = Infinity; for (const g of goals) m = Math.min(m, Math.abs(xs[ix] - g.x) + Math.abs(ys[iy] - g.y)); return m; };

  const tryMove = (ix, iy, d, cost, fromKey, bend) => {
    const nx = ix + DIRS[d].dx, ny = iy + DIRS[d].dy;
    if (nx < 0 || ny < 0 || nx >= NX || ny >= NY) return;
    const x1 = xs[ix], y1 = ys[iy], x2 = xs[nx], y2 = ys[ny];
    if (blocked(x1, y1, x2, y2)) return;
    const c = cost + Math.abs(x2 - x1) + Math.abs(y2 - y1) + (bend ? DETOUR_BEND_COST : 0) + overlapCost(x1, y1, x2, y2);
    const k = key(nx, ny, d);
    if (best.has(k) && best.get(k) <= c) return;
    best.set(k, c); parent.set(k, fromKey);
    push({ f: c + h(nx, ny), c, ix: nx, iy: ny, d, k });
  };

  for (const fd of firstDirs) {
    const d = DIRS.findIndex(q => q.dx === fd.dx && q.dy === fd.dy);
    if (d >= 0) tryMove(ix0, iy0, d, 0, -1, false);
  }
  let guard = 0;
  while (heap.length && guard++ < 200000) {
    const cur = pop();
    if (best.get(cur.k) < cur.c) continue;
    const g = goalMap.get(cur.ix * NY + cur.iy);
    if (g) {
      // 経路を復元して、曲がり角だけにする
      const pts = [];
      for (let k = cur.k; k !== -1; k = parent.get(k)) {
        const d = k % 4, cell = (k - d) / 4, iy = cell % NY, ix = (cell - iy) / NY;
        pts.push({ x: xs[ix], y: ys[iy], d });
      }
      pts.push({ x: start.x, y: start.y, d: -1 });
      pts.reverse();
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        if (i < pts.length - 1 && pts[i + 1].d === pts[i].d) continue;
        out.push(pts[i]);
      }
      return { points: out.map(p => ({ x: p.x, y: p.y })), goal: g, cost: cur.c };
    }
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (cur.d ^ 1)) continue; // 引き返さない
      tryMove(cur.ix, cur.iy, nd, cur.c, cur.k, nd !== cur.d);
    }
  }
  return null;
}

function arrowDrawOwnSegs(d, S) {
  const pts = S ? [S, ...d.points] : [...d.points];
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) segs.push({ a: pts[i], b: pts[i + 1] });
  return segs;
}

function arrowDetourObstacles(d, box, bounds) {
  const pad = 200;
  return state.nodes.filter(n => {
    if (box && n.id === box.id) return false;
    return !(n.x > bounds.x2 + pad || n.x + n.width < bounds.x1 - pad || n.y > bounds.y2 + pad || n.y + n.height < bounds.y1 - pad);
  }).map(n => (n.id === d.fromId ? { x: n.x, y: n.y, width: n.width, height: n.height, noMargin: true } : n));
}

const FACE_DIR = { right: { dx: 1, dy: 0 }, left: { dx: -1, dy: 0 }, bottom: { dx: 0, dy: 1 }, top: { dx: 0, dy: -1 } };

// 今の位置（最後の点、または始点の枠）から、カーソルの位置まで、ボックスを避けて引く経路。
// 戻り値：{ S, add: [追加する点…], axes: [各線の向き…] }（引けなければ null）
function arrowDrawDetourToPoint(d, cur) {
  const from = state.nodes.find(n => n.id === d.fromId);
  if (!from) return null;
  if (state.nodes.some(n => cur.x > n.x && cur.x < n.x + n.width && cur.y > n.y && cur.y < n.y + n.height)) return null;
  let start, dirs, S = d.S;
  if (d.points.length) {
    start = d.points[d.points.length - 1];
    dirs = d.axes[d.axes.length - 1] === "h" ? [{ dx: 0, dy: 1 }, { dx: 0, dy: -1 }] : [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }];
  } else {
    const f = arrowDrawFirstSegment(from, cur);
    if (!f) return null;
    start = f.S; S = f.S; dirs = [FACE_DIR[f.face]];
  }
  if (Math.hypot(cur.x - start.x, cur.y - start.y) < ARROWDRAW_MIN_SEG) return null;
  const bounds = { x1: Math.min(start.x, cur.x), x2: Math.max(start.x, cur.x), y1: Math.min(start.y, cur.y), y2: Math.max(start.y, cur.y) };
  const obs = arrowDetourObstacles(d, null, bounds);
  for (const margin of [4, 10]) {
    const r = arrowDetourSearch(start, dirs, [{ x: cur.x, y: cur.y }], obs, margin, arrowDrawOwnSegs(d, S));
    if (!r) continue;
    const add = r.points.slice(1);
    const axes = [];
    let prev = r.points[0];
    for (const p of add) { axes.push(Math.abs(p.y - prev.y) < 0.01 ? "h" : "v"); prev = p; }
    if (!add.length) continue;
    if (!d.points.length && axes[0] === "h" && Math.abs(start.y - add[0].y) > 0.01) continue;
    const shortSeg = [start, ...add].some((p, i, a) => i > 0 && Math.hypot(p.x - a[i - 1].x, p.y - a[i - 1].y) < ARROWDRAW_MIN_SEG - 0.5);
    if (shortSeg) continue;
    return { S, add, axes };
  }
  return null;
}

// 最後の点から、終点のボックス T までを、ボックスを避けて引いた完成形の経路
function arrowDrawDetourToBox(d, T) {
  const from = state.nodes.find(n => n.id === d.fromId);
  if (!from || !T || T.id === from.id || !d.points.length) return null;
  const start = d.points[d.points.length - 1];
  const dirs = d.axes[d.axes.length - 1] === "h" ? [{ dx: 0, dy: 1 }, { dx: 0, dy: -1 }] : [{ dx: 1, dy: 0 }, { dx: -1, dy: 0 }];
  const M = ANCHOR_EDGE_MARGIN, OUT = 12;
  const blockedFace = arrowBoxBlockedFace(T);
  const goals = [];
  const clampv = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  for (const face of ["left", "right", "top", "bottom"]) {
    if (face === blockedFace) continue;
    const o = FACE_DIR[face];
    const vert = face === "left" || face === "right";
    const cands = vert
      ? [T.y + T.height / 2, clampv(start.y, T.y + M, T.y + T.height - M)]
      : [T.x + T.width / 2, clampv(start.x, T.x + M, T.x + T.width - M)];
    for (const c of cands) {
      const E = vert ? { x: face === "right" ? T.x + T.width : T.x, y: c } : { x: c, y: face === "bottom" ? T.y + T.height : T.y };
      goals.push({ x: E.x + o.dx * OUT, y: E.y + o.dy * OUT, E });
    }
  }
  const all = goals.map(g => g);
  const xs = [start.x, ...all.map(g => g.x)], ys = [start.y, ...all.map(g => g.y)];
  const bounds = { x1: Math.min(...xs), x2: Math.max(...xs), y1: Math.min(...ys), y2: Math.max(...ys) };
  const obs = arrowDetourObstacles(d, null, bounds);
  for (const margin of [4, 10]) {
    const r = arrowDetourSearch(start, dirs, goals, obs, margin, arrowDrawOwnSegs(d, d.S));
    if (!r) continue;
    const route = simplifyOrthogonalPoints([d.S, ...d.points, ...r.points.slice(1), r.goal.E]);
    if (!endIsValid(from, route) || !endIsValid(T, route.slice().reverse())) continue;
    let short = false;
    for (let i = 1; i < route.length - 1; i++) if (Math.hypot(route[i + 1].x - route[i].x, route[i + 1].y - route[i].y) < ARROWDRAW_MIN_SEG - 0.5) short = true;
    if (short || !routeIsClean(route)) continue;
    return route;
  }
  return null;
}


/* ---------- クリックした場所に出る「貼り付け」ボタン ----------
   何かをコピーしたあと、空白をクリックするとその場所に「貼り付け」が出る。
   押すか Ctrl＋V を押すと、クリックした場所に貼り付く（PowerPoint・Miroと同じ）。
   クリックしていなければ、コピーした場所から少しずらして貼る。 */
function hasClipPayload() {
  return !!(lastClipPayload || readStashedClipPayload());
}

function hidePasteFloat() {
  const b = document.getElementById("pasteFloat");
  if (b) b.hidden = true;
}

(function() {
  let down = null;
  canvas.addEventListener("pointerdown", function(e) {
    down = { x: e.clientX, y: e.clientY, button: e.button };
    hidePasteFloat();
  });
  canvas.addEventListener("pointerup", function(e) {
    const d = down; down = null;
    if (!d || d.button !== 0) return;
    // コピーしたあとの「次のクリック」だけが対象。空白でもそれ以外でも、このクリックで権利を使い切る
    const armed = pasteFloatArmed;
    pasteFloatArmed = false;
    if (!armed) return;
    if (Math.abs(e.clientX - d.x) > 4 || Math.abs(e.clientY - d.y) > 4) return; // ドラッグは対象外
    if (!hasClipPayload()) return;
    if (!isInPaper(screenToWorld(e.clientX, e.clientY))) return; // 用紙の外には貼り付けられない
    if (state.arrowDraw || state.arrowBoxArmed || state.bendPointMode || isHandActive()) return;
    const pos = screenToWorld(e.clientX, e.clientY);
    if (getNodeAt(pos.x, pos.y) || getEdgeAt(pos.x, pos.y)) return; // 空白だけ
    pasteAnchor = pos;
    const rect = canvas.getBoundingClientRect();
    const b = document.getElementById("pasteFloat");
    const wsRect = b.parentElement.getBoundingClientRect();
    b.hidden = false;
    const w = b.offsetWidth, h = b.offsetHeight;
    let left = e.clientX - wsRect.left + 8, top = e.clientY - wsRect.top + 8;
    left = Math.max(4, Math.min(left, wsRect.width - w - 4));
    top = Math.max(4, Math.min(top, wsRect.height - h - 4));
    b.style.left = left + "px";
    b.style.top = top + "px";
  });
  window.addEventListener("keydown", function(e) {
    if (e.key === "Escape") hidePasteFloat();
  });
})();
