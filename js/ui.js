/* ui.js — モーダル・トースト・サイドパネルなどのUI更新 */

/* =========================================================
   Modal
   ========================================================= */

// 現在「入力中の文字に適用する色」として選ばれている色（無ければnull）
let activeTextColor = null;

function openModal() {
  document.getElementById("textModal").classList.add("show");

  setTimeout(() => {
    document.getElementById("nodeTextInput").focus();
  }, 50);
}

function closeModal() {
  document.getElementById("textModal").classList.remove("show");
  state.modalMode = null;
  state.editingNodeId = null;
  state.pendingNodePosition = null;
  state.pendingArrowBox = null;
  activeTextColor = null;
  updateColorButtonStates();
}

function updateColorButtonStates() {
  document.getElementById("colorRedBtn").classList.toggle("active", activeTextColor === "#e04b4b");
  document.getElementById("colorBlueBtn").classList.toggle("active", activeTextColor === "#3b6fe0");
}

// 選択範囲があればその部分だけ、無ければこれから入力する文字の色を
// 指定した色に切り替える。すでにその色が有効なら黒に戻す（解除）。
function toggleTextColor(color) {
  const editor = document.getElementById("nodeTextInput");
  editor.focus();

  const willActivate = activeTextColor !== color;
  const newColor = willActivate ? color : "#000000";

  try {
    document.execCommand("styleWithCSS", false, true);
  } catch (err) {
    // 対応していないブラウザでも致命的ではないので無視する
  }

  document.execCommand("foreColor", false, newColor);

  activeTextColor = willActivate ? color : null;
  updateColorButtonStates();
}

// node.text と node.colorRuns から、色付きのcontenteditable用HTMLを組み立てる
function buildEditorHTML(text, colorRuns) {
  const sortedRuns = (colorRuns || []).slice().sort((a, b) => a.start - b.start);
  let html = "";
  let pos = 0;

  function appendPlain(str) {
    html += escapeHTML(str).replace(/\n/g, "<br>");
  }

  sortedRuns.forEach(run => {
    if (run.start > pos) appendPlain(text.slice(pos, run.start));
    const seg = text.slice(run.start, run.end);
    html += `<span style="color:${run.color}">${escapeHTML(seg).replace(/\n/g, "<br>")}</span>`;
    pos = run.end;
  });

  if (pos < text.length) appendPlain(text.slice(pos));

  return html;
}

// contenteditableの中身を、プレーンテキストと色範囲（colorRuns）に分解する
function extractRichText(editorEl) {
  let text = "";
  const runs = [];

  function normalizeColor(color) {
    return (color || "").trim();
  }

  function walk(node, inheritedColor) {
    if (node.nodeType === Node.TEXT_NODE) {
      const start = text.length;
      text += node.textContent;

      if (inheritedColor && !isBlack(inheritedColor)) {
        runs.push({ start, end: text.length, color: normalizeColor(inheritedColor) });
      }
      return;
    }

    if (node.nodeName === "BR") {
      text += "\n";
      return;
    }

    let color = inheritedColor;

    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.style && node.style.color) color = node.style.color;
      const fontColorAttr = node.getAttribute && node.getAttribute("color");
      if (fontColorAttr) color = fontColorAttr;

      // <div>は、contenteditableで改行のたびに作られることが多い要素。
      // 直前に何か文字があれば改行として扱う。
      if ((node.nodeName === "DIV" || node.nodeName === "P") && text.length > 0) {
        text += "\n";
      }
    }

    node.childNodes.forEach(child => walk(child, color));
  }

  function isBlack(color) {
    const c = color.replace(/\s/g, "").toLowerCase();
    return c === "#000000" || c === "rgb(0,0,0)" || c === "black";
  }

  editorEl.childNodes.forEach(child => walk(child, null));

  return { text, runs: mergeAdjacentRuns(runs) };
}

// 隣り合う同じ色のrunを1つにまとめる
function mergeAdjacentRuns(runs) {
  const sorted = runs.slice().sort((a, b) => a.start - b.start);
  const merged = [];

  sorted.forEach(run => {
    const last = merged[merged.length - 1];
    if (last && last.color === run.color && last.end >= run.start) {
      last.end = Math.max(last.end, run.end);
    } else {
      merged.push({ ...run });
    }
  });

  return merged;
}

// 前後の空白・改行を取り除きつつ、colorRunsのオフセットもずらす
function trimWithRuns(text, runs) {
  const leadingMatch = text.match(/^\s+/);
  const leadingLen = leadingMatch ? leadingMatch[0].length : 0;
  const trimmedText = text.trim();

  const newRuns = (runs || [])
    .map(r => ({
      start: Math.max(0, r.start - leadingLen),
      end: Math.max(0, r.end - leadingLen),
      color: r.color
    }))
    .map(r => ({
      start: Math.min(r.start, trimmedText.length),
      end: Math.min(r.end, trimmedText.length),
      color: r.color
    }))
    .filter(r => r.end > r.start);

  return { text: trimmedText, runs: newRuns };
}

