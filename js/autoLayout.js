/* autoLayout.js — 自動配置（いまの配置から、矢印の長さの合計を減らす） */

/*
   自動配置のしくみ

   いまの配置を出発点にして、矢印の長さの合計が減る向きへ少しずつ動かす。
   一から並べ直さないので、もともとの図の流れ・まとまりは保たれる。

   1. 各ボックスを、「矢印でつながる相手の位置の平均」のほうへ寄せる
      （矢印の長さの合計が最小になる位置）。同じ看護問題へ向かうボックスや、
      つながりの強いボックスどうしが、自然に近づいてまとまる。
      複数の看護問題につながるボックスは、それらの中間に来る。
   2. 寄せるたびに、重なったボックスを間隔をあけて離す（密集させない）。これを60回繰り返す。
   3. 全体が片側に寄っていたら、用紙いっぱいに広げ直す。
   4. 矢印の経路を整え、矢印がボックスの中を通っていないか確かめて、通っていればずらす。
   動かさないボックス（固定・選択したもの）は、いまの位置のまま動かさない。
*/

// 重なっているボックスを、間隔 gap をあけて押し離す。動かせるのは movable だけ
function separateBoxes(movable, all, gap) {
  const movSet = new Set(movable.map(n => n.id));
  for (let pass = 0; pass < 80; pass++) {
    let moved = false;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j];
        const am = movSet.has(a.id), bm = movSet.has(b.id);
        if (!am && !bm) continue;
        const ox = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + gap;
        const oy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + gap;
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        const wa = am ? (bm ? 0.5 : 1) : 0, wb = bm ? (am ? 0.5 : 1) : 0;
        if (ox < oy) {
          const dir = (a.x + a.width / 2) <= (b.x + b.width / 2) ? -1 : 1;
          a.x += dir * ox * wa; b.x -= dir * ox * wb;
        } else {
          const dir = (a.y + a.height / 2) <= (b.y + b.height / 2) ? -1 : 1;
          a.y += dir * oy * wa; b.y -= dir * oy * wb;
        }
      }
    }
    movable.forEach(clampNodeIntoPage);
    if (!moved) break;
  }
}

// 重なっているボックスを、一番近い「どのボックスとも重ならない場所」へ移す。
// 近い順に、上下左右へ少しずつ離れながら探す。
function relocateOverlappingNodes(movable) {
  const STEP = 8, MAX_R = 120;
  const free = (n, x, y) => {
    if (x < PAGE_RECT.x + 4 || y < PAGE_RECT.y + 4 ||
        x + n.width > PAGE_RECT.x + PAGE_RECT.width - 4 || y + n.height > PAGE_RECT.y + PAGE_RECT.height - 4) return false;
    const r = { x, y, width: n.width, height: n.height };
    return !state.nodes.some(o => o !== n && rectsOverlap(r, o, 1));
  };
  movable.forEach(n => {
    if (free(n, n.x, n.y)) return;
    for (let r = 1; r <= MAX_R; r++) {
      let best = null;
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = n.x + dx * STEP, y = n.y + dy * STEP;
          if (!free(n, x, y)) continue;
          const d = Math.abs(dx) + Math.abs(dy);
          if (!best || d < best.d) best = { x, y, d };
        }
      }
      if (best) { n.x = best.x; n.y = best.y; break; }
    }
  });
}

// 矢印がボックスの中を通っている場所を探し、そのボックスを矢印から離れる向きへずらす。
// 通っている矢印がなくなるまで繰り返す（ボックスと矢印は絶対に重ねない）。
let repairDeadline = Infinity;
function repairBoxCrossings(movable) {
  const movSet = new Set(movable.map(n => n.id));
  const CLEAR = 10;
  for (let round = 0; round < 25; round++) {
    if (performance.now() > repairDeadline) return -1;
    const list = computeFinalEdgeList();
    const moves = new Map(); // ボックスid → { x, y }（ずらす先）
    let crossing = 0;
    for (const e of list) {
      const pts = e.points;
      let hit = null;
      for (let i = 0; i < pts.length - 1 && !hit; i++) {
        for (const n of state.nodes) {
          if (n.id === e.edge.from || n.id === e.edge.to) continue;
          if (segmentIntersectsNodeRect(pts[i], pts[i + 1], { x: n.x + 1, y: n.y + 1, width: n.width - 2, height: n.height - 2 }, 0)) {
            hit = { n, a: pts[i], b: pts[i + 1] };
            break;
          }
        }
      }
      if (!hit) continue;
      crossing++;
      const n = hit.n;
      if (!movSet.has(n.id)) continue;
      const horizontal = Math.abs(hit.b.x - hit.a.x) >= Math.abs(hit.b.y - hit.a.y);
      let nx = n.x, ny = n.y;
      if (horizontal) {
        const up = hit.a.y - CLEAR - n.height, down = hit.a.y + CLEAR;
        ny = Math.abs(up - n.y) <= Math.abs(down - n.y) ? up : down;
      } else {
        const left = hit.a.x - CLEAR - n.width, right = hit.a.x + CLEAR;
        nx = Math.abs(left - n.x) <= Math.abs(right - n.x) ? left : right;
      }
      if (!moves.has(n.id)) moves.set(n.id, { n, x: nx, y: ny });
    }
    if (crossing === 0) return 0;
    if (moves.size === 0) return repairBlockedCrossings(movable);
    moves.forEach(m => { m.n.x = m.x; m.n.y = m.y; clampNodeIntoPage(m.n); });
    separateBoxes(movable, state.nodes, 10);
  }
  return repairBlockedCrossings(movable);
}

