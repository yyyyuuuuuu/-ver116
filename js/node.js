/* node.js — ボックス（ノード）の生成・編集・削除・サイズ自動計算 */

/* =========================================================
   ボックスのサイズ（文字に合わせて自動計算する）

   ズーム時は canvas 全体を ctx.scale() で拡大縮小しているため、
   ここで決めたワールド座標上のサイズ・フォントサイズがそのまま
   ボックスと文字を「同じ比率で」拡大縮小する。
   （フォントサイズだけを 1/zoom するような補正はしない）
   ========================================================= */

const NODE_FONT_SIZE = 14;
const NODE_FONT_WEIGHT = "500";
const NODE_LINE_HEIGHT = 17;
const NODE_PADDING_X = 2.5;
const NODE_PADDING_Y = 0.25; // 箱の上下の辺から文字までの余白（以前は2。約半分の見た目の余白に）
const NODE_MIN_WIDTH = 30;
const NODE_MIN_HEIGHT = NODE_LINE_HEIGHT + NODE_PADDING_Y * 2; // 1行分の自然な高さと一致させる
const NODE_MAX_WIDTH = 220;

// 後方互換のため、等倍（scale=1）のフォント文字列も残しておく
const NODE_FONT = NODE_FONT_WEIGHT + " " + NODE_FONT_SIZE + "px sans-serif";

function nodeFontString(scale) {
  return NODE_FONT_WEIGHT + " " + (NODE_FONT_SIZE * (scale || 1)) + "px sans-serif";
}

/* =========================================================
   テキスト計測 / ボックスの自動サイズ

   scale を渡すと、文字サイズ・余白・最大幅などをまとめて
   その倍率で計算する（ボックスと文字を一緒に拡大縮小する機能で使う）。
   ========================================================= */

// 折り返した各行が、元のテキストの何文字目から何文字目に対応するか
// （lineOffsets）も一緒に返す。文字の色付け（colorRuns）を
// 折り返し後の行に正しく反映させるために使う。
function measureNodeLinesDetailed(text, scale) {
  const s = scale || 1;
  ctx.font = nodeFontString(s);

  const maxTextWidth = NODE_MAX_WIDTH * s - NODE_PADDING_X * s * 2;
  const rawLines = text.split("\n");
  const lines = [];
  const lineOffsets = [];
  let absOffset = 0;

  rawLines.forEach((raw, rawIndex) => {
    if (raw === "") {
      lines.push("");
      lineOffsets.push([absOffset, absOffset]);
    } else {
      let current = "";
      let currentStart = absOffset;

      for (const ch of raw) {
        const testLine = current + ch;

        if (current !== "" && ctx.measureText(testLine).width > maxTextWidth) {
          lines.push(current);
          lineOffsets.push([currentStart, currentStart + current.length]);
          currentStart = currentStart + current.length;
          current = ch;
        } else {
          current = testLine;
        }

        absOffset++;
      }

      if (current) {
        lines.push(current);
        lineOffsets.push([currentStart, currentStart + current.length]);
      }
    }

    if (rawIndex < rawLines.length - 1) {
      absOffset++; // 改行文字の分
    }
  });

  return {
    lines: lines.length ? lines : [""],
    lineOffsets: lineOffsets.length ? lineOffsets : [[0, 0]]
  };
}

function measureNodeLines(text, scale) {
  return measureNodeLinesDetailed(text, scale).lines;
}

function calcNodeSize(text, scale) {
  const s = scale || 1;
  const detailed = measureNodeLinesDetailed(text, s);
  const lines = detailed.lines;

  ctx.font = nodeFontString(s);
  const textWidth = Math.max(
    ...lines.map(line => ctx.measureText(line).width)
  );

  const width = Math.min(
    NODE_MAX_WIDTH * s,
    Math.max(NODE_MIN_WIDTH * s, Math.ceil(textWidth) + NODE_PADDING_X * s * 2)
  );

  const height = Math.max(
    NODE_MIN_HEIGHT * s,
    lines.length * NODE_LINE_HEIGHT * s + NODE_PADDING_Y * s * 2
  );

  return { width, height, lines, lineOffsets: detailed.lineOffsets };
}

/* =========================================================
   Node / Edge 操作
   ========================================================= */

function addNode(x, y, text = "新しい項目", colorRuns) {
  const scale = currentTextScale();
  const size = calcNodeSize(text, scale);

  const node = {
    id: "node-" + nodeIdCounter++,
    x: x - size.width / 2,
    y: y - size.height / 2,
    width: size.width,
    height: size.height,
    text,
    lines: size.lines,
    lineOffsets: size.lineOffsets,
    colorRuns: colorRuns || [],
    scale,
    category: "default",
    fixed: false,
    rounded: false, // 基本は四角。丸角は選択制。
    color: "#ffffff"
  };

  // 既存のボックスと重なる位置に作られた場合は、重ならない位置まで押し出す
  clampNodeIntoPage(node);
  resolveNodeConstraints(node, state.nodes);

  state.nodes.push(node);
  state.selectedNodeIds = [node.id];

  saveHistory();
  updateUI();
  draw();

  return node;
}