function confirmModal() {
  const editor = document.getElementById("nodeTextInput");
  const extracted = extractRichText(editor);
  const { text, runs } = trimWithRuns(extracted.text, extracted.runs);

  if (!text) {
    showToast("文字を入力してください");
    return;
  }

  if (state.modalMode === "create") {
    const pos = state.pendingNodePosition;
    // 矢印付きボックスは、文字を確定したあと、矢印の相手のボックスを選んでもらう
    if (state.pendingArrowBox) {
      state.arrowBoxPick = { pos, text, runs };
      closeModal();
      updateToolButtons();
      const bn = document.getElementById("arrowPickBanner");
      if (bn) bn.classList.add("show");
      canvas.style.cursor = "crosshair";
      return;
    }
    addNode(pos.x, pos.y, text, runs);
  }

  if (state.modalMode === "edit") {
    const node = state.nodes.find(n => n.id === state.editingNodeId);

    if (node) {
      resizeNodeToText(node, text, false, runs);
      saveHistory();
      updateUI();
      draw();
    }
  }

  closeModal();
}

/* =========================================================
   UI
   ========================================================= */

function updateUI() {
  if (typeof updateDashedButton === "function") updateDashedButton();
  document.getElementById("nodeCount").textContent =
    "ボックス " + state.nodes.length;

  document.getElementById("edgeCount").textContent =
    "矢印 " + state.edges.length;

  updateFontSizeInfo();
  updateSelectionInfo();
  if (typeof updateContextBar === "function") updateContextBar();

  const hasSelection = state.selectedNodeIds.length > 0;
  document.getElementById("deleteBtn").disabled = !hasSelection &&
    !state.selectedEdgeIds.length;

  renderProblemList();
}

// 画面左上の案内：ボックスを1つ選んでいるときは矢印の作り方、それ以外はボックスの作り方
function updateSelectionInfo() {
  const info = document.getElementById("selectionInfo");
  if (!info) return;
  const count = state.selectedNodeIds.length, edgeCount = state.selectedEdgeIds.length;
  if (layoutPrepActive) {
    // クリックで選択が増えるだけ（矢印は作られない）
    info.textContent = "動かしたくないボックスを選んでください";
  } else if (state.tool === "hand") {
    info.textContent = "ドラッグで画面を移動";
  } else if (count > 1) {
    info.textContent = count + "個選択中：ドラッグでまとめて移動";
  } else if (count + edgeCount > 1) {
    info.textContent = (count ? "ボックス1個と" : "") + "矢印" + edgeCount + "本を選択中";
  } else if (count === 1) {
    info.textContent = "別のボックスをクリックすると矢印作成";
  } else {
    info.textContent = "ダブルクリックでボックス作成";
  }
}

function renderProblemList() {
  const query = document.getElementById("problemSearch")
    .value
    .trim()
    .toLowerCase();

  const list = document.getElementById("problemList");
  list.innerHTML = "";

  const filtered = nursingProblems.filter(p =>
    p.name.toLowerCase().includes(query) ||
    p.category.toLowerCase().includes(query)
  );

  filtered.forEach(problem => {
    const button = document.createElement("button");
    button.className = "problem-item";

    button.innerHTML = `
      <span class="star ${problem.star ? "" : "empty"}">
        ${problem.star ? "★" : "☆"}
      </span>
      <span>${escapeHTML(problem.name)}</span>
      <span class="problem-category">${escapeHTML(problem.category)}</span>
    `;

    button.addEventListener("click", () => {
      const center = getCanvasCenterWorld();
      addNode(center.x, center.y, problem.name);
      showToast(`「${problem.name}」を追加しました`);
    });

    list.appendChild(button);
  });
}

function getCanvasCenterWorld() {
  const rect = canvas.getBoundingClientRect();

  return screenToWorld(
    rect.left + rect.width / 2,
    rect.top + rect.height / 2
  );
}

function escapeHTML(str) {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showToast(message) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.add("show");

  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.classList.remove("show");
  }, 2200);
}

// フッターに文字サイズを表示する：全ボックスと、選択中のボックス。
// 文字サイズは px で表示する（「文字サイズ変更」で入力する単位と同じ）。
function formatFontSizeRange(nodes) {
  if (!nodes.length) return "-";
  const sizes = nodes.map(n => nodeFontSizeOf(n));
  const lo = Math.min(...sizes), hi = Math.max(...sizes);
  return Math.abs(hi - lo) < 0.05
    ? formatPx(lo) + "px"
    : formatPx(lo) + "〜" + formatPx(hi) + "px";
}

function updateFontSizeInfo() {
  const all = document.getElementById("fontSizeAll");
  const sel = document.getElementById("fontSizeSel");
  if (!all || !sel) return;
  all.textContent = "文字 " + formatFontSizeRange(state.nodes);
  const selected = state.nodes.filter(n => state.selectedNodeIds.includes(n.id));
  sel.textContent = selected.length
    ? "選択中の文字 " + formatFontSizeRange(selected)
    : "";
}
