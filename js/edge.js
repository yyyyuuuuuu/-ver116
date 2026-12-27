/* edge.js — 矢印（エッジ）の生成・描画・経路計算（直線 / 直角） */

/* =========================================================
   変更履歴（今回のセッションで edge.js に加えた修正まとめ）
   ここに書いてあるキーワードで検索すると、該当箇所に飛べます。

   1.「矢印が自分の接続先ボックスの裏に刺さる」バグの修正
      → computeOrthogonalPoints の一般Z字形（横→縦→横 など）で、
        midX/midY を計算するとき、これまでは「出る側（fromNode）の
        境界」しかクランプ（はみ出し防止）していなかった。
        「着く側（toNode）の境界」も同様にクランプするコードを追加。
      → 検索キーワード: "到着側（toNode）の自分の箱の中にも"
      → 併せて enforceMinimumFinalSegmentLength にも、着く側の
        ボックス自身に曲がり角がめり込んでいないかのチェックを追加
        （pointStrictlyInsideRect を使った自己貫通チェック）。

   2.「矢印同士が合流して見える」バグの修正（斜め配置のL字形）
      → isDiagonalNoOverlap が true のときに使う「1回だけ曲がる
        L字形」の経路は、曲がる前の区間が必ず自分の出る辺（境界線）
        の高さ・位置に固定される。そのため、同じ辺から複数の矢印が
        斜め方向に出ていると、行き先が違っても最初の区間が同じ高さの
        直線上に乗ってしまい、2本の線が重なって見えていた。
        この区間はボックスの境界線に接しているため、通常の
        separateOrthogonalSegments（線同士の間隔調整）の対象外になる
        ため、そこでも救済できなかった。
      → 修正：出る辺・着く辺のどちらかを他の矢印と共有している場合は
        L字形を使わず、レーンずらし対応済みのZ字形ロジックに
        フォールバックするようにした。
      → 検索キーワード: "fromSideShared" "toSideShared"

   3.「矢印の先端の直前は最低28px直線を確保する」ルールの強化
      → 以前の enforceMinimumFinalSegmentLength は「必要な分だけ
        丸ごとスライドできる時だけ動かす。できなければ一切動かさず
        諦める」という all-or-nothing の実装で、密集した図では
        しばしば諦めて短いまま（時には数px）になっていた。
      → 修正：二分探索で「安全に動かせる限界」を毎回探し、丸ごとは
        無理でも行けるところまでは必ずスライドさせるようにした。
        スライドさせすぎて手前の区間が潰れたり逆走したりしないよう、
        その区間の長さ・向きもあわせてチェックしている。
      → さらに、斜め配置のL字形が28px確保できない場合は、より複雑な
        迂回ができるZ字形の結果とも比較して、より長い方を採用する
        ようにした（diagonalCandidate 変数がその一時保存用）。
      → 検索キーワード: "enforceMinimumFinalSegmentLength" "diagonalCandidate"

   4.「JSON保存時の見た目をそのまま再現する（savedPoints）」機能
      → JSON保存時に、実際に画面へ表示していた最終的な矢印の経路を
        edge.savedPoints として記録するようにした（json.js側の
        buildEdgeSavedPointsSnapshot が生成）。
      → computeEdgePoints は、edge.savedPoints があり、かつ両端
        ボックスの位置・大きさ・矢印スタイルが保存時から変わって
        いなければ、自動計算をせずその経路をそのまま再現する
        （rectMatchesSaved で判定）。ボックスを動かす・サイズが
        変わる・手動で折れ位置や矢印位置をずらし直す、といった
        「経路が古くなる」操作をした場合は、その操作をしている箇所
        （interactions.js側）で savedPoints を消しているので、その
        時は普通に自動計算へ戻る。
      → 検索キーワード: "savedPoints" "rectMatchesSaved"

   5.「JSON保存→別のhtmlで開く→矢印：直角」で、矢印がボックスに
      ちゃんと繋がっていない／短すぎるバグの修正
      → 原因は simplifyShortZigzags（短いジグザグ区間を1回の曲がりに
        まとめる処理）にあった。まとめた後の配列に、本来残すべき
        「本当の到達点（p3。ボックスの縁に接続するための座標）」を
        入れず、逆に消えてよいはずの一時的な曲がり角（p1）を残して
        しまっていたため、パスの最後がこの処理に当たった場合、
        矢印の終点がボックスの縁から外れた位置になってしまっていた
        （経路が短く・不自然になる副作用も同時に起きていた）。
      → 修正：まとめた後は p1 ではなく候補の曲がり角（candidate）だけを
        残し、p3 は次の走査でそのまま生き残る（最終的にきちんと
        push される）ようにした。
      → 検索キーワード: "p0-p1（既に確定済みの区間）"

   6. 上の5番の修正の副作用チェック中に見つかった、別のボックス
      重なりバグの修正（separateOrthogonalSegments）
      → 5番の修正で別の矢印の経路がより正確になった結果、たまたま
        今まで気づかれていなかった、もう一つの既存バグが表面化した。
        separateOrthogonalSegments は「矢印同士が重なって見えないように
        間隔を空ける」処理だが、この処理は各矢印が自分の障害物（他の
        ボックス）を避け終わった"後"に、矢印同士の間隔だけを見て
        動かすため、間隔を空けようとしてずらした先に、たまたま
        無関係な別のボックスがあった場合、その中を突き抜けてしまう
        ことがあった。
      → 修正：ずらした後の区間が無関係なボックスの内側に入り込む場合、
        その間隔調整自体を諦めるのではなく、ボックスの外（余白分を
        確保した位置）まで押し出すようにした（pushSegmentClearOfBodies）。
        矢印同士の間隔・矢印とボックスの間隔はどちらも指定した分だけ
        必ず確保したいという方針のため、その代わりに他の区間がもう
        少し動くこと（次のpassで再調整されること）は許容する。
      → 追加修正：最初は「元々ずらそうとしていた向きにそのまま
        押し出す」だけだったが、その向きにたまたまボックスが
        何個も並んでいると、大きく迂回して矢印がかえって長く
        不格好になってしまうことがあった。そこで、必ず「元の向き」
        と「逆向き」の両方を試し、ボックスを避けられて、かつ
        動かす量がより少ない（＝矢印の形がより元の短い形に近い）
        方を採用するようにした。ボックスの位置そのものはそもそも
        動かないので、ここで言う「動かす量」は矢印の経路（区間）の
        移動量のこと。
      → 検索キーワード: "pushSegmentClearOfBodies" "元の向き（このpassでの間隔調整と同じ側）"

   7. 飛び越えの弧（JUMP_ARC_RADIUS / mergeNearbyJumps）
      → 基本の半径は、Miroの実測比率（線の太さの約3.9倍）を、実際の線の
        太さ0.9pxに当てはめて3.5pxにした（以前の5.8pxは線の太さを
        1.5pxと取り違えた誤り）。
      → 1つの弧で複数の線を飛び越える場合は、線がすべて弧の中央から
        左右22.5度以内に収まるよう、弧の中心・半径を自動で調整する
        （JUMP_COVER_HALF_ANGLE_DEG）。垂直な区間で複数の交差が1つに
        潰れていた不具合もあわせて修正。
      → 検索キーワード: "JUMP_COVER_HALF_ANGLE_DEG" "jumpRadiusWithinSegment"

   8. PDF出力範囲（PAGE_RECT）の外にはボックスも矢印も置かない
      → 実装は canvas.js の clampNodeIntoPage / pageOverflowShift /
        clampEdgesIntoPage。ボックスは作成・ドラッグ・拡大縮小・文字変更・
        押し出し・読み込みのすべてで範囲内に収める。矢印は、ドラッグでの
        移動量と切り替えポイントの位置を範囲内に限り、読み込み時に範囲外へ
        出る手動指定は取り消す。（自動で計算される経路が、ボックスを
        避ける迂回で範囲外へ出る場合までは補正していない）

   これより前からあった仕組み（●切り替えポイント＝手動の折れ位置
   指定 manualBendPoint、矢印そのもののドラッグ manualOffsetX/Y、
   ドラッグ中のプレビュー表示など）については、それぞれの関数の
   すぐ上のコメントを参照してください。
   ========================================================= */

function addEdge(fromId, toId, dashed = false, manualBendPoints = null) {
  if (fromId === toId) {
    showToast("同じボックスには接続できません");
    return;
  }

  {
    const fn = state.nodes.find(n => n.id === fromId), tn = state.nodes.find(n => n.id === toId);
    if ((fn && fn.arrowBox && fn.arrowPartnerId === toId) || (tn && tn.arrowBox && tn.arrowPartnerId === fromId)) {
      showToast("矢印付きボックスと、その矢印の相手の間には線の矢印は引けません");
      return;
    }
  }

  const exists = state.edges.some(
    e => e.from === fromId && e.to === toId
  );

  if (exists) {
    showToast("この矢印はすでに存在します");
    return;
  }

  // 矢印は片方向にしか向かない想定なので、逆向きの矢印が
  // すでにある場合はそれを消してから、新しい向きで作り直す
  // （A→Bがある状態でB→Aを引いたら、向きが入れ替わるだけにする）
  const reverseIndex = state.edges.findIndex(
    e => e.from === toId && e.to === fromId
  );

  if (reverseIndex !== -1) {
    state.edges.splice(reverseIndex, 1);
  }

  const newEdge = {
    id: "edge-" + edgeIdCounter++,
    from: fromId,
    to: toId,
    dashed,
    label: ""
  };
  if (manualBendPoints && manualBendPoints.length) {
    newEdge.manualBendPoints = manualBendPoints.map(p => ({ x: p.x, y: p.y }));
  }
  state.edges.push(newEdge);

  // 新しく矢印を作った直後は、その矢印がつなぐ2つのボックスの間隔が
  // 矢印の最低長さ（MIN_ARROW_LENGTH）未満になっていないか確認する。
  // resolveNodeConstraints（addNodeが呼ぶ）はボックス作成時点ではまだ
  // この矢印が存在しないため確認できておらず、ここで改めて行う必要がある。
  const fromNode = state.nodes.find(n => n.id === fromId);
  const toNode = state.nodes.find(n => n.id === toId);
  if (fromNode && toNode) {
    enforceMinimumEdgeLength(fromNode, toNode);

    // 押し出した結果、別のボックスや別の矢印と新たに重ならないかの保険
    if (!fromNode.fixed) {
      resolveNodeOverlap(fromNode, state.nodes.filter(n => n.id !== fromNode.id));
      resolveNodeVsEdges(fromNode);
    }
    if (!toNode.fixed) {
      resolveNodeOverlap(toNode, state.nodes.filter(n => n.id !== toNode.id));
      resolveNodeVsEdges(toNode);
    }
  }

  saveHistory();
  updateUI();
  draw();

  if (reverseIndex !== -1) {
    showToast("矢印の向きを入れ替えました");
  } else {
    showToast(dashed ? "点線矢印を作成しました" : "矢印を作成しました");
  }
}

function toggleEdgeStyle() {
  // 折れ点は直角の矢印だけのものなので、指定している途中は切り替えない
  if (state.arrowDraw || state.bendPointMode) {
    showToast("矢印を作っている間は、直線／直角を切り替えられません");
    return;
  }
  state.edgeStyle = state.edgeStyle === "straight" ? "orthogonal" : "straight";
  updateEdgeStyleButton();
  draw();
  showToast(
    state.edgeStyle === "straight"
      ? "矢印を直線にしました"
      : "矢印を縦横4方向・直角に曲がる形にしました"
  );
}

// 左の「直角／直線」ボタンの絵と文字を、今の状態に合わせる
function updateEdgeStyleButton() {
  const btn = document.getElementById("edgeStyleBtn");
  const straight = state.edgeStyle === "straight";
  btn.querySelector("path").setAttribute("d", straight ? "M5 19L19 5" : "M6 5v14h14");
  btn.querySelector("span").textContent = straight ? "直線" : "直角";
}

// 選択中の矢印を実線⇔点線に切り替える
// 矢印を選択していないときにボタンを押すと「点線モード」の入/切になり、
// 入の間に新しく引く矢印はすべて点線になる（もう一度押すと解除）。
function toggleDashedMode() {
  state.dashedMode = !state.dashedMode;
  const btn = document.getElementById("edgeDashedBtn");
  if (btn) btn.classList.toggle("active", state.dashedMode);
  updateDashedButton();
  showToast(state.dashedMode
    ? "点線モード：これから引く矢印はすべて点線になります（もう一度押すと解除）"
    : "点線モードを解除しました");
}

// 点線ボタンの表示：矢印を選んでいるときはその矢印、選んでいないときは点線モードの入／切に合わせて
// 「点線」「実線」と表示する
function updateDashedButton() {
  const btn = document.getElementById("edgeDashedBtn");
  if (!btn) return;
  const edges = state.edges.filter(e => state.selectedEdgeIds.includes(e.id));
  const dashed = edges.length ? edges.every(e => e.dashed) : !!state.dashedMode;
  btn.querySelector("path").setAttribute("stroke-dasharray", dashed ? "2 4" : "none");
  btn.querySelector("span").textContent = dashed ? "点線" : "実線";
  const cb = document.getElementById("edgeDashedCbBtn");
  if (cb) cb.textContent = dashed ? "━ 実線にする" : "┅ 点線にする";
  btn.title = edges.length
    ? "選択中の矢印を実線⇔点線に切り替えます"
    : "押すと点線モード（これから引く矢印がすべて点線）の入／切。矢印を選んでから押すと、その矢印だけ切り替わります";
}

function toggleSelectedEdgeDashed() {
  const edges = state.edges.filter(e => state.selectedEdgeIds.includes(e.id));
  if (!edges.length) {
    toggleDashedMode();
    return;
  }

  // 点線と実線が混ざっているときは、まず全部を点線にそろえる
  const dashed = !edges.every(e => e.dashed);
  edges.forEach(e => { e.dashed = dashed; });

  saveHistory();
  updateDashedButton();
  draw();
  showToast((edges.length > 1 ? edges.length + "本の矢印を" : "") + (dashed ? "点線に切り替えました" : "実線に切り替えました"));
}

/* =========================================================
   経路計算

   直線モード：ボックスの縁から縁まで、まっすぐ結ぶ。
   直角モード：上下または左右の面からだけ出入りし、
   曲がるときは必ず直角。他のボックスに重なる場合は
   自動でその脇を迂回する。
   ========================================================= */

const EDGE_OBSTACLE_MARGIN = 3;
// 境界にぴったり接しているだけの線を「衝突」と誤検知しないための遊び
const EDGE_TOUCH_EPS = 1;

// ノードの位置・大きさが、JSON保存時に記録しておいたものと
// （誤差の範囲で）一致しているかどうかを調べる。
function rectMatchesSaved(node, saved, eps = 0.5) {
  if (!node || !saved) return false;
  return Math.abs(node.x - saved.x) < eps &&
    Math.abs(node.y - saved.y) < eps &&
    Math.abs(node.width - saved.width) < eps &&
    Math.abs(node.height - saved.height) < eps;
}

/* 矢印の端をボックスから離したとき（edge.extStart / edge.extEnd＝離した端の位置）、
   本来の矢印（ボックスからボックスへ）はそのままにして、その端のボックスの
   枠から離した端までの「別の線」を足す。矢印の頭は離した端に付く。
   線はボックスの外側へ向かうので、ボックスの下には入らない。
   直線モード：まっすぐ1本。直角モード：直角に曲がる線。
   戻り値は ボックスの枠 → 離した端 の順の点列。 */
function computeExtPolyline(edge, side) {
  const free = side === "start" ? edge.extStart : edge.extEnd;
  if (!free) return null;
  const nd = state.nodes.find(n => n.id === (side === "start" ? edge.from : edge.to));
  if (!nd) return null;
  const F = { x: free.x, y: free.y };
  if (state.edgeStyle !== "orthogonal") {
    return [getNodeBoundaryPoint(nd, F.x, F.y), F];
  }
  const M = ANCHOR_EDGE_MARGIN;
  const cx = nd.x + nd.width / 2, cy = nd.y + nd.height / 2;
  const dx = F.x - cx, dy = F.y - cy;
  const horiz = Math.abs(dx) / (nd.width / 2) >= Math.abs(dy) / (nd.height / 2);
  if (horiz) {
    const ax = dx >= 0 ? nd.x + nd.width : nd.x;
    const ay = Math.min(nd.y + nd.height - M, Math.max(nd.y + M, F.y));
    if (Math.abs(ay - F.y) < 0.5) return [{ x: ax, y: ay }, { x: F.x, y: ay }];
    return [{ x: ax, y: ay }, { x: F.x, y: ay }, F];
  }
  const ay = dy >= 0 ? nd.y + nd.height : nd.y;
  const ax = Math.min(nd.x + nd.width - M, Math.max(nd.x + M, F.x));
  if (Math.abs(ax - F.x) < 0.5) return [{ x: ax, y: ay }, { x: ax, y: F.y }];
  return [{ x: ax, y: ay }, { x: ax, y: F.y }, F];
}

const repairCache = new Map();

// ボックスをドラッグしている間だけ使う、矢印の経路の使い回し。
// 動かしているボックスにつながっていない矢印は、動かしているボックスにぶつからない限り
// 形が変わらないので、前のフレームの結果を使う（毎フレーム全部計算し直すと、
// 矢印が多い図でボックスの動きがカクつくため）。ドロップしたあとは通常どおり全部計算し直す。
// ただし、動かしているボックスの近くで計算した経路（ボックスを避けて回り道した形など）は
// 使い回さない。使い回すと、ボックスが通り過ぎたあとも回り道の形が残ってしまうため。
// 近くで計算した経路は毎フレーム計算し直し、ボックスが離れたら必ず元の形に戻す。
const DRAG_CACHE_NEAR = 30; // この距離より近くに動かしているボックスがあるときの経路は使い回さない

function movingNodeNearPolyline(pts, moving) {
  if (!pts || !pts.length) return false;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of pts) {
    if (p.x < x1) x1 = p.x; if (p.x > x2) x2 = p.x;
    if (p.y < y1) y1 = p.y; if (p.y > y2) y2 = p.y;
  }
  const M = DRAG_CACHE_NEAR;
  return state.nodes.some(n => moving.has(n.id) &&
    n.x - M <= x2 && n.x + n.width + M >= x1 &&
    n.y - M <= y2 && n.y + n.height + M >= y1);
}

function computeEdgePoints(fromNode, toNode, edgeId, sideAssignments) {
  const dc = state.dragEdgeCache;
  if (!dc || edgeId == null || state.nodes !== dc.realNodes || dc.moving.has(fromNode.id) || dc.moving.has(toNode.id)) {
    return computeEdgePointsRaw(fromNode, toNode, edgeId, sideAssignments);
  }
  const edge = state.edges.find(x => x.id === edgeId);
  if (!edge) return computeEdgePointsRaw(fromNode, toNode, edgeId, sideAssignments);
  const faces = (n) => sideAssignments ? ["left", "right", "top", "bottom"].map(sd => (sideAssignments.get(n.id + "|" + sd) || []).map(i => i.edgeId).join(",")).join("/") : "";
  const sig = [fromNode, toNode].map(n => [n.x, n.y, n.width, n.height].join(",")).join("|") + "|" + faces(fromNode) + "|" + faces(toNode) + "|" +
    JSON.stringify([edge.customPoints, edge.manualBendPoints, edge.manualBendPoint, edge.manualOffsetX, edge.manualOffsetY, edge.extStart, edge.extEnd]);
  const hit = dc.map.get(edgeId);
  if (hit && hit.sig === sig && !movingNodeNearPolyline(hit.pts, dc.moving)) {
    return hit.pts.map(p => ({ x: p.x, y: p.y }));
  }
  const pts = computeEdgePointsRaw(fromNode, toNode, edgeId, sideAssignments);
  if (movingNodeNearPolyline(pts, dc.moving)) dc.map.delete(edgeId);
  else dc.map.set(edgeId, { sig, pts: pts.map(p => ({ x: p.x, y: p.y })) });
  return pts;
}