function resizeNodeToText(node, text, skipOverlapResolution, colorRuns) {
  const center = getNodeCenter(node);
  const size = calcNodeSize(text, node.scale || 1);

  node.text = text;
  node.lines = size.lines;
  node.lineOffsets = size.lineOffsets;
  if (colorRuns !== undefined) node.colorRuns = colorRuns;
  else if (!node.colorRuns) node.colorRuns = [];
  node.width = size.width;
  node.height = size.height;
  node.x = center.x - size.width / 2;
  node.y = center.y - size.height / 2;
  clampNodeIntoPage(node);

  if (skipOverlapResolution) return;

  resolveNodeConstraints(node, state.nodes.filter(n => n.id !== node.id));
  resolveAllNodesVsEdges();
  enforceAllMinimumEdgeLengths();
}

/* =========================================================
   拡大縮小（ボックス＋文字をまとめて）

   1つだけ選択している場合はその場で（中心位置を保ったまま）
   拡大縮小する。複数選択している場合は、選択範囲全体の
   中心を基準に、サイズだけでなく相対的な位置関係も
   まとめて拡大縮小する（グループのリサイズと同じ考え方）。
   ========================================================= */

const NODE_SCALE_MIN = 0.4;
const NODE_SCALE_MAX = 3;
const NODE_SCALE_STEP = 1.15; // ボタン1回あたりの倍率

function scaleNodeInPlace(node, factor) {
  const center = getNodeCenter(node);
  const newScale = Math.max(
    NODE_SCALE_MIN,
    Math.min(NODE_SCALE_MAX, (node.scale || 1) * factor)
  );
  const size = calcNodeSize(node.text, newScale);

  node.scale = newScale;
  node.lines = size.lines;
  node.lineOffsets = size.lineOffsets;
  node.width = size.width;
  node.height = size.height;
  node.x = center.x - size.width / 2;
  node.y = center.y - size.height / 2;
  clampNodeIntoPage(node);
}

function scaleNodesAsGroup(nodes, factor, centerPoint) {
  nodes.forEach(node => {
    const oldCenter = getNodeCenter(node);
    const newScale = Math.max(
      NODE_SCALE_MIN,
      Math.min(NODE_SCALE_MAX, (node.scale || 1) * factor)
    );
    const size = calcNodeSize(node.text, newScale);

    // 拡大縮小の中心（選択範囲全体の中心）からの距離も、
    // 同じ倍率で伸び縮みさせる → 箱同士の相対配置ごと拡大縮小される
    const newCenterX = centerPoint.x + (oldCenter.x - centerPoint.x) * factor;
    const newCenterY = centerPoint.y + (oldCenter.y - centerPoint.y) * factor;

    node.scale = newScale;
    node.lines = size.lines;
    node.lineOffsets = size.lineOffsets;
    node.width = size.width;
    node.height = size.height;
    node.x = newCenterX - size.width / 2;
    node.y = newCenterY - size.height / 2;
    clampNodeIntoPage(node);
  });
}

function scaleSelection(factor) {
  if (state.selectedNodeIds.length === 0) {
    showToast("拡大縮小するボックスを選択してください");
    return;
  }

  const nodes = state.nodes.filter(
    n => state.selectedNodeIds.includes(n.id) && !n.fixed
  );

  if (nodes.length === 0) {
    showToast("固定されているため変更できません");
    return;
  }

  if (nodes.length === 1) {
    scaleNodeInPlace(nodes[0], factor);
  } else {
    const minX = Math.min(...nodes.map(n => n.x));
    const minY = Math.min(...nodes.map(n => n.y));
    const maxX = Math.max(...nodes.map(n => n.x + n.width));
    const maxY = Math.max(...nodes.map(n => n.y + n.height));

    const centerPoint = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    scaleNodesAsGroup(nodes, factor, centerPoint);
  }

  nodes.forEach(node => {
    resolveNodeConstraints(node, state.nodes.filter(n => n.id !== node.id));
  });
  resolveAllNodesVsEdges();
  enforceAllMinimumEdgeLengths();

  saveHistory();
  updateUI();
  draw();
  showToast(factor > 1 ? "拡大しました" : "縮小しました");
}

function editNode(node) {
  state.modalMode = "edit";
  state.editingNodeId = node.id;

  document.getElementById("modalTitle").textContent = "ボックスの文字を編集";
  document.getElementById("nodeTextInput").innerHTML = buildEditorHTML(node.text, node.colorRuns);

  openModal();
}

