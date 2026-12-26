/* state.js — 状態管理：DOM参照・アプリ全体のstate・Undo/Redo履歴 */

/* =========================================================
   変更履歴（今回のセッションで state に追加した項目）

   ・dragPreviewNodes：ドラッグ中プレビュー機能（canvas.js側）が、
     「今ドロップしたらどこに落ち着くか」を計算した結果を
     一時的に置いておく場所。ドラッグ中だけ値が入り、
     ドラッグ開始・終了時に null に戻す。

   ・bendPointMode / bendPointModeEdgeId：「●切り替えポイント」機能
     （interactions.js側）が、今そのモード中かどうか・どの矢印に
     対して折れ位置を指定しようとしているかを覚えておく場所。

   下の方の該当箇所（"ドラッグ中：周辺の最終的な配置のプレビュー"
   "切り替えポイント" で検索）にも短いコメントを付けている。
   ========================================================= */

/* =========================================================
   看護関連図メーカー Prototype
   データ構造
   nodes: ボックス
   edges: 矢印
   ========================================================= */

const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const workspace = document.getElementById("workspace");

// PDFに出力される範囲（ワールド座標）。A4横向きの比率（約1.414:1）に
// 合わせてある。画面には常にこの枠を表示し、PDF出力もこの枠の中身を
// そのまま書き出すので、画面で見えている範囲＝印刷される範囲になる。
const PAGE_RECT = { x: 0, y: 0, width: 1400, height: 990 };

const state = {
  nodes: [],
  edges: [],

  // 選択中のボックスと矢印。
  // selectedNodeIds を入れ替えると、矢印の選択は自動で外れる（消し忘れを防ぐため）。
  // 矢印も選ぶときは、そのあとに selectedEdgeId / selectedEdgeIds を入れる。
  _selectedNodeIds: [],
  selectedEdgeIds: [],
  includeEdges: true,          // 「矢印も含める」：選んだボックスの間の矢印も選択に含めるか
  get selectedNodeIds() { return this._selectedNodeIds; },
  set selectedNodeIds(ids) {
    this._selectedNodeIds = ids;
    this.selectedEdgeIds = [];
    this.includeEdges = true;
  },
  // 矢印を1本だけ選んでいるときの、その矢印のid（端や折れ点の丸を出す・形を直すのはこのときだけ）
  get selectedEdgeId() {
    return !this._selectedNodeIds.length && this.selectedEdgeIds.length === 1 ? this.selectedEdgeIds[0] : null;
  },
  set selectedEdgeId(id) { this.selectedEdgeIds = id ? [id] : []; },

  // 矢印の描き方：'straight'（直線）または 'orthogonal'（縦横4方向・直角に曲がる）
  edgeStyle: "orthogonal",

  // 表示
  zoom: 1,
  targetZoom: 1,
  panX: 0,
  panY: 0,

  // ドラッグ
  dragging: false,
  dragNodeId: null,
  dragOffsetX: 0,
  dragOffsetY: 0,
  dragStartClientX: 0,
  dragStartClientY: 0,
  dragMoved: false,
  dragPreviewNodes: null, // ドラッグ中：周辺の最終的な配置のプレビュー

  // 「●切り替えポイント」：矢印を手動で1回だけ90度に曲げる
  dragEdgeCache: null, // ボックスをドラッグ中だけ使う、矢印の経路の使い回し
  layoutRootId: null,    // 自動配置の始点（null なら自動で決める）
  showBoxFrames: false, // 「ボックスの枠を表示」モード
  arrowDraw: null, // 「➡ 矢印を作る」の作業中の状態
  bendPointMode: false,
  bendPointModeEdgeId: null,
  bendPointPreviewPoints: null, // 今の位置でクリックしたらどうなるかのプレビュー
  renderedExtPoints: null,     // 離した端の線の最終経路（"edgeId:start|end" -> points）
  renderedEdgePoints: null,    // 直近に描画した各矢印の最終経路（edgeId -> points）
  edgeHandleDrag: null,        // 矢印の折れ点・端の丸をドラッグ中の情報
  dashedMode: false,           // 点線モード中は、新しく引く矢印がすべて点線になる
  bendSnap: null,              // 折れ点指定中の吸着ガイド {sx, sy}
  bendDraft: null,             // 切り替えポイント作業中の下書き {mode,edgeId,fromId,toId,points,stage}
  bendPointPreviewValid: false, // そのプレビューが実際に反映される位置かどうか

  // 矢印のドラッグ（ボックスと同じ考え方で、掴んだ矢印全体を動かす）
  edgeDragging: false,
  dragEdgeId: null,
  edgeDragStartWorldX: 0,
  edgeDragStartWorldY: 0,
  edgeDragStartOffsetX: 0,
  edgeDragStartOffsetY: 0,
  edgeDragStartClientX: 0,
  edgeDragStartClientY: 0,
  edgeDragMoved: false,

  // 角をつまんでの拡大縮小（選択中のボックス。1個でも複数でも対応）
  resizeInfos: null, // ドラッグ開始時点の各ボックスの情報の配列
  resizeCorner: null, // "nw" | "ne" | "sw" | "se"
  resizeAnchorX: 0,
  resizeAnchorY: 0,
  resizeStartDist: 0,
  resizeJustFinished: false,

  // 画面移動（空白ドラッグ）
  panning: false,
  tool: "select",       // "select"（選択） | "hand"（手のひら）
  spaceDown: false,     // スペースキーを押している間は、一時的に手のひらになる
  handPressed: false,   // 手のひらで押した直後のclickを無視するための印
  panStartClientX: 0,
  panStartClientY: 0,
  panStartPanX: 0,
  panStartPanY: 0,

  // 空白をドラッグして、囲んだボックスを選択する
  marqueeSelecting: false,
  marqueeAdditive: false, // 今の選択に追加するか（Shift）
  marqueeJustFinished: false,
  marqueeStartClientX: 0,
  marqueeStartClientY: 0,
  marqueeCurrentClientX: 0,
  marqueeCurrentClientY: 0,

  // Undo / Redo
  history: [],
  historyIndex: -1,

  // モーダル操作
  modalMode: null,
  editingNodeId: null,
  pendingNodePosition: null,
  arrowBoxArmed: false,        // 「矢印付きボックス」の置き場所クリック待ち
  arrowBoxPartnerId: null,     // 矢印の行き先のボックス
  arrowBoxPick: null,          // 文字入力のあと、矢印の相手のボックスを選ぶのを待っている間の情報 {pos,text,runs}
  pendingArrowBox: null,       // 入力画面で確定待ちの矢印付きボックス情報

  // グループ
  groups: [],

  // PDF保存（File System Access APIに対応したブラウザでは
  // 一度保存したファイルへの参照を覚えておき、上書き保存に使う）
  pdfFileHandle: null,
  pdfFileName: ""
};

