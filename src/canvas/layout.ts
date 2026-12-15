import {
  getNodeDisplayMeta,
  nodeClusterKey,
  OBJECT_CLASS_META,
} from "../lib/graphUtils";
import type {
  ColumnInfo,
  FolderDepth,
  GraphEdge,
  GraphNode,
  GroupByMode,
  LayoutDirection,
} from "../types/graph";

export const CARD_WIDTH = 236;
export const CLUSTER_WIDTH = 272;
export const CLUSTER_HEIGHT = 94;
export const BASE_CARD_HEIGHT = 76;
export const COL_ROW_HEIGHT = 22;
export const MAX_VISIBLE_COLS = 16;
export const SPATIAL_CELL_SIZE = 256;

export interface ColumnPortLayout {
  name: string;
  dataType: string;
  isPk: boolean;
  isFk: boolean;
  y: number;
  topY: number;
  rowHeight: number;
}

export interface LayoutNode {
  node: GraphNode;
  x: number;
  y: number;
  width: number;
  height: number;
  rank: number;
  schemaGroup: string;
  expanded: boolean;
  traceMode?: boolean;
  isGroupNode: boolean;
  isCluster?: boolean;
  clusterKey?: string;
  clusterCount?: number;
  clusterMembers?: GraphNode[];
  clusterSummary?: string;
  clusterAccent?: string;
  objectClass?: string;
  materialization?: string;
  memberCount: number;
  inDegree: number;
  outDegree: number;
  visibleColumns: ColumnInfo[];
  hiddenColumnsCount: number;
  columnPorts: Map<string, ColumnPortLayout>;
}

interface Waypoint { x: number; y: number; span?: number }
export interface Curve {
  cp1x: number; cp1y: number; cp2x: number; cp2y: number;
  tx: number; ty: number;
}

/** Each intermediate rank reserves an empty lane for this connection.
 * Cross the rank straight, bending only in the gaps on either side. */
function routeVia(
  direction: LayoutDirection, sx: number, sy: number, tx: number, ty: number, via: Waypoint[],
): Curve[] {
  const result: Curve[] = [];
  const horizontal = direction === "LR";
  function connect(x: number, y: number) {
    const midX = (sx + x) / 2;
    const midY = (sy + y) / 2;
    result.push({
      cp1x: horizontal ? midX : sx, cp1y: horizontal ? sy : midY,
      cp2x: horizontal ? midX : x, cp2y: horizontal ? y : midY, tx: x, ty: y,
    });
    sx = x;
    sy = y;
  }
  for (const { x, y, span = 0 } of via) {
    const dx = horizontal ? span / 2 : 0;
    const dy = horizontal ? 0 : span / 2;
    connect(x - dx, y - dy);
    if (span) connect(x + dx, y + dy);
  }
  connect(tx, ty);
  return result;
}

export interface LayoutEdge {
  edge: GraphEdge;
  sourceNode: LayoutNode;
  targetNode: LayoutNode;
  reversed: boolean;
  weight?: number;
  waypoints?: Waypoint[];
  curves?: Curve[];
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface LayoutGroup {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  nodeCount: number;
  collapsed: boolean;
  toggleRect: { x: number; y: number; w: number; h: number };
}

export interface LayoutResult {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  groups: LayoutGroup[];
  nodeMap: Map<string, LayoutNode>;
  width: number;
  height: number;
  direction: LayoutDirection;
  spatialIndex: Map<string, LayoutNode[]>;
  spatialCellSize: number;
}

export interface LayoutOptions {
  direction: LayoutDirection;
  groupBySchema: boolean;
  groupBy?: GroupByMode;
  folderDepth?: FolderDepth;
  collapsedSchemas: Set<string>;
  expandedNodes: Set<string>;
  autoExpandColumns?: boolean;
  traceMode?: boolean;
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

interface BoxSpec {
  id: string;
  width: number;
  height: number;
  sortGroup: string;
  sortOrder: number;
  sortLabel: string;
}

interface BoxGraphConfig {
  direction: LayoutDirection;
  margin: number;
  nodeGap: number;
  groupGap: number;
  rankGap: number;
  subColGap: number;
  compGapX: number;
  compGapY: number;
  useDummies: boolean;
  maxRankItems: number;
  maxRankCrossSpan: number;
  maxOrphanGridCols: number;
  traceMode?: boolean;
}

interface BoxGraphResult {
  positions: Map<string, { x: number; y: number }>;
  ranks: Map<string, number>;
  dummyPos: Map<string, Waypoint>;
  edgeDummyChain: Map<string, string[]>;
  reversedPairKeys: Set<string>;
  width: number;
  height: number;
}

let globalDummySeq = 0;

function layoutBoxGraph(
  boxes: BoxSpec[],
  edges: { source: string; target: string }[],
  config: BoxGraphConfig,
): BoxGraphResult {
  const {
    direction,
    margin,
    nodeGap,
    groupGap,
    rankGap,
    subColGap,
    compGapX,
    compGapY,
    useDummies,
    maxRankItems,
    maxRankCrossSpan,
    maxOrphanGridCols,
  } = config;

  const positions = new Map<string, { x: number; y: number }>();
  const ranks = new Map<string, number>();
  const dummyPos = new Map<string, Waypoint>();
  const edgeDummyChain = new Map<string, string[]>();
  const reversedPairKeys = new Set<string>();

  if (boxes.length === 0) {
    return {
      positions,
      ranks,
      dummyPos,
      edgeDummyChain,
      reversedPairKeys,
      width: 0,
      height: 0,
    };
  }

  const boxMap = new Map<string, BoxSpec>();
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  const undirAdj = new Map<string, Set<string>>();
  for (const b of boxes) {
    boxMap.set(b.id, b);
    inDeg.set(b.id, 0);
    outDeg.set(b.id, 0);
    undirAdj.set(b.id, new Set());
    positions.set(b.id, { x: margin, y: margin });
    ranks.set(b.id, 0);
  }

  const validEdges: { source: string; target: string }[] = [];
  const seenDirected = new Set<string>();
  for (const e of edges) {
    if (e.source === e.target || !boxMap.has(e.source) || !boxMap.has(e.target)) continue;
    const dk = `${e.source}\0${e.target}`;
    if (seenDirected.has(dk)) continue;
    seenDirected.add(dk);
    validEdges.push(e);
    outDeg.set(e.source, (outDeg.get(e.source) ?? 0) + 1);
    inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
    undirAdj.get(e.source)!.add(e.target);
    undirAdj.get(e.target)!.add(e.source);
  }

  const orphanIds: string[] = [];
  const connectedIds: string[] = [];
  for (const b of boxes) {
    if ((inDeg.get(b.id) ?? 0) + (outDeg.get(b.id) ?? 0) === 0) {
      orphanIds.push(b.id);
    } else {
      connectedIds.push(b.id);
    }
  }
  orphanIds.sort((a, b) => {
    const ba = boxMap.get(a)!;
    const bb = boxMap.get(b)!;
    if (ba.sortOrder !== bb.sortOrder) return ba.sortOrder - bb.sortOrder;
    if (ba.sortGroup !== bb.sortGroup) return ba.sortGroup.localeCompare(bb.sortGroup);
    return ba.sortLabel.localeCompare(bb.sortLabel) || a.localeCompare(b);
  });

  const seenComp = new Set<string>();
  const components: string[][] = [];
  for (const startId of connectedIds) {
    if (seenComp.has(startId)) continue;
    const comp: string[] = [];
    const queue = [startId];
    seenComp.add(startId);
    let qh = 0;
    while (qh < queue.length) {
      const u = queue[qh++];
      comp.push(u);
      for (const v of undirAdj.get(u) ?? []) {
        if (!seenComp.has(v)) {
          seenComp.add(v);
          queue.push(v);
        }
      }
    }
    comp.sort();
    components.push(comp);
  }
  components.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));