function deleteSelected() {
  const selectedIds = new Set(state.selectedNodeIds);

  // 選んだ矢印を消す（選んだボックスの間の矢印は、下でボックスといっしょに消える）
  const edgeIds = new Set(state.edges
    .filter(e => state.selectedEdgeIds.includes(e.id) && !isEdgeBetweenSelected(e)).map(e => e.id));
  state.edges = state.edges.filter(e => !edgeIds.has(e.id));
  if (selectedIds.size === 0 && edgeIds.size) {
    state.selectedEdgeId = null;
    saveHistory();
    updateUI();
    draw();
    showToast(edgeIds.size > 1 ? edgeIds.size + "本の矢印を削除しました" : "矢印を削除しました");
    return;
  }

  if (selectedIds.size === 0) {
    showToast("削除する項目を選択してください");
    return;
  }

  // 消すボックスを1つずつ「抜いて」、そのボックスにつながっていた
  // 手前のボックスと先のボックスを矢印でつなぎ直す（A→X→B で X を消したら A→B）
  let bridged = 0;
  const exists = (f, t) => state.edges.some(e => e.from === f && e.to === t);
  state.nodes.filter(n => selectedIds.has(n.id)).forEach(n => {
    const incoming = state.edges.filter(e => e.to === n.id && e.from !== n.id);
    const outgoing = state.edges.filter(e => e.from === n.id && e.to !== n.id);
    state.edges = state.edges.filter(e => e.from !== n.id && e.to !== n.id);
    incoming.forEach(i => outgoing.forEach(o => {
      if (i.from === o.to) return;                 // 自分自身につながってしまう
      if (exists(i.from, o.to) || exists(o.to, i.from)) return; // すでにつながっている
      state.edges.push({
        id: "edge-" + edgeIdCounter++,
        from: i.from,
        to: o.to,
        dashed: !!(i.dashed || o.dashed),
        label: ""
      });
      bridged++;
    }));
  });

  state.nodes = state.nodes.filter(n => !selectedIds.has(n.id));
  // 消したボックスにつながったまま残った矢印の保険
  const alive = new Set(state.nodes.map(n => n.id));
  state.edges = state.edges.filter(e => alive.has(e.from) && alive.has(e.to));

  state.selectedNodeIds = [];

  saveHistory();
  updateUI();
  draw();
  showToast(bridged ? "削除しました（前後のボックスを矢印でつなぎ直しました）" : "削除しました");
}

function toggleFixedSelected() {
  if (state.selectedNodeIds.length === 0) {
    showToast("固定するボックスを選択してください");
    return;
  }

  state.selectedNodeIds.forEach(id => {
    const node = state.nodes.find(n => n.id === id);
    if (node) node.fixed = !node.fixed;
  });

  saveHistory();
  updateUI();
  draw();
  showToast("固定状態を変更しました");
}

function toggleRoundedSelected() {
  if (state.selectedNodeIds.length === 0) {
    showToast("角丸にするボックスを選択してください");
    return;
  }

  state.selectedNodeIds.forEach(id => {
    const node = state.nodes.find(n => n.id === id);
    if (node) node.rounded = !node.rounded;
  });

  saveHistory();
  updateUI();
  draw();
  showToast("ボックスの形を変更しました");
}

/* =========================================================
   Group
   ========================================================= */

function createGroupFromSelection() {
  const selected = state.nodes.filter(n =>
    state.selectedNodeIds.includes(n.id)
  );

  if (selected.length < 2) {
    showToast("グループ化するボックスを2つ以上選択してください");
    return;
  }

  const padding = 30;

  const minX = Math.min(...selected.map(n => n.x)) - padding;
  const minY = Math.min(...selected.map(n => n.y)) - padding;
  const maxX = Math.max(...selected.map(n => n.x + n.width)) + padding;
  const maxY = Math.max(...selected.map(n => n.y + n.height)) + padding;

  state.groups.push({
    id: "group-" + groupIdCounter++,
    x: minX,
    y: minY,
    width: maxX - minX,
    height: maxY - minY,
    fixed: false,
    nodeIds: selected.map(n => n.id)
  });

  saveHistory();
  draw();
  showToast("グループを作成しました");
}


/* =========================================================
   文字サイズだけを変える（ボックスは文字に合わせて大きさが変わり、
   ボックスの中心位置は動かさない。「サイズ拡大／縮小」と違い、
   複数のボックスの間隔・配置はそのまま）
   ========================================================= */

function nodeFontSizeOf(node) {
  return NODE_FONT_SIZE * (node.scale || 1);
}

