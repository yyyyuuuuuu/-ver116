/* main.js — ツールバーのイベント登録と初期化（最後に読み込む） */

/* =========================================================
   Event Listeners
   ========================================================= */

// 矢印を作っている間は、「戻す」「削除」も、キーボードと同じく1つ前に戻す動き
// （切り替えポイント → 始点のボックス → 矢印を作るモード、の順に1つずつ戻る）
document.getElementById("undoBtn")
  .addEventListener("click", () => { if (state.arrowDraw) undoArrowDrawPoint(); else undo(); });

document.getElementById("redoBtn")
  .addEventListener("click", redo);

document.getElementById("deleteBtn")
  .addEventListener("click", () => { if (state.arrowDraw) undoArrowDrawPoint(); else deleteSelected(); });

// 全消去：確認の画面（PDF保存の画面と同じ見た目）を画面の中央に出す
function openClearModal() {
  if (state.nodes.length === 0) return;
  document.getElementById("clearModal").classList.add("show");
  document.getElementById("clearCancelBtn").focus(); // 間違えてEnterを押しても消えないよう、キャンセル側に合わせる
}

function closeClearModal() {
  document.getElementById("clearModal").classList.remove("show");
}

function clearAll() {
  closeClearModal();
  if (state.nodes.length === 0) return;
  state.nodes = [];
  state.edges = [];
  state.groups = [];
  state.selectedNodeIds = [];
  state.selectedEdgeId = null;
  saveHistory();
  updateUI();
  draw();
  showToast("全消去しました");
}

document.getElementById("clearBtn").addEventListener("click", openClearModal);
document.getElementById("clearCancelBtn").addEventListener("click", closeClearModal);
document.getElementById("clearConfirmBtn").addEventListener("click", clearAll);
document.getElementById("clearModal").addEventListener("click", (e) => {
  if (e.target.id === "clearModal") closeClearModal();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.getElementById("clearModal").classList.contains("show")) {
    closeClearModal();
  }
});

// 自動配置：いきなり動かさず、先に「動かしたくないボックス」を選んでもらう。
// 選んでいる間は複数選択モードになり、「自動配置する」を押すと、選ばなかったボックスだけを並べ直す。
let layoutPrepActive = false;
let layoutPrepPrevMulti = false;

function updateLayoutPrepText() {
  const n = state.selectedNodeIds.length;
  document.getElementById("layoutPrepText").textContent =
    "動かしたくないボックスをクリックで選んでください（選択中：" + n + "個）　始点：" + layoutRootLabel();
}

// 始点（どこから広がる図か）の表示。指定がなければ自動（矢印が入ってこない中で、一番先が長いボックス）
function layoutRootLabel() {
  const n = state.layoutRootId && state.nodes.find(x => x.id === state.layoutRootId);
  if (!n) return "自動";
  const t = String(n.text || "").replace(/\s+/g, " ").trim();
  return "「" + (t.length > 10 ? t.slice(0, 10) + "…" : t) + "」";
}

function startLayoutPrep() {
  if (state.nodes.length === 0) { showToast("ボックスがありません"); return; }
  layoutPrepActive = true;
  layoutPrepPrevMulti = state.multiSelectMode;
  state.multiSelectMode = true;
  document.getElementById("multiSelectBtn").classList.add("active");
  state.selectedNodeIds = [];
  state.selectedNodeId = null;
  document.getElementById("layoutPrepBanner").classList.add("show");
  updateLayoutPrepText();
  updateSelectionInfo();
  draw();
}

function endLayoutPrep() {
  layoutPrepActive = false;
  document.getElementById("layoutPrepBanner").classList.remove("show");
  state.multiSelectMode = layoutPrepPrevMulti;
  document.getElementById("multiSelectBtn").classList.toggle("active", state.multiSelectMode);
}

document.getElementById("autoLayoutBtn")
  .addEventListener("click", () => {
    if (layoutPrepActive) { endLayoutPrep(); return; }
    startLayoutPrep();
  });

document.getElementById("layoutPrepCancel")
  .addEventListener("click", () => { endLayoutPrep(); updateSelectionInfo(); draw(); });

document.getElementById("layoutPrepRoot")
  .addEventListener("click", () => {
    if (state.selectedNodeIds.length !== 1) {
      showToast("始点にするボックスを、1つだけ選んでから押してください");
      return;
    }
    state.layoutRootId = state.selectedNodeIds[0];
    state.selectedNodeIds = [];   // 始点にしたものは「動かさない」ではなく、上の中央へ置く
    updateLayoutPrepText();
    updateSelectionInfo();
    draw();
  });