  const DUMMY_CROSS_SIZE = config.traceMode ? (direction === "TB" ? 116 : 32) : 16;
  interface PlacedComponent {
    ids: string[];
    dummyIds: string[];
    width: number;
    height: number;
  }
  const placedComponents: PlacedComponent[] = [];

  for (const compIds of components) {
    const compSet = new Set(compIds);
    const compEdges = validEdges.filter((e) => compSet.has(e.source) && compSet.has(e.target));

    const adj = new Map<string, string[]>();
    for (const id of compIds) adj.set(id, []);
    for (const e of compEdges) adj.get(e.source)!.push(e.target);
    for (const arr of adj.values()) arr.sort();

    // DFS cycle breaking
    const color = new Map<string, number>();
    const compReversed = new Set<string>();
    const dfsCycle = (u: string) => {
      color.set(u, 1);
      for (const v of adj.get(u) ?? []) {
        const c = color.get(v) ?? 0;
        if (c === 1) {
          compReversed.add(`${u}\0${v}`);
          reversedPairKeys.add(`${u}\0${v}`);
        } else if (c === 0) {
          dfsCycle(v);
        }
      }
      color.set(u, 2);
    };
    for (const id of compIds) {
      if ((color.get(id) ?? 0) === 0) dfsCycle(id);
    }

    const dagOut = new Map<string, string[]>();
    const dagIn = new Map<string, string[]>();
    for (const id of compIds) {
      dagOut.set(id, []);
      dagIn.set(id, []);
    }
    const dagEdges: { u: string; v: string; origSrc: string; origTgt: string; reversed: boolean }[] = [];
    const seenDagPair = new Set<string>();
    for (const e of compEdges) {
      const isRev = compReversed.has(`${e.source}\0${e.target}`);
      const u = isRev ? e.target : e.source;
      const v = isRev ? e.source : e.target;
      const dk = `${u}\0${v}`;
      if (!seenDagPair.has(dk)) {
        seenDagPair.add(dk);
        dagOut.get(u)!.push(v);
        dagIn.get(v)!.push(u);
        dagEdges.push({ u, v, origSrc: e.source, origTgt: e.target, reversed: isRev });
      }
    }

    // Longest-path topological ranking
    const inRem = new Map<string, number>();
    for (const id of compIds) inRem.set(id, dagIn.get(id)!.length);
    const rankMap = new Map<string, number>();
    const q: string[] = [];
    for (const id of compIds) {
      if (inRem.get(id) === 0) {
        q.push(id);
        rankMap.set(id, 0);
      }
    }
    let qh = 0;
    while (qh < q.length) {
      const u = q[qh++];
      const ru = rankMap.get(u) ?? 0;
      for (const v of dagOut.get(u) ?? []) {
        rankMap.set(v, Math.max(rankMap.get(v) ?? 0, ru + 1));
        const rem = (inRem.get(v) ?? 1) - 1;
        inRem.set(v, rem);
        if (rem === 0) q.push(v);
      }
    }
    for (const id of compIds) {
      const r = rankMap.get(id) ?? 0;
      rankMap.set(id, r);
      ranks.set(id, r);
    }

    // Virtual dummy nodes for multi-rank edges
    const vOut = new Map<string, string[]>();
    const vIn = new Map<string, string[]>();
    const compDummyIds: string[] = [];
    const allCompNodes = [...compIds];
    for (const id of compIds) {
      vOut.set(id, []);
      vIn.set(id, []);
    }

    for (const de of dagEdges) {
      const rU = rankMap.get(de.u) ?? 0;
      const rV = rankMap.get(de.v) ?? 0;
      const span = rV - rU;
      if (useDummies && span > 1) {
        const created: string[] = [];
        let prev = de.u;
        for (let r = rU + 1; r < rV; r++) {
          const did = `__dummy_${++globalDummySeq}`;
          created.push(did);
          compDummyIds.push(did);
          allCompNodes.push(did);
          rankMap.set(did, r);
          vOut.set(did, []);
          vIn.set(did, []);
          vOut.get(prev)!.push(did);
          vIn.get(did)!.push(prev);
          prev = did;
        }
        vOut.get(prev)!.push(de.v);
        vIn.get(de.v)!.push(prev);
        edgeDummyChain.set(
          `${de.origSrc}\0${de.origTgt}`,
          de.reversed ? [...created].reverse() : created,
        );
      } else {
        vOut.get(de.u)!.push(de.v);
        vIn.get(de.v)!.push(de.u);
      }
    }

    // Build ordered layers
    let maxRank = 0;
    const layers = new Map<number, string[]>();
    for (const id of allCompNodes) {
      const r = rankMap.get(id) ?? 0;
      maxRank = Math.max(maxRank, r);
      let arr = layers.get(r);
      if (!arr) {
        arr = [];
        layers.set(r, arr);
      }
      arr.push(id);
    }

    for (const arr of layers.values()) {
      arr.sort((a, b) => {
        const aDum = a.startsWith("__dummy_") ? 1 : 0;
        const bDum = b.startsWith("__dummy_") ? 1 : 0;
        if (aDum !== bDum) return aDum - bDum;
        const ba = boxMap.get(a);
        const bb = boxMap.get(b);
        const sa = ba?.sortGroup ?? "";
        const sb = bb?.sortGroup ?? "";
        if (sa !== sb) return sa.localeCompare(sb);
        const oa = ba?.sortOrder ?? 999;
        const ob = bb?.sortOrder ?? 999;
        if (oa !== ob) return oa - ob;
        return (ba?.sortLabel ?? a).localeCompare(bb?.sortLabel ?? b);
      });
    }

    // 6-pass alternating barycenter crossing minimization
    const posIdx = new Map<string, number>();
    const syncLayerIndices = (r: number) => {
      const arr = layers.get(r) ?? [];
      arr.forEach((id, idx) => posIdx.set(id, idx));
    };
    for (let r = 0; r <= maxRank; r++) syncLayerIndices(r);

    const reorderLayer = (r: number, neighborsFn: (id: string) => string[]) => {
      const arr = layers.get(r);
      if (!arr || arr.length <= 1) return;
      const weights = new Map<string, number>();
      arr.forEach((id, idx) => {
        const nbrs = neighborsFn(id)
          .map((n) => posIdx.get(n))
          .filter((x): x is number => x !== undefined);
        const w =
          nbrs.length > 0 ? nbrs.reduce((s, v) => s + v, 0) / nbrs.length : idx + 0.001;
        weights.set(id, w);
      });
      arr.sort((a, b) => {
        const d = (weights.get(a) ?? 0) - (weights.get(b) ?? 0);
        if (Math.abs(d) > 1e-4) return d;
        return (posIdx.get(a) ?? 0) - (posIdx.get(b) ?? 0);
      });
      syncLayerIndices(r);
    };

    for (let pass = 0; pass < 6; pass++) {
      if (pass % 2 === 0) {
        for (let r = 1; r <= maxRank; r++) reorderLayer(r, (id) => vIn.get(id) ?? []);
      } else {
        for (let r = maxRank - 1; r >= 0; r--) reorderLayer(r, (id) => vOut.get(id) ?? []);
      }
    }

    const crossSizeOf = (id: string): number => {
      const b = boxMap.get(id);
      if (!b) return DUMMY_CROSS_SIZE;
      return direction === "LR" ? b.height : b.width;
    };
    const mainSizeOf = (id: string): number => {
      const b = boxMap.get(id);
      if (!b) return 20;
      return direction === "LR" ? b.width : b.height;
    };
    const crossGapBetween = (prevId: string, curId: string): number => {
      const pDum = prevId.startsWith("__dummy_");
      const cDum = curId.startsWith("__dummy_");
      if (pDum || cDum) return Math.max(10, Math.floor(nodeGap * 0.7));
      if (groupGap <= 0) return nodeGap;
      const sgA = boxMap.get(prevId)?.sortGroup ?? "";
      const sgB = boxMap.get(curId)?.sortGroup ?? "";
      return sgA !== sgB ? nodeGap + groupGap : nodeGap;
    };

    // Determine if any rank folds into multiple sub-slices along the main axis
    const rankSubSlices = new Map<number, string[][]>();
    const rankSubOffsets = new Map<number, number[]>();
    const rankMainSize: number[] = [];

    for (let r = 0; r <= maxRank; r++) {
      const arr = layers.get(r) ?? [];
      const realIds = arr.filter((id) => boxMap.has(id));
      let totalRealCross = 0;
      for (let i = 0; i < realIds.length; i++) {
        if (i > 0) totalRealCross += crossGapBetween(realIds[i - 1], realIds[i]);
        totalRealCross += crossSizeOf(realIds[i]);
      }

      const foldByCount =
        maxRankItems > 0 && realIds.length > maxRankItems
          ? Math.ceil(realIds.length / maxRankItems)
          : 1;
      const foldBySpan =
        maxRankCrossSpan > 0 && realIds.length >= 4 && totalRealCross > maxRankCrossSpan
          ? Math.min(realIds.length, Math.ceil(totalRealCross / (maxRankCrossSpan * 0.72)))
          : 1;
      const foldCount = Math.min(realIds.length, Math.max(1, foldByCount, foldBySpan));

      if (foldCount > 1) {
        const perSlice = Math.ceil(realIds.length / foldCount);
        const slices: string[][] = [];
        for (let c = 0; c < foldCount; c++) {
          const sl = realIds.slice(c * perSlice, (c + 1) * perSlice);
          if (sl.length > 0) slices.push(sl);
        }
        rankSubSlices.set(r, slices);
        const offsets: number[] = [];
        let cursor = 0;
        slices.forEach((sl, idx) => {
          offsets.push(cursor);
          let slMain = 0;
          for (const id of sl) slMain = Math.max(slMain, mainSizeOf(id));
          cursor += slMain + (idx < slices.length - 1 ? subColGap : 0);
        });
        rankSubOffsets.set(r, offsets);
        rankMainSize.push(Math.max(cursor, direction === "LR" ? CARD_WIDTH : BASE_CARD_HEIGHT));
      } else {
        let mx = direction === "LR" ? CARD_WIDTH : BASE_CARD_HEIGHT;
        for (const id of arr) mx = Math.max(mx, mainSizeOf(id));
        rankMainSize.push(mx);
      }
    }

    const rankStarts: number[] = [0];
    for (let r = 1; r <= maxRank; r++) {
      rankStarts.push(rankStarts[r - 1] + rankMainSize[r - 1] + rankGap);
    }

    // Centered initialization + folded sub-slice initialization around cross = 0
    const crossPos = new Map<string, number>();
    const mainPos = new Map<string, number>();

    const placeFoldedRank = (r: number) => {
      const slices = rankSubSlices.get(r)!;
      const offsets = rankSubOffsets.get(r)!;
      const dummies = (layers.get(r) ?? []).filter((id) => !boxMap.has(id));

      let maxSliceSpan = 0;
      slices.forEach((sl, sliceIdx) => {
        let span = 0;
        sl.forEach((id, idx) => {
          if (idx > 0) span += crossGapBetween(sl[idx - 1], id);
          span += crossSizeOf(id);
        });
        maxSliceSpan = Math.max(maxSliceSpan, span);
        let cursor = -span / 2;
        sl.forEach((id, idx) => {
          if (idx > 0) cursor += crossGapBetween(sl[idx - 1], id);
          crossPos.set(id, cursor);
          mainPos.set(id, rankStarts[r] + offsets[sliceIdx]);
          cursor += crossSizeOf(id);
        });
      });

      // Route folded-rank dummy waypoints along top/bottom corridors outside cards
      let topIdx = 0;
      let botIdx = 0;
      for (const did of dummies) {
        const parentCenters = (vIn.get(did) ?? [])
          .map((pid) => {
            const p = crossPos.get(pid);
            return p !== undefined ? p + crossSizeOf(pid) / 2 : undefined;
          })
          .filter((x): x is number => x !== undefined);
        const avg = parentCenters.length > 0 ? medianOf(parentCenters) : 0;
        const goTop = avg < 0;
        const cPos = goTop
          ? -maxSliceSpan / 2 - 22 - (topIdx++) * 14
          : maxSliceSpan / 2 + 12 + (botIdx++) * 14;
        crossPos.set(did, cPos);
        mainPos.set(did, rankStarts[r] + rankMainSize[r] / 2 - 10);
      }
    };

    for (let r = 0; r <= maxRank; r++) {
      if (rankSubSlices.has(r)) {
        placeFoldedRank(r);
      } else {
        const arr = layers.get(r) ?? [];
        let span = 0;
        arr.forEach((id, idx) => {
          if (idx > 0) span += crossGapBetween(arr[idx - 1], id);
          span += crossSizeOf(id);
        });
        let cursor = -span / 2;
        arr.forEach((id, idx) => {
          if (idx > 0) cursor += crossGapBetween(arr[idx - 1], id);
          crossPos.set(id, cursor);
          mainPos.set(id, rankStarts[r]);
          cursor += crossSizeOf(id);
        });
      }
    }

    // 4-pass weighted-median cross alignment for non-folded ranks
    const alignLayer = (r: number, useParents: boolean) => {
      if (rankSubSlices.has(r)) return;
      const arr = layers.get(r) ?? [];
      if (arr.length === 0) return;

      const desiredCenters = arr.map((id) => {
        const nbrs = useParents ? (vIn.get(id) ?? []) : (vOut.get(id) ?? []);
        const centers = nbrs
          .map((nid) => {
            const p = crossPos.get(nid);
            return p !== undefined ? p + crossSizeOf(nid) / 2 : undefined;
          })
          .filter((x): x is number => x !== undefined);
        const curCenter = (crossPos.get(id) ?? 0) + crossSizeOf(id) / 2;
        return centers.length > 0 ? medianOf(centers) : curCenter;
      });

      for (let i = 0; i < arr.length; i++) {
        crossPos.set(arr[i], desiredCenters[i] - crossSizeOf(arr[i]) / 2);
      }

      const mid = arr.length >> 1;
      for (let i = mid + 1; i < arr.length; i++) {
        const prev = arr[i - 1];
        const cur = arr[i];
        const minAllowed = (crossPos.get(prev) ?? 0) + crossSizeOf(prev) + crossGapBetween(prev, cur);
        if ((crossPos.get(cur) ?? 0) < minAllowed) {
          crossPos.set(cur, minAllowed);
        }
      }
      for (let i = mid - 1; i >= 0; i--) {
        const next = arr[i + 1];
        const cur = arr[i];
        const maxAllowed =
          (crossPos.get(next) ?? 0) - crossSizeOf(cur) - crossGapBetween(cur, next);
        if ((crossPos.get(cur) ?? 0) > maxAllowed) {
          crossPos.set(cur, maxAllowed);
        }
      }
    };

    for (let pass = 0; pass < 4; pass++) {
      if (pass % 2 === 0) {
        for (let r = 1; r <= maxRank; r++) alignLayer(r, true);
      } else {
        for (let r = maxRank - 1; r >= 0; r--) alignLayer(r, false);
      }
    }

    // Write normalized local component coordinates starting at (0, 0)
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (let r = 0; r <= maxRank; r++) {
      const isFolded = rankSubSlices.has(r);
      for (const id of layers.get(r) ?? []) {
        const mPos = mainPos.get(id) ?? rankStarts[r];
        const crossC = crossPos.get(id) ?? 0;
        const b = boxMap.get(id);
        if (b) {
          const x = direction === "LR" ? mPos : crossC;
          const y = direction === "LR" ? crossC : mPos;
          positions.set(id, { x, y });
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x + b.width);
          maxY = Math.max(maxY, y + b.height);
        } else {
          const centerMain = isFolded
            ? rankStarts[r] + rankMainSize[r] / 2
            : mPos + rankMainSize[r] / 2;
          const px = direction === "LR" ? centerMain : crossC + DUMMY_CROSS_SIZE / 2;
          const py = direction === "LR" ? crossC + DUMMY_CROSS_SIZE / 2 : centerMain;
          dummyPos.set(id, { x: px, y: py, span: rankMainSize[r] });
          minX = Math.min(minX, px - (direction === "TB" ? DUMMY_CROSS_SIZE / 2 : 8));
          minY = Math.min(minY, py - 8);
          maxX = Math.max(maxX, px + (direction === "TB" ? DUMMY_CROSS_SIZE / 2 : 8));
          maxY = Math.max(maxY, py + 8);
        }
      }
    }