// 上の方法で解消しきれない場合：通っている矢印について、その両端のボックスや、間にあるボックスを、
// 少しずつ場所を変えて動かし、「ボックスの中を通る矢印」の本数が減る位置を探す
// （減らない動きは採用しない。ボックス同士の重なりも作らない）
function repairBlockedCrossings(movable) {
  const movSet = new Set(movable.map(n => n.id));
  const rectOf = n => ({ x: n.x + 1, y: n.y + 1, width: n.width - 2, height: n.height - 2 });
  const badEdges = () => {
    const bad = [];
    for (const e of computeFinalEdgeList()) {
      for (let i = 0; i < e.points.length - 1; i++) {
        if (state.nodes.some(n => n.id !== e.edge.from && n.id !== e.edge.to &&
            segmentIntersectsNodeRect(e.points[i], e.points[i + 1], rectOf(n), 0))) {
          bad.push({ edge: e.edge, points: e.points }); break;
        }
      }
    }
    return bad;
  };
  const moverOf = id => {
    const n = state.nodes.find(m => m.id === id);
    return n && n.arrowBox && n.arrowPartnerId ? state.nodes.find(m => m.id === n.arrowPartnerId) : n;
  };

  let current = badEdges();
  let trials = 0;
  for (let pass = 0; pass < 3 && current.length; pass++) {
    for (const b of current) {
      if (trials > 150 || performance.now() > repairDeadline) return current.length;
      // 動かす候補：両端のボックス、通られているボックス、両端の間にあるボックス
      const cand = new Set();
      [b.edge.from, b.edge.to].forEach(id => { const m = moverOf(id); if (m) cand.add(m); });
      const xs = b.points.map(p => p.x), ys = b.points.map(p => p.y);
      const bx1 = Math.min(...xs), bx2 = Math.max(...xs), by1 = Math.min(...ys), by2 = Math.max(...ys);
      state.nodes.forEach(n => {
        if (n.id === b.edge.from || n.id === b.edge.to) return;
        if (n.x < bx2 && n.x + n.width > bx1 && n.y < by2 && n.y + n.height > by1) cand.add(n);
      });
      let improved = false;
      const base = badEdges().length;
      for (const n of cand) {
        if (!movSet.has(n.id) || improved) continue;
        const ox = n.x, oy = n.y;
        for (const radius of [24, 48, 80, 120, 170]) {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
            if (trials++ > 150) { n.x = ox; n.y = oy; syncArrowBoxes(); return current.length; }
            n.x = ox + dx * radius; n.y = oy + dy * radius;
            clampNodeIntoPage(n);
            syncArrowBoxes();
            const clash = state.nodes.some(o => o !== n && o.arrowPartnerId !== n.id && n.arrowPartnerId !== o.id && rectsOverlap(n, o, 6));
            if (!clash && badEdges().length < base) { improved = true; break; }
            n.x = ox; n.y = oy;
            syncArrowBoxes();
          }
          if (improved) break;
        }
      }
    }
    current = badEdges();
  }
  return current.length;
}

function autoLayout(keepIds) {
  // keepIds: 動かさないボックスのid（事前に選んでもらったもの）。
  // 最後の整え直し（矢印の最小の長さの確保など）でも動かされないよう、「動かさない集合」に入れておく。
  const prevPinned = pinnedNodeIds;
  pinnedNodeIds = new Set(keepIds || []);
  try {
    autoLayoutBody(keepIds);
  } finally {
    pinnedNodeIds = prevPinned;
  }
}