function polylineHitsRect(pts, r) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (Math.max(a.x, b.x) >= r.x && Math.min(a.x, b.x) <= r.x + r.width && Math.max(a.y, b.y) >= r.y && Math.min(a.y, b.y) <= r.y + r.height) return true;
  }
  return false;
}

// 文字サイズを大きくしたときに形を固定した矢印か（両端のボックスがそのときのままなら有効）
function isRouteFrozen(edge, fromNode, toNode) {
  return !!(edge && edge.savedAsIs && edge.savedPoints && edge.savedPoints.length > 1 &&
    edge.savedEdgeStyle === state.edgeStyle &&
    rectMatchesSaved(fromNode, edge.savedFromRect) &&
    rectMatchesSaved(toNode, edge.savedToRect));
}

function computeEdgePointsRaw(fromNode, toNode, edgeId, sideAssignments) {
  const frozen = edgeId != null ? state.edges.find(x => x.id === edgeId) : null;
  if (isRouteFrozen(frozen, fromNode, toNode)) return frozen.savedPoints.map(p => ({ x: p.x, y: p.y }));
  const pts = computeBaseEdgePoints(fromNode, toNode, edgeId, sideAssignments);
  if (state.edgeStyle !== "orthogonal" || pts.length < 2) return pts;
  // 最後の安全装置：端の線がボックスの面に沿って走っていたり、面の中から出ていたり
  // する経路は、面に直角に出入りする形へ直す（直せなければそのまま）
  const edge = edgeId != null ? state.edges.find(x => x.id === edgeId) : null;
  if (!edge) return pts;
  const okS = endIsValid(fromNode, pts);
  const okE = endIsValid(toNode, pts.slice().reverse());
  if (okS && okE) return pts;
  // 同じ入力なら前回の結果を使い回す（自動配置などで何千回も呼ばれるため）
  // ほかのボックスの位置も鍵に含める（ドラッグ中のボックスを避けて直した結果が、
  // ボックスが離れたあとも使い回されて元に戻らない、ということが起きないように）
  const key = pts.map(p => p.x.toFixed(1) + "," + p.y.toFixed(1)).join(";") + "|" +
    state.nodes.map(n => [n.x, n.y, n.width, n.height].map(v => v.toFixed(1)).join(",")).join("|") +
    "|" + edge.id;
  let hit = repairCache.get(key);
  if (hit === undefined) {
    const fixed = repairCustomEnds(pts, edge, null);
    hit = fixed || null;
    if (repairCache.size > 4000) repairCache.clear();
    repairCache.set(key, hit);
  }
  return hit ? hit.map(p => ({ x: p.x, y: p.y })) : pts;
}

function computeBaseEdgePoints(fromNode, toNode, edgeId, sideAssignments) {
  const edge = edgeId != null ? state.edges.find(e => e.id === edgeId) : null;

  // JSON保存時に「その時点で実際に表示していた経路」を記録して
  // あり（savedPoints）、かつ両端のボックスの位置・大きさや矢印の
  // スタイル（直線／直角）が保存時から変わっていなければ、
  // その経路をそのまま再現する。こうしておくことで、自動計算の
  // アルゴリズムを後から改良しても、ボックスを何も動かしていない
  // 図を開き直したときの見た目が勝手に変わってしまうことがない。
  // （ボックスを動かす、サイズが変わる、手動で折れ位置／矢印の
  // 位置をずらし直すなど、実際に経路が古くなる操作をした場合は
  // それぞれの箇所で savedPoints を消しており、その場合はここを
  // 素通りして通常の自動計算に戻る。）
  if (
    edge && edge.savedPoints && edge.savedPoints.length > 1 &&
    edge.savedEdgeStyle === state.edgeStyle &&
    rectMatchesSaved(fromNode, edge.savedFromRect) &&
    rectMatchesSaved(toNode, edge.savedToRect)
  ) {
    // 開いたときに一度だけ、保存されていた自動の経路が「今の自動計算よりずっと遠回り」
    // でないか確かめる。遠回りなら保存分を捨てて、今の（短い）経路にする。
    // （古いバージョンで引かれた遠回りの経路が、いつまでも残らないように）
    if (!edge._savedAudited) {
      edge._savedAudited = true;
      if (state.edgeStyle === "orthogonal" && !edge.customPoints && !edge.manualBendPoint &&
          !(edge.manualBendPoints && edge.manualBendPoints.length) &&
          !edge.manualOffsetX && !edge.manualOffsetY) {
        const sp = edge.savedPoints;
        const saved = routeCostOf(sp);
        const fresh = routeCostOf(computeOrthogonalPoints(fromNode, toNode, edgeId, sideAssignments));
        const others = state.nodes.filter(n => n.id !== fromNode.id && n.id !== toNode.id);
        const tight = (pts) => { for (let i = 0; i < pts.length - 1; i++) if (findBlockingRect(pts[i], pts[i + 1], others, 2)) return true; return false; };
        const freshPts = computeOrthogonalPoints(fromNode, toNode, edgeId, sideAssignments);
        // 遠回り、または他のボックスの枠にぴったり沿って（被って見える）いる保存経路は捨てる
        if ((saved > fresh * 1.4 && saved > fresh + 120) || (tight(sp) && !tight(freshPts))) edge.savedPoints = null;
      }
    }
    if (edge.savedPoints) return edge.savedPoints.map(p => ({ x: p.x, y: p.y }));
  }

  // 折れ点・端の丸を手でドラッグして整えた経路（customPoints）は、
  // そのままの位置で使う（ボックスを動かしても画面上の位置は変わらない）。
  if (edge && edge.customPoints && edge.customPoints.length > 1 && state.edgeStyle === "orthogonal") {
    // ボックスを動かすなどで両端が面から離れていたら、面につなぎ直した形で使う
    // （元のデータは書き換えない）。直せないときは手直しを諦めて自動の経路にする。
    const fixed = repairCustomEnds(edge.customPoints, edge, edge.customFaces);
    if (fixed && routeIsClean(fixed)) return fixed;
    // ありえない形（交差・折り返し・ボックスの中）になるときは、手直しをやめて自動の経路にする
  }

  // 「●切り替えポイント」で手動指定された折れ位置があれば、
  // 自動計算の代わりにそちらを使う（直角モードの時だけ意味がある）。
  let points;
  if (edge && edge.manualBendPoints && edge.manualBendPoints.length && state.edgeStyle === "orthogonal") {
    points = computeManualBendPointsMulti(fromNode, toNode, edgeId, sideAssignments, edge.manualBendPoints);
  } else if (edge && edge.manualBendPoint && state.edgeStyle === "orthogonal") {
    points = computeManualBendPoints(fromNode, toNode, edgeId, sideAssignments, edge.manualBendPoint);
  } else {
    points = state.edgeStyle === "orthogonal"
      ? computeOrthogonalPoints(fromNode, toNode, edgeId, sideAssignments)
      : computeStraightPoints(fromNode, toNode);
  }

  // 矢印をドラッグして手動で動かした分（manualOffsetX/Y）があれば、
  // 自動計算した経路全体をその分だけ平行移動する。
  // ここ一箇所で適用しておくことで、描画・当たり判定・交差検出・
  // 重なり回避などすべての計算に一貫して反映される。
  if (edge && (edge.manualOffsetX || edge.manualOffsetY)) {
    const dx = edge.manualOffsetX || 0;
    const dy = edge.manualOffsetY || 0;
    const shifted = points.map(p => ({ x: p.x + dx, y: p.y + dy }));
    // 全体を平行移動すると両端がボックスから離れてしまうので、
    // 端はもとの面につなぎ直す（途中の線だけがずれて見える）
    if (state.edgeStyle === "orthogonal" && points.length >= 2) {
      const from = state.nodes.find(n => n.id === edge.from);
      const to = state.nodes.find(n => n.id === edge.to);
      if (from && to) {
        const fixedShift = repairCustomEnds(shifted, edge, facesOfRoute(edge, points, null));
        if (fixedShift && routeIsClean(fixedShift)) return fixedShift;
        return points; // きれいにつなげないときは、ずらさず元の経路（端はボックスにつながったまま）
      }
    }
    return shifted;
  }

  return points;
}

// 「●切り替えポイント」用：手動で指定した1点（manualPoint）の
// 座標を、経路の「曲がり位置」としてそのまま採用する。
//
// 出入りする面（fromSide/toSide）は自動計算のものをそのまま使い
// （クリックのたびに出る面まで変わると経路の見た目が安定しない
// ため）、その面の向き（上下 or 左右）に応じて、クリックした
// 位置のX座標（左右から出入りする場合）またはY座標（上下から
// 出入りする場合）を、曲がり角の位置として使う。
//
// 補足：始点と終点の位置関係によっては、直角に1回だけ曲がる
// 経路が引ける場所は幾何学的に2箇所しかない。単純に「その2箇所の
// うち近い方を選ぶ」方式だと、今すでに描かれている矢印の上を
// クリックした場合に必ず“今と同じ”曲がり方が選ばれてしまい、
// 何度クリックしても変化が起きないという不具合があった。
// ここでは、既存の自動計算（Z字形）と同じ「中間の縦（または横）の
// 線の位置」をクリックしたX（またはY）座標に置き換えるやり方に
// することで、クリックした場所に応じて曲がり位置が連続的に
// 動くようにしている。
function computeManualBendPoints(fromNode, toNode, edgeId, sideAssignments, manualPoint) {
  const { fromSide, toSide } = getEdgeSide(fromNode, toNode);
  const start = getSideAnchorPoint(fromNode, fromSide, edgeId, sideAssignments);
  const end = getSideAnchorPoint(toNode, toSide, edgeId, sideAssignments);

  const horizontal = fromSide === "left" || fromSide === "right";

  const points = horizontal
    ? [start, { x: manualPoint.x, y: start.y }, { x: manualPoint.x, y: end.y }, end]
    : [start, { x: start.x, y: manualPoint.y }, { x: end.x, y: manualPoint.y }, end];

  const simplified = simplifyOrthogonalPoints(points);

  // 曲がり角が、接続元・接続先ボックス自身の中に入ってしまう場合は
  // 手動指定を諦め、自動計算にフォールバックする（矢印が自分の
  // ボックスを貫通して見えるバグを防ぐため）。
  const bendsInsideOwnNode = simplified.some((p, i) =>
    i > 0 && i < simplified.length - 1 &&
    (pointStrictlyInsideRect(p, fromNode) || pointStrictlyInsideRect(p, toNode))
  );
  if (bendsInsideOwnNode) {
    return computeOrthogonalPoints(fromNode, toNode, edgeId, sideAssignments);
  }

  const obstacles = state.nodes.filter(
    n => n.id !== fromNode.id && n.id !== toNode.id
  );
  const safe = enforceNoBodyIntersections(simplified, obstacles, EDGE_OBSTACLE_MARGIN);

  return enforceMinimumFinalSegmentLength(safe, obstacles, fromNode, toNode);
}

// 「●切り替えポイント」の複数点版：クリックした点そのものを角として、
// 始点→W1→W2…→終点 の順に直角でつなぐ。
// 出る向き d（出る面の向き）は全区間で一定に保ち、各区間は
// 「d方向に進んでから直角に曲がって点に到達」する1つの補助角で結ぶ。
// 終点へは、到着する面の向きで入るよう、必要なら中間の線を1本足す。
// 直近の呼び出しで、手動指定を諦めて自動経路にフォールバックしたか
let manualRouteFellBack = false;

function computeManualBendPointsMulti(fromNode, toNode, edgeId, sideAssignments, manualPoints) {
  manualRouteFellBack = false;
  const { fromSide, toSide } = getEdgeSide(fromNode, toNode);
  const start = getSideAnchorPoint(fromNode, fromSide, edgeId, sideAssignments);
  const end = getSideAnchorPoint(toNode, toSide, edgeId, sideAssignments);

  const dHoriz = fromSide === "left" || fromSide === "right";
  const arriveHoriz = toSide === "left" || toSide === "right";

  const points = [start];
  let cur = start;
  let dH = dHoriz; // 今、次の線を横向きに出す（true）か縦向きに出す（false）か
  const sign = (fromSide === "right" || fromSide === "bottom") ? 1 : -1;
  manualPoints.forEach((w, i) => {
    // 最初の折れ点が「出る面の後ろ側」にある場合は、そのまま進むと
    // ボックス自身を貫通してしまう。いったん面から少しだけ外へ出て、
    // 横（縦）へ回り込んでから折れ点に入り、その後は向きを90度変える。
    const behind = i === 0 &&
      ((dHoriz ? (w.x - start.x) : (w.y - start.y)) * sign < -1);
    if (behind) {
      const STUB = 14;
      if (dHoriz) {
        const sx = start.x + sign * STUB;
        points.push({ x: sx, y: start.y }, { x: sx, y: w.y });
      } else {
        const sy = start.y + sign * STUB;
        points.push({ x: start.x, y: sy }, { x: w.x, y: sy });
      }
      points.push({ x: w.x, y: w.y });
      dH = !dH;
    } else {
      points.push(dH ? { x: w.x, y: cur.y } : { x: cur.x, y: w.y });
      points.push({ x: w.x, y: w.y });
    }
    cur = w;
  });

  if (dH === arriveHoriz) {
    const GAP = 14;
    if (dH) {
      const avg = (cur.x + end.x) / 2;
      const mx = toSide === "left" ? Math.min(avg, end.x - GAP) : Math.max(avg, end.x + GAP);
      points.push({ x: mx, y: cur.y }, { x: mx, y: end.y });
    } else {
      const avg = (cur.y + end.y) / 2;
      const my = toSide === "top" ? Math.min(avg, end.y - GAP) : Math.max(avg, end.y + GAP);
      points.push({ x: cur.x, y: my }, { x: end.x, y: my });
    }
  } else {
    points.push(dH ? { x: end.x, y: cur.y } : { x: cur.x, y: end.y });
  }
  points.push(end);

  const simplified = simplifyOrthogonalPoints(points);

  const bendsInsideOwnNode = simplified.some((p, i) =>
    i > 0 && i < simplified.length - 1 &&
    (pointStrictlyInsideRect(p, fromNode) || pointStrictlyInsideRect(p, toNode))
  );
  if (bendsInsideOwnNode) {
    manualRouteFellBack = true;
    return computeOrthogonalPoints(fromNode, toNode, edgeId, sideAssignments);
  }

  const obstacles = state.nodes.filter(
    n => n.id !== fromNode.id && n.id !== toNode.id
  );
  const safe = enforceNoBodyIntersections(simplified, obstacles, EDGE_OBSTACLE_MARGIN);
  return enforceMinimumFinalSegmentLength(safe, obstacles, fromNode, toNode);
}

function computeStraightPoints(fromNode, toNode) {
  const fromCenter = getNodeCenter(fromNode);
  const toCenter = getNodeCenter(toNode);

  const start = getNodeBoundaryPoint(fromNode, toCenter.x, toCenter.y);
  const end = getNodeBoundaryPoint(toNode, fromCenter.x, fromCenter.y);

  return [start, end];
}

// 空の割り当て表を渡して getSideAnchorPoint を呼ぶと、レーン分けを
// 考慮しない「ボックスの辺の中央」の接続点が得られる。まだどの矢印が
// どの辺を使うか決まっていない段階（getEdgeSide 自身の判断材料を
// 作る時）に、大まかな見た目を評価するためだけに使う。
const EMPTY_SIDE_ASSIGNMENTS = new Map();

// 左右にも上下にも重なりが無い、真に斜めの位置関係にある2つのボックスに
// ついて、「横（左右）でつなぐ」か「縦（上下）でつなぐ」かのどちらが
// すっきりした見た目になるかを試算する。
// 経路の曲がり角（cornerA/cornerB）が他のボックスに塞がれていないか
// だけを調べる（塞がれていると迂回のジグザグが増えて見た目が悪化する
// ため）。総距離は使わない：ボックスの大きさが左右で違うと、中心基準の
// 距離は大きさの違いだけで偏ってしまい、見た目の判断材料にならないため。
function evaluateDiagonalSideOption(fromNode, toNode, sides, obstacles) {
  const start = getSideAnchorPoint(fromNode, sides.fromSide, null, EMPTY_SIDE_ASSIGNMENTS);
  const end = getSideAnchorPoint(toNode, sides.toSide, null, EMPTY_SIDE_ASSIGNMENTS);

  const cornerA = { x: end.x, y: start.y };
  const cornerB = { x: start.x, y: end.y };

  const blockA = (findBodyBlockingRect(start, cornerA, obstacles) ? 1 : 0) +
    (findBodyBlockingRect(cornerA, end, obstacles) ? 1 : 0);
  const blockB = (findBodyBlockingRect(start, cornerB, obstacles) ? 1 : 0) +
    (findBodyBlockingRect(cornerB, end, obstacles) ? 1 : 0);

  return { blockCount: Math.min(blockA, blockB) };
}

// ボックスのどの面（上下左右）から出入りするかを、相手の位置から決める
// 矢印付きボックスは、太い矢印が出ている面には矢印（線）をつながない。
// 線の矢印は、必ずボックス本体の他の面（枠）から出入りする。
function arrowBoxBlockedFace(node) {
  if (!node || !node.arrowBox || !node.arrowPartnerId) return null;
  if (typeof arrowBoxPartner === "function" && !arrowBoxPartner(node)) return null;
  return { left: "right", right: "left", top: "bottom", bottom: "top" }[node.arrowSide || "right"];
}

function alternativeFace(node, otherNode, avoid) {
  const c = getNodeCenter(node), o = getNodeCenter(otherNode);
  const dx = o.x - c.x, dy = o.y - c.y;
  const cand = [
    { side: "right", v: dx }, { side: "left", v: -dx },
    { side: "bottom", v: dy }, { side: "top", v: -dy }
  ].filter(x => x.side !== avoid);
  // 矢印が出ている面の反対側へは、よほど相手がそちらにない限り回さない
  const opp = { left: "right", right: "left", top: "bottom", bottom: "top" }[avoid];
  cand.sort((a, b) => (b.v - (b.side === opp ? 30 : 0)) - (a.v - (a.side === opp ? 30 : 0)));
  return cand[0].side;
}

function getEdgeSide(fromNode, toNode) {
  const r = getEdgeSideBase(fromNode, toNode);
  const bf = arrowBoxBlockedFace(fromNode), bt = arrowBoxBlockedFace(toNode);
  if (!bf && !bt) return r;
  const out = { fromSide: r.fromSide, toSide: r.toSide };
  if (bf && out.fromSide === bf) out.fromSide = alternativeFace(fromNode, toNode, bf);
  if (bt && out.toSide === bt) out.toSide = alternativeFace(toNode, fromNode, bt);
  return out;
}

