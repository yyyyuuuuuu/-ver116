/* json.js — JSON形式での保存・読み込み */

/* =========================================================
   変更履歴（今回のセッションで追加した「保存時の見た目を維持する」機能）

   これまでは、矢印の経路（曲がる位置など）はJSONに保存されず、
   読み込むたびにボックスの位置から自動計算し直していた。そのため
   「保存して開き直すだけで矢印の形が変わる」ことがあった
   （自動計算ロジック自体を後から直した場合はなおさら）。

   対応として、保存の瞬間に実際に画面へ表示している最終的な経路
   （buildEdgeSavedPointsSnapshot が計算。矢印同士の間隔調整まで
   含めた、drawEdgesと全く同じ結果）を、各矢印の
   savedPoints / savedFromRect / savedToRect / savedEdgeStyle
   として保存データに含めるようにした。

   読み込み側（edge.js の computeEdgePoints）は、これらのフィールドが
   あり、かつ両端ボックスの位置・大きさ・矢印スタイルが保存時から
   変わっていなければ、自動計算をせずそのまま再現する。

   注意：この仕組みは「アプリのコード（このjson.js・edge.jsなど）」
   側に入っている。JSONファイル自体に savedPoints が入っていても、
   この機能が無い古いバージョンのコードで開けば、単なる余分な
   フィールドとして無視され、普通に一から自動計算される
   （＝見た目が保存時と変わって見えることがある）。
   ========================================================= */

// 保存する瞬間に実際に画面へ表示している経路（drawEdges と同じ手順で
// 計算した、矢印同士の間隔調整まで含めた最終的な折れ線）を、各矢印に
// 記録しておく。こうしておくと、次にこのJSONを開いたとき、ボックスを
// 何も動かしていなければ保存時と全く同じ見た目を再現できる
// （自動計算のロジックを後から直しても、既存の図の見た目が
// 勝手に変わってしまうことを防ぐ）。
function buildEdgeSavedPointsSnapshot() {
  const sideAssignments = state.edgeStyle === "orthogonal"
    ? buildEdgeSideAssignments()
    : null;

  const edgeList = [];
  for (const edge of state.edges) {
    const from = state.nodes.find(n => n.id === edge.from);
    const to = state.nodes.find(n => n.id === edge.to);
    if (!from || !to) continue;
    const points = computeEdgePoints(from, to, edge.id, sideAssignments);
    edgeList.push({ edge, from, to, points, frozen: isRouteFrozen(edge, from, to) });
  }

  if (state.edgeStyle !== "orthogonal") {
    separateStraightEdges(edgeList, STRAIGHT_LINE_MIN_GAP);
  } else {
    separateOrthogonalSegments(edgeList, ORTHOGONAL_MIN_GAP);
  }

  const snapshot = new Map();
  for (const { edge, from, to, points } of edgeList) {
    snapshot.set(edge.id, {
      savedPoints: points.map(p => ({ x: p.x, y: p.y })),
      savedFromRect: { x: from.x, y: from.y, width: from.width, height: from.height },
      savedToRect: { x: to.x, y: to.y, width: to.width, height: to.height },
      savedEdgeStyle: state.edgeStyle
    });
  }
  return snapshot;
}

async function exportJSON() {
  const snapshot = buildEdgeSavedPointsSnapshot();
  const edgesWithSnapshot = state.edges.map(edge => {
    const extra = snapshot.get(edge.id);
    return extra ? { ...edge, ...extra } : edge;
  });

  const data = {
    version: 1,
    app: "看護関連図メーカー",
    savedAt: new Date().toISOString(),
    edgeStyle: state.edgeStyle,
    nodes: state.nodes,
    edges: edgesWithSnapshot,
    groups: state.groups
  };

  const blob = new Blob(
    [JSON.stringify(data, null, 2)],
    { type: "application/json" }
  );

  // 通常のブラウザではダウンロード、Claudeのアーティファクトとして
  // 開かれている場合はそちら経由の保存になる（data.js の
  // saveFileForUser を参照）。
  const saved = await saveFileForUser(blob, "kangorelatedmap.json");
  if (!saved) return; // ユーザーが保存しなかった場合はここで終える

  document.getElementById("saveStatus").textContent = "JSON保存済み";
  showToast("JSONを保存しました");
}

function getMaxIdSuffix(items, prefix) {
  return items.reduce((max, item) => {
    if (typeof item.id !== "string" || !item.id.startsWith(prefix)) {
      return max;
    }

    const n = parseInt(item.id.slice(prefix.length), 10);
    return Number.isNaN(n) ? max : Math.max(max, n);
  }, 0);
}