document.getElementById("layoutPrepRun")
  .addEventListener("click", () => {
    const keep = state.selectedNodeIds.slice();
    endLayoutPrep();
    state.selectedNodeIds = [];
    state.selectedNodeId = null;
    // ボックスが多いと数秒かかるので、先に「配置中」と出してから計算を始める
    showToast("自動配置しています…（選んだ" + keep.length + "個は動かしません）");
    setTimeout(() => autoLayout(keep), 50);
  });

// 選択の数を、バナーに反映する
setInterval(() => { if (layoutPrepActive) updateLayoutPrepText(); }, 200);

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && layoutPrepActive) { endLayoutPrep(); updateSelectionInfo(); draw(); }
});

/* ボックス：ボタン → 置きたい場所（用紙の中）をクリック → 文字を入力して確定。
   用紙の外をクリックしたら、置く操作をやめる */
document.getElementById("addNodeBtn")
  .addEventListener("click", () => {
    if (state.nodeArmed) { cancelNodePlacement(); return; }
    if (state.arrowBoxArmed || state.arrowBoxPick) cancelArrowBoxPlacement();
    if (state.arrowDraw) exitArrowDraw();
    state.nodeArmed = true;
    document.getElementById("addNodeBtn").classList.add("active");
    canvas.style.cursor = "crosshair";
    showToast("置きたい場所をクリックしてください");
  });

document.getElementById("fixedBtn")
  .addEventListener("click", toggleFixedSelected);

document.getElementById("cornerBtn")
  .addEventListener("click", toggleRoundedSelected);

document.getElementById("groupBtn")
  .addEventListener("click", createGroupFromSelection);

document.getElementById("edgeStyleBtn")
  .addEventListener("click", toggleEdgeStyle);

document.getElementById("copyBtn")
  .addEventListener("click", copySelectionToClipboard);

document.getElementById("pasteFloat")
  .addEventListener("click", () => { pasteFromClipboard(); hidePasteFloat(); });

document.getElementById("selectEverythingBtn")
  .addEventListener("click", selectEverythingInPageRect);

// 文字サイズ変更：対象を選び、px で入力する画面
document.getElementById("fontSizeBtn").addEventListener("click", openFontSizeModal);
document.getElementById("fontSizeCancelBtn").addEventListener("click", closeFontSizeModal);
document.getElementById("fontSizeApplyBtn").addEventListener("click", applyFontSizeModal);
document.querySelectorAll('input[name="fontTarget"]').forEach(r =>
  r.addEventListener("change", refreshFontSizeModal));
document.getElementById("fontSizeModal").addEventListener("click", (e) => {
  if (e.target.id === "fontSizeModal") closeFontSizeModal();
});
document.getElementById("fontSizePxInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); applyFontSizeModal(); }
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.getElementById("fontSizeModal").classList.contains("show")) {
    closeFontSizeModal();
  }
});

document.getElementById("selectPageRectBtn")
  .addEventListener("click", selectAllInPageRect);

document.getElementById("edgeDashedBtn")
  .addEventListener("click", toggleSelectedEdgeDashed);

document.getElementById("reverseEdgeBtn")
  .addEventListener("click", reverseSelectedEdge);

document.getElementById("edgeDashedCbBtn")
  .addEventListener("click", toggleSelectedEdgeDashed);

document.getElementById("rangeMoveBtn")
  .addEventListener("click", toggleRangeMoveMode);

document.getElementById("bendPointBtn")
  .addEventListener("click", toggleBendPointMode);

document.getElementById("multiSelectBtn")
  .addEventListener("click", function() {
    state.multiSelectMode = !state.multiSelectMode;
    this.classList.toggle("active", state.multiSelectMode);
    showToast(state.multiSelectMode
      ? "複数選択モード：ボックスをクリックするたびに選択に追加／解除します（もう一度ボタンを押すと解除）"
      : "複数選択モードを解除しました");
    updateSelectionInfo();
    draw();
  });

document.getElementById("boxFramesBtn")
  .addEventListener("click", function() {
    state.showBoxFrames = !state.showBoxFrames;
    this.classList.toggle("active", state.showBoxFrames);
    draw();
  });

document.getElementById("drawArrowBtn")
  .addEventListener("click", toggleArrowDraw);

document.getElementById("saveJsonBtn")
  .addEventListener("click", exportJSON);

document.getElementById("loadJsonBtn")
  .addEventListener("click", () => {
    document.getElementById("jsonFileInput").click();
  });