function getEdgeSideBase(fromNode, toNode) {
  // 左右にも上下にも重なりが無い、真に斜めの位置関係にある場合は、
  // 中心座標同士の距離ではなく、実際の隙間（ギャップ）をボックスの
  // 大きさに対する比率で比べて決める。中心距離はボックスの大きさが
  // 違うだけで偏ってしまい（小さいボックスほど中心が縁寄りになる）、
  // 見た目とは逆の面が選ばれることがあるため。
  //
  // ただし、この比率だけで選んだ面がたまたま他のボックスに完全に
  // 塞がれていて（曲がり角の前後どちらの区間もブロックされている）、
  // もう一方の面なら塞がれずに済む場合は、そちらを自動的に優先する
  // （見た目が悪化するジグザグな迂回を避けるため）。
  if (isDiagonalNoOverlap(fromNode, toNode)) {
    const gapX = fromNode.x + fromNode.width <= toNode.x
      ? toNode.x - (fromNode.x + fromNode.width)
      : fromNode.x - (toNode.x + toNode.width);
    const gapY = fromNode.y + fromNode.height <= toNode.y
      ? toNode.y - (fromNode.y + fromNode.height)
      : fromNode.y - (toNode.y + toNode.height);
    const avgWidth = Math.max((fromNode.width + toNode.width) / 2, 1);
    const avgHeight = Math.max((fromNode.height + toNode.height) / 2, 1);
    const ratioX = gapX / avgWidth;
    const ratioY = gapY / avgHeight;

    const fromBelow = fromNode.y > toNode.y;
    const verticalSides = { fromSide: fromBelow ? "top" : "bottom", toSide: fromBelow ? "bottom" : "top" };

    const fromRight = fromNode.x > toNode.x;
    const horizontalSides = { fromSide: fromRight ? "left" : "right", toSide: fromRight ? "right" : "left" };

    const preferVertical = ratioY >= ratioX;
    const preferred = preferVertical ? verticalSides : horizontalSides;
    const alternative = preferVertical ? horizontalSides : verticalSides;

    const obstacles = state.nodes.filter(
      n => n.id !== fromNode.id && n.id !== toNode.id
    );
    const preferredScore = evaluateDiagonalSideOption(fromNode, toNode, preferred, obstacles);
    const alternativeScore = evaluateDiagonalSideOption(fromNode, toNode, alternative, obstacles);

    if (preferredScore.blockCount >= 2 && alternativeScore.blockCount < preferredScore.blockCount) {
      return alternative;
    }
    return preferred;
  }

  const fromCenter = getNodeCenter(fromNode);
  const toCenter = getNodeCenter(toNode);
  const dx = toCenter.x - fromCenter.x;
  const dy = toCenter.y - fromCenter.y;

  // 片方向にだけ重なっている（真上／真下、または真横に並んでいる）場合は、
  // 中心どうしの距離ではなく、重なっていない方向でつなぐ。中心距離で決めると、
  // 矢印を短くしようとボックスを近づけただけで、縦につながっていたものが
  // 急に横の面へ切り替わり、回り道（折り返し）になってしまう。
  const ovX = Math.min(fromNode.x + fromNode.width, toNode.x + toNode.width) - Math.max(fromNode.x, toNode.x);
  const ovY = Math.min(fromNode.y + fromNode.height, toNode.y + toNode.height) - Math.max(fromNode.y, toNode.y);
  if (ovX > 0 && ovY <= 0) {
    return { fromSide: dy >= 0 ? "bottom" : "top", toSide: dy >= 0 ? "top" : "bottom" };
  }
  if (ovY > 0 && ovX <= 0) {
    return { fromSide: dx >= 0 ? "right" : "left", toSide: dx >= 0 ? "left" : "right" };
  }

  if (Math.abs(dx) >= Math.abs(dy)) {
    return { fromSide: dx >= 0 ? "right" : "left", toSide: dx >= 0 ? "left" : "right" };
  }
  return { fromSide: dy >= 0 ? "bottom" : "top", toSide: dy >= 0 ? "top" : "bottom" };
}

// 直角モードの描画前に一度だけ呼ぶ：どのボックスのどの面に、
// どの矢印が何本つながるかを集計しておく。同じ面を複数の矢印が
// 使う場合、この集計をもとに接続点をずらして「合流」して見える
// のを防ぐ。
function buildEdgeSideAssignments() {
  const map = new Map(); // key: "nodeId|side" -> [{ edgeId, otherCenter }]

  for (const edge of state.edges) {
    const from = state.nodes.find(n => n.id === edge.from);
    const to = state.nodes.find(n => n.id === edge.to);
    if (!from || !to) continue;

    const { fromSide, toSide } = getEdgeSide(from, to);
    const fromKey = from.id + "|" + fromSide;
    const toKey = to.id + "|" + toSide;

    if (!map.has(fromKey)) map.set(fromKey, []);
    map.get(fromKey).push({ edgeId: edge.id, otherCenter: getNodeCenter(to) });

    if (!map.has(toKey)) map.set(toKey, []);
    map.get(toKey).push({ edgeId: edge.id, otherCenter: getNodeCenter(from) });
  }

  // 相手の位置（辺に対して垂直な軸）で並べておくと、線同士が
  // 余計に交差しにくくなる
  for (const [key, list] of map) {
    const side = key.split("|")[1];
    const axisIsY = side === "left" || side === "right";
    list.sort((a, b) => axisIsY ? a.otherCenter.y - b.otherCenter.y : a.otherCenter.x - b.otherCenter.x);
  }

  return map;
}

// ある面の中で、この矢印が何本目かに応じて接続点を少しずつずらす
// 矢印の接続点を、ボックスの角からこれだけは離す（左右の辺なら
// 上下の角から、上下の辺なら左右の角から、それぞれこの距離だけ
// 内側の範囲にしか接続点を置かない）
const ANCHOR_EDGE_MARGIN = 3;

function getSideAnchorPoint(node, side, edgeId, sideAssignments) {
  const key = node.id + "|" + side;
  const list = sideAssignments.get(key) || [];
  const index = list.findIndex(item => item.edgeId === edgeId);
  const count = list.length;

  const center = getNodeCenter(node);
  const spacing = 14; // 隣り合う矢印同士の間隔（ワールド座標）

  let offset = 0;
  if (count > 1 && index >= 0) {
    const span = (side === "left" || side === "right") ? node.height : node.width;
    const maxSpan = Math.max(0, span - ANCHOR_EDGE_MARGIN * 2); // 角に寄りすぎないよう余白を残す
    const step = Math.min(spacing, maxSpan / (count - 1 || 1));
    offset = (index - (count - 1) / 2) * step;
  }

  switch (side) {
    case "right": return { x: node.x + node.width, y: center.y + offset };
    case "left": return { x: node.x, y: center.y + offset };
    case "bottom": return { x: center.x + offset, y: node.y + node.height };
    default: return { x: center.x + offset, y: node.y }; // "top"
  }
}

// getSideAnchorPoint や snapAnchorsToOverlap（重なり範囲への寄せ）の
// 結果、接続点がボックスの角から ANCHOR_EDGE_MARGIN より近づいて
// しまうことがあるため、最後に必ずこの範囲へ収める。
function clampAnchorToEdgeMargin(node, side, point) {
  if (side === "left" || side === "right") {
    const minY = node.y + ANCHOR_EDGE_MARGIN;
    const maxY = node.y + node.height - ANCHOR_EDGE_MARGIN;
    if (maxY < minY) return; // ボックスが小さすぎて余白を確保できない場合は諦める
    point.y = Math.min(maxY, Math.max(minY, point.y));
  } else {
    const minX = node.x + ANCHOR_EDGE_MARGIN;
    const maxX = node.x + node.width - ANCHOR_EDGE_MARGIN;
    if (maxX < minX) return;
    point.x = Math.min(maxX, Math.max(minX, point.x));
  }
}

// 2つのボックスが左右にも上下にも重なりを持たない、真に斜めの
// 位置関係にあるかどうかを判定する。この場合、Z字形の経路は
// 両端に小さな段差（スタブ）ができてガタガタして見えるため、
// 1回だけ曲がるL字形に置き換えるべき対象となる。
function isDiagonalNoOverlap(fromNode, toNode) {
  const noXOverlap = fromNode.x + fromNode.width <= toNode.x || toNode.x + toNode.width <= fromNode.x;
  const noYOverlap = fromNode.y + fromNode.height <= toNode.y || toNode.y + toNode.height <= fromNode.y;
  return noXOverlap && noYOverlap;
}

/* 自動経路の仕上げ：矢印を短くしたい（ボックスを近づけた）ときに、
   細かい障害物よけの結果、いったん下がってから戻るような折り返しの形になることがある。
   曲がり角が少なく、一方向へまっすぐ進むだけのきれいな経路で、他のボックスに
   ぶつからずにつなげられるなら、そちらを使う。 */
function pathReverses(pts) {
  let sx = 0, sy = 0, rx = false, ry = false;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = Math.sign(Math.round(pts[i + 1].x - pts[i].x));
    const dy = Math.sign(Math.round(pts[i + 1].y - pts[i].y));
    if (dx) { if (sx && dx !== sx) rx = true; sx = dx; }
    if (dy) { if (sy && dy !== sy) ry = true; sy = dy; }
  }
  return rx || ry;
}

/* =========================================================
   密集した所での矢印の経路探索（曲がり角が最少の経路を探す）
   ふつうの自動経路が、ボックスの貫通・自分への重なり・曲がり角の多すぎる
   形になってしまった時だけ使う。
   ボックスの外側を一定の余白で避けながら、直角だけで進み、
   「距離＋曲がり角×ペナルティ」が最小になる道を探す（A*探索）。
   ========================================================= */
const ROUTE_MARGIN = 8;
const ROUTE_BEND_COST = 60; // 余計な曲がり角はつけない：遠回りしてでも曲がり角を減らす
const routeSearchCache = new Map();

function routeWithAStar(fromNode, toNode, fromSide, toSide, start, end, marginArg) {
  const nrm = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
  const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const fo = nrm[fromSide], to = nrm[toSide];
  const M = marginArg !== undefined ? marginArg : ROUTE_MARGIN;
  const rects = state.nodes.map(n => ({ x1: n.x - M, y1: n.y - M, x2: n.x + n.width + M, y2: n.y + n.height + M }));
  const inside = (x, y) => rects.some(r => x > r.x1 + 0.01 && x < r.x2 - 0.01 && y > r.y1 + 0.01 && y < r.y2 - 0.01);
  let scanRects = rects;
  const segFree = (ax, ay, bx, by) => {
    const lx = Math.min(ax, bx), hx = Math.max(ax, bx), ly = Math.min(ay, by), hy = Math.max(ay, by);
    for (const r of scanRects) {
      if (hx > r.x1 + 0.01 && lx < r.x2 - 0.01 && hy > r.y1 + 0.01 && ly < r.y2 - 0.01) return false;
    }
    return true;
  };

  for (const STUB of (M >= 8 ? [14, 8] : [14, 8, 5])) {
    const S1 = { x: start.x + fo[0] * STUB, y: start.y + fo[1] * STUB };
    const E1 = { x: end.x + to[0] * STUB, y: end.y + to[1] * STUB };
    if (inside(S1.x, S1.y) || inside(E1.x, E1.y)) continue;
    // 出発点・到着点の手前の短い線もボックスを横切らないこと
    if (!segFree(start.x, start.y, S1.x, S1.y) && false) continue;

    // 探す範囲は、出発点と到着点の周り（PAD）だけに絞る（速くするため）
    const PAD = 90;
    const bx1 = Math.min(S1.x, E1.x) - PAD, bx2 = Math.max(S1.x, E1.x) + PAD;
    const by1 = Math.min(S1.y, E1.y) - PAD, by2 = Math.max(S1.y, E1.y) + PAD;
    const xsSet = new Set([S1.x, E1.x, bx1, bx2]), ysSet = new Set([S1.y, E1.y, by1, by2]);
    for (const r of rects) {
      if (r.x2 < bx1 || r.x1 > bx2 || r.y2 < by1 || r.y1 > by2) continue;
      for (const v of [r.x1, r.x2]) if (v >= bx1 && v <= bx2) xsSet.add(v);
      for (const v of [r.y1, r.y2]) if (v >= by1 && v <= by2) ysSet.add(v);
    }
    scanRects = rects.filter(r => !(r.x2 < bx1 || r.x1 > bx2 || r.y2 < by1 || r.y1 > by2));
    // 出発点・到着点の座標は必ずそのまま使い、近い値の線はそちらに寄せる
    const uniq = (set, must) => {
      const out = [];
      for (const v of must.slice().sort((p, q) => p - q)) if (!out.length || v - out[out.length - 1] > 0.001) out.push(v);
      for (const v of [...set].sort((p, q) => p - q)) if (!out.some(o => Math.abs(o - v) <= 0.5)) out.push(v);
      return out.sort((p, q) => p - q);
    };
    const xs = uniq(xsSet, [S1.x, E1.x]), ys = uniq(ysSet, [S1.y, E1.y]);
    const nearIdx = (arr, v) => { let b = 0, bd = Infinity; arr.forEach((a, i) => { const d = Math.abs(a - v); if (d < bd) { bd = d; b = i; } }); return b; };
    const sx = nearIdx(xs, S1.x), sy = nearIdx(ys, S1.y), ex = nearIdx(xs, E1.x), ey = nearIdx(ys, E1.y);
    const W = xs.length, H = ys.length;
    const key = (ix, iy, d) => (iy * W + ix) * 4 + d;
    const startDir = DIRS.findIndex(d => d[0] === fo[0] && d[1] === fo[1]);
    const endDir = DIRS.findIndex(d => d[0] === -to[0] && d[1] === -to[1]); // E1 から end へ向かう向き

    // 優先度つきキュー（単純な二分ヒープ）
    const heap = [];
    const push = (it) => { heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p].f <= heap[i].f) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let l = 2 * i + 1, r = l + 1, m = i; if (l < heap.length && heap[l].f < heap[m].f) m = l; if (r < heap.length && heap[r].f < heap[m].f) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const h = (ix, iy) => Math.abs(xs[ix] - E1.x) + Math.abs(ys[iy] - E1.y);

    // 格子の各区間（となり合う交点どうしの線）が、ボックスにふさがれているかを先に調べておく。
    // （探索のたびにボックス全部と当たり判定をすると遅いため）
    const blockedH = new Uint8Array(W * H); // (ix,iy) → (ix+1,iy)
    const blockedV = new Uint8Array(W * H); // (ix,iy) → (ix,iy+1)
    for (const r of scanRects) {
      for (let iy = 0; iy < H; iy++) {
        const y = ys[iy];
        if (y > r.y1 + 0.01 && y < r.y2 - 0.01) {
          for (let ix = 0; ix < W - 1; ix++) {
            if (xs[ix + 1] > r.x1 + 0.01 && xs[ix] < r.x2 - 0.01) blockedH[iy * W + ix] = 1;
          }
        }
      }
      for (let ix = 0; ix < W; ix++) {
        const x = xs[ix];
        if (x > r.x1 + 0.01 && x < r.x2 - 0.01) {
          for (let iy = 0; iy < H - 1; iy++) {
            if (ys[iy + 1] > r.y1 + 0.01 && ys[iy] < r.y2 - 0.01) blockedV[iy * W + ix] = 1;
          }
        }
      }
    }
    const best = new Float64Array(W * H * 4).fill(Infinity);
    const prev = new Int32Array(W * H * 4).fill(-1);
    const k0 = key(sx, sy, startDir);
    best[k0] = 0;
    push({ ix: sx, iy: sy, d: startDir, g: 0, f: h(sx, sy) });
    let goal = null;
    let guard = 0;
    while (heap.length && guard++ < 200000) {
      const cur = pop();
      const ck = key(cur.ix, cur.iy, cur.d);
      if (cur.g > best[ck] + 1e-9) continue;
      if (cur.ix === ex && cur.iy === ey) {
        // 最後に end へ入る向きが違えば曲がり角1つぶん
        const fin = cur.g + (cur.d === endDir ? 0 : ROUTE_BEND_COST);
        if (!goal || fin < goal.cost) goal = { cost: fin, k: ck };
        // これ以上良くはならないので打ち切り（ヒープ先頭がより悪ければ）
        if (!heap.length || heap[0].f >= goal.cost) break;
        continue;
      }
      for (let d = 0; d < 4; d++) {
        if ((d + 2) % 4 === cur.d) continue; // 来た道は戻らない
        const nx = cur.ix + DIRS[d][0], ny = cur.iy + DIRS[d][1];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const blocked = d === 0 ? blockedH[cur.iy * W + cur.ix]
          : d === 2 ? blockedH[cur.iy * W + nx]
          : d === 1 ? blockedV[cur.iy * W + cur.ix]
          : blockedV[ny * W + cur.ix];
        if (blocked) continue;
        const len = Math.abs(xs[nx] - xs[cur.ix]) + Math.abs(ys[ny] - ys[cur.iy]);
        const g = cur.g + len + (d === cur.d ? 0 : ROUTE_BEND_COST);
        const nk = key(nx, ny, d);
        if (best[nk] <= g) continue;
        best[nk] = g;
        prev[nk] = ck;
        push({ ix: nx, iy: ny, d, g, f: g + h(nx, ny) });
      }
    }
    if (!goal) continue;

    const cells = [];
    for (let k = goal.k; k !== -1; k = prev[k]) {
      const d = k % 4, idx = (k - d) / 4;
      cells.push({ x: xs[idx % W], y: ys[Math.floor(idx / W)] });
    }
    cells.reverse();
    let pts = [start, S1, ...cells.slice(1), E1, end];
    // 同じ点・一直線上の余分な点を整理
    const out = [];
    for (const p of pts) {
      if (out.length && Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) < 0.01) continue;
      out.push({ x: p.x, y: p.y });
    }
    // 一直線上の余分な点を消す
    const simp = [];
    for (const p of out) {
      while (simp.length >= 2) {
        const a = simp[simp.length - 2], b = simp[simp.length - 1];
        if ((Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - p.x) < 0.01) ||
            (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - p.y) < 0.01)) simp.pop(); else break;
      }
      simp.push(p);
    }
    return simp;
  }
  return null;
}

// 矢印が「ひどい形」かどうか（曲がり角が多い・自分に重なる・ボックスを貫く・端が不正）
function edgeRouteIsPoor(pts, fromNode, toNode, endsOk) {
  if (!endsOk) return true;
  if (pts.length > 4) return true; // 曲がり角が3つ以上なら、減らせないか探す
  if (typeof routeSelfOverlaps === "function" && routeSelfOverlaps(pts)) return true;
  const others = state.nodes.filter(n => n.id !== fromNode.id && n.id !== toNode.id);
  for (let i = 0; i < pts.length - 1; i++) {
    if (findBodyBlockingRect(pts[i], pts[i + 1], others)) return true;
  }
  return false;
}

function routeCostOf(pts) {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) len += Math.abs(pts[i].x - pts[i + 1].x) + Math.abs(pts[i].y - pts[i + 1].y);
  return len + ROUTE_BEND_COST * Math.max(0, pts.length - 2);
}

function dropCollinear(pts) {
  const simp = [];
  for (const p of pts) {
    while (simp.length >= 2) {
      const a = simp[simp.length - 2], b = simp[simp.length - 1];
      if ((Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - p.x) < 0.01) ||
          (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - p.y) < 0.01)) simp.pop(); else break;
    }
    simp.push(p);
  }
  return simp;
}

function computeOrthogonalPoints(fromNode, toNode, edgeId, sideAssignments) {
  return dropCollinear(computeOrthogonalPointsPolished(fromNode, toNode, edgeId, sideAssignments));
}