// nodes の文字サイズを、sizeFor(node) が返す値（px）にそろえる
function applyFontSizes(nodes, sizeFor) {
  const targets = nodes.filter(n => !n.fixed);
  if (!targets.length) {
    showToast("変更できるボックスがありません（固定されているものは変更できません）");
    return false;
  }

  // 矢印の形は変えず、ボックスにつながるように端だけ伸び縮みさせる
  const snap = snapshotEdgesForResize(new Set(targets.map(n => n.id)));

  let grows = false;

  targets.forEach(node => {
    const wanted = sizeFor(node);
    const factor = (wanted / NODE_FONT_SIZE) / (node.scale || 1);
    if (factor > 1.0001) grows = true;
    scaleNodeInPlace(node, factor);
  });

  if (grows) {
    // 大きくするとき：ボックスのサイズだけを変える。ボックスの押し出しも矢印の引き直しもしない
    // （ボックスどうしが重なったり、矢印がボックスの下を通ったりしてもそのままにする）
    const notFrozen = freezeEdgeRoutes();
    refitEdgesAfterResize(snap.filter(sn => notFrozen.has(sn.id)));
  } else {
    refitEdgesAfterResize(snap);
  }

  saveHistory();
  updateUI();
  draw();
  return true;
}

// 新しく作るボックスの文字の倍率：いま図の中で一番多く使われている文字サイズに合わせる
function currentTextScale() {
  if (!state.nodes.length) return 1;
  const count = new Map();
  for (const n of state.nodes) {
    const k = Math.round((n.scale || 1) * 1000) / 1000;
    const cur = count.get(k) || { c: 0, scale: n.scale || 1 };
    cur.c++;
    count.set(k, cur);
  }
  let best = 1, bc = 0;
  for (const v of count.values()) if (v.c > bc) { best = v.scale; bc = v.c; }
  return best;
}

// 文字サイズ変更の画面：対象（ボックスのみ／矢印付きボックスのみ／全て）と大きさ（px）を指定する
const FONT_SIZE_MIN_PX = Math.round(NODE_FONT_SIZE * NODE_SCALE_MIN * 10) / 10;
const FONT_SIZE_MAX_PX = Math.round(NODE_FONT_SIZE * NODE_SCALE_MAX * 10) / 10;

function formatPx(px) { return (Math.round(px * 10) / 10).toString(); }

function fontTargetNodes(target) {
  if (target === "arrowBox") return state.nodes.filter(n => n.arrowBox);
  if (target === "box") return state.nodes.filter(n => !n.arrowBox);
  return state.nodes.slice();
}

function selectedFontTarget() {
  const r = document.querySelector('input[name="fontTarget"]:checked');
  return r ? r.value : "all";
}

// 対象を切り替えたとき：現在の文字サイズを表示し、入力欄に今の大きさを入れる
function refreshFontSizeModal() {
  const nodes = fontTargetNodes(selectedFontTarget());
  const info = document.getElementById("fontTargetInfo");
  const input = document.getElementById("fontSizePxInput");
  if (!nodes.length) {
    info.textContent = "対象のボックスがありません";
  } else {
    info.textContent = "現在の文字サイズ：" + formatFontSizeRange(nodes);
    input.value = formatPx(nodeFontSizeOf(nodes[0]));
  }
}

function openFontSizeModal() {
  if (!state.nodes.length) {
    showToast("ボックスがありません");
    return;
  }
  const input = document.getElementById("fontSizePxInput");
  input.min = FONT_SIZE_MIN_PX;
  input.max = FONT_SIZE_MAX_PX;
  document.getElementById("fontSizeRangeInfo").textContent =
    FONT_SIZE_MIN_PX + "〜" + FONT_SIZE_MAX_PX + "px で入力してください（標準は" + NODE_FONT_SIZE + "px）";
  refreshFontSizeModal();
  document.getElementById("fontSizeModal").classList.add("show");
  input.focus();
  input.select();
}

function closeFontSizeModal() {
  document.getElementById("fontSizeModal").classList.remove("show");
}

function applyFontSizeModal() {
  const target = selectedFontTarget();
  const nodes = fontTargetNodes(target);
  if (!nodes.length) {
    showToast("対象のボックスがありません");
    return;
  }
  const v = parseFloat(String(document.getElementById("fontSizePxInput").value).replace(/[^0-9.]/g, ""));
  if (!isFinite(v) || v <= 0) {
    showToast("文字サイズを数字（px）で入力してください");
    return;
  }
  const px = Math.max(FONT_SIZE_MIN_PX, Math.min(FONT_SIZE_MAX_PX, v));
  closeFontSizeModal();
  showToast("文字サイズを変更しています…");
  // 先に画面を閉じて「変更しています」を表示してから計算する（大きい図では少し時間がかかるため）
  setTimeout(() => {
    if (applyFontSizes(nodes, () => px)) {
      const label = target === "box" ? "ボックス" : target === "arrowBox" ? "矢印付きボックス" : "すべてのボックス";
      showToast(label + "の文字サイズを" + formatPx(px) + "pxにしました");
    }
  }, 50);
}