    if (!Number.isFinite(minX)) {
      minX = 0;
      minY = 0;
      maxX = CARD_WIDTH;
      maxY = BASE_CARD_HEIGHT;
    }

    for (const id of compIds) {
      const p = positions.get(id)!;
      p.x -= minX;
      p.y -= minY;
    }
    for (const did of compDummyIds) {
      const p = dummyPos.get(did)!;
      p.x -= minX;
      p.y -= minY;
    }

    placedComponents.push({
      ids: compIds,
      dummyIds: compDummyIds,
      width: Math.max(100, maxX - minX),
      height: Math.max(60, maxY - minY),
    });
  }

  // Pack connected components into a balanced 2D shelf (~1.6:1 aspect ratio)
  const totalCompArea = placedComponents.reduce(
    (s, c) => s + (c.width + compGapX) * (c.height + compGapY),
    0,
  );
  const widestComp = placedComponents.reduce((m, c) => Math.max(m, c.width), 0);
  let targetRowWidth = Math.max(
    widestComp,
    Math.sqrt(Math.max(totalCompArea, 400_000) * 1.6),
    960,
  );

  if (placedComponents.length > 1 && placedComponents.length <= 16) {
    // Small disconnected diagrams often fit much better beside each other.
    // Try component boundaries, choosing the largest fit in a landscape viewport.
    const widths = new Set([targetRowWidth]);
    let candidate = 0;
    for (const comp of placedComponents) {
      candidate += (candidate ? compGapX : 0) + comp.width;
      widths.add(Math.max(widestComp, candidate));
    }
    let best = Infinity;
    for (const width of widths) {
      let x = 0, rowH = 0, h = 0, w = 0;
      for (const comp of placedComponents) {
        if (x && x + comp.width > width) {
          h += rowH + compGapY;
          x = rowH = 0;
        }
        w = Math.max(w, x + comp.width);
        x += comp.width + compGapX;
        rowH = Math.max(rowH, comp.height);
      }
      const cost = Math.max(w / 1.6, h + rowH);
      if (cost < best) { best = cost; targetRowWidth = width; }
    }
  }

  let shelfX = margin;
  let shelfY = margin;
  let rowMaxH = 0;
  let globalMaxX = margin;
  let globalMaxY = margin;

  for (const comp of placedComponents) {
    if (shelfX > margin && shelfX - margin + comp.width > targetRowWidth) {
      shelfX = margin;
      shelfY += rowMaxH + compGapY;
      rowMaxH = 0;
    }
    for (const id of comp.ids) {
      const p = positions.get(id)!;
      p.x += shelfX;
      p.y += shelfY;
    }
    for (const did of comp.dummyIds) {
      const p = dummyPos.get(did)!;
      p.x += shelfX;
      p.y += shelfY;
    }
    globalMaxX = Math.max(globalMaxX, shelfX + comp.width);
    globalMaxY = Math.max(globalMaxY, shelfY + comp.height);
    shelfX += comp.width + compGapX;
    rowMaxH = Math.max(rowMaxH, comp.height);
  }

  // Place disconnected / orphan boxes into a pixel-aspect-aware grid underneath
  if (orphanIds.length > 0) {
    const startY = placedComponents.length > 0 ? globalMaxY + compGapY : margin;
    const cellGapX = Math.max(16, Math.round(nodeGap * 1.05));
    const cellGapY = Math.max(16, nodeGap);
    const maxOrphW = orphanIds.reduce((m, id) => Math.max(m, boxMap.get(id)!.width), CARD_WIDTH);
    const maxOrphH = orphanIds.reduce((m, id) => Math.max(m, boxMap.get(id)!.height), BASE_CARD_HEIGHT);
    const slotW = maxOrphW + cellGapX;
    const slotH = maxOrphH + cellGapY;

    let cols: number;
    if (placedComponents.length > 0) {
      const availW = Math.max(globalMaxX - margin, targetRowWidth, 820);
      cols = Math.max(
        1,
        Math.min(orphanIds.length, maxOrphanGridCols, Math.floor((availW + cellGapX) / slotW)),
      );
    } else if (orphanIds.length <= 3) {
      cols = direction === "LR" ? 1 : orphanIds.length;
    } else {
      const idealCols = Math.round(Math.sqrt((orphanIds.length * 1.45 * slotH) / slotW));
      cols = Math.max(1, Math.min(orphanIds.length, maxOrphanGridCols, idealCols));
    }

    // Track column widths per column slot so variable-width items never collide
    const colCount = cols;
    const colWidths = new Array<number>(colCount).fill(0);
    orphanIds.forEach((id, idx) => {
      const colIdx = idx % colCount;
      colWidths[colIdx] = Math.max(colWidths[colIdx], boxMap.get(id)!.width);
    });
    const colStarts: number[] = [margin];
    for (let c = 1; c < colCount; c++) {
      colStarts.push(colStarts[c - 1] + colWidths[c - 1] + cellGapX);
    }

    let oy = startY;
    let rowH = 0;
    orphanIds.forEach((id, idx) => {
      const colIdx = idx % colCount;
      if (idx > 0 && colIdx === 0) {
        oy += rowH + cellGapY;
        rowH = 0;
      }
      const b = boxMap.get(id)!;
      const ox = colStarts[colIdx];
      positions.set(id, { x: ox, y: oy });
      rowH = Math.max(rowH, b.height);
      globalMaxX = Math.max(globalMaxX, ox + b.width);
      globalMaxY = Math.max(globalMaxY, oy + b.height);
    });
  }

  return {
    positions,
    ranks,
    dummyPos,
    edgeDummyChain,
    reversedPairKeys,
    width: Math.max(0, globalMaxX - margin),
    height: Math.max(0, globalMaxY - margin),
  };
}