function computeOrthogonalPointsPolished(fromNode, toNode, edgeId, sideAssignments) {
  const pts = computeOrthogonalPointsCore(fromNode, toNode, edgeId, sideAssignments);
  if (!pts || pts.length < 2) return pts;

  const { fromSide, toSide } = getEdgeSide(fromNode, toNode);
  const nrm = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
  const P = pts[0], E = pts[pts.length - 1];
  const fo = nrm[fromSide], to = nrm[toSide];
  const endsOk = (() => {
    const a0 = pts[1], b0 = pts[pts.length - 2];
    return Math.sign(a0.x - P.x) === fo[0] && Math.sign(a0.y - P.y) === fo[1] &&
      Math.sign(E.x - b0.x) === -to[0] && Math.sign(E.y - b0.y) === -to[1];
  })();
  if (endsOk && (pts.length < 4 || !pathReverses(pts)) && !edgeRouteIsPoor(pts, fromNode, toNode, endsOk)) return pts;
  const others = state.nodes.filter(n => n.id !== fromNode.id && n.id !== toNode.id);
  const xs = [(P.x + E.x) / 2], ys = [(P.y + E.y) / 2];
  const cands = [];
  if (Math.abs(P.x - E.x) < 0.01 || Math.abs(P.y - E.y) < 0.01) cands.push([]);
  cands.push([{ x: E.x, y: P.y }], [{ x: P.x, y: E.y }]);
  xs.forEach(m => cands.push([{ x: m, y: P.y }, { x: m, y: E.y }]));
  ys.forEach(m => cands.push([{ x: P.x, y: m }, { x: E.x, y: m }]));

  let best = null, bestKey = null;
  for (const mids of cands) {
    const raw = simplifyOrthogonalPoints(dedupeEdgePoints([P, ...mids, E]));
    if (raw.length < 2 || pathReverses(raw)) continue;
    const a = raw[1], b = raw[raw.length - 2];
    // 出る向き・入る向きが面に直角で、外向きであること
    const d0 = [Math.sign(a.x - P.x), Math.sign(a.y - P.y)];
    const d1 = [Math.sign(E.x - b.x), Math.sign(E.y - b.y)];
    if (d0[0] !== fo[0] || d0[1] !== fo[1]) continue;
    if (d1[0] !== -to[0] || d1[1] !== -to[1]) continue;
    let ok = true, minSeg = Infinity;
    for (let i = 0; i < raw.length - 1 && ok; i++) {
      const L = Math.abs(raw[i].x - raw[i + 1].x) + Math.abs(raw[i].y - raw[i + 1].y);
      minSeg = Math.min(minSeg, L);
      if (findBlockingRect(raw[i], raw[i + 1], others, 3)) ok = false;
      // 自分たちのボックスの中を通らない
      for (const nd of [fromNode, toNode]) {
        for (let t = 0.1; t < 1; t += 0.2) {
          const q = { x: raw[i].x + (raw[i + 1].x - raw[i].x) * t, y: raw[i].y + (raw[i + 1].y - raw[i].y) * t };
          if (pointStrictlyInsideRect(q, nd, 0.5)) ok = false;
        }
      }
    }
    if (!ok || minSeg < 5) continue;
    const key = raw.length * 1000 - minSeg;
    if (bestKey === null || key < bestKey) { bestKey = key; best = raw; }
  }
  if (best && !edgeRouteIsPoor(best, fromNode, toNode, true)) return best;

  // 密集した所：曲がり角が最少の経路を探し直す（結果は覚えておく）
  const r1 = (v) => Math.round(v * 10) / 10;
  const ckey = edgeId + "|" + fromNode.id + ">" + toNode.id + "|" + fromSide + toSide + "|" +
    r1(P.x) + "," + r1(P.y) + "," + r1(E.x) + "," + r1(E.y) + "|" +
    state.nodes.map(n => r1(n.x) + "," + r1(n.y) + "," + r1(n.width) + "," + r1(n.height)).join(";");
  let found = routeSearchCache.get(ckey);
  if (found === undefined) {
    found = null;
    const opp = { left: "right", right: "left", top: "bottom", bottom: "top" };
    const sidesList = ["left", "right", "top", "bottom"];
    // 余白を狭めたり、別の面から出入りしたりすれば、ずっと短い経路があることがある
    // （例：ボックスの間のすき間を通る）。ふつうに見つかった経路が「直線距離のわりに遠回り」
    // のときは、他の余白・他の面の組み合わせも調べて、いちばん短い経路を選ぶ。
    // 余白を狭めるほど・面を変えるほどわずかに不利にして、ふつうの場合は今までと同じ経路になる。
    const direct = Math.abs(P.x - E.x) + Math.abs(P.y - E.y);
    const goodEnough = direct + ROUTE_BEND_COST * 2;
    let bestScore = Infinity;
    for (const [margin, mPen] of [[ROUTE_MARGIN, 0], [4, 20], [2, 40]]) {
      const pref = routeWithAStar(fromNode, toNode, fromSide, toSide, P, E, margin);
      if (pref) {
        const sc = routeCostOf(pref) + mPen;
        if (sc < bestScore) { bestScore = sc; found = pref; }
        if (routeCostOf(pref) <= goodEnough) break;
      }
      if (found && bestScore <= goodEnough) break;
      for (const fs of sidesList) for (const ts of sidesList) {
        if (fs === fromSide && ts === toSide) continue;
        const a = getSideAnchorPoint(fromNode, fs, edgeId, sideAssignments);
        const b = getSideAnchorPoint(toNode, ts, edgeId, sideAssignments);
        const r = routeWithAStar(fromNode, toNode, fs, ts, a, b, margin);
        if (r) {
          const sc = routeCostOf(r) + mPen + ((fs !== fromSide) + (ts !== toSide)) * 15;
          if (sc < bestScore) { bestScore = sc; found = r; }
        }
      }
    }
    if (routeSearchCache.size > 600) routeSearchCache.clear();
    routeSearchCache.set(ckey, found || null);
  }
  let cand = found && found.map(p => ({ x: p.x, y: p.y }));
  if (cand) cand = straightenEndJogs(cand, fromNode, toNode);
  const baseline = best || pts;
  if (cand) {
    const poorBase = edgeRouteIsPoor(baseline, fromNode, toNode, endsOk);
    if (poorBase || routeCostOf(cand) < routeCostOf(baseline)) return cand;
  }
  return baseline;
}

// 経路探索の結果の両端にある、小さな段差（ずれ）をなくす。
// 例：…→横→縦（短い）→横→ボックス の形で、最後の横線をひとつ前の横線の高さに
// 揃えても（ボックスの面の範囲内で、他のボックスを横切らない）よければ、
// 段差をやめて1本の線にする。
function straightenEndJogs(route, fromNode, toNode) {
  const others = state.nodes.filter(n => n.id !== fromNode.id && n.id !== toNode.id);
  const M = ANCHOR_EDGE_MARGIN;
  const once = (pts, node) => {
    // pts の末尾が node に入る。末尾4点 p1,p2,p3,p4 の p1→p2 と p3→p4 が平行なら段差
    const n = pts.length;
    if (n < 5) return pts; // 始点側の4点は残す（少なくとも始点＋3点以上のときだけ）
    const [p1, p2, p3, p4] = pts.slice(n - 4);
    const horiz = Math.abs(p1.y - p2.y) < 0.01 && Math.abs(p3.y - p4.y) < 0.01 && Math.abs(p2.x - p3.x) < 0.01;
    const vert = Math.abs(p1.x - p2.x) < 0.01 && Math.abs(p3.x - p4.x) < 0.01 && Math.abs(p2.y - p3.y) < 0.01;
    if (!horiz && !vert) return pts;
    const jog = horiz ? Math.abs(p3.y - p2.y) : Math.abs(p3.x - p2.x);
    if (jog > 40) return pts;
    const np4 = horiz ? { x: p4.x, y: p1.y } : { x: p1.x, y: p4.y };
    const lo = (horiz ? node.y : node.x) + M, hi = (horiz ? node.y + node.height : node.x + node.width) - M;
    const v = horiz ? np4.y : np4.x;
    if (v < lo || v > hi) return pts;
    if (findBlockingRect(p1, np4, others, EDGE_OBSTACLE_MARGIN)) return pts;
    const out = pts.slice(0, n - 4); out.push(p1, np4);
    return out;
  };
  let r = once(route, toNode);
  r = once(r.slice().reverse(), fromNode).reverse();
  return r;
}

function computeOrthogonalPointsCore(fromNode, toNode, edgeId, sideAssignments) {
  const { fromSide, toSide } = getEdgeSide(fromNode, toNode);

  const start = getSideAnchorPoint(fromNode, fromSide, edgeId, sideAssignments);
  const end = getSideAnchorPoint(toNode, toSide, edgeId, sideAssignments);

  const obstacles = state.nodes.filter(
    n => n.id !== fromNode.id && n.id !== toNode.id
  );

  const horizontal = fromSide === "left" || fromSide === "right";

  // ボックス同士が、出入りする辺と垂直な方向（左右から出す場合は
  // 上下方向）で少しでも重なっているなら、接続点をそれぞれのボックス
  // 中心ではなく、その重なっている範囲の中に寄せる。
  // これをしないと、ボックス同士がほんの数pxしか重ならない場合に、
  // 「相手のすぐ横まで来ているのに、わざわざ自分の中心の高さまで
  // 大回りしてから曲がる」ような不格好な経路になってしまう
  // （矢印の先端が相手のボックスの角ギリギリにしか刺さらず、
  // ぶつかっていないように見えるバグの原因にもなっていた）。
  snapAnchorsToOverlap(fromNode, toNode, start, end, horizontal);

  // 上のどちらの調整でも、接続点がボックスの角に寄りすぎることが
  // あるため、最後に必ず角から ANCHOR_EDGE_MARGIN 分だけ離す。
  clampAnchorToEdgeMargin(fromNode, fromSide, start);
  clampAnchorToEdgeMargin(toNode, toSide, end);

  // ほとんど一直線に並んでいる場合、小さな段差をつけるより
  // 少し接続位置をずらしてでも直線で結んだ方がきれいに見える。
  const straight = trySnapToStraightLine(fromNode, toNode, start, end, horizontal, obstacles);
  if (straight) return straight;

  // 2つのボックスが斜め（左右にも上下にも重なりが無い位置関係）に
  // 離れている場合、中間点を2つ挟むZ字形（横→縦→横、など）にすると、
  // 隙間が狭い時に両端の短い区間がガタガタして見えてしまう
  // （矢印がボックスの角のすぐ横で小さく段差になる、いわゆる
  // 「見た目がガクガクする」問題）。この場合は代わりに1回だけ
  // 曲がる形（横→縦、または縦→横）にして、すっきり角を回り込ませる。
  // ただし、L字形の最初の区間は必ず自分の面（fromSideの境界線）の
  // 高さ・位置をそのまま使うため、同じ面から複数の矢印が斜め方向へ
  // 出ている場合、行き先が違っても最初の区間が同じ高さ・同じ位置を
  // 通ってしまい、線同士が重なって「合流」して見えてしまう
  // （この区間は境界線に接しているため separateOrthogonalSegments では
  // ずらせない）。そのため、出る側・着く側のどちらかの面を他の矢印と
  // 共有している場合は、L字形にはせず、下のレーンずらし対応済みの
  // Z字形ロジックにフォールバックする。
  const fromSideShared = (sideAssignments.get(fromNode.id + "|" + fromSide) || []).length > 1;
  const toSideShared = (sideAssignments.get(toNode.id + "|" + toSide) || []).length > 1;

  // L字形（斜め配置向けの1回だけ曲がる経路）で作った結果を覚えておき、
  // 28px確保できなかった場合は下のZ字形ロジックの結果と比べて、
  // より長い方（=矢じりの根元がより潰れて見えない方）を採用する。
  let diagonalCandidate = null;

  if (isDiagonalNoOverlap(fromNode, toNode) && !fromSideShared && !toSideShared) {
    const cornerA = { x: end.x, y: start.y };
    const cornerB = { x: start.x, y: end.y };

    const blockA1 = findBodyBlockingRect(start, cornerA, obstacles);
    const blockA2 = findBodyBlockingRect(cornerA, end, obstacles);
    const blockB1 = findBodyBlockingRect(start, cornerB, obstacles);
    const blockB2 = findBodyBlockingRect(cornerB, end, obstacles);
    const aBlockCount = (blockA1 ? 1 : 0) + (blockA2 ? 1 : 0);
    const bBlockCount = (blockB1 ? 1 : 0) + (blockB2 ? 1 : 0);

    // 曲がり角（cornerA/cornerB）自体が別のボックスの内側に入り込んで
    // しまう場合、その両側の区間が両方ともブロックされる
    // （aBlockCount/bBlockCount が 2）。両方の折れ方でそれが起きる場合は
    // L字形では安全に描けないので、より複雑な迂回ができる従来のZ字形
    // ロジック（このifブロックの外）にフォールバックする。
    if (aBlockCount < 2 || bBlockCount < 2) {
      // cornerA（横→縦、または縦→横のうち出る側を優先する形）を基本とし、
      // ブロックされている場合のみ cornerB に切り替える。cornerA は
      // 出る側（fromSide）の面に沿って進んでから、着く側（toSide）へは
      // 垂直に直接入るため、矢じりの向きが着く面と一致してきれいに見える。
      const candidate = aBlockCount <= bBlockCount
        ? [start, cornerA, end]
        : [start, cornerB, end];

      const resolvedL = resolveEdgeCollisions(candidate, obstacles, EDGE_OBSTACLE_MARGIN);
      const dezigzaggedL = simplifyShortZigzags(resolvedL, obstacles, EDGE_OBSTACLE_MARGIN, 15);
      const simplifiedL = simplifyOrthogonalPoints(dezigzaggedL);
      const safeL = enforceNoBodyIntersections(simplifiedL, obstacles, EDGE_OBSTACLE_MARGIN);

      // 最後の区間が極端に短い（矢じりの根元が線とほぼ重なり、矢印が
      // 潰れて見えてしまうレベルの）場合に限り、より長い方の曲がり方に
      // 切り替える。通常は cornerA（着く面に垂直に入る自然な向き）を
      // 優先したいので、本当に矢じりが潰れる危険がある場合だけの
      // 例外的な救済とする（多少短いだけなら cornerA の見た目を優先）。
      const RESCUE_THRESHOLD = 14; // MIN_FINAL_SEGMENT_LENGTH の半分程度（曲がり角が1つしかなく譲れる余地が無いため、緩めの基準にする）
      const finalTip = safeL[safeL.length - 1];
      const finalBend = safeL[safeL.length - 2];
      const finalLen = finalBend ? Math.hypot(finalTip.x - finalBend.x, finalTip.y - finalBend.y) : Infinity;
      if (finalLen < RESCUE_THRESHOLD && safeL.length === 3) {
        const swapped = aBlockCount <= bBlockCount
          ? [start, cornerB, end]
          : [start, cornerA, end];
        const swappedBlockCount = aBlockCount <= bBlockCount ? bBlockCount : aBlockCount;
        if (swappedBlockCount < 2) {
          const resolvedS = resolveEdgeCollisions(swapped, obstacles, EDGE_OBSTACLE_MARGIN);
          const dezigzaggedS = simplifyShortZigzags(resolvedS, obstacles, EDGE_OBSTACLE_MARGIN, 15);
          const simplifiedS = simplifyOrthogonalPoints(dezigzaggedS);
          const safeS = enforceNoBodyIntersections(simplifiedS, obstacles, EDGE_OBSTACLE_MARGIN);
          const sTip = safeS[safeS.length - 1];
          const sBend = safeS[safeS.length - 2];
          const sLen = sBend ? Math.hypot(sTip.x - sBend.x, sTip.y - sBend.y) : 0;
          if (sLen > finalLen) {
            diagonalCandidate = enforceMinimumFinalSegmentLength(safeS, obstacles, fromNode, toNode);
          }
        }
      }

      if (!diagonalCandidate) {
        diagonalCandidate = enforceMinimumFinalSegmentLength(safeL, obstacles, fromNode, toNode);
      }

      // 28px確保できていれば、このすっきりしたL字形をそのまま採用する
      // （わざわざZ字形の複雑な迂回に切り替える必要はない）。
      const dTip = diagonalCandidate[diagonalCandidate.length - 1];
      const dBend = diagonalCandidate[diagonalCandidate.length - 2];
      const dFinalLen = dBend ? Math.hypot(dTip.x - dBend.x, dTip.y - dBend.y) : Infinity;
      if (dFinalLen >= MIN_FINAL_SEGMENT_LENGTH - 0.01) {
        return diagonalCandidate;
      }
      // 28pxに届かない場合は、下のZ字形ロジックも試してから、
      // より長く確保できる方を最終的に選ぶ（このifブロックの外へ続く）。
    }
  }

  // 同じ辺から出た矢印同士は、曲がる位置（中間座標）がたまたま
  // 近い値になると、そこから先しばらく2本がほぼ重なって並走して
  // しまい、絡まって見える。それを防ぐため、同じ辺を使う矢印ごとに
  // 曲がる位置を意図的にずらす。
  const laneOffset = getEdgeLaneOffset(fromNode, fromSide, edgeId, sideAssignments);

  let points;

  // ボックス同士が出入りの軸方向で重なっていると（例：左のボックスの
  // 右端が、右のボックスの左端を超えている場合）、単純な中間点の
  // 計算では出た方向と逆向きに戻ってしまい、自分のボックスの中に
  // 線が折り返して見えるバグになる。出た側の向きには必ずこれだけ
  // 進んでから曲がるようにして防ぐ。
  // ただし、ボックス同士がもともと近い場合にまでこの分だけ強引に
  // 押し出すと、今度は相手側の境界を通り越してしまうので、
  // 実際の間隔の半分を超えないように上限をつける。
  const STUB = 12;

  if (horizontal) {
    const gapX = Math.abs(start.x - end.x);
    const effectiveStubX = Math.min(STUB, Math.max(2, gapX / 2));

    let midX = (start.x + end.x) / 2 + laneOffset;
    midX = fromSide === "right"
      ? Math.max(midX, start.x + effectiveStubX)
      : Math.min(midX, start.x - effectiveStubX);

    // 上と同じ理由で、到着側（toNode）の自分の箱の中にも
    // 曲がり位置がめり込まないようにする。
    // laneOffset（同じ辺を使う矢印同士をずらす量）が大きく、
    // かつ2つの箱の間隔が狭いと、上のstart側だけの制限では
    // 曲がり位置が相手の箱を突き抜けてしまうことがあった
    // （例：矢印が相手の箱の中を貫通してから底面に刺さって見えるバグ）。
    midX = toSide === "right"
      ? Math.max(midX, end.x + effectiveStubX)
      : Math.min(midX, end.x - effectiveStubX);

    midX = nudgeEdgeCoordinate(midX, true, start, end, obstacles, EDGE_OBSTACLE_MARGIN);
    points = [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end];
  } else {
    const gapY = Math.abs(start.y - end.y);
    const effectiveStubY = Math.min(STUB, Math.max(2, gapY / 2));

    let midY = (start.y + end.y) / 2 + laneOffset;
    midY = fromSide === "bottom"
      ? Math.max(midY, start.y + effectiveStubY)
      : Math.min(midY, start.y - effectiveStubY);

    // 到着側（toNode）の箱の中にも曲がり位置がめり込まないようにする
    // （上のhorizontal分岐と同じ理由）。
    midY = toSide === "bottom"
      ? Math.max(midY, end.y + effectiveStubY)
      : Math.min(midY, end.y - effectiveStubY);

    midY = nudgeEdgeCoordinate(midY, false, start, end, obstacles, EDGE_OBSTACLE_MARGIN);
    points = [start, { x: start.x, y: midY }, { x: end.x, y: midY }, end];
  }

  const resolved = resolveEdgeCollisions(points, obstacles, EDGE_OBSTACLE_MARGIN);
  const dezigzagged = simplifyShortZigzags(resolved, obstacles, EDGE_OBSTACLE_MARGIN, 15);
  const simplified = simplifyOrthogonalPoints(dezigzagged);
  const safe = enforceNoBodyIntersections(simplified, obstacles, EDGE_OBSTACLE_MARGIN);
  const zResult = enforceMinimumFinalSegmentLength(safe, obstacles, fromNode, toNode);

  // 斜め配置のL字形では28pxを確保できなかった場合だけここに来る。
  // Z字形（このZ字形自身も確保できているとは限らない）と比べて、
  // 矢じりの根元がより潰れずに済む方を採用する。
  if (diagonalCandidate) {
    const zTip = zResult[zResult.length - 1];
    const zBend = zResult[zResult.length - 2];
    const zFinalLen = zBend ? Math.hypot(zTip.x - zBend.x, zTip.y - zBend.y) : Infinity;

    const dTip = diagonalCandidate[diagonalCandidate.length - 1];
    const dBend = diagonalCandidate[diagonalCandidate.length - 2];
    const dFinalLen = dBend ? Math.hypot(dTip.x - dBend.x, dTip.y - dBend.y) : Infinity;

    return zFinalLen > dFinalLen ? zResult : diagonalCandidate;
  }

  return zResult;
}