function autoLayoutBody(keepIds) {
  if (state.nodes.length === 0) {
    showToast("ボックスがありません");
    return;
  }

  // 「矢印付きボックス」は、つながっている相手のボックスにくっついて動くので、
  // 単独では並べない（相手を並べたあとに、その横へ付け直す）
  const keep = new Set(keepIds || []);
  const movableNodes = state.nodes.filter(n => !n.fixed && !keep.has(n.id) && !(n.arrowBox && n.arrowPartnerId));

  if (movableNodes.length === 0) {
    showToast("動かせるボックスがありません（固定または選択済みのため）");
    return;
  }
  const movableIds = new Set(movableNodes.map(n => n.id));
  const allMovable = movableNodes.length === state.nodes.filter(n => !(n.arrowBox && n.arrowPartnerId)).length;

  // ---- 1. 力の計算に使うボックスと矢印を集める ----
  // 力の計算に使うボックス（矢印付きボックスは相手のボックスの一部として扱う）
  const core = state.nodes.filter(n => !(n.arrowBox && n.arrowPartnerId));
  const coreIds = new Set(core.map(n => n.id));
  const rep = id => {           // 矢印付きボックスは、相手のボックスの番号で数える
    const n = state.nodes.find(m => m.id === id);
    return n && n.arrowBox && n.arrowPartnerId ? n.arrowPartnerId : id;
  };
  const edgePairs = [];
  state.edges.forEach(e => {
    const a = rep(e.from), b = rep(e.to);
    if (a !== b && coreIds.has(a) && coreIds.has(b)) edgePairs.push({ from: a, to: b });
  });

  const M = 24; // 用紙の端の余白
  const bounds = { x: PAGE_RECT.x + M, y: PAGE_RECT.y + M, width: PAGE_RECT.width - M * 2, height: PAGE_RECT.height - M * 2 };

  const idx = new Map(core.map((n, i) => [n.id, i]));
  const extra = new Map(); // 矢印付きボックスの分だけ、占める場所を広げる
  state.nodes.forEach(n => {
    if (n.arrowBox && n.arrowPartnerId) {
      const e = extra.get(n.arrowPartnerId) || { w: 0, h: 0 };
      e.w += n.width + 12; e.h += n.height + 12;
      extra.set(n.arrowPartnerId, e);
    }
  });
  const GAP = 14; // ボックス同士に最低限あけたい間隔
  const items = core.map(n => {
    const ex = extra.get(n.id) || { w: 0, h: 0 };
    return {
      x: n.x + n.width / 2, y: n.y + n.height / 2,
      hw: (n.width + GAP) / 2 + ex.w / 2, hh: (n.height + GAP) / 2 + ex.h / 2,
      fixed: !movableIds.has(n.id)
    };
  });
  const links = [];
  const nbrs = items.map(() => []);
  const linkKey = new Set();
  edgePairs.forEach(e => {
    const a = idx.get(e.from), b = idx.get(e.to);
    nbrs[a].push(b); nbrs[b].push(a);
    const k = a < b ? a + "," + b : b + "," + a;
    if (linkKey.has(k)) return;
    linkKey.add(k);
    links.push({ a, b, w: 1 });
  });

  // ---- 2. 動かさないもの（杭）----
  // 動かさないボックス（固定・選択したもの）は、いまの位置のまま動かさない。
  const anchored = new Set();
  items.forEach((it, i) => { if (it.fixed) anchored.add(i); });

  // ---- 3. いまの配置から、矢印の長さの合計が減る向きへ少しずつ動かす ----
  // 各ボックスを「つながる相手の位置の平均」（矢印の長さの合計が最小になる位置）のほうへ寄せる。
  // 寄せるたびに、重なったボックスを間隔をあけて離すので、密集はしない。
  const R = 60;
  const ALPHA = 0.7;
  const SEP = 10;
  const sepItems = () => {
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i], b = items[j];
          const ai = anchored.has(i), bj = anchored.has(j);
          if (ai && bj) continue;
          const ox = a.hw + b.hw + SEP - Math.abs(a.x - b.x);
          const oy = a.hh + b.hh + SEP - Math.abs(a.y - b.y);
          if (ox <= 0 || oy <= 0) continue;
          moved = true;
          const wa = ai ? 0 : (bj ? 1 : 0.5), wb = bj ? 0 : (ai ? 1 : 0.5);
          if (ox < oy) {
            const d = a.x <= b.x ? -1 : 1;
            a.x += d * ox * wa; b.x -= d * ox * wb;
          } else {
            const d = a.y <= b.y ? -1 : 1;
            a.y += d * oy * wa; b.y -= d * oy * wb;
          }
        }
      }
      items.forEach((it, i) => {
        if (anchored.has(i)) return;
        it.x = Math.max(bounds.x + it.hw, Math.min(bounds.x + bounds.width - it.hw, it.x));
        it.y = Math.max(bounds.y + it.hh, Math.min(bounds.y + bounds.height - it.hh, it.y));
      });
      if (!moved) break;
    }
  };
  for (let round = 0; round < R; round++) {
    const nx = items.map(it => it.x), ny = items.map(it => it.y);
    for (let i = 0; i < items.length; i++) {
      if (anchored.has(i) || !nbrs[i].length) continue;
      let sx = 0, sy = 0;
      nbrs[i].forEach(j => { sx += items[j].x; sy += items[j].y; });
      nx[i] += ALPHA * (sx / nbrs[i].length - items[i].x);
      ny[i] += ALPHA * (sy / nbrs[i].length - items[i].y);
    }
    items.forEach((it, i) => { it.x = nx[i]; it.y = ny[i]; });
    sepItems();
  }

  // ---- 4. 全体が片側に寄ったときだけ、用紙いっぱいに広げ直す ----
  if (allMovable && !anchored.size) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    items.forEach(it => {
      x1 = Math.min(x1, it.x - it.hw); y1 = Math.min(y1, it.y - it.hh);
      x2 = Math.max(x2, it.x + it.hw); y2 = Math.max(y2, it.y + it.hh);
    });
    const sx = bounds.width / Math.max(1, x2 - x1), sy = bounds.height / Math.max(1, y2 - y1);
    const ox = bounds.x - x1 * sx, oy = bounds.y - y1 * sy;
    items.forEach(it => { it.x = it.x * sx + ox; it.y = it.y * sy + oy; });
  }

  core.forEach((n, i) => {
    if (!movableIds.has(n.id)) return;
    n.x = items[i].x - n.width / 2;
    n.y = items[i].y - n.height / 2;
    clampNodeIntoPage(n);
  });

  // 矢印付きボックスを、動いた相手の横へ付け直す
  syncArrowBoxes();

  // ボックスをすべて並べ直したので、手で整えた矢印の経路（途中の曲がり・端の位置・
  // 保存時の見た目）は、もう今の位置と合わなくなっている。それを引きずったまま
  // 計算すると、ボックスの下を通る矢印だらけになり、重い確認が延々と続いてしまう。
  // そこで、動かしたボックスにつながる矢印は、自動の経路に戻してから整える。
  state.edges.forEach(e => {
    if (!movableIds.has(e.from) && !movableIds.has(e.to)) return;
    delete e.customPoints;
    delete e.extStart;
    delete e.extEnd;
    delete e.manualBendPoint;
    delete e.manualBendPoints;
    delete e.savedPoints;
    delete e.savedFromRect;
    delete e.savedToRect;
    delete e.savedEdgeStyle;
    e.manualOffsetX = 0;
    e.manualOffsetY = 0;
  });

  // ---- 5. 重なりの解消 ----
  // 矢印が通れるだけの間隔をあけて押し離す。矢印の経路の計算は重いので、ここでは行わない
  separateBoxes(movableNodes, state.nodes, 10);
  for (let pass = 0; pass < 30; pass++) {
    const before = nodesSignature();
    movableNodes.forEach(node => {
      resolveNodeOverlap(node, state.nodes.filter(n => n.id !== node.id));
      clampNodeIntoPage(node);
    });
    if (nodesSignature() === before) break;
  }
  enforceAllMinimumEdgeLengths();

  // 動かさないボックスがあると、最小の長さを確保したときに、動かせるボックスがそこへ重なって
  // しまうことがある。動かせるほうだけを、もう一度ずらして重なりを解消する。
  for (let pass = 0; pass < 10; pass++) {
    const before = nodesSignature();
    movableNodes.forEach(node => {
      resolveNodeOverlap(node, state.nodes.filter(n => n.id !== node.id));
      clampNodeIntoPage(node);
    });
    if (nodesSignature() === before) break;
  }

  // それでも重なっている（動かさないボックスに囲まれて押し出せない）ものは、
  // 近くの空いている場所を探して移す
  relocateOverlappingNodes(movableNodes);

  // 矢印がPDFの範囲（用紙）の外へはみ出していれば、範囲内に収める
  clampEdgesIntoPage();

  // ボックスの中を通る矢印があれば、ボックスをずらして無くす
  repairDeadline = performance.now() + 20000; // 時間がかかりすぎないよう、確認と修正には上限を設ける
  draw(); // 画面に出す経路（描くたびに覚えられる）を確定させてから確かめる
  for (let k = 0; k < 4; k++) {
    if (repairBoxCrossings(movableNodes) === 0) break;
  }

  saveHistory();
  updateUI();
  draw();
  showToast("自動配置しました");
}