// 読み込んだ図全体を、今の間隔ルール（ボックス同士・ボックスと矢印）に
// 合わせ直す。1回だけだと、あるボックスを動かした結果が別のボックスと
// 新たに重なることがあるので、数回繰り返して安定させる。
function normalizeImportedLayout() {
  for (let pass = 0; pass < 6; pass++) {
    state.nodes.forEach(node => {
      resolveNodeConstraints(node, state.nodes.filter(n => n.id !== node.id));
    });
  }
  resolveAllNodesVsEdges();
  enforceAllMinimumEdgeLengths();
}

function importJSON(file) {
  const reader = new FileReader();

  reader.onload = function() {
    try {
      const data = JSON.parse(reader.result);

      state.nodes = (data.nodes || []).map(n => ({
        rounded: false,
        lines: measureNodeLines(n.text || ""),
        ...n
      }));
      state.edges = data.edges || [];

      // 保存されていた経路に「小さな段差（ガタガタ）」が含まれている場合は、
      // その再現をやめて今のルールで引き直す（より直線に近くなる）
      state.edges.forEach(edge => {
        const pts = edge.savedPoints;
        if (!pts || pts.length < 4 || edge.savedAsIs) return;
        for (let i = 1; i < pts.length - 2; i++) {
          const len = Math.abs(pts[i].x - pts[i + 1].x) + Math.abs(pts[i].y - pts[i + 1].y);
          if (len < 12) { edge.savedPoints = null; break; }
        }
      });
      state.groups = data.groups || [];

      // 旧形式の矢印付きボックス（細い矢印の線でつないでいたもの）は、
      // 相手に付く1つの図形へ変換する（線は取り除く）
      state.nodes.forEach(n => {
        if (!n.arrowBox || n.arrowPartnerId) return;
        const ed = state.edges.find(x => x.from === n.id);
        if (ed) {
          n.arrowPartnerId = ed.to;
          state.edges = state.edges.filter(x => x !== ed);
        }
        delete n.arrowLen;
      });

      // 矢印付きボックスと、その矢印の相手の間の線の矢印は不要（太い矢印の下に隠れてしまう）
      state.edges = state.edges.filter(ed => {
        const a = state.nodes.find(n => n.id === ed.from), b = state.nodes.find(n => n.id === ed.to);
        return !((a && a.arrowBox && a.arrowPartnerId === ed.to) || (b && b.arrowBox && b.arrowPartnerId === ed.from));
      });

      // 読み込んだデータが古いバージョンで保存されたものだと、
      // 文字とボックスの余白など「サイズ」に関わるルールが今と
      // 違っていることがある。まずサイズを今のルールで計算し直し、
      // 中心位置は保ったまま置き換える。
      // このアプリで保存したファイル（保存日時あり）は、保存されたサイズを
      // そのまま使う（読み込むだけでボックスの位置が動かないように）。
      if (!data.savedAt) {
        state.nodes.forEach(node => {
          resizeNodeToText(node, node.text, /* skipOverlapResolution */ true);
        });
      }

      // その上で、今のボックス間隔・矢印との距離のルールを満たしていない
      // ことがある（保存時のルールがゆるかった場合や、サイズが変わって
      // 新たに重なった場合など）。読み込み後に今の環境のルールへ
      // 合わせ直す。
      // このアプリで保存したファイルは、保存したときの位置・矢印の形を
      // そのまま再現する（読み込みだけでボックスや矢印が動かないように）。
      // 保存日時のない古い形式のファイルだけ、今のルールに合わせて整え直す。
      state.nodes.forEach(n => { if (n.arrowBox) { if (n.arrowSide) layoutArrowBox(n); else retargetArrowBox(n, true); } });
      if (!data.savedAt) normalizeImportedLayout();

      // PDF出力範囲の外に出ているボックス・矢印は範囲内へ収める
      clampAllNodesIntoPage();
      clampEdgesIntoPage();

      // ID重複を避けるための更新
      // （要素数ではなく、実際に使われているID内の最大値を見て
      //   カウンタを決める。削除後に保存されたデータだと
      //   要素数とID番号がずれることがあるため）
      nodeIdCounter = getMaxIdSuffix(state.nodes, "node-") + 1;
      edgeIdCounter = getMaxIdSuffix(state.edges, "edge-") + 1;
      groupIdCounter = getMaxIdSuffix(state.groups, "group-") + 1;

      state.selectedNodeIds = [];
      state.selectedEdgeId = null;

      saveHistory();
      updateUI();
      draw();

      showToast("JSONを読み込みました");
    } catch (error) {
      showToast("JSONの読み込みに失敗しました");
      console.error(error);
    }
  };

  reader.readAsText(file);
}