// 障害物を迂回した直後に、すぐ近くでもう一度同じ向きに曲がるだけの
// 短い区間があると、階段のような見た目になってしまう。
// そのようなペアを見つけたら、1回の曲がりにまとめる。
// （無限ループを避けるため、1本のパスにつき前から後ろへ1回だけ走査する）
function simplifyShortZigzags(points, obstacles, margin, minGap) {
  if (points.length < 4) return points;

  const result = [points[0]];
  let i = 0;

  while (i < points.length - 3) {
    const p0 = result[result.length - 1];
    const p1 = points[i + 1], p2 = points[i + 2], p3 = points[i + 3];
    const midLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);

    if (midLen > 0 && midLen < minGap) {
      const seg1Vertical = p0.x === p1.x;
      const seg2Vertical = p2.x === p3.x;
      const seg1Horizontal = p0.y === p1.y;
      const seg2Horizontal = p2.y === p3.y;

      let candidate = null;
      if (seg1Vertical && seg2Vertical) candidate = { x: p1.x, y: p3.y };
      else if (seg1Horizontal && seg2Horizontal) candidate = { x: p3.x, y: p1.y };

      if (candidate) {
        // p0-p1（既に確定済みの区間）はそのまま延長する形になるので、
        // 新たにチェックすべきなのは「p1からcandidateまで」（p0-p1の
        // 延長部分）と「candidateからp3まで」（p2-p3の延長部分）。
        const okB = !findBlockingRect(p1, candidate, obstacles, margin);
        const okC = !findBlockingRect(candidate, p3, obstacles, margin);

        if (okB && okC) {
          // 以前はここで p1 と candidate の両方を push し、i += 3 として
          // いたため、p3（＝矢印の本当の到達点。ボックスの縁ぎりぎり
          // まで来ている場合はそのボックスに接続するための座標）が
          // 一度も result に入らないまま読み飛ばされてしまっていた。
          // p1（曲がり角の一時的な高さ/位置）は本来この簡略化で消して
          // よいはずの点で、逆に「本当に残すべき p3」を消してしまう
          // 逆転したバグになっていた。
          // これにより、例えば矢印の終点がボックスの角の少し外側の
          // x（またはy）にずれてしまい、「ボックスに矢印がちゃんと
          // 繋がっていない」ように見える不具合が起きていた。
          // 正しくは、p1・p2を消してcandidate（新しい1つの曲がり角）
          // だけを挟み、p3はそのまま次の走査対象（＝最終的にはpushされる
          // 本来の終点）として残す。
          result.push(candidate);
          i += 2;
          continue;
        }
      }
    }

    result.push(p1);
    i += 1;
  }

  while (i + 1 < points.length) {
    result.push(points[i + 1]);
    i++;
  }

  return dedupeEdgePoints(result);
}

// 3点が一直線上にあるときの「意味のない中間点」を取り除く。
// これをやらないと、本来1本の直線であるべき区間が2つのセグメントに
// 分かれたままになり、見た目の段差や、交差判定が同じ場所で
// 二重に発生する（飛び越えの弧が二重に見える）原因になる。
function simplifyOrthogonalPoints(points) {
  const result = [points[0]];

  for (let i = 1; i < points.length - 1; i++) {
    const prev = result[result.length - 1];
    const curr = points[i];
    const next = points[i + 1];

    const collinear =
      (prev.x === curr.x && curr.x === next.x) ||
      (prev.y === curr.y && curr.y === next.y);

    if (collinear) continue;

    result.push(curr);
  }

  result.push(points[points.length - 1]);
  return result;
}

// 左右（または上下）から出す辺同士が、出入りの向きと垂直な軸で
// 実際に重なっている範囲があれば、接続点をその範囲の中に収まるよう
// 寄せる。trySnapToStraightLine は「余白込みで綺麗に一直線にできる
// 場合」だけを対象にした強めの条件のため、それには満たない
// わずかな重なりしかないケースを拾えない。そのようなケースを
// 拾って、無駄に大回りする経路になるのを防ぐための下準備。
function snapAnchorsToOverlap(fromNode, toNode, start, end, horizontal) {
  if (horizontal) {
    const top = Math.max(fromNode.y, toNode.y);
    const bottom = Math.min(fromNode.y + fromNode.height, toNode.y + toNode.height);
    if (bottom <= top) return; // 重なりが無ければ何もしない

    start.y = Math.min(bottom, Math.max(top, start.y));
    end.y = Math.min(bottom, Math.max(top, end.y));
  } else {
    const left = Math.max(fromNode.x, toNode.x);
    const right = Math.min(fromNode.x + fromNode.width, toNode.x + toNode.width);
    if (right <= left) return;

    start.x = Math.min(right, Math.max(left, start.x));
    end.x = Math.min(right, Math.max(left, end.x));
  }
}

// ズレがこの範囲内なら、段差をつけずに直線で結ぶことを試みる
const STRAIGHT_SNAP_THRESHOLD = 30;

function trySnapToStraightLine(fromNode, toNode, start, end, horizontal, obstacles) {
  // ガタガタ（小さな段差）を避けるため、できるだけ直線で結ぶ。
  // まず通常の余白で探し、無理なら余白を少し詰めて探す
  // （ボックスの縁ぎりぎりにはなるが、小さな段差が並ぶよりきれいなため）。
  const attempts = [
    { inset: 6, margin: EDGE_OBSTACLE_MARGIN },
    { inset: 2, margin: 1.5 }
  ];

  for (const att of attempts) {
    let lo, hi, mid;
    if (horizontal) {
      if (Math.abs(start.y - end.y) > STRAIGHT_SNAP_THRESHOLD) return null;
      lo = Math.max(fromNode.y, toNode.y) + att.inset;
      hi = Math.min(fromNode.y + fromNode.height, toNode.y + toNode.height) - att.inset;
      mid = (start.y + end.y) / 2;
    } else {
      if (Math.abs(start.x - end.x) > STRAIGHT_SNAP_THRESHOLD) return null;
      lo = Math.max(fromNode.x, toNode.x) + att.inset;
      hi = Math.min(fromNode.x + fromNode.width, toNode.x + toNode.width) - att.inset;
      mid = (start.x + end.x) / 2;
    }
    if (hi < lo) continue; // 重なる範囲がなければ直線にできない

    // 範囲内の候補を、理想の位置に近い順に試す
    const cands = [Math.min(hi, Math.max(lo, mid))];
    for (let i = 0; i <= 16; i++) cands.push(lo + (hi - lo) * i / 16);
    cands.sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid));

    for (const c of cands) {
      const line = horizontal
        ? [{ x: start.x, y: c }, { x: end.x, y: c }]
        : [{ x: c, y: start.y }, { x: c, y: end.y }];
      if (!findBlockingRect(line[0], line[1], obstacles, att.margin)) return line;
    }
  }

  return null; // 直線にすると他のボックスに重なるなら諦めて通常の経路にする
}

function getEdgeLaneOffset(node, side, edgeId, sideAssignments) {
  const key = node.id + "|" + side;
  const list = sideAssignments.get(key) || [];
  const index = list.findIndex(item => item.edgeId === edgeId);
  const count = list.length;

  if (count <= 1 || index < 0) return 0;

  const spacing = 50; // レーン同士の間隔（ワールド座標）
  return (index - (count - 1) / 2) * spacing;
}

// 候補となる曲がり位置（縦線ならX、横線ならY）を、障害物にかぶらない
// 位置までまとめてずらす。まだ交差が残る場合は resolveEdgeCollisions が
// 個別の区間ごとに迂回させる。
function nudgeEdgeCoordinate(coord, axisIsX, p1, p2, obstacles, margin) {
  let value = coord;

  const y1 = Math.min(p1.y, p2.y), y2 = Math.max(p1.y, p2.y);
  const x1 = Math.min(p1.x, p2.x), x2 = Math.max(p1.x, p2.x);

  // 経路の高さ（または幅）の範囲にかかる可能性がある障害物だけに絞る
  const candidates = obstacles.filter(rect => {
    const ry1 = rect.y - margin, ry2 = rect.y + rect.height + margin;
    const rx1 = rect.x - margin, rx2 = rect.x + rect.width + margin;
    return axisIsX ? (y2 >= ry1 && y1 <= ry2) : (x2 >= rx1 && x1 <= rx2);
  });

  for (let iter = 0; iter < 8; iter++) {
    // valueに実際にかかっている障害物から出発し、範囲が重なる限り
    // 次々に取り込んで、鎖状につながった障害物をまとめて1つの
    // 範囲として扱う。1つずつ避けようとすると、隣の障害物の内側に
    // 押し戻されてピンポンし続けることがあったため
    // （例：箱が3つ以上、少しずつ重なりながら並んでいる場合）。
    let lo = null, hi = null;
    let changed = true;

    while (changed) {
      changed = false;

      for (const rect of candidates) {
        const rlo = axisIsX ? rect.x - margin : rect.y - margin;
        const rhi = axisIsX ? rect.x + rect.width + margin : rect.y + rect.height + margin;

        const touches = lo === null
          ? (value >= rlo && value <= rhi)
          : (rhi >= lo && rlo <= hi);

        if (!touches) continue;

        const newLo = lo === null ? rlo : Math.min(lo, rlo);
        const newHi = hi === null ? rhi : Math.max(hi, rhi);

        if (lo === null || newLo < lo || newHi > hi) {
          lo = newLo;
          hi = newHi;
          changed = true;
        }
      }
    }

    if (lo === null) break; // どの障害物にもかかっていない

    const next = Math.abs(value - lo) <= Math.abs(hi - value) ? lo : hi;
    if (next === value) break;
    value = next;
  }

  return value;
}

function edgeSegmentIntersectsRect(p1, p2, rect, margin) {
  const m = margin - EDGE_TOUCH_EPS;
  const rx1 = rect.x - m, ry1 = rect.y - m;
  const rx2 = rect.x + rect.width + m, ry2 = rect.y + rect.height + m;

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

  return false;
}