export function computeLayout(
  rawNodes: GraphNode[],
  rawEdges: GraphEdge[],
  options: LayoutOptions,
): LayoutResult {
  const {
    direction,
    groupBySchema,
    folderDepth = 0,
    collapsedSchemas,
    expandedNodes,
    autoExpandColumns,
    traceMode = false,
  } = options;
  const groupMode: GroupByMode = options.groupBy ?? (groupBySchema ? "schema" : "none");
  const activeGrouping = groupMode !== "none";
  const PAD_MARGIN = 48;

  if (rawNodes.length === 0) {
    return {
      nodes: [],
      edges: [],
      groups: [],
      nodeMap: new Map(),
      width: 400,
      height: 300,
      direction,
      spatialIndex: new Map(),
      spatialCellSize: SPATIAL_CELL_SIZE,
    };
  }

  // 1. Fold collapsed clusters into rich macro super-nodes
  const collapsedMembers = new Map<string, string>();
  const groupMembers = new Map<string, GraphNode[]>();
  for (const n of rawNodes) {
    const gk = activeGrouping ? nodeClusterKey(n, groupMode, folderDepth) : "";
    if (gk) {
      let arr = groupMembers.get(gk);
      if (!arr) {
        arr = [];
        groupMembers.set(gk, arr);
      }
      arr.push(n);
    }
  }

  interface EffectiveItem {
    node: GraphNode;
    schemaGroup: string;
    isGroupNode: boolean;
    isCluster: boolean;
    clusterKey?: string;
    clusterCount?: number;
  clusterMembers?: GraphNode[];
    clusterSummary?: string;
    clusterAccent?: string;
    objectClass: string;
    materialization: string;
    memberCount: number;
  }

  const effectiveNodes: EffectiveItem[] = [];
  const emittedSuper = new Set<string>();
  const clusterNodeIds = new Set<string>();

  for (const n of rawNodes) {
    const gk = activeGrouping ? nodeClusterKey(n, groupMode, folderDepth) : "";
    if (gk && collapsedSchemas.has(gk)) {
      const superId = `${groupMode}::${gk}`;
      collapsedMembers.set(n.id, superId);
      if (!emittedSuper.has(superId)) {
        emittedSuper.add(superId);
        clusterNodeIds.add(superId);
        const members = groupMembers.get(gk) ?? [n];
        const classCounts = new Map<string, number>();
        for (const m of members) {
          const { objectClass } = getNodeDisplayMeta(m);
          classCounts.set(objectClass, (classCounts.get(objectClass) ?? 0) + 1);
        }
        const sortedClasses = [...classCounts.entries()].sort((a, b) => b[1] - a[1]);
        const topClass = sortedClasses[0]?.[0] ?? "model";
        const topMeta = OBJECT_CLASS_META[topClass] ?? OBJECT_CLASS_META.model;
        const summary = sortedClasses
          .slice(0, 2)
          .map(([cls, cnt]) => {
            const m = OBJECT_CLASS_META[cls];
            return `${cnt} ${sortedClasses.length === 1 ? (m?.label ?? cls) : (m?.short ?? cls.toUpperCase())}`;
          })
          .join(" · ");
        const displayLabel =
          groupMode === "layer" ? (OBJECT_CLASS_META[gk]?.label ?? gk) : gk;

        effectiveNodes.push({
          node: {
            id: superId,
            label: displayLabel,
            full_name: gk,
            type: members[0]?.type ?? "table",
            database: members[0]?.database ?? "",
            schema: members[0]?.schema ?? "",
            folder: members[0]?.folder ?? "",
            definition: null,
            description: `${members.length} objects in ${displayLabel} (collapsed cluster)`,
            tags: [],
            columns: [],
            metadata: { layer: topClass },
          },
          schemaGroup: gk,
          isGroupNode: true,
          isCluster: true,
          clusterKey: gk,
          clusterCount: members.length,
          clusterMembers: members,
          clusterSummary: summary,
          clusterAccent: topMeta.accent,
          objectClass: topClass,
          materialization: "",
          memberCount: members.length,
        });
      }
    } else {
      const { objectClass, materialization } = getNodeDisplayMeta(n);
      effectiveNodes.push({
        node: n,
        schemaGroup: gk,
        isGroupNode: false,
        isCluster: false,
        objectClass,
        materialization,
        memberCount: 1,
      });
    }
  }

  // 2. Aggregate inter-cluster pipes & deduplicate regular edges
  const nodeIdSet = new Set(effectiveNodes.map((e) => e.node.id));
  const remappedEdges: GraphEdge[] = [];
  const edgeWeights = new Map<string, number>();
  const clusterPairKindCounts = new Map<string, { edge: GraphEdge; count: number }>();
  const regularSeen = new Set<string>();

  for (const e of rawEdges) {
    const src = collapsedMembers.get(e.source) ?? e.source;
    const tgt = collapsedMembers.get(e.target) ?? e.target;
    if (src === tgt || !nodeIdSet.has(src) || !nodeIdSet.has(tgt)) continue;
    if (clusterNodeIds.has(src) || clusterNodeIds.has(tgt)) {
      const pairKey = `${src}\0${tgt}`;
      const existing = clusterPairKindCounts.get(pairKey);
      if (existing) {
        existing.count += 1;
      } else {
        clusterPairKindCounts.set(pairKey, {
          edge: { ...e, source: src, target: tgt, column_lineage: undefined },
          count: 1,
        });
      }
    } else {
      const ek = `${src}\0${tgt}\0${e.kind}`;
      if (!regularSeen.has(ek)) {
        regularSeen.add(ek);
        remappedEdges.push({ ...e, source: src, target: tgt });
        edgeWeights.set(`${src}\0${tgt}\0${e.kind}`, 1);
      }
    }
  }
  for (const entry of clusterPairKindCounts.values()) {
    remappedEdges.push(entry.edge);
    edgeWeights.set(`${entry.edge.source}\0${entry.edge.target}\0${entry.edge.kind}`, entry.count);
  }

  // Build LayoutNode shells and degrees
  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const item of effectiveNodes) {
    inDeg.set(item.node.id, 0);
    outDeg.set(item.node.id, 0);
  }
  for (const e of remappedEdges) {
    outDeg.set(e.source, (outDeg.get(e.source) ?? 0) + 1);
    inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);
  }

  const autoExpandAll = !!autoExpandColumns && effectiveNodes.length <= 45;
  const metaMap = new Map<string, EffectiveItem>();
  const nodeMap = new Map<string, LayoutNode>();
  const layoutNodes: LayoutNode[] = effectiveNodes.map((item) => {
    const n = item.node;
    metaMap.set(n.id, item);
    const cols = n.columns ?? [];
    const expanded =
      !item.isGroupNode && (expandedNodes.has(n.id) || autoExpandAll) && cols.length > 0;
    const visibleColumns = expanded ? cols.slice(0, MAX_VISIBLE_COLS) : [];
    const hiddenColumnsCount = expanded ? Math.max(0, cols.length - MAX_VISIBLE_COLS) : 0;
    const headerH = item.isCluster ? CLUSTER_HEIGHT : traceMode ? 40 : BASE_CARD_HEIGHT;
    const rowH = traceMode ? 32 : COL_ROW_HEIGHT;
    const extraH =
      expanded && visibleColumns.length > 0
        ? visibleColumns.length * rowH + (hiddenColumnsCount > 0 ? 24 : 10)
        : 0;
    const height = headerH + extraH;
    const width = item.isCluster ? CLUSTER_WIDTH : traceMode ? 266 : CARD_WIDTH;

    const columnPorts = new Map<string, ColumnPortLayout>();
    if (expanded) {
      let rowY = headerH + 4;
      for (const col of visibleColumns) {
        columnPorts.set(col.name.toLowerCase(), {
          name: col.name,
          dataType: col.data_type || "",
          isPk: col.is_pk,
          isFk: col.is_fk,
          topY: rowY,
          y: rowY + rowH / 2,
          rowHeight: rowH,
        });
        rowY += rowH;
      }
    }

    const ln: LayoutNode = {
      node: n,
      x: 0,
      y: 0,
      width,
      height,
      rank: 0,
      schemaGroup: item.schemaGroup,
      expanded,
      traceMode,
      isGroupNode: item.isGroupNode,
      isCluster: item.isCluster,
      clusterKey: item.clusterKey,
      clusterCount: item.clusterCount,
      clusterMembers: item.clusterMembers,
      clusterSummary: item.clusterSummary,
      clusterAccent: item.clusterAccent,
      objectClass: item.objectClass,
      materialization: item.materialization,
      memberCount: item.memberCount,
      inDegree: inDeg.get(n.id) ?? 0,
      outDegree: outDeg.get(n.id) ?? 0,
      visibleColumns,
      hiddenColumnsCount,
      columnPorts,
    };
    nodeMap.set(n.id, ln);
    return ln;
  });

  // Track edge reversal & waypoints cleanly across both Flat and 2-Level Compound layouts
  const reversedEdgeKeys = new Set<string>();
  const edgeWaypoints = new Map<string, Waypoint[]>();
  const groups: LayoutGroup[] = [];

  if (!activeGrouping) {
    // 3A. Single-level Sugiyama with Tall-Rank Sub-Column Folding when large
    const totalActive = layoutNodes.length;
    const NODE_GAP = totalActive <= 30 ? 28 : totalActive <= 100 ? 20 : 14;
    const RANK_GAP =
      direction === "LR"
        ? totalActive <= 30
          ? 68
          : totalActive <= 100
            ? 78
            : 64
        : totalActive <= 30
          ? 50
          : 66;

    const boxes: BoxSpec[] = layoutNodes.map((ln) => {
      const m = metaMap.get(ln.node.id);
      const clsOrder = OBJECT_CLASS_META[m?.objectClass ?? "model"]?.order ?? 50;
      return {
        id: ln.node.id,
        width: ln.width,
        height: ln.height,
        sortGroup: ln.schemaGroup,
        sortOrder: clsOrder,
        sortLabel: ln.node.label,
      };
    });

    const flatRes = layoutBoxGraph(
      boxes,
      remappedEdges.map((e) => ({ source: e.source, target: e.target })),
      {
        direction,
        margin: PAD_MARGIN,
        nodeGap: NODE_GAP,
        groupGap: 0,
        rankGap: traceMode && direction === "LR" ? 128 : RANK_GAP,
        traceMode,
        subColGap: 32,
        compGapX: 64,
        compGapY: 56,
        useDummies: totalActive <= 600,
        maxRankItems: totalActive > 40 ? 9 : 0,
        maxRankCrossSpan: totalActive > 40 ? 1500 : 0,
        maxOrphanGridCols: 6,
      },
    );

    for (const ln of layoutNodes) {
      const p = flatRes.positions.get(ln.node.id);
      if (p) {
        ln.x = p.x;
        ln.y = p.y;
      }
      ln.rank = flatRes.ranks.get(ln.node.id) ?? 0;
    }
    for (const rk of flatRes.reversedPairKeys) reversedEdgeKeys.add(rk);
    for (const [ek, chain] of flatRes.edgeDummyChain.entries()) {
      const pts = chain
        .map((did) => flatRes.dummyPos.get(did))
        .filter((p): p is Waypoint => !!p);
      if (pts.length > 0) edgeWaypoints.set(ek, pts);
    }
  } else {
    // 3B. True 2-Level Compound Hierarchical Layout (internal group layout + macro Sugiyama)
    const PAD_X = 18;
    const PAD_TOP = 38;
    const PAD_BOT = 18;

    const byGroup = new Map<string, LayoutNode[]>();
    const ungroupedNodes: LayoutNode[] = [];
    for (const ln of layoutNodes) {
      if (ln.schemaGroup) {
        let arr = byGroup.get(ln.schemaGroup);
        if (!arr) {
          arr = [];
          byGroup.set(ln.schemaGroup, arr);
        }
        arr.push(ln);
      } else {
        ungroupedNodes.push(ln);
      }
    }

    const nodeToMacro = new Map<string, string>();
    const macroBoxes: BoxSpec[] = [];
    const internalResults = new Map<
      string,
      {
        gk: string;
        members: LayoutNode[];
        res: BoxGraphResult;
        width: number;
        height: number;
      }
    >();
    const collapsedMacros = new Map<string, { gk: string; ln: LayoutNode }>();

    for (const [gk, members] of byGroup.entries()) {
      const firstItem = metaMap.get(members[0].node.id);
      const clsOrder = OBJECT_CLASS_META[firstItem?.objectClass ?? "model"]?.order ?? 50;
      const displayLabel = groupMode === "layer" ? (OBJECT_CLASS_META[gk]?.label ?? gk) : gk;

      if (members.length === 1 && members[0].isCluster) {
        const cln = members[0];
        const macroId = `__macro::cluster::${gk}`;
        nodeToMacro.set(cln.node.id, macroId);
        collapsedMacros.set(macroId, { gk, ln: cln });
        macroBoxes.push({
          id: macroId,
          width: cln.width,
          height: cln.height,
          sortGroup: gk,
          sortOrder: clsOrder,
          sortLabel: displayLabel,
        });
      } else {
        const macroId = `__macro::group::${gk}`;
        const memberSet = new Set<string>();
        for (const m of members) {
          nodeToMacro.set(m.node.id, macroId);
          memberSet.add(m.node.id);
        }

        const internalBoxes: BoxSpec[] = members.map((m) => {
          const item = metaMap.get(m.node.id);
          return {
            id: m.node.id,
            width: m.width,
            height: m.height,
            sortGroup: m.schemaGroup,
            sortOrder: OBJECT_CLASS_META[item?.objectClass ?? "model"]?.order ?? 50,
            sortLabel: m.node.label,
          };
        });
        const internalEdges = remappedEdges
          .filter((e) => memberSet.has(e.source) && memberSet.has(e.target))
          .map((e) => ({ source: e.source, target: e.target }));

        const maxRows = Math.max(4, Math.min(10, Math.ceil(Math.sqrt(members.length * 1.6))));
        const intRes = layoutBoxGraph(internalBoxes, internalEdges, {
          direction,
          margin: 0,
          nodeGap: 14,
          groupGap: 0,
          rankGap: 52,
          subColGap: 24,
          compGapX: 32,
          compGapY: 28,
          useDummies: members.length <= 80,
          maxRankItems: members.length > 12 ? maxRows : 0,
          maxRankCrossSpan: 1100,
          maxOrphanGridCols: 8,
        });

        const groupW = Math.max(intRes.width + PAD_X * 2, CARD_WIDTH + PAD_X * 2);
        const groupH = Math.max(intRes.height + PAD_TOP + PAD_BOT, BASE_CARD_HEIGHT + PAD_TOP + PAD_BOT);
        internalResults.set(macroId, {
          gk,
          members,
          res: intRes,
          width: groupW,
          height: groupH,
        });
        macroBoxes.push({
          id: macroId,
          width: groupW,
          height: groupH,
          sortGroup: gk,
          sortOrder: clsOrder,
          sortLabel: displayLabel,
        });
      }
    }

    for (const uln of ungroupedNodes) {
      const macroId = `__macro::node::${uln.node.id}`;
      const item = metaMap.get(uln.node.id);
      nodeToMacro.set(uln.node.id, macroId);
      macroBoxes.push({
        id: macroId,
        width: uln.width,
        height: uln.height,
        sortGroup: "",
        sortOrder: OBJECT_CLASS_META[item?.objectClass ?? "model"]?.order ?? 50,
        sortLabel: uln.node.label,
      });
    }

    // Build deduplicated macro DAG edges & group raw edges by macro pair
    const macroEdges: { source: string; target: string }[] = [];
    const seenMacroPair = new Set<string>();
    const edgesPerMacroPair = new Map<string, GraphEdge[]>();

    for (const e of remappedEdges) {
      const ms = nodeToMacro.get(e.source);
      const mt = nodeToMacro.get(e.target);
      if (!ms || !mt || ms === mt) continue;
      const pk = `${ms}\0${mt}`;
      let list = edgesPerMacroPair.get(pk);
      if (!list) {
        list = [];
        edgesPerMacroPair.set(pk, list);
      }
      list.push(e);
      if (!seenMacroPair.has(pk)) {
        seenMacroPair.add(pk);
        macroEdges.push({ source: ms, target: mt });
      }
    }

    const totalMacro = macroBoxes.length;
    const expandedCount = internalResults.size;
    const MACRO_GAP = expandedCount > 0 ? 28 : totalMacro <= 25 ? 24 : 18;
    const MACRO_RANK_GAP =
      direction === "LR" ? (expandedCount > 0 ? 84 : 74) : expandedCount > 0 ? 72 : 64;

    const macroRes = layoutBoxGraph(macroBoxes, macroEdges, {
      direction,
      margin: PAD_MARGIN,
      nodeGap: MACRO_GAP,
      groupGap: 0,
      rankGap: MACRO_RANK_GAP,
      subColGap: expandedCount > 0 ? 46 : 34,
      compGapX: 72,
      compGapY: 60,
      useDummies: totalMacro <= 200,
      maxRankItems: totalMacro > 18 ? 7 : 0,
      maxRankCrossSpan: expandedCount > 0 ? 1900 : 1200,
      maxOrphanGridCols: expandedCount > 0 ? 4 : 6,
    });

    // Apply macro box positions back to clusters, expanded group members, and singletons
    for (const [macroId, cm] of collapsedMacros.entries()) {
      const mp = macroRes.positions.get(macroId)!;
      cm.ln.x = mp.x;
      cm.ln.y = mp.y;
      cm.ln.rank = macroRes.ranks.get(macroId) ?? 0;
      groups.push({
        name: cm.gk,
        x: mp.x,
        y: mp.y,
        width: cm.ln.width,
        height: cm.ln.height,
        nodeCount: groupMembers.get(cm.gk)?.length ?? cm.ln.memberCount,
        collapsed: true,
        toggleRect: { x: mp.x + cm.ln.width - 30, y: mp.y + 7, w: 22, h: 20 },
      });
    }

    for (const [macroId, grpData] of internalResults.entries()) {
      const mp = macroRes.positions.get(macroId)!;
      const mRank = macroRes.ranks.get(macroId) ?? 0;
      const originX = mp.x + PAD_X;
      const originY = mp.y + PAD_TOP;
      for (const member of grpData.members) {
        const lp = grpData.res.positions.get(member.node.id) ?? { x: 0, y: 0 };
        member.x = originX + lp.x;
        member.y = originY + lp.y;
        member.rank = mRank * 100 + (grpData.res.ranks.get(member.node.id) ?? 0);
      }
      for (const rk of grpData.res.reversedPairKeys) reversedEdgeKeys.add(rk);
      for (const [ek, chain] of grpData.res.edgeDummyChain.entries()) {
        const pts = chain
          .map((did) => grpData.res.dummyPos.get(did))
          .filter((p): p is Waypoint => !!p)
          .map((p) => ({ x: originX + p.x, y: originY + p.y, span: p.span }));
        if (pts.length > 0) edgeWaypoints.set(ek, pts);
      }

      groups.push({
        name: grpData.gk,
        x: mp.x,
        y: mp.y,
        width: grpData.width,
        height: grpData.height,
        nodeCount: groupMembers.get(grpData.gk)?.length ?? grpData.members.length,
        collapsed: false,
        toggleRect: { x: mp.x + grpData.width - 30, y: mp.y + 7, w: 22, h: 20 },
      });
    }

    for (const uln of ungroupedNodes) {
      const macroId = `__macro::node::${uln.node.id}`;
      const mp = macroRes.positions.get(macroId);
      if (mp) {
        uln.x = mp.x;
        uln.y = mp.y;
      }
      uln.rank = (macroRes.ranks.get(macroId) ?? 0) * 100;
    }

    // Transfer macro back-edges & spread inter-group macro waypoints nicely
    for (const [pk, list] of edgesPerMacroPair.entries()) {
      const isRev = macroRes.reversedPairKeys.has(pk);
      const chain = macroRes.edgeDummyChain.get(pk);
      const rawPts = chain
        ? chain
            .map((did) => macroRes.dummyPos.get(did))
            .filter((p): p is Waypoint => !!p)
        : [];
      const total = list.length;
      list.forEach((edge, idx) => {
        const ek = `${edge.source}\0${edge.target}`;
        if (isRev) reversedEdgeKeys.add(ek);
        if (rawPts.length > 0) {
          const offset = total > 1 ? (idx - (total - 1) / 2) * 8 : 0;
          edgeWaypoints.set(
            ek,
            rawPts.map((p) =>
              direction === "LR" ? { ...p, y: p.y + offset } : { ...p, x: p.x + offset },
            ),
          );
        }
      });
    }
  }

  // 4. Compute edge splines, Bezier control points, weights, and tight AABBs
  const layoutEdges: LayoutEdge[] = remappedEdges.map((e) => {
    const src = nodeMap.get(e.source)!;
    const tgt = nodeMap.get(e.target)!;
    const reversed = reversedEdgeKeys.has(`${e.source}\0${e.target}`);
    const weight = edgeWeights.get(`${e.source}\0${e.target}\0${e.kind}`) ?? 1;
    const waypoints = edgeWaypoints.get(`${e.source}\0${e.target}`);

    const mapping = traceMode && e.column_lineage?.length === 1 ? e.column_lineage[0] : null;
    const srcAnchorY = mapping
      ? src.columnPorts.get(mapping.source_column.toLowerCase())?.y ?? src.height / 2
      : src.isCluster ? src.height / 2 : BASE_CARD_HEIGHT / 2;
    const tgtAnchorY = mapping
      ? tgt.columnPorts.get(mapping.target_column.toLowerCase())?.y ?? tgt.height / 2
      : tgt.isCluster ? tgt.height / 2 : BASE_CARD_HEIGHT / 2;

    let sx: number;
    let sy: number;
    let tx: number;
    let ty: number;
    let cp1x: number;
    let cp1y: number;
    let cp2x: number;
    let cp2y: number;

    if (direction === "LR") {
      sx = src.x + src.width;
      sy = src.y + srcAnchorY;
      tx = tgt.x;
      ty = tgt.y + tgtAnchorY;
      const dx = Math.max(48, Math.abs(tx - sx) * 0.48);
      const arcOffset = reversed ? -48 : 0;
      cp1x = sx + (reversed ? -dx : dx);
      cp1y = sy + arcOffset;
      cp2x = tx - (reversed ? -dx : dx);
      cp2y = ty + arcOffset;
    } else {
      sx = src.x + src.width / 2;
      sy = src.y + src.height;
      tx = tgt.x + tgt.width / 2;
      ty = tgt.y;
      const dy = Math.max(22, Math.abs(ty - sy) * 0.48);
      const arcOffset = reversed ? -48 : 0;
      cp1x = sx + arcOffset;
      cp1y = sy + (reversed ? -dy : dy);
      cp2x = tx + arcOffset;
      cp2y = ty - (reversed ? -dy : dy);
    }

    let minX = Math.min(sx, tx, cp1x, cp2x);
    let minY = Math.min(sy, ty, cp1y, cp2y);
    let maxX = Math.max(sx, tx, cp1x, cp2x);
    let maxY = Math.max(sy, ty, cp1y, cp2y);
    if (waypoints) {
      for (const wp of waypoints) {
        minX = Math.min(minX, wp.x);
        minY = Math.min(minY, wp.y);
        maxX = Math.max(maxX, wp.x);
        maxY = Math.max(maxY, wp.y);
      }
    }

    return {
      edge: e,
      sourceNode: src,
      targetNode: tgt,
      reversed,
      weight,
      waypoints,
      curves: waypoints?.length && !reversed ? routeVia(direction, sx, sy, tx, ty, waypoints) : undefined,
      sx,
      sy,
      tx,
      ty,
      cp1x,
      cp1y,
      cp2x,
      cp2y,
      minX: minX - 18,
      minY: minY - 18,
      maxX: maxX + 18,
      maxY: maxY + 18,
    };
  });

  // 5. Build O(1) spatial hash grid index (256px cells) and final canvas bounds
  const spatialIndex = new Map<string, LayoutNode[]>();
  let maxW = 0;
  let maxH = 0;
  for (const n of layoutNodes) {
    maxW = Math.max(maxW, n.x + n.width + PAD_MARGIN);
    maxH = Math.max(maxH, n.y + n.height + PAD_MARGIN);

    const c0 = Math.floor(n.x / SPATIAL_CELL_SIZE);
    const c1 = Math.floor((n.x + n.width) / SPATIAL_CELL_SIZE);
    const r0 = Math.floor(n.y / SPATIAL_CELL_SIZE);
    const r1 = Math.floor((n.y + n.height) / SPATIAL_CELL_SIZE);
    for (let cx = c0; cx <= c1; cx++) {
      for (let cy = r0; cy <= r1; cy++) {
        const key = `${cx},${cy}`;
        let bucket = spatialIndex.get(key);
        if (!bucket) {
          bucket = [];
          spatialIndex.set(key, bucket);
        }
        bucket.push(n);
      }
    }
  }
  for (const g of groups) {
    if (!g.collapsed) {
      maxW = Math.max(maxW, g.x + g.width + PAD_MARGIN);
      maxH = Math.max(maxH, g.y + g.height + PAD_MARGIN);
    }
  }

  return {
    nodes: layoutNodes,
    edges: layoutEdges,
    groups,
    nodeMap,
    width: Math.max(maxW, 400),
    height: Math.max(maxH, 300),
    direction,
    spatialIndex,
    spatialCellSize: SPATIAL_CELL_SIZE,
  };
}

/** Compare actual layouts for small diagrams once on entry. Prefer horizontal
 * flow on ties, and skip the extra layout pass for large grouped graphs. */
export function preferredDirection(
  nodes: GraphNode[], edges: GraphEdge[], width: number, height: number, expanded = false,
): LayoutDirection {
  if (nodes.length > 48 || nodes.length < 3 || !edges.length) return "LR";
  function fit(direction: LayoutDirection) {
    const layout = computeLayout(nodes, edges, {
      direction, groupBySchema: false, groupBy: "none", collapsedSchemas: new Set(),
      traceMode: expanded, expandedNodes: expanded ? new Set(nodes.map(n => n.id)) : new Set(),
    });
    return Math.min(Math.max(300, width - 48) / layout.width, Math.max(260, height - 96) / layout.height, 1.15);
  }
  return fit("TB") > 1.1 * fit("LR") ? "TB" : "LR";
}