document.getElementById("jsonFileInput")
  .addEventListener("change", (e) => {
    if (e.target.files[0]) {
      importJSON(e.target.files[0]);
      e.target.value = "";
    }
  });

document.getElementById("pdfBtn")
  .addEventListener("click", openPdfSaveModal);

document.getElementById("pdfOverwriteBtn")
  .addEventListener("click", overwritePdf);

document.getElementById("pdfCancelBtn")
  .addEventListener("click", closePdfSaveModal);

document.getElementById("pdfSaveBtn")
  .addEventListener("click", confirmPdfSave);

document.getElementById("pdfModal")
  .addEventListener("click", (e) => {
    if (e.target.id === "pdfModal") closePdfSaveModal();
  });

document.getElementById("pdfFileNameInput")
  .addEventListener("keydown", (e) => {
    // 日本語入力の変換中（確定前）のEnterは、文字の確定に使うだけ。保存はしない
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      confirmPdfSave();
    }
    if (e.key === "Escape") {
      closePdfSaveModal();
    }
  });

// 使い方ガイド：ボタンで開き、「閉じる」・背景クリック・Escで閉じる
function openGuide() { document.getElementById("guideModal").classList.add("show"); }
function closeGuide() { document.getElementById("guideModal").classList.remove("show"); }
document.getElementById("guideBtn").addEventListener("click", openGuide);
document.getElementById("guideCloseBtn").addEventListener("click", closeGuide);
document.getElementById("guideModal").addEventListener("click", (e) => {
  if (e.target.id === "guideModal") closeGuide();
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && document.getElementById("guideModal").classList.contains("show")) {
    closeGuide();
    e.stopPropagation();
  }
}, true);

document.getElementById("zoomInBtn")
  .addEventListener("click", () => stepZoomPercent(1));

document.getElementById("zoomOutBtn")
  .addEventListener("click", () => stepZoomPercent(-1));

document.getElementById("fitBtn")
  .addEventListener("click", showPageView);

document.getElementById("problemSearch")
  .addEventListener("input", renderProblemList);

document.getElementById("cancelModalBtn")
  .addEventListener("click", closeModal);

document.getElementById("confirmModalBtn")
  .addEventListener("click", confirmModal);

document.getElementById("colorRedBtn")
  .addEventListener("click", () => toggleTextColor("#e04b4b"));

document.getElementById("colorBlueBtn")
  .addEventListener("click", () => toggleTextColor("#3b6fe0"));

// 背景を「押し始めた場所」も背景のときだけ確定する。
// 文字をドラッグで選択していて、枠の外でマウスを離したときに
// 閉じてしまわないようにするため。
let textModalPressedOnBackdrop = false;
document.getElementById("textModal")
  .addEventListener("mousedown", (e) => {
    textModalPressedOnBackdrop = (e.target.id === "textModal");
  });
document.getElementById("textModal")
  .addEventListener("click", (e) => {
    // ボックスの外（背景）をクリックしたら、文字が入っていれば確定、
    // 空なら何も作らずに閉じる（「文字を入力してください」で居座らない）。
    if (e.target.id === "textModal" && textModalPressedOnBackdrop) {
      const ex = extractRichText(document.getElementById("nodeTextInput"));
      if (trimWithRuns(ex.text, ex.runs).text) confirmModal();
      else closeModal();
    }
    textModalPressedOnBackdrop = false;
  });

// 文字入力欄でEnterを押したとき：行の途中（後ろに文字がある位置）で
// 改行し、かつ次の行があるなら、下げた文字を「次の行の先頭」にくっつける
// （次の行が3行目に押し下げられるのを防ぐ）。
// 行の最後でのEnter（後ろに文字が無い）や、最後の行での改行は、
// 今までどおり新しい行を作る。
let mergeTailOnEnter = false;

document.getElementById("nodeTextInput")
  .addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      confirmModal();
      return;
    }

    mergeTailOnEnter = false;
    if (e.key !== "Enter" || e.shiftKey || e.altKey) return;

    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed || !sel.modify) return;

    // 今の位置から、この行の終わりまで／文書の終わりまでの文字を調べる
    sel.modify("extend", "forward", "paragraphboundary");
    const tailInLine = sel.toString();
    sel.collapseToStart();
    sel.modify("extend", "forward", "documentboundary");
    const toEnd = sel.toString();
    sel.collapseToStart();

    const hasTail = tailInLine.replace(/\n/g, "").length > 0;
    const hasNextLine = toEnd.length > tailInLine.length;
    mergeTailOnEnter = hasTail && hasNextLine;
  });