function findBlockingRect(p1, p2, obstacles, margin) {
  // そのセグメントにかかっている障害物を「1つずつ」ではなく、
  // 重なり合う障害物をまとめて1つの領域として扱う。
  // 近くに複数の箱が密集していると、1つずつ避けようとして
  // 細かいジグザグができてしまうため、まとめて1回で迂回させる。
  const blocking = obstacles.filter(
    rect => edgeSegmentIntersectsRect(p1, p2, rect, margin)
  );

  if (blocking.length === 0) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

  for (const rect of blocking) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

// 縦の区間が障害物にかかっている場合、その左右どちらか近い側へ
// コの字形に迂回させる（preferFarをtrueにすると、あえて遠い側へ回す。
// 近い側だと別の障害物にすぐぶつかってしまう時の再試行に使う）
function jogAroundVertical(p1, p2, rect, margin, preferFar) {
  const x = p1.x;
  const y1 = Math.min(p1.y, p2.y), y2 = Math.max(p1.y, p2.y);
  const goingDown = p2.y >= p1.y;

  const leftX = rect.x - margin;
  const rightX = rect.x + rect.width + margin;
  const nearIsLeft = Math.abs(x - leftX) <= Math.abs(rightX - x);
  const jogX = (nearIsLeft !== !!preferFar) ? leftX : rightX;

  const topY = Math.max(y1, rect.y - margin);
  const bottomY = Math.min(y2, rect.y + rect.height + margin);

  const mid = [
    { x, y: topY },
    { x: jogX, y: topY },
    { x: jogX, y: bottomY },
    { x, y: bottomY }
  ];

  return goingDown ? mid : mid.slice().reverse();
}

// 横の区間が障害物にかかっている場合、その上下どちらか近い側へ迂回させる
// （preferFarの意味はjogAroundVerticalと同じ）
function jogAroundHorizontal(p1, p2, rect, margin, preferFar) {
  const y = p1.y;
  const x1 = Math.min(p1.x, p2.x), x2 = Math.max(p1.x, p2.x);
  const goingRight = p2.x >= p1.x;

  const topY = rect.y - margin;
  const bottomY = rect.y + rect.height + margin;
  const nearIsTop = Math.abs(y - topY) <= Math.abs(bottomY - y);
  const jogY = (nearIsTop !== !!preferFar) ? topY : bottomY;

  const leftX = Math.max(x1, rect.x - margin);
  const rightX = Math.min(x2, rect.x + rect.width + margin);

  const mid = [
    { x: leftX, y },
    { x: leftX, y: jogY },
    { x: rightX, y: jogY },
    { x: rightX, y }
  ];

  return goingRight ? mid : mid.slice().reverse();
}

function dedupeEdgePoints(points) {
  const out = [points[0]];

  for (let i = 1; i < points.length; i++) {
    const prev = out[out.length - 1];
    if (Math.abs(points[i].x - prev.x) > 0.01 || Math.abs(points[i].y - prev.y) > 0.01) {
      out.push(points[i]);
    }
  }

  return out;
}

// 各区間を順に見て、まだ障害物にかかっている区間があれば
// その区間だけをコの字に迂回させる。迂回後にできた新しい区間も
// 続けてチェックする（最大12周で打ち切り、無限ループを防ぐ）。
function resolveEdgeCollisions(points, obstacles, margin) {
  let result = dedupeEdgePoints(points);

  for (let pass = 0; pass < 12; pass++) {
    let changed = false;

    for (let i = 0; i < result.length - 1; i++) {
      const p1 = result[i], p2 = result[i + 1];
      const rect = findBlockingRect(p1, p2, obstacles, margin);
      if (!rect) continue;

      let detour = null;
      if (p1.x === p2.x) detour = jogAroundVertical(p1, p2, rect, margin);
      else if (p1.y === p2.y) detour = jogAroundHorizontal(p1, p2, rect, margin);
      if (!detour) continue;

      result = dedupeEdgePoints([
        ...result.slice(0, i + 1),
        ...detour,
        ...result.slice(i + 1)
      ]);
      changed = true;
      break;
    }

    if (!changed) break;
  }

  return result;
}

// ここでは余白（margin）を考えず、ボックスの実際の四角形本体と
// 本当に重なっている区間だけを検出する（enforceNoBodyIntersections専用）。
// findBlockingRectと同様、重なっている障害物が複数あればまとめて
// 1つの範囲として扱い、1つずつ避けようとして堂々巡りになるのを防ぐ。
function edgeSegmentIntersectsBody(p1, p2, rect) {
  if (p1.x === p2.x) {
    const x = p1.x;
    if (x <= rect.x || x >= rect.x + rect.width) return false;
    const y1 = Math.min(p1.y, p2.y), y2 = Math.max(p1.y, p2.y);
    return y2 > rect.y && y1 < rect.y + rect.height;
  }

  if (p1.y === p2.y) {
    const y = p1.y;
    if (y <= rect.y || y >= rect.y + rect.height) return false;
    const x1 = Math.min(p1.x, p2.x), x2 = Math.max(p1.x, p2.x);
    return x2 > rect.x && x1 < rect.x + rect.width;
  }

  return false;
}

function findBodyBlockingRect(p1, p2, obstacles) {
  const blocking = obstacles.filter(rect => edgeSegmentIntersectsBody(p1, p2, rect));
  if (blocking.length === 0) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const rect of blocking) {
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

// 挿入しようとしている迂回（p1→detourの各点→p2）が、他の障害物の
// 本体にもかかっていないかを確認する。近い側に回り込んだだけでは
// すぐ隣の別の箱にぶつかることがあるため、採用する前にチェックする。
function detourClearsBodies(p1, detour, p2, obstacles) {
  const seq = [p1, ...detour, p2];
  for (let k = 0; k < seq.length - 1; k++) {
    if (findBodyBlockingRect(seq[k], seq[k + 1], obstacles)) return false;
  }
  return true;
}

// 最終確認：ここまでの迂回処理を経ても、障害物が近くに密集している
// ケースなどでは、ごくまれに経路がボックスの「本体」（余白ではなく
// 実際の四角形そのもの）を貫通したまま残ってしまうことがある。
// 見た目上「矢印がボックスの裏に隠れる」バグになるため、描画直前の
// 最後の砦として必ずゼロにする（多少経路が遠回りになっても、絶対に
// 貫通させないことを優先する）。
function enforceNoBodyIntersections(points, obstacles, margin) {
  let result = points;

  for (let iter = 0; iter < 30; iter++) {
    let fixed = false;

    for (let i = 0; i < result.length - 1; i++) {
      const p1 = result[i], p2 = result[i + 1];

      // ここでは余白（margin）を考えず、ボックスの実際の四角形と
      // 本当に重なっているものだけを探す
      const rect = findBodyBlockingRect(p1, p2, obstacles);
      if (!rect) continue;

      const isVertical = p1.x === p2.x;
      const isHorizontal = p1.y === p2.y;
      if (!isVertical && !isHorizontal) continue;

      const jogFn = isVertical ? jogAroundVertical : jogAroundHorizontal;

      // まず近い側へ迂回してみて、それが別の箱にもかからなければ採用。
      // 隣にすぐ別の箱があって近い側だとまた引っかかる場合は、
      // あえて遠い側へ回す。それでもダメなら、余白を大きく取って
      // 強引にでも完全に外側へ出す（堂々巡りを防ぐための最後の手段）。
      const near = jogFn(p1, p2, rect, margin, false);
      const far = jogFn(p1, p2, rect, margin, true);

      let detour;
      if (detourClearsBodies(p1, near, p2, obstacles)) detour = near;
      else if (detourClearsBodies(p1, far, p2, obstacles)) detour = far;
      else detour = jogFn(p1, p2, rect, margin * 6, false);

      if (!detour) continue;

      result = dedupeEdgePoints([
        ...result.slice(0, i + 1),
        ...detour,
        ...result.slice(i + 1)
      ]);
      fixed = true;
      break;
    }

    if (!fixed) break;
  }

  return simplifyOrthogonalPoints(result);
}

// 矢印の先端（矢じり）にすぐつながる最後の区間が短すぎると、矢じりの
// 根元が線とほぼ重なってしまい、矢印が消えたように見えることがある
// （曲がり角がボックスのすぐ近くにできてしまった場合など）。
// これを防ぐため、最後の区間の長さが最低ライン未満なら、その手前の
// 曲がり角を後ろへスライドさせて区間を伸ばす。始点・終点（ボックスへの
// 接続点）は動かせないので、内部の曲がり角が2つ以上ある経路
// （4点以上）にのみ適用できる。3点しかない経路（曲がり角が1つだけ）は、
// 呼び出し側でどちらの向きに曲げるかを選ぶ際に、最後の区間が短くなり
// すぎないよう考慮する。
const MIN_FINAL_SEGMENT_LENGTH = 28;

function pointStrictlyInsideRect(p, rect, eps) {
  if (!rect) return false;
  const m = eps || 0.5;
  return p.x > rect.x + m && p.x < rect.x + rect.width - m &&
    p.y > rect.y + m && p.y < rect.y + rect.height - m;
}

function enforceMinimumFinalSegmentLength(points, obstacles, fromNode, toNode) {
  const n = points.length;
  if (n < 4) return points;

  const tip = points[n - 1];
  const bend = points[n - 2];
  const prevBend = points[n - 3];

  const dx = tip.x - bend.x;
  const dy = tip.y - bend.y;
  const length = Math.hypot(dx, dy);
  if (length >= MIN_FINAL_SEGMENT_LENGTH || length === 0) return points;

  const deficit = MIN_FINAL_SEGMENT_LENGTH - length;
  const isVerticalFinal = Math.abs(dx) < 0.01;

  // 曲がり角（bend/prevBend）を、指定した分だけ矢じりから遠ざけた
  // 候補経路を作る。
  function buildCandidate(amount) {
    const newBend = { x: bend.x, y: bend.y };
    const newPrevBend = { x: prevBend.x, y: prevBend.y };
    if (isVerticalFinal) {
      const sign = dy >= 0 ? -1 : 1; // 曲がり角を先端から遠ざける向き
      newBend.y += sign * amount;
      newPrevBend.y += sign * amount;
    } else {
      const sign = dx >= 0 ? -1 : 1;
      newBend.x += sign * amount;
      newPrevBend.x += sign * amount;
    }
    return {
      points: [...points.slice(0, n - 3), newPrevBend, newBend, tip],
      newBend,
      newPrevBend
    };
  }

  // スライドした結果、他のボックスの本体に新しく突き刺さってしまったり
  // （obstaclesには自分自身は含まれていないので）接続元・接続先
  // ボックス（自分自身）の中に曲がり角がめり込んでしまう場合は
  // 安全ではないと判定する。
  // prevBend をスライドさせると、その手前の区間（曲がり角のさらに
  // 手前の点 〜 prevBend）の長さも一緒に変わってしまう
  // （prevBendが片方の端点になっているため）。スライドし過ぎて
  // この区間がほぼ潰れたり、向きが逆転してしまう（曲がり角が
  // 行き過ぎて逆走する）と、今度はそちらが短く／おかしく見える
  // ので、それも安全性の判定に含める。
  const beforePrevBend = points[n - 4];
  const origPrevSegLen = Math.hypot(prevBend.x - beforePrevBend.x, prevBend.y - beforePrevBend.y);
  const MIN_ADJACENT_SEGMENT_LENGTH = 3;

  function isSafe(candidate) {
    for (let i = 0; i < candidate.points.length - 1; i++) {
      if (findBodyBlockingRect(candidate.points[i], candidate.points[i + 1], obstacles)) {
        return false;
      }
      // 矢じりの根元を長くするために、他のボックスの枠にぴったり沿わせる（被って見える）のはやめる。
      // 長さが足りなくても、ボックスとの最低限のすき間のほうを優先する。
      if (i > 0 && i < candidate.points.length - 2 &&
          findBlockingRect(candidate.points[i], candidate.points[i + 1], obstacles, EDGE_OBSTACLE_MARGIN + 0.5)) {
        return false;
      }
    }
    if (
      pointStrictlyInsideRect(candidate.newBend, fromNode) || pointStrictlyInsideRect(candidate.newBend, toNode) ||
      pointStrictlyInsideRect(candidate.newPrevBend, fromNode) || pointStrictlyInsideRect(candidate.newPrevBend, toNode)
    ) {
      return false;
    }

    const newPrevSegLen = Math.hypot(
      candidate.newPrevBend.x - beforePrevBend.x,
      candidate.newPrevBend.y - beforePrevBend.y
    );
    if (newPrevSegLen < MIN_ADJACENT_SEGMENT_LENGTH) return false;
    if (origPrevSegLen > 0) {
      // 内積が負＝向きが反転している（曲がり角が行き過ぎて逆走している）
      const dot =
        (candidate.newPrevBend.x - beforePrevBend.x) * (prevBend.x - beforePrevBend.x) +
        (candidate.newPrevBend.y - beforePrevBend.y) * (prevBend.y - beforePrevBend.y);
      if (dot < 0) return false;
    }

    return true;
  }

  // まず、必要な分だけ全部スライドさせても安全ならそれをそのまま使う
  // （従来通り、28px確保できる中で一番自然な形になる）。
  const full = buildCandidate(deficit);
  if (isSafe(full)) return simplifyOrthogonalPoints(full.points);

  // 全部はスライドできない場合でも、「行けるところまでは必ずスライド
  // させる」ことで、28pxに届かないまでも矢じりが潰れて見える度合いを
  // できるだけ減らす（安全な範囲を二分探索で探す。0は必ず安全 —
  // 元の points 自体がそもそも安全な経路であるはずなので）。
  let lo = 0;
  let hi = deficit;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (isSafe(buildCandidate(mid))) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  if (lo < 0.5) return points; // 実質的に全く動かせないなら元のまま
  return simplifyOrthogonalPoints(buildCandidate(lo).points);
}

/* =========================================================
   描画
   ========================================================= */

function computeFinalEdgeList() {
  const sideAssignments = state.edgeStyle === "orthogonal"
    ? buildEdgeSideAssignments()
    : null;

  const edgeList = [];

  for (const edge of state.edges) {
    const from = state.nodes.find(n => n.id === edge.from);
    const to = state.nodes.find(n => n.id === edge.to);
    if (!from || !to) continue;

    const points = computeEdgePoints(from, to, edge.id, sideAssignments);
    // frozen：形を固定した矢印は、下の間隔調整でも動かさない
    edgeList.push({ edge, points, frozen: isRouteFrozen(edge, from, to) });
  }

  // 直線モードのときは、たまたま一直線上に重なって見える矢印同士を
  // 少し離す（別の矢印なのに1本の線に見えてしまうのを防ぐ）
  if (state.edgeStyle !== "orthogonal") {
    separateStraightEdges(edgeList, STRAIGHT_LINE_MIN_GAP);
  } else {
    // 直角モードでも、別々の矢印の「途中の一直線区間」がたまたま
    // 同じ高さ／左右位置を通ってしまい、重なって1本の線に見える
    // ことがある（ボックスに接する両端点は変えず、途中の区間だけを
    // 少しずらして間隔を空ける）
    separateOrthogonalSegments(edgeList, ORTHOGONAL_MIN_GAP);
  }

  // 直角モードでは、斜めの線が1本も残らないようにする（ごくわずかなずれは揃え、
  // はっきり斜めのものは曲がり角を足して直角にする）
  if (state.edgeStyle === "orthogonal") {
    for (const item of edgeList) item.points = enforceOrthogonal(item.points);
  }
  return edgeList;
}

function drawEdges(ctx, scale, opts) {
  const edgeList = (opts && opts.useList) || computeFinalEdgeList();
  if (opts && opts.out) opts.out.list = edgeList;

  // 最終的に描画した経路を覚えておく（選択中の矢印の丸の位置に使う）
  state.renderedEdgePoints = new Map(edgeList.map(e => [e.edge.id, e.points]));

  // 経路の計算だけして描かない（ドラッグ中のプレビューが、本物と違う矢印を調べるため）
  if (opts && opts.dry) return;

  const drawList = edgeList;

  // 直角モードのときだけ、矢印同士が直角に交わる箇所を検出して
  // 「飛び越え」表示にする（直線モードは対象外）
  const crossings = state.edgeStyle === "orthogonal"
    ? findEdgeCrossings(drawList.map(e => ({ edgeId: e.edge.id, points: e.points })))
    : new Map();

  const extMap = new Map();
  state.renderedExtPoints = extMap;
  for (const { edge, points } of drawList) {
    if (opts && opts.only && !opts.only.has(edge.id)) continue; // 指定した矢印だけ描く
    const isSelected = state.selectedEdgeIds.includes(edge.id);
    const jumps = crossings.get(edge.id) || [];

    drawPolylineArrow(ctx, scale, points, edge.dashed, isSelected, jumps, !!edge.extEnd);

    for (const side of ["start", "end"]) {
      const ext = computeExtPolyline(edge, side);
      if (!ext) continue;
      extMap.set(edge.id + ":" + side, ext);
      drawPolylineArrow(ctx, scale, ext, edge.dashed, isSelected, [], side === "start");
    }
  }
}

/* =========================================================
   矢印同士の交差（飛び越え表示）

   直角に交わる2本の矢印は、そのまま重ねて描くと繋がっている
   ように見えてしまうので、片方（水平方向のセグメント側）に
   小さな半円を入れて「飛び越えている」ことを表す。
   ========================================================= */

function perpendicularCrossPoint(a1, a2, b1, b2) {
  const aHoriz = a1.y === a2.y;
  const aVert = a1.x === a2.x;
  const bHoriz = b1.y === b2.y;
  const bVert = b1.x === b2.x;

  let h, v;
  if (aHoriz && bVert) {
    h = { p1: a1, p2: a2 };
    v = { p1: b1, p2: b2 };
  } else if (aVert && bHoriz) {
    h = { p1: b1, p2: b2 };
    v = { p1: a1, p2: a2 };
  } else {
    return null; // 平行、または斜め線が絡む場合は対象外
  }

  const y = h.p1.y;
  const x = v.p1.x;

  const hx1 = Math.min(h.p1.x, h.p2.x), hx2 = Math.max(h.p1.x, h.p2.x);
  const vy1 = Math.min(v.p1.y, v.p2.y), vy2 = Math.max(v.p1.y, v.p2.y);

  const EPS = 0.5; // 端点同士がたまたま接しているだけの場合は交差扱いしない
  if (x <= hx1 + EPS || x >= hx2 - EPS) return null;
  if (y <= vy1 + EPS || y >= vy2 - EPS) return null;

  return { x, y };
}

// 直線モードで、一直線上に重なって見える矢印同士に最低限これだけ
// 間隔を空ける
const STRAIGHT_LINE_MIN_GAP = 4;

// 直角モード（縦横4方向）で、途中の区間が重なって見える矢印同士に
// 最低限これだけ間隔を空ける
const ORTHOGONAL_MIN_GAP = 7;

// 2本の直線（ほぼ平行で、重なる範囲がある場合）の符号付きの距離と、
// その法線ベクトルを求める。平行でない、または重なる範囲が無ければ
// null を返す。
function perpendicularLineInfo(a1, a2, b1, b2) {
  const d1x = a2.x - a1.x, d1y = a2.y - a1.y;
  const d2x = b2.x - b1.x, d2y = b2.y - b1.y;
  const len1 = Math.hypot(d1x, d1y), len2 = Math.hypot(d2x, d2y);

  if (len1 < 0.01 || len2 < 0.01) return null;

  const cross = (d1x * d2y - d1y * d2x) / (len1 * len2);
  if (Math.abs(cross) > 0.02) return null; // ほぼ平行でなければ対象外

  const ux = d1x / len1, uy = d1y / len1;
  const nx = -uy, ny = ux;

  const dist = (b1.x - a1.x) * nx + (b1.y - a1.y) * ny;

  const proj = p => (p.x - a1.x) * ux + (p.y - a1.y) * uy;
  const bMinProj = Math.min(proj(b1), proj(b2));
  const bMaxProj = Math.max(proj(b1), proj(b2));

  const overlaps = bMaxProj > 0 && bMinProj < len1;
  if (!overlaps) return null;

  return { distance: dist, nx, ny };
}

// 直線同士が重なって見えるペアを見つけて、それぞれを法線方向に
// 少しずつ押し離す（2点の直線パスのみが対象）
function separateStraightEdges(edgeList, minGap) {
  const shift = new Map();

  for (let i = 0; i < edgeList.length; i++) {
    for (let j = i + 1; j < edgeList.length; j++) {
      const A = edgeList[i], B = edgeList[j];
      if (A.points.length !== 2 || B.points.length !== 2) continue;

      const info = perpendicularLineInfo(A.points[0], A.points[1], B.points[0], B.points[1]);
      if (!info) continue;

      const absDist = Math.abs(info.distance);
      if (absDist >= minGap) continue;

      const needed = (minGap - absDist) / 2 + 0.25;
      const sign = info.distance >= 0 ? 1 : -1;

      const shiftA = shift.get(A.edge.id) || { dx: 0, dy: 0 };
      shiftA.dx -= info.nx * needed * sign;
      shiftA.dy -= info.ny * needed * sign;
      shift.set(A.edge.id, shiftA);

      const shiftB = shift.get(B.edge.id) || { dx: 0, dy: 0 };
      shiftB.dx += info.nx * needed * sign;
      shiftB.dy += info.ny * needed * sign;
      shift.set(B.edge.id, shiftB);
    }
  }

  for (const item of edgeList) {
    const s = shift.get(item.edge.id);
    if (!s || item.frozen) continue;
    item.points = item.points.map(p => ({ x: p.x + s.dx, y: p.y + s.dy }));
  }
}

// ある区間（points[segIndex] と points[segIndex+1]）は、両端が
// どちらもボックスに接する角（＝経路全体の始点・終点）でなければ、
// ボックスから離さずにずらすことができる。
function isInternalSegment(points, segIndex) {
  return segIndex > 0 && segIndex + 1 < points.length - 1;
}

// 直角モードの矢印同士で、別々の矢印の「途中の一直線区間」がたまたま
// ほぼ同じ高さ（横区間の場合）／ほぼ同じ左右位置（縦区間の場合）を
// 通ってしまうと、重なって1本の線のように見えてしまう。
// ボックスに接する角（区間の端）は動かせないので、両端がボックスに
// 接していない「途中の区間」だけをずらして間隔を空ける。
// （separateStraightEdges と同じ考え方だが、直線モードの2点だけの
// パスと違い、直角モードは経路の一部の区間だけを動かす必要がある）
// separateOrthogonalSegments が区間をずらした結果、無関係なボックスの
// 中に入り込んでしまった場合、そのずらしをやめるのではなく、同じ方向へ
// さらに押し出して、ボックスの外（margin分の余白を確保した位置）まで
// 移動させる。指定した間隔（矢印同士／矢印とボックスの間）はどちらも
// 必ず確保したいため、代わりに他の区間がもう少し動くことは許容する。
// （鎖状に重なった障害物を避けるため、nudgeEdgeCoordinate と同様に
// 数回繰り返して押し出す）
function pushSegmentClearOfBodies(coord, axisIsX, other, obstacles, margin, sign) {
  let value = coord;

  for (let iter = 0; iter < 8; iter++) {
    const p1 = axisIsX ? { x: value, y: other.p1y } : { x: other.p1x, y: value };
    const p2 = axisIsX ? { x: value, y: other.p2y } : { x: other.p2x, y: value };
    const blocking = findBodyBlockingRect(p1, p2, obstacles);
    if (!blocking) break;

    const next = sign > 0
      ? (axisIsX ? blocking.x + blocking.width + margin : blocking.y + blocking.height + margin)
      : (axisIsX ? blocking.x - margin : blocking.y - margin);

    if (next === value) break; // これ以上動かせない（ボックスに完全に囲まれている等）
    value = next;
  }

  return value;
}

// 区間 segIndex を axis 方向に amount だけずらすと、ボックス（の外側の余白まで含めて）に
// ぶつかってしまうか
function shiftIsBlocked(item, segIndex, axis, amount) {
  const P = item.points;
  const dx = axis === "x" ? amount : 0, dy = axis === "y" ? amount : 0;
  const p1 = { x: P[segIndex].x + dx, y: P[segIndex].y + dy };
  const p2 = { x: P[segIndex + 1].x + dx, y: P[segIndex + 1].y + dy };
  const m = Math.max(0, EDGE_OBSTACLE_MARGIN - 0.2);
  const obs = state.nodes
    .filter(n => n.id !== item.edge.from && n.id !== item.edge.to)
    .map(n => ({ x: n.x - m, y: n.y - m, width: n.width + 2 * m, height: n.height + 2 * m }));
  return !!findBodyBlockingRect(p1, p2, obs);
}

// ぶつからずにずらせる最大の量（amount の向きのまま、0〜amount の範囲）
function feasibleShift(item, segIndex, axis, amount) {
  if (!shiftIsBlocked(item, segIndex, axis, amount)) return amount;
  let lo = 0, hi = 1;
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2;
    if (shiftIsBlocked(item, segIndex, axis, amount * mid)) hi = mid; else lo = mid;
  }
  return amount * lo;
}

// 区間をずらしてよいか。途中の区間はずらせる。ボックスに接する最初／最後の区間は、
// 自動の矢印で、接続点を同じ面の上で滑らせられるときだけずらせる
function segCanMove(item, idx) {
  const e = item.edge;
  if (item.frozen || e.extStart || e.extEnd) return false;
  if (isInternalSegment(item.points, idx)) return true;
  return !e.customPoints && item.points.length >= 3;
}

// 最初／最後の区間をずらすとき、接続点が面（ボックスの辺）の範囲から出ないよう量を絞る
function clampEndShift(item, segIndex, dx, dy) {
  const P = item.points;
  const last = P.length - 2;
  if (segIndex !== 0 && segIndex !== last) return { dx, dy };
  const node = state.nodes.find(n => n.id === (segIndex === 0 ? item.edge.from : item.edge.to));
  if (!node) return { dx, dy };
  const anchor = segIndex === 0 ? P[0] : P[P.length - 1];
  const m = ANCHOR_EDGE_MARGIN;
  if (dy !== 0 && Math.abs(P[segIndex].y - P[segIndex + 1].y) < 0.01) {
    const ny = Math.min(node.y + node.height - m, Math.max(node.y + m, anchor.y + dy));
    return { dx, dy: ny - anchor.y };
  }
  if (dx !== 0 && Math.abs(P[segIndex].x - P[segIndex + 1].x) < 0.01) {
    const nx = Math.min(node.x + node.width - m, Math.max(node.x + m, anchor.x + dx));
    return { dx: nx - anchor.x, dy };
  }
  return { dx, dy };
}

// 間隔調整で「動かされにくさ」の順位。手で整えた矢印 > 自動の矢印。選択中（ドラッグ中）の矢印は
// 他の矢印を押しのけず、自分のほうが間隔を空けて譲る（-1：最初に動く）
// 2本の線の上下（左右）の順番と、間隔を空けるのに必要なずらし量を決める。
// ふだんは位置関係のとおり。ただし、線をドラッグして別の線に近づけているときは、
// 最低間隔まで近づいたところで止め、そこから中心を（最低間隔の半分ほど）越えるまでは入れ替えない
// （ちょっと動かしただけで、隣の線と場所がすぐ入れ替わってしまうのを防ぐ）
function stickySide(A, B, axis, dist, minGap) {
  const sign = dist >= 0 ? 1 : -1;
  const plain = { sign, needed: minGap - Math.abs(dist) + 0.05 };
  if (!(state.edgeDragging || state.edgeHandleDrag)) return plain;
  if (edgeStayRank(A.edge) !== -1 && edgeStayRank(B.edge) !== -1) return plain;
  if (!state.sepOrderMemory) state.sepOrderMemory = new Map();
  const mem = state.sepOrderMemory;
  const key = A.edge.id + "|" + B.edge.id + "|" + axis;
  const prev = mem.get(key);
  if (prev === undefined || prev === sign) { mem.set(key, sign); return plain; }
  if (Math.abs(dist) < minGap * 0.5) {
    // 反対側へ入っているが、まだ入れ替えない：元の側に最低間隔を空ける
    return { sign: prev, needed: minGap + Math.abs(dist) + 0.05 };
  }
  mem.set(key, sign);
  return plain;
}

function edgeStayRank(edge) {
  if (state.edgeDragging && edge.id === state.dragEdgeId) return -1;
  if (state.edgeHandleDrag && edge.id === state.edgeHandleDrag.edgeId) return -1;
  return edge.customPoints ? 1 : 0;
}

function separateOrthogonalSegments(edgeList, minGap) {
  const PASSES = 6;

  for (let pass = 0; pass < PASSES; pass++) {
    // edgeId -> segIndex -> delta（このパスで集めたずらし量）
    const shifts = new Map();

    const addShift = (edgeId, segIndex, axis, amount) => {
      const key = edgeId;
      if (!shifts.has(key)) shifts.set(key, new Map());
      const bySeg = shifts.get(key);
      if (!bySeg.has(segIndex)) bySeg.set(segIndex, { dx: 0, dy: 0 });
      const s = bySeg.get(segIndex);
      if (axis === "x") s.dx += amount; else s.dy += amount;
    };

    let anyConflict = false;

    // 矢印ごとの外接矩形（遠く離れた矢印同士は、細かく比べなくてよい）
    const bbs = edgeList.map(e => {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const p of e.points) { if (p.x < x1) x1 = p.x; if (p.x > x2) x2 = p.x; if (p.y < y1) y1 = p.y; if (p.y > y2) y2 = p.y; }
      return { x1, y1, x2, y2 };
    });

    for (let i = 0; i < edgeList.length; i++) {
      for (let j = i + 1; j < edgeList.length; j++) {
        const A = edgeList[i], B = edgeList[j];
        const ba = bbs[i], bb = bbs[j];
        if (ba.x2 + minGap <= bb.x1 || bb.x2 + minGap <= ba.x1 || ba.y2 + minGap <= bb.y1 || bb.y2 + minGap <= ba.y1) continue;

        for (let ai = 0; ai < A.points.length - 1; ai++) {
          const a1 = A.points[ai], a2 = A.points[ai + 1];
          const aHoriz = a1.y === a2.y;
          const aVert = a1.x === a2.x;
          if (!aHoriz && !aVert) continue;

          for (let bi = 0; bi < B.points.length - 1; bi++) {
            const b1 = B.points[bi], b2 = B.points[bi + 1];
            const bHoriz = b1.y === b2.y;
            const bVert = b1.x === b2.x;

            if (aHoriz && bHoriz) {
              const dist = a1.y - b1.y;
              if (Math.abs(dist) >= minGap) continue;
              const lo = Math.max(Math.min(a1.x, a2.x), Math.min(b1.x, b2.x));
              const hi = Math.min(Math.max(a1.x, a2.x), Math.max(b1.x, b2.x));
              if (hi - lo <= 0) continue; // 実際に重なる範囲がない

              const aOK = segCanMove(A, ai);
              const bOK = segCanMove(B, bi);
              if (!aOK && !bOK) continue; // どちらも動かせない

              anyConflict = true;
              const st = stickySide(A, B, "y", dist, minGap);
              const needed = st.needed;
              const sign = st.sign; // sign>0 なら A の方が下（yが大きい）

              const aCus = edgeStayRank(A.edge), bCus = edgeStayRank(B.edge);
              if (aOK && bOK && aCus !== bCus) {
                // 手で整えた矢印はなるべく動かさず、自動の矢印のほうを動かす
                // 自動の矢印が、ずらす先でボックスにぶつかるときは、手で整えた矢印のほうを動かす
                const aHi = aCus > bCus; const auto = aHi ? B : A, autoIdx = aHi ? bi : ai, cus = aHi ? A : B, cusIdx = aHi ? ai : bi;
                const autoAmt = aHi ? -sign * needed : sign * needed;
                // 自動の矢印を、ぶつからない範囲でできるだけ動かし、足りない分は手で整えた矢印が動く
                const autoDo = feasibleShift(auto, autoIdx, "y", autoAmt);
                if (Math.abs(autoDo) > 0.01) addShift(auto.edge.id, autoIdx, "y", autoDo);
                const rest = autoAmt - autoDo;
                if (Math.abs(rest) > 0.01) {
                  const cusDo = feasibleShift(cus, cusIdx, "y", -rest);
                  if (Math.abs(cusDo) > 0.01) addShift(cus.edge.id, cusIdx, "y", cusDo);
                  // それでも足りない分は、自動の矢印を（ボックスを避けながら）押し出して必ず間隔を確保する
                  const unresolved = autoAmt - (autoDo - cusDo);
                  if (Math.abs(unresolved) > 0.01) addShift(auto.edge.id, autoIdx, "y", unresolved);
                }
              } else if (aOK && bOK) {
                // 半分ずつ動かす。片方がボックスに阻まれて動けないときは、もう片方が多めに動く
                // （両方が同じ向きに押し出されて、結局くっついたままになるのを防ぐ）
                const aDo = feasibleShift(A, ai, "y", sign * needed / 2);
                const bDo = feasibleShift(B, bi, "y", -sign * needed / 2);
                let got = Math.abs(aDo) + Math.abs(bDo);
                let aTot = aDo, bTot = bDo;
                if (needed - got > 0.01) {
                  aTot = feasibleShift(A, ai, "y", sign * (Math.abs(aDo) + needed - got));
                  got = Math.abs(aTot) + Math.abs(bDo);
                }
                if (needed - got > 0.01) {
                  bTot = feasibleShift(B, bi, "y", -sign * (Math.abs(bDo) + needed - got));
                  got = Math.abs(aTot) + Math.abs(bTot);
                }
                if (needed - got > 0.01) aTot += sign * (needed - got); // どうしても足りない分は押し出す
                if (Math.abs(aTot) > 0.01) addShift(A.edge.id, ai, "y", aTot);
                if (Math.abs(bTot) > 0.01) addShift(B.edge.id, bi, "y", bTot);
              } else if (aOK) {
                addShift(A.edge.id, ai, "y", sign * needed);
              } else {
                addShift(B.edge.id, bi, "y", -sign * needed);
              }
            } else if (aVert && bVert) {
              const dist = a1.x - b1.x;
              if (Math.abs(dist) >= minGap) continue;
              const lo = Math.max(Math.min(a1.y, a2.y), Math.min(b1.y, b2.y));
              const hi = Math.min(Math.max(a1.y, a2.y), Math.max(b1.y, b2.y));
              if (hi - lo <= 0) continue;

              const aOK = segCanMove(A, ai);
              const bOK = segCanMove(B, bi);
              if (!aOK && !bOK) continue;

              anyConflict = true;
              const st = stickySide(A, B, "x", dist, minGap);
              const needed = st.needed;
              const sign = st.sign;

              const aCus = edgeStayRank(A.edge), bCus = edgeStayRank(B.edge);
              if (aOK && bOK && aCus !== bCus) {
                // 手で整えた矢印はなるべく動かさず、自動の矢印のほうを動かす
                // 自動の矢印が、ずらす先でボックスにぶつかるときは、手で整えた矢印のほうを動かす
                const aHi = aCus > bCus; const auto = aHi ? B : A, autoIdx = aHi ? bi : ai, cus = aHi ? A : B, cusIdx = aHi ? ai : bi;
                const autoAmt = aHi ? -sign * needed : sign * needed;
                // 自動の矢印を、ぶつからない範囲でできるだけ動かし、足りない分は手で整えた矢印が動く
                const autoDo = feasibleShift(auto, autoIdx, "x", autoAmt);
                if (Math.abs(autoDo) > 0.01) addShift(auto.edge.id, autoIdx, "x", autoDo);
                const rest = autoAmt - autoDo;
                if (Math.abs(rest) > 0.01) {
                  const cusDo = feasibleShift(cus, cusIdx, "x", -rest);
                  if (Math.abs(cusDo) > 0.01) addShift(cus.edge.id, cusIdx, "x", cusDo);
                  // それでも足りない分は、自動の矢印を（ボックスを避けながら）押し出して必ず間隔を確保する
                  const unresolved = autoAmt - (autoDo - cusDo);
                  if (Math.abs(unresolved) > 0.01) addShift(auto.edge.id, autoIdx, "x", unresolved);
                }
              } else if (aOK && bOK) {
                // 半分ずつ動かす。片方がボックスに阻まれて動けないときは、もう片方が多めに動く
                // （両方が同じ向きに押し出されて、結局くっついたままになるのを防ぐ）
                const aDo = feasibleShift(A, ai, "x", sign * needed / 2);
                const bDo = feasibleShift(B, bi, "x", -sign * needed / 2);
                let got = Math.abs(aDo) + Math.abs(bDo);
                let aTot = aDo, bTot = bDo;
                if (needed - got > 0.01) {
                  aTot = feasibleShift(A, ai, "x", sign * (Math.abs(aDo) + needed - got));
                  got = Math.abs(aTot) + Math.abs(bDo);
                }
                if (needed - got > 0.01) {
                  bTot = feasibleShift(B, bi, "x", -sign * (Math.abs(bDo) + needed - got));
                  got = Math.abs(aTot) + Math.abs(bTot);
                }
                if (needed - got > 0.01) aTot += sign * (needed - got); // どうしても足りない分は押し出す
                if (Math.abs(aTot) > 0.01) addShift(A.edge.id, ai, "x", aTot);
                if (Math.abs(bTot) > 0.01) addShift(B.edge.id, bi, "x", bTot);
              } else if (aOK) {
                addShift(A.edge.id, ai, "x", sign * needed);
              } else {
                addShift(B.edge.id, bi, "x", -sign * needed);
              }
            }
          }
        }
      }
    }

    if (!anyConflict) break;

    for (const item of edgeList) {
      const bySeg = shifts.get(item.edge.id);
      if (!bySeg) continue;

      // このボックス同士の間隔調整はボックスの位置を見ていないため、
      // 線同士の間隔を空けようとした結果、たまたま近くの無関係な
      // ボックスの中を突き抜けてしまうことがある（間隔を空ける処理は
      // 各矢印ごとの障害物回避が済んだ「後」に全矢印まとめて行うため）。
      // 指定した間隔（矢印同士／矢印とボックスの間）はどちらも必ず
      // 確保したいので、ずらしを諦めることはしない。ただし、片方向
      // （間隔を空けるために元々動かそうとしていた向き）だけに
      // こだわって押し出すと、そちら側にボックスが何個も並んでいる
      // 場合に大きく迂回することになり、矢印がかえって長く不格好に
      // なってしまう。そのため、必ず両方向（元の向き／逆向き）を
      // 試し、ボックスを避けられて、かつ動かす量がより少ない
      // （＝矢印の形がより元の（短い）形に近い）方を採用する。
      // これによって別の矢印との間隔が今度は詰まることもあるが、
      // それは次の走査（pass）でまた検出されて調整されるので、
      // 多少他の区間も動くことを許容する。
      const ownObstacles = state.nodes.filter(
        n => n.id !== item.edge.from && n.id !== item.edge.to
      );

      for (const [segIndex, s0] of bySeg) {
        const s = clampEndShift(item, segIndex, s0.dx, s0.dy);
        if (Math.abs(s.dx) < 0.01 && Math.abs(s.dy) < 0.01) continue;
        // segIndex, segIndex+1 の両方の点を動かす（この区間は
        // 直線なので、両端とも同じ x（縦区間）または同じ y（横区間）
        // を持っている）
        const newP1 = {
          x: item.points[segIndex].x + s.dx,
          y: item.points[segIndex].y + s.dy
        };
        const newP2 = {
          x: item.points[segIndex + 1].x + s.dx,
          y: item.points[segIndex + 1].y + s.dy
        };

        if (findBodyBlockingRect(newP1, newP2, ownObstacles)) {
          const axisIsX = s.dx !== 0;
          const other = axisIsX
            ? { p1y: newP1.y, p2y: newP2.y }
            : { p1x: newP1.x, p2x: newP2.x };
          const startValue = axisIsX ? newP1.x : newP1.y;

          // 元の向き（このpassでの間隔調整と同じ側）と、逆向きの
          // 両方を試す。逆向きは、このpassの調整前の位置に近い側へ
          // 戻すことになるため、多くの場合こちらの方が移動量が
          // 小さく済む。
          const originalSign = axisIsX ? (s.dx >= 0 ? 1 : -1) : (s.dy >= 0 ? 1 : -1);
          const candidates = [originalSign, -originalSign].map(sign => {
            const cleared = pushSegmentClearOfBodies(
              startValue, axisIsX, other, ownObstacles, EDGE_OBSTACLE_MARGIN, sign
            );
            return { sign, cleared, moved: Math.abs(cleared - startValue) };
          });

          // 実際にボックスを避けられているものだけを候補にする
          // （pushSegmentClearOfBodies が8回の繰り返しでも避けきれない
          // 場合、その方向は諦める）。
          const valid = candidates.filter(c => {
            const p1 = axisIsX ? { x: c.cleared, y: other.p1y } : { x: other.p1x, y: c.cleared };
            const p2 = axisIsX ? { x: c.cleared, y: other.p2y } : { x: other.p2x, y: c.cleared };
            return !findBodyBlockingRect(p1, p2, ownObstacles);
          });

          const best = valid.length > 0
            ? valid.reduce((a, b) => (b.moved < a.moved ? b : a))
            : candidates[0]; // どちらも避けきれない場合は元の向きの結果をそのまま使う

          if (axisIsX) { newP1.x = best.cleared; newP2.x = best.cleared; }
          else { newP1.y = best.cleared; newP2.y = best.cleared; }
        }

        // 手で整えた矢印は、ずらした結果、前後の区間が折り返したり短くなりすぎたりする
        // ときは、形を守るためにずらさない
        if (item.edge.customPoints || !isInternalSegment(item.points, segIndex)) {
          const P = item.points;
          const horizSeg = Math.abs(P[segIndex].y - P[segIndex + 1].y) < 0.01;
          const ok = (k, np) => {
            if (k < 0 || k + 1 >= P.length) return true;
            const a = P[k], b = P[k + 1];
            const before = horizSeg ? b.y - a.y : b.x - a.x;
            const after = (k === segIndex - 1) ? (horizSeg ? np.y - a.y : np.x - a.x)
                                               : (horizSeg ? b.y - np.y : b.x - np.x);
            return Math.sign(before) === Math.sign(after) && Math.abs(after) >= 6;
          };
          if (!ok(segIndex - 1, newP1) || !ok(segIndex + 1, newP2)) continue;
        }
        item.points[segIndex] = newP1;
        item.points[segIndex + 1] = newP2;
      }
    }
  }

  resolveCrowdedSegments(edgeList, minGap);
}