let nodeIdCounter = 1;
let edgeIdCounter = 1;
let groupIdCounter = 1;

/* =========================================================
   State / History
   ========================================================= */

function createSnapshot() {
  return JSON.stringify({
    nodes: state.nodes,
    edges: state.edges,
    groups: state.groups
  });
}

/* ---------- 自動保存（このブラウザの中に、操作のたびに保存） ----------
   タブを閉じたり更新したりしても、次に開いたとき前回の続きから始まる。
   （JSONファイルへの保存とは別。別のブラウザ・別のパソコンには引き継がれない） */
const AUTOSAVE_KEY = "kanri-zu-autosave-v1";
let autosaveTimer = null;

function writeAutosave() {
  autosaveTimer = null;
  try {
    localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({
      nodes: state.nodes,
      edges: state.edges,
      groups: state.groups,
      edgeStyle: state.edgeStyle,
      savedAt: Date.now()
    }));
  } catch (err) { /* 保存できない環境では何もしない */ }
}

function scheduleAutosave() {
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(writeAutosave, 300);
}

window.addEventListener("beforeunload", function() {
  if (autosaveTimer) { clearTimeout(autosaveTimer); writeAutosave(); }
});
window.addEventListener("pagehide", function() {
  if (autosaveTimer) { clearTimeout(autosaveTimer); writeAutosave(); }
});

// 起動時：前回の自動保存があれば復元する。復元したら true
function loadAutosave() {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.nodes) || data.nodes.length === 0) return false;
    state.nodes = data.nodes;
    state.edges = data.edges || [];
    state.groups = data.groups || [];
    if (data.edgeStyle === "straight" || data.edgeStyle === "orthogonal") state.edgeStyle = data.edgeStyle;
    const maxId = (arr, prefix) => arr.reduce((m, it) => {
      const n = typeof it.id === "string" && it.id.startsWith(prefix) ? parseInt(it.id.slice(prefix.length), 10) : NaN;
      return Number.isNaN(n) ? m : Math.max(m, n);
    }, 0);
    // ボックスの寸法ルールが変わっていても今のルールで揃える（中心は動かさない）
    try { state.nodes.forEach(n => resizeNodeToText(n, n.text, true)); } catch (e) { /* そのまま使う */ }
    nodeIdCounter = maxId(state.nodes, "node-") + 1;
    edgeIdCounter = maxId(state.edges, "edge-") + 1;
    groupIdCounter = maxId(state.groups, "group-") + 1;
    return true;
  } catch (err) {
    return false;
  }
}

function restoreSnapshot(snapshot) {
  const data = JSON.parse(snapshot);

  state.nodes = data.nodes || [];
  state.edges = data.edges || [];
  state.groups = data.groups || [];

  state.selectedNodeIds = [];
  state.selectedEdgeId = null;

  updateUI();
  draw();
  scheduleAutosave();
}

function saveHistory() {
  const snapshot = createSnapshot();

  // 同じ状態なら保存しない
  if (
    state.historyIndex >= 0 &&
    state.history[state.historyIndex] === snapshot
  ) {
    return;
  }

  state.history = state.history.slice(0, state.historyIndex + 1);
  state.history.push(snapshot);
  state.historyIndex = state.history.length - 1;
  scheduleAutosave();

  // 履歴を最大50件に制限
  if (state.history.length > 50) {
    state.history.shift();
    state.historyIndex--;
  }
}

function undo() {
  if (state.historyIndex <= 0) {
    showToast("これ以上戻れません");
    return;
  }

  state.historyIndex--;
  restoreSnapshot(state.history[state.historyIndex]);
  showToast("元に戻しました");
}

function redo() {
  if (state.historyIndex >= state.history.length - 1) {
    showToast("これ以上進めません");
    return;
  }

  state.historyIndex++;
  restoreSnapshot(state.history[state.historyIndex]);
  showToast("やり直しました");
}