document.getElementById("nodeTextInput")
  .addEventListener("input", (e) => {
    if (!mergeTailOnEnter) return;
    if (e.inputType !== "insertParagraph" && e.inputType !== "insertLineBreak") return;
    mergeTailOnEnter = false;

    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.modify) return;

    // 改行した直後：カーソルは下げた文字の先頭にある。
    // その行の終わりまで進み、次の行との間の改行を消して1行につなげる。
    const here = sel.getRangeAt(0).cloneRange();
    sel.modify("move", "forward", "paragraphboundary");
    document.execCommand("forwardDelete");

    // カーソルは「下げた文字の先頭」に戻す
    sel.removeAllRanges();
    sel.addRange(here);
  });

window.addEventListener("resize", () => { resizeCanvas(); refitIfUntouched(); });
// 左パネルの開閉などでキャンバスの大きさが変わったときも同じ
if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => { resizeCanvas(); refitIfUntouched(); }).observe(workspace);
}

/* =========================================================
   初期化
   ========================================================= */

function init() {
  resizeCanvas();

  // 前回の自動保存があれば、その続きから始める
  const restored = loadAutosave();
  if (restored) {
    const btn = document.getElementById("edgeStyleBtn");
    if (btn) btn.textContent = state.edgeStyle === "straight" ? "📐 矢印：直線" : "📐 矢印：直角";
  }

  // 初期状態を履歴の起点にする
  state.history = [];
  state.historyIndex = -1;
  saveHistory();

  state.selectedNodeIds = [];
  updateUI();
  updateOverwriteButtonState();

  // 最初は、白い用紙（PDF出力範囲）全体が画面の中央に大きく見えるようにする
  showPageView();

  if (restored) {
    draw();
    showToast("前回の続きを復元しました（自動保存）");
  }
}

init();

/* 左のパネル（基本操作など）の表示／非表示（設定は次回も覚えておく） */
(function setupSidebarToggle() {
  const side = document.querySelector(".sidebar");
  const btn = document.getElementById("toggleSidebarBtn");
  if (!side || !btn) return;
  const KEY = "kanrizu-hide-sidebar";
  const apply = (hidden) => {
    side.classList.toggle("collapsed", hidden);
    btn.classList.toggle("active", hidden);
    // キャンバスの大きさが変わるので、描き直す
    if (typeof resizeCanvas === "function") { resizeCanvas(); }
    if (typeof draw === "function") draw();
  };
  let hidden = false;
  try { hidden = localStorage.getItem(KEY) === "1"; } catch (e) {}
  if (hidden) apply(true);
  btn.addEventListener("click", () => {
    hidden = !side.classList.contains("collapsed");
    apply(hidden);
    try { localStorage.setItem(KEY, hidden ? "1" : "0"); } catch (e) {}
  });
})();

/* 矢印付きボックス：ボタン → 置きたい場所をクリック → 文字を入力して確定 →
   「どのボックスに向かって矢印を引きますか？」→ 相手のボックスをクリック。
   置いた場所の近く（相手の枠のそば）に、矢印とボックスが1つになった図形ができる */
document.getElementById("addArrowBoxBtn").addEventListener("click", () => {
  if (state.arrowBoxArmed || state.arrowBoxPick) { cancelArrowBoxPlacement(); return; }
  state.arrowBoxArmed = true;
  document.getElementById("addArrowBoxBtn").classList.add("active");
  canvas.style.cursor = "crosshair";
  showToast("置きたい場所をクリックしてください");
});



/* 看護問題の候補パネル：レールのボタンで開閉（Escでも閉じる） */
(function setupProblemPanel() {
  const panel = document.getElementById("problemPanel");
  const btn = document.getElementById("problemToggleBtn");
  if (!panel || !btn) return;
  const setOpen = (open) => {
    panel.hidden = !open;
    btn.classList.toggle("active", open);
    if (open) document.getElementById("problemSearch").focus();
  };
  btn.addEventListener("click", () => setOpen(panel.hidden));
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden && document.activeElement === document.getElementById("problemSearch")) setOpen(false);
  });
})();

/* 選んだものに合わせて、上の操作バーの中身を出し分ける */
var contextBarSig = "";
function updateContextBar() {
  const sig = state.selectedNodeIds.length + "|" + (state.selectedEdgeId || "");
  if (sig === contextBarSig) return;
  contextBarSig = sig;
  const box = document.getElementById("cbBox"), edge = document.getElementById("cbEdge");
  if (!box || !edge) return;
  box.hidden = !(state.selectedNodeIds.length > 0 && !state.selectedEdgeId);
  edge.hidden = !state.selectedEdgeId;
}