// 3本以上が同じ場所に集まっている（例：左右に別の線があって、間に1本はさまっている）と、
// 2本ずつの調整では押し合って元の位置へ戻ってしまい、間隔が足りないまま残ることがある。
// 最後に、まだ間隔が足りない組があれば、動かせる方の線を「周りのすべての線から
// 最低間隔以上離れている、いちばん近い位置」へ一度で移す。
function resolveCrowdedSegments(edgeList, minGap) {
  const segsOf = () => {
    const H = [], V = [];
    edgeList.forEach(item => {
      const P = item.points;
      for (let i = 0; i < P.length - 1; i++) {
        const a = P[i], b = P[i + 1];
        if (Math.abs(a.y - b.y) < 0.01 && Math.abs(a.x - b.x) > 0.01) {
          H.push({ item, idx: i, axis: "y", pos: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) });
        } else if (Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) > 0.01) {
          V.push({ item, idx: i, axis: "x", pos: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) });
        }
      }
    });
    return [H, V];
  };
  // 最後の手段として、手で整えた矢印の端の区間も、接続点を同じ面の上で滑らせて動かしてよい
  const canMove = (item, idx) => segCanMove(item, idx) ||
    (!item.frozen && !item.edge.extStart && !item.edge.extEnd && item.points.length >= 3);
  const overlap = (a, b) => Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
  const failed = new Set();
  const draggedId = state.edgeDragging ? state.dragEdgeId : (state.edgeHandleDrag ? state.edgeHandleDrag.edgeId : null);

  for (let round = 0; round < 60; round++) {
    const groups = segsOf();
    let pair = null;
    for (const list of groups) {
      list.sort((a, b) => a.pos - b.pos);
      for (let i = 0; i < list.length && !pair; i++) {
        for (let j = i + 1; j < list.length && list[j].pos - list[i].pos < minGap - 0.01; j++) {
          const a = list[i], b = list[j];
          if (a.item === b.item || overlap(a, b) <= 0.01) continue;
          const key = a.item.edge.id + ":" + a.idx + "|" + b.item.edge.id + ":" + b.idx;
          if (failed.has(key)) continue;
          // 矢印をドラッグしている間は、その矢印とほかの線の間隔の調整はしない
          // （通り抜けるときに、位置が左右へパッと飛ばないように。離したときに整える）
          if (draggedId && (a.item.edge.id === draggedId || b.item.edge.id === draggedId)) continue;
          if (!canMove(a.item, a.idx) && !canMove(b.item, b.idx)) continue;
          pair = { a, b, key, list };
          break;
        }
      }
      if (pair) break;
    }
    if (!pair) return;

    // 動かす側：動かしにくい線（手で整えた線）は残し、自動の線を動かす
    const order = [pair.a, pair.b]
      .filter(sg => canMove(sg.item, sg.idx))
      .sort((x, y) => edgeStayRank(x.item.edge) - edgeStayRank(y.item.edge));
    let done = false;
    for (const m of order) {
      const others = pair.list.filter(o => o.item !== m.item && overlap(o, m) > 0.01);
      const cands = [];
      others.forEach(o => { cands.push(o.pos + minGap + 0.05); cands.push(o.pos - minGap - 0.05); });
      cands.sort((x, y) => Math.abs(x - m.pos) - Math.abs(y - m.pos));
      for (const c of cands) {
        if (others.some(o => Math.abs(o.pos - c) < minGap - 0.01)) continue;
        const d = c - m.pos;
        const dx = m.axis === "x" ? d : 0, dy = m.axis === "y" ? d : 0;
        const cl = clampEndShift(m.item, m.idx, dx, dy);
        if (Math.abs(cl.dx - dx) > 0.01 || Math.abs(cl.dy - dy) > 0.01) continue;
        if (shiftIsBlocked(m.item, m.idx, m.axis, d)) continue;
        // 前後の区間が折り返したり短くなりすぎたりしないこと
        const P = m.item.points;
        const horizSeg = m.axis === "y";
        const minLen = m.item.edge.customPoints ? 6 : 3;
        const np1 = { x: P[m.idx].x + dx, y: P[m.idx].y + dy };
        const np2 = { x: P[m.idx + 1].x + dx, y: P[m.idx + 1].y + dy };
        const okN = (k, np) => {
          if (k < 0 || k + 1 >= P.length) return true;
          const a = P[k], b = P[k + 1];
          const before = horizSeg ? b.y - a.y : b.x - a.x;
          const after = (k === m.idx - 1) ? (horizSeg ? np.y - a.y : np.x - a.x)
                                          : (horizSeg ? b.y - np.y : b.x - np.x);
          return Math.sign(before) === Math.sign(after) && Math.abs(after) >= minLen;
        };
        if (!okN(m.idx - 1, np1) || !okN(m.idx + 1, np2)) continue;
        P[m.idx] = np1;
        P[m.idx + 1] = np2;
        done = true;
        break;
      }
      if (done) break;
    }
    if (!done) failed.add(pair.key);
  }
}

// 飛び越え表示の弧の半径。drawSegmentWithJumps の弧の実際の描画半径と
// 必ず一致させること（半径が違うと、下のクリアランス判定と実際の
// 見た目がずれてしまう）。
// Miroの飛び越え表示をスクリーンショットから実測し、線の太さに対する
// 弧の半径の比率（約3.9倍）を、このアプリの矢印の線の太さ
// （drawPolylineArrow の lineWidth = 0.9）に当てはめた値（0.9 × 3.9 ≈ 3.5px）。
// （以前は線の太さを1.5pxと取り違えて5.8pxにしていたのを修正）
// 1本だけ飛び越える場合の基本の半径。複数の線をまとめて飛び越える場合は
// 下の JUMP_COVER_HALF_ANGLE_DEG に従って、必要なだけ大きくなる。
const JUMP_ARC_RADIUS = 3.5;

// 1つの弧で複数の線を飛び越える場合、飛び越える線はすべて弧の頂点
// （中央）から左右この角度以内に収める。弧の肩に近い所で線と交わると、
// 線が弧の根元をかすめて見えてしまうため。
const JUMP_COVER_HALF_ANGLE_DEG = 22.5;
// 同じ弧にまとめる線同士の最大間隔（一番端の線どうしの距離）
const JUMP_CLUSTER_MAX_SPAN = 8;
// 複数の線をまとめて飛び越える弧の、半径の上限
const JUMP_MAX_RADIUS = 14;
// 折れ点・線の端・矢じりから、交わる点までこの距離（px）未満のときだけ弧を作らない。
// 弧の半径（3.5px）がちょうど収まる4px以上離れていれば、弧を作る。
const JUMP_MIN_GAP = 4;
// 弧が折れ点にこの距離以内まで近づくときは、曲がっていく線とぶつからないよう、
// 通常（横線は上、縦線は右）と反対向きに弧を膨らませる。
const JUMP_FLIP_NEAR = 12;

function findEdgeCrossings(edgeList) {
  const crossings = new Map(); // edgeId -> [{ segIndex, x, y }]
  // 矢印の先端・付け根の近くには弧を作らない。矢じり自体の長さ（6px、
  // drawPolylineArrow の arrowLength と同じ値）と弧の半径（JUMP_ARC_RADIUS）
  // を足した距離より遠ければ、弧と矢じりが視覚的に重なることはない。
  const MIN_DIST_FROM_ENDPOINT = JUMP_MIN_GAP;
  // 弧（半径 JUMP_ARC_RADIUS）が区間の角からはみ出さないための最低距離。
  // 半径ぴったりだと丸め誤差ではみ出しかねないので少し余裕を持たせる。
  const ARC_CLEARANCE = JUMP_MIN_GAP; // 角・端からこの距離未満には弧を作らない

  for (let i = 0; i < edgeList.length; i++) {
    for (let j = i + 1; j < edgeList.length; j++) {
      const A = edgeList[i], B = edgeList[j];

      for (let ai = 0; ai < A.points.length - 1; ai++) {
        const a1 = A.points[ai], a2 = A.points[ai + 1];

        for (let bi = 0; bi < B.points.length - 1; bi++) {
          const b1 = B.points[bi], b2 = B.points[bi + 1];

          const pt = perpendicularCrossPoint(a1, a2, b1, b2);
          if (!pt) continue;

          // 水平なセグメントの方を「飛び越える」側にするのが基本だが、
          // その区間が短すぎて弧が収まらない場合は、もう一方（垂直側）の
          // 区間に十分な余裕があればそちらに弧を描く。どちらも収まらない
          // 場合だけ弧を諦める。
          const aIsHorizontal = a1.y === a2.y;
          const candidates = [
            { jumpEdge: aIsHorizontal ? A : B, otherEdge: aIsHorizontal ? B : A, jumpSegIndex: aIsHorizontal ? ai : bi },
            { jumpEdge: aIsHorizontal ? B : A, otherEdge: aIsHorizontal ? A : B, jumpSegIndex: aIsHorizontal ? bi : ai },
          ];

          let placed = null;
          for (const cand of candidates) {
            // (1) 弧を描く区間（jumpEdge の該当セグメント）自身の端が、
            // 折れ曲がりの角（隣の区間との境目）に近すぎると、弧（半径
            // ARC_RADIUS）がその角をはみ出して隣の区間に突き抜けてしまい、
            // 線が変な輪っかのように見えるバグになる。これは矢じりの
            // 有無に関係なく、弧を描くための「区間の長さ」の問題なので、
            // 半径ぶんの余裕（ARC_CLEARANCE）だけ確保できていればよい。
            const segA = cand.jumpEdge.points[cand.jumpSegIndex];
            const segB = cand.jumpEdge.points[cand.jumpSegIndex + 1];
            const distFromSegA = Math.hypot(pt.x - segA.x, pt.y - segA.y);
            const distFromSegB = Math.hypot(pt.x - segB.x, pt.y - segB.y);

            // (2) 矢じり（矢印の先端＝各矢印の全体の終点）のすぐ近くに弧が
            // できると、弧と矢じりが狭い場所でぶつかって絡まって見えるため、
            // 近すぎる場合は弧を作らない。矢じりがあるのは各矢印の終点だけで、
            // 始点（ボックスから出た直後）には矢じりが無いので、始点側は
            // このチェックの対象にしない（(1)の区間クリアランスのチェックは
            // 引き続き適用されるので、区間をはみ出す弧は別途防がれる）。
            const jumpTip = cand.jumpEdge.points[cand.jumpEdge.points.length - 1];
            const otherTip = cand.otherEdge.points[cand.otherEdge.points.length - 1];
            const distFromJumpTip = Math.hypot(pt.x - jumpTip.x, pt.y - jumpTip.y);
            const distFromOtherTip = Math.hypot(pt.x - otherTip.x, pt.y - otherTip.y);

            // 交差する相手側の線の端・角のすぐそばも、弧は作らない
            // （交差ではなく、くっついているだけに見えて、変な図形になるため）
            const oSeg = cand.jumpEdge === A ? [B.points[bi], B.points[bi + 1]] : [A.points[ai], A.points[ai + 1]];
            const nearOtherEnd = Math.min(
              Math.hypot(pt.x - oSeg[0].x, pt.y - oSeg[0].y),
              Math.hypot(pt.x - oSeg[1].x, pt.y - oSeg[1].y)) < JUMP_MIN_GAP;

            if (
              nearOtherEnd ||
              distFromSegA < ARC_CLEARANCE ||
              distFromSegB < ARC_CLEARANCE ||
              distFromJumpTip < MIN_DIST_FROM_ENDPOINT ||
              distFromOtherTip < MIN_DIST_FROM_ENDPOINT
            ) {
              continue;
            }

            placed = cand;
            break;
          }

          if (!placed) continue;

          if (!crossings.has(placed.jumpEdge.edgeId)) crossings.set(placed.jumpEdge.edgeId, []);
          const jp1 = placed.jumpEdge.points[placed.jumpSegIndex];
          const jp2 = placed.jumpEdge.points[placed.jumpSegIndex + 1];
          crossings.get(placed.jumpEdge.edgeId).push({
            segIndex: placed.jumpSegIndex, x: pt.x, y: pt.y,
            horizontal: jp1.y === jp2.y
          });
        }
      }
    }
  }

  // 同じ区間の中で近すぎる交差点は1つにまとめる
  // （弧同士が重なって二重に見えるのを防ぐ）
  for (const [edgeId, list] of crossings) {
    crossings.set(edgeId, mergeNearbyJumps(list));
  }

  return crossings;
}

// 同じ区間の中で近い交差点を1つの弧にまとめる。
// 区間の向き（水平なら x、垂直なら y）に沿った位置で並べ、端同士の
// 距離が JUMP_CLUSTER_MAX_SPAN 以内のものを1グループにする。
// グループの弧は、含まれる線がすべて弧の中央から左右
// JUMP_COVER_HALF_ANGLE_DEG 以内に収まる大きさ・位置にする：
//   中心 = 一番端の線どうしの中点
//   半径 = max(基本の半径, (端どうしの距離/2) / sin(角度))
// （以前は x だけで判定・平均していたため、垂直な区間では複数の交差が
// 1つに潰れてしまっていたのも、この書き換えで直っている）
function mergeNearbyJumps(list) {
  const bySegment = new Map();

  for (const jump of list) {
    if (!bySegment.has(jump.segIndex)) bySegment.set(jump.segIndex, []);
    bySegment.get(jump.segIndex).push(jump);
  }

  const merged = [];
  const sinCover = Math.sin(JUMP_COVER_HALF_ANGLE_DEG * Math.PI / 180);

  for (const [segIndex, jumps] of bySegment) {
    const horizontal = jumps[0].horizontal;
    const posOf = j => (horizontal ? j.x : j.y);
    const sorted = jumps.slice().sort((a, b) => posOf(a) - posOf(b));

    const groups = [];
    for (const j of sorted) {
      const g = groups[groups.length - 1];
      if (g && posOf(j) - g.min < JUMP_CLUSTER_MAX_SPAN) {
        g.max = posOf(j);
        g.members.push(j);
      } else {
        groups.push({ min: posOf(j), max: posOf(j), members: [j], ref: j });
      }
    }

    // 弧どうしが重なる（隣の弧の範囲に入り込む）グループは、1つにまとめる
    const radiusOf = (g) => Math.max(JUMP_ARC_RADIUS, ((g.max - g.min) / 2) / sinCover);
    for (let i = 1; i < groups.length; ) {
      const a = groups[i - 1], b = groups[i];
      const ca = (a.min + a.max) / 2, cb = (b.min + b.max) / 2;
      // 弧が大きくなりすぎる（線がたくさん並んでいて、連鎖的に1つにまとまり続ける）場合は、
      // まとめない。まとめ続けると、何百pxもある巨大な弧になってしまう
      const mergedR = Math.max(JUMP_ARC_RADIUS, ((b.max - a.min) / 2) / sinCover);
      if (cb - radiusOf(b) < ca + radiusOf(a) + 1 && mergedR <= JUMP_MAX_RADIUS) {
        a.max = b.max;
        a.members = a.members.concat(b.members);
        groups.splice(i, 1);
        i = Math.max(1, i - 1);
      } else i++;
    }

    for (const g of groups) {
      const center = (g.min + g.max) / 2;
      const radius = Math.max(JUMP_ARC_RADIUS, ((g.max - g.min) / 2) / sinCover);
      merged.push({
        segIndex,
        horizontal,
        x: horizontal ? center : g.ref.x,
        y: horizontal ? g.ref.y : center,
        radius,
        count: g.members.length
      });
    }
  }

  return merged;
}

// 点線の1本分（線の長さ／すき間）。以前は 7 と 5
const DASH_ON = 3.5;
const DASH_OFF = 2.5;
// PDF（印刷）のときは、プリンタでも点がつぶれないよう少し長めにする
function dashOn() { return state.exportMode ? 5 : DASH_ON; }
function dashOff() { return state.exportMode ? 3 : DASH_OFF; }

function drawPolylineArrow(ctx, scale, points, dashed, selected, jumps, noHead) {
  ctx.save();

  // PDF出力のときは、選択の青や画面用のグレーではなく、はっきりした黒で描く
  const inkColor = state.exportMode ? "#000000" : (selected ? "#4f6bed" : "#66717f");
  ctx.strokeStyle = inkColor;
  ctx.fillStyle = inkColor;
  // 線の太さも、三角やボックスと同じくズームに合わせて拡大縮小する
  // PDFのときは少し太く（細すぎる線は、プリンタで途切れたり薄くなったりするため）
  ctx.lineWidth = state.exportMode ? 1.3 : 0.9;
  ctx.lineJoin = "round";
  // 実線は端を丸くして、プリンタで端や折れ角が欠けないようにする
  ctx.lineCap = dashed ? "butt" : "round";

  if (dashed) {
    ctx.setLineDash([dashOn(), dashOff()]);
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  // 点線のとき：弧の部分は実線で描き、点線の模様は「弧を飛び越えた先の線の上」で
  // 途切れずにつながるようにする（弧に沿った長さで数えると、弧の始まりと終わりで
  // 点線の切れ目が詰まって、隣の線との間隔が不揃いに見えるため）
  const dash = dashed ? { cum: 0, segStart: 0 } : null;
  ctx.__dash = dash;

  for (let i = 1; i < points.length; i++) {
    const segIndex = i - 1;
    const segJumps = jumps && jumps.length
      ? jumps.filter(j => j.segIndex === segIndex)
      : null;
    if (dash) {
      dash.segStart = dash.cum;
      dash.cum += Math.hypot(points[i].x - points[segIndex].x, points[i].y - points[segIndex].y);
    }

    if (segJumps && segJumps.length) {
      drawSegmentWithJumps(ctx, points[segIndex], points[i], segJumps, scale,
        points[segIndex - 1] || null, points[i + 1] || null);
    } else {
      ctx.lineTo(points[i].x, points[i].y);
    }
  }

  ctx.stroke();
  ctx.__dash = null;

  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;

  if (noHead) { ctx.restore(); return; }

  // 矢印の先端は、最後の区間の向きに合わせる。
  // ボックス同士が近すぎて最後の区間がほぼ0の長さになっていると
  // 向きの計算が不安定になり、矢じりが正しく描かれない（消えたように
  // 見える）ことがあるため、先端と同じ位置でない点まで遡って探す。
  const p2 = points[points.length - 1];
  const p1 = findArrowBasePoint(points);
  const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
  // ボックスや文字と同じく、ズームに合わせて先端のサイズも
  // 一緒に拡大縮小されるよう、ズームによる補正はしない。
  // 塗りつぶしの三角ではなく、線だけの「←」のような形にする。
  const arrowLength = 6; // 9の2/3
  const arrowWidth = 3; // 4.5の2/3

  ctx.setLineDash([]);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(
    p2.x - arrowLength * Math.cos(angle) + arrowWidth * Math.sin(angle),
    p2.y - arrowLength * Math.sin(angle) - arrowWidth * Math.cos(angle)
  );
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(
    p2.x - arrowLength * Math.cos(angle) - arrowWidth * Math.sin(angle),
    p2.y - arrowLength * Math.sin(angle) + arrowWidth * Math.cos(angle)
  );
  ctx.stroke();

  ctx.restore();
}

function findArrowBasePoint(points) {
  const tip = points[points.length - 1];

  for (let i = points.length - 2; i >= 0; i--) {
    const p = points[i];
    if (Math.abs(p.x - tip.x) > 0.01 || Math.abs(p.y - tip.y) > 0.01) {
      return p;
    }
  }

  return points[0]; // 全ての点が同じ位置だった場合の保険
}

// 水平・垂直どちらのセグメントでも、その中に交差点（飛び越えポイント）
// がある場合、そこだけ小さな半円で迂回させる。円弧はcanvasのarc()に
// 頼らず、三角関数で自分で点を計算するので、向きの取り違えが起きない。
// 弧が区間の端（曲がり角）からはみ出さないよう、その区間に収まる範囲に
// 半径を抑える。（複数の線をまとめた大きな弧が、角の近くで輪っかのように
// ならないための保険。収まらない場合は線が弧の端寄りになるのを許容する）
function jumpRadiusWithinSegment(jump, center, a, b) {
  const wanted = jump.radius || JUMP_ARC_RADIUS;
  const room = Math.min(Math.abs(center - a), Math.abs(center - b)) - 0.5;
  return Math.max(Math.min(wanted, room), 0.5);
}

function drawSegmentWithJumps(ctx, p1, p2, segJumps, scale, prevPt, nextPt) {
  const steps = state.exportMode ? 20 : 10;
  const horizontal = p1.y === p2.y;

  // 折れ点の近くの弧は、曲がっていく線とは反対側へ膨らませる。
  // def: 通常の膨らむ側（横線は上=-1、縦線は右=+1）。戻り値: 使う向き
  const bulgeSign = (pos, def) => {
    let onDef = 0, onOpp = 0;
    const check = (endPos, nb) => {
      if (!nb || Math.abs(pos - endPos) >= JUMP_FLIP_NEAR) return;
      const off = horizontal ? nb.y - p1.y : nb.x - p1.x;
      if (Math.abs(off) < 0.01) return;
      if (Math.sign(off) === def) onDef++; else onOpp++;
    };
    check(horizontal ? p1.x : p1.y, prevPt);
    check(horizontal ? p2.x : p2.y, nextPt);
    return onDef > 0 && onOpp === 0 ? -def : def;
  };

  // 点線のとき、弧だけ実線で描く（弧の前までの線をいったん描き、弧を実線で描き、
  // 弧の先は、まっすぐ測った長さに合わせた点線の位置から描き始める）
  const dash = ctx.__dash || null;
  const beginSolidArc = (x, y) => {
    if (!dash) return;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const endSolidArc = (x, y, distFromSegStart) => {
    if (!dash) return;
    ctx.stroke();
    ctx.setLineDash([dashOn(), dashOff()]);
    ctx.lineDashOffset = (dash.segStart + distFromSegStart) % (dashOn() + dashOff());
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  if (horizontal) {
    const y = p1.y;
    const dir = p2.x >= p1.x ? 1 : -1;

    const ordered = segJumps
      .slice()
      .sort((a, b) => dir > 0 ? a.x - b.x : b.x - a.x);

    for (const jump of ordered) {
      const radius = jumpRadiusWithinSegment(jump, jump.x, p1.x, p2.x);
      const bs = bulgeSign(jump.x, -1);
      const entryX = jump.x - dir * radius;
      const exitX = jump.x + dir * radius;

      ctx.lineTo(entryX, y);
      beginSolidArc(entryX, y);

      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const angle = dir > 0 ? Math.PI * (1 - t) : Math.PI * t;
        const x = jump.x + radius * Math.cos(angle);
        const py = y + bs * radius * Math.sin(angle); // 基本は上向き（折れ点が近いときは下向き）
        ctx.lineTo(x, py);
      }

      // 浮動小数の誤差でexitXがずれないよう、最後に厳密な位置へ揃える
      ctx.lineTo(exitX, y);
      endSolidArc(exitX, y, Math.abs(exitX - p1.x));
    }

    ctx.lineTo(p2.x, p2.y);
    return;
  }

  // 垂直なセグメント：水平の場合と対称に、x を固定して y 方向に弧を作る。
  // 常に右向きに膨らませることで見た目を統一する。
  const x = p1.x;
  const dir = p2.y >= p1.y ? 1 : -1;

  const ordered = segJumps
    .slice()
    .sort((a, b) => dir > 0 ? a.y - b.y : b.y - a.y);

  for (const jump of ordered) {
    const radius = jumpRadiusWithinSegment(jump, jump.y, p1.y, p2.y);
    const bs = bulgeSign(jump.y, 1);
    const entryY = jump.y - dir * radius;
    const exitY = jump.y + dir * radius;

    ctx.lineTo(x, entryY);
    beginSolidArc(x, entryY);

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const angle = dir > 0 ? Math.PI * (1 - t) : Math.PI * t;
      const y = jump.y + radius * Math.cos(angle);
      const px = x + bs * radius * Math.sin(angle); // 基本は右向き（折れ点が近いときは左向き）
      ctx.lineTo(px, y);
    }

    ctx.lineTo(x, exitY);
    endSolidArc(x, exitY, Math.abs(exitY - p1.y));
  }

  ctx.lineTo(p2.x, p2.y);
}


// 折れ線の先頭から d だけ進んだ位置から始まる折れ線にする
function trimPolylineStart(pts, d) {
  let left = d;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (left < len - 0.5) {
      const t = left / len;
      return [{ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, ...pts.slice(i + 1)];
    }
    left -= len;
  }
  return pts;
}


// 折れ線を、水平・垂直の線だけにする
function enforceOrthogonal(pts) {
  if (!pts || pts.length < 2) return pts;
  const TOL = 0.3;
  let need = false;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = Math.abs(pts[i + 1].x - pts[i].x), dy = Math.abs(pts[i + 1].y - pts[i].y);
    if (dx > 0 && dy > 0) { need = true; break; }
  }
  if (!need) return pts;
  const out = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    const cur = { x: pts[i].x, y: pts[i].y };
    const dx = Math.abs(cur.x - prev.x), dy = Math.abs(cur.y - prev.y);
    if (dx > 0 && dy > 0) {
      if (dx <= TOL) cur.x = prev.x;
      else if (dy <= TOL) cur.y = prev.y;
      else {
        // 斜め：直前の線の向きを保って、角を1つ足す
        const prev2 = out.length >= 2 ? out[out.length - 2] : null;
        const prevHoriz = prev2 ? Math.abs(prev.y - prev2.y) < 0.01 : dx >= dy;
        out.push(prevHoriz ? { x: cur.x, y: prev.y } : { x: prev.x, y: cur.y });
      }
    }
    out.push(cur);
  }
  return out;
}
