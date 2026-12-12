import { nodeSchemaKey } from "../lib/graphUtils";
import type { ColumnInfo, GraphEdge, GraphNode, LayoutDirection } from "../types/graph";

export const CARD_WIDTH = 236;
export const BASE_CARD_HEIGHT = 76;
export const COL_ROW_HEIGHT = 22;
export const MAX_VISIBLE_COLS = 16;

export interface ColumnPortLayout {
  name: string;
  dataType: string;
  isPk: boolean;
  isFk: boolean;
  y: number; // local Y inside node (center of row)
  topY: number; // local top Y of row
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
  isGroupNode: boolean;
  memberCount: number;
  inDegree: number;
  outDegree: number;
  visibleColumns: ColumnInfo[];
  hiddenColumnsCount: number;
  columnPorts: Map<string, ColumnPortLayout>;
}

export interface LayoutEdge {
  edge: GraphEdge;
  sourceNode: LayoutNode;
  targetNode: LayoutNode;
  reversed: boolean;
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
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
}

export interface LayoutOptions {
  direction: LayoutDirection;
  groupBySchema: boolean;
  collapsedSchemas: Set<string>;
  expandedNodes: Set<string>;
  autoExpandColumns?: boolean;
}

export function computeLayout(
  rawNodes: GraphNode[],
  rawEdges: GraphEdge[],
  options: LayoutOptions,
): LayoutResult {
  const { direction, groupBySchema, collapsedSchemas, expandedNodes, autoExpandColumns } = options;

  // 1. Fold collapsed schema swimlanes into synthetic super-nodes
  const collapsedMembers = new Map<string, string>(); // original node id -> schema super-node id
  const schemaMembers = new Map<string, GraphNode[]>();
  for (const n of rawNodes) {
    const sg = groupBySchema ? nodeSchemaKey(n) : "";
    if (sg) {
      if (!schemaMembers.has(sg)) schemaMembers.set(sg, []);
      schemaMembers.get(sg)!.push(n);
    }
  }

  const effectiveNodes: { node: GraphNode; schemaGroup: string; isGroupNode: boolean; memberCount: number }[] = [];
  const emittedSuper = new Set<string>();
  for (const n of rawNodes) {
    const sg = groupBySchema ? nodeSchemaKey(n) : "";
    if (sg && collapsedSchemas.has(sg)) {
      const superId = `schema::${sg}`;
      collapsedMembers.set(n.id, superId);
      if (!emittedSuper.has(superId)) {
        emittedSuper.add(superId);
        const members = schemaMembers.get(sg) ?? [n];
        effectiveNodes.push({
          node: {
            id: superId,
            label: sg,
            full_name: sg,
            type: members[0]?.type ?? "table",
            database: members[0]?.database ?? sg,
            schema: members[0]?.schema ?? "",
            folder: "",
            definition: null,
            description: `${members.length} objects in ${sg} (collapsed)`,
            tags: [],
            columns: [],
            metadata: {},
          },
          schemaGroup: sg,
          isGroupNode: true,
          memberCount: members.length,
        });
      }
    } else {
      effectiveNodes.push({
        node: n,
        schemaGroup: sg,
        isGroupNode: false,
        memberCount: 1,
      });
    }
  }

  const nodeIdSet = new Set(effectiveNodes.map((e) => e.node.id));
  const remappedEdges: GraphEdge[] = [];
  const edgeSeen = new Set<string>();
  for (const e of rawEdges) {
    const src = collapsedMembers.get(e.source) ?? e.source;
    const tgt = collapsedMembers.get(e.target) ?? e.target;
    if (src === tgt || !nodeIdSet.has(src) || !nodeIdSet.has(tgt)) continue;
    const ek = `${src}\0${tgt}\0${e.kind}`;
    if (!edgeSeen.has(ek)) {
      edgeSeen.add(ek);
      remappedEdges.push({ ...e, source: src, target: tgt });
    }
  }

  // Degrees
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

  // 2. Cycle removal for DAG layering via DFS back-edge detection
  const adj = new Map<string, string[]>();
  for (const item of effectiveNodes) adj.set(item.node.id, []);
  for (const e of remappedEdges) adj.get(e.source)!.push(e.target);
  for (const arr of adj.values()) arr.sort();

  const color = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
  const reversedEdgeKeys = new Set<string>();
  const dfsCycle = (u: string) => {
    color.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const c = color.get(v) ?? 0;
      if (c === 1) {
        reversedEdgeKeys.add(`${u}\0${v}`);
      } else if (c === 0) {
        dfsCycle(v);
      }
    }
    color.set(u, 2);
  };
  for (const id of [...adj.keys()].sort()) {
    if ((color.get(id) ?? 0) === 0) dfsCycle(id);
  }

  const dagOut = new Map<string, string[]>();
  const dagIn = new Map<string, string[]>();
  for (const item of effectiveNodes) {
    dagOut.set(item.node.id, []);
    dagIn.set(item.node.id, []);
  }
  for (const e of remappedEdges) {
    const rev = reversedEdgeKeys.has(`${e.source}\0${e.target}`);
    const u = rev ? e.target : e.source;
    const v = rev ? e.source : e.target;
    dagOut.get(u)!.push(v);
    dagIn.get(v)!.push(u);
  }

  // 3. Longest-path topological rank assignment
  const rank = new Map<string, number>();
  const remIn = new Map<string, number>();
  const queue: string[] = [];
  for (const item of effectiveNodes) {
    const id = item.node.id;
    const deg = dagIn.get(id)!.length;
    remIn.set(id, deg);
    rank.set(id, 0);
    if (deg === 0) queue.push(id);
  }
  queue.sort();
  let qHead = 0;
  while (qHead < queue.length) {
    const u = queue[qHead++];
    const r = rank.get(u) ?? 0;
    for (const v of dagOut.get(u) ?? []) {
      if ((rank.get(v) ?? 0) < r + 1) rank.set(v, r + 1);
      const next = (remIn.get(v) ?? 0) - 1;
      remIn.set(v, next);
      if (next === 0) queue.push(v);
    }
  }

  let maxRank = 0;
  for (const r of rank.values()) maxRank = Math.max(maxRank, r);
  const layers: string[][] = Array.from({ length: maxRank + 1 }, () => []);
  const schemaById = new Map(effectiveNodes.map((i) => [i.node.id, i.schemaGroup]));
  for (const item of effectiveNodes) {
    layers[rank.get(item.node.id) ?? 0].push(item.node.id);
  }
  for (const layer of layers) {
    layer.sort((a, b) => {
      const sa = schemaById.get(a) ?? "";
      const sb = schemaById.get(b) ?? "";
      return sa.localeCompare(sb) || a.localeCompare(b);
    });
  }

  // 4. Barycenter crossing reduction (4 passes, preserving schema clustering when enabled)
  const posInLayer = new Map<string, number>();
  const refreshPos = () => {
    for (const layer of layers) {
      layer.forEach((id, idx) => posInLayer.set(id, idx));
    }
  };
  refreshPos();

  const sortLayerByBarycenter = (layer: string[], neighborsMap: Map<string, string[]>) => {
    const bary = new Map<string, number>();
    layer.forEach((id, idx) => {
      const nbs = neighborsMap.get(id) ?? [];
      if (nbs.length === 0) {
        bary.set(id, idx);
      } else {
        const sum = nbs.reduce((acc, nb) => acc + (posInLayer.get(nb) ?? 0), 0);
        bary.set(id, sum / nbs.length);
      }
    });
    if (groupBySchema) {
      // Cluster schemas softly by average schema barycenter while maintaining strict order within schema
      const schemaSum = new Map<string, { total: number; cnt: number }>();
      for (const id of layer) {
        const sg = schemaById.get(id) ?? "";
        const entry = schemaSum.get(sg) ?? { total: 0, cnt: 0 };
        entry.total += bary.get(id) ?? 0;
        entry.cnt += 1;
        schemaSum.set(sg, entry);
      }
      layer.sort((a, b) => {
        const sa = schemaById.get(a) ?? "";
        const sb = schemaById.get(b) ?? "";
        if (sa !== sb) {
          const avgA = schemaSum.get(sa)!.total / schemaSum.get(sa)!.cnt;
          const avgB = schemaSum.get(sb)!.total / schemaSum.get(sb)!.cnt;
          if (Math.abs(avgA - avgB) > 0.01) return avgA - avgB;
          return sa.localeCompare(sb);
        }
        const diff = (bary.get(a) ?? 0) - (bary.get(b) ?? 0);
        return Math.abs(diff) > 0.01 ? diff : a.localeCompare(b);
      });
    } else {
      layer.sort((a, b) => {
        const diff = (bary.get(a) ?? 0) - (bary.get(b) ?? 0);
        return Math.abs(diff) > 0.01 ? diff : a.localeCompare(b);
      });
    }
  };

  for (let pass = 0; pass < 4; pass++) {
    for (let r = 1; r < layers.length; r++) {
      sortLayerByBarycenter(layers[r], dagIn);
      refreshPos();
    }
    for (let r = layers.length - 2; r >= 0; r--) {
      sortLayerByBarycenter(layers[r], dagOut);
      refreshPos();
    }
  }

  // 5. Build LayoutNode sizes & dynamic column ports
  const metaMap = new Map(effectiveNodes.map((i) => [i.node.id, i]));
  const nodeMap = new Map<string, LayoutNode>();
  const layoutNodes: LayoutNode[] = [];

  for (const item of effectiveNodes) {
    const n = item.node;
    const cols = n.columns ?? [];
    const expanded = !item.isGroupNode && cols.length > 0 && (Boolean(autoExpandColumns) || expandedNodes.has(n.id));
    const visibleCols = expanded ? cols.slice(0, MAX_VISIBLE_COLS) : [];
    const hiddenColumnsCount = expanded ? Math.max(0, cols.length - MAX_VISIBLE_COLS) : 0;
    const extraColsHeight = expanded
      ? visibleCols.length * COL_ROW_HEIGHT + (hiddenColumnsCount > 0 ? 18 : 0) + 12
      : 0;
    const height = BASE_CARD_HEIGHT + extraColsHeight;

    const ports = new Map<string, ColumnPortLayout>();
    if (expanded) {
      let rowTop = BASE_CARD_HEIGHT + 4;
      for (const col of visibleCols) {
        ports.set(col.name.toLowerCase(), {
          name: col.name,
          dataType: col.data_type,
          isPk: col.is_pk,
          isFk: col.is_fk,
          topY: rowTop,
          y: rowTop + COL_ROW_HEIGHT / 2,
          rowHeight: COL_ROW_HEIGHT,
        });
        rowTop += COL_ROW_HEIGHT;
      }
    }

    const ln: LayoutNode = {
      node: n,
      x: 0,
      y: 0,
      width: CARD_WIDTH,
      height,
      rank: rank.get(n.id) ?? 0,
      schemaGroup: item.schemaGroup,
      expanded,
      isGroupNode: item.isGroupNode,
      memberCount: item.memberCount,
      inDegree: inDeg.get(n.id) ?? 0,
      outDegree: outDeg.get(n.id) ?? 0,
      visibleColumns: visibleCols,
      hiddenColumnsCount,
      columnPorts: ports,
    };
    nodeMap.set(n.id, ln);
    layoutNodes.push(ln);
  }

  // 6. Coordinate assignment
  const PAD_MARGIN = 48;
  const RANK_GAP = direction === "LR" ? 76 : 64;
  const NODE_GAP = direction === "LR" ? 24 : 34;
  const SCHEMA_GAP = direction === "LR" ? 44 : 44;

  const rankBreadth = new Array<number>(layers.length).fill(0);
  layers.forEach((layer, rIdx) => {
    let maxDim = 0;
    for (const id of layer) {
      const ln = nodeMap.get(id)!;
      maxDim = Math.max(maxDim, direction === "LR" ? ln.width : ln.height);
    }
    rankBreadth[rIdx] = maxDim;
  });

  const rankStarts = new Array<number>(layers.length).fill(PAD_MARGIN);
  for (let r = 1; r < layers.length; r++) {
    rankStarts[r] = rankStarts[r - 1] + rankBreadth[r - 1] + RANK_GAP;
  }

  layers.forEach((layer, rIdx) => {
    let cursor = PAD_MARGIN + (groupBySchema ? 26 : 0);
    let prevSchema = "";
    layer.forEach((id, idx) => {
      const ln = nodeMap.get(id)!;
      const sg = metaMap.get(id)!.schemaGroup;
      if (idx > 0) {
        cursor += sg !== prevSchema && groupBySchema ? SCHEMA_GAP : NODE_GAP;
      }
      if (direction === "LR") {
        ln.x = rankStarts[rIdx];
        ln.y = cursor;
        cursor += ln.height;
      } else {
        ln.x = cursor;
        ln.y = rankStarts[rIdx];
        cursor += ln.width;
      }
      prevSchema = sg;
    });
  });

  // 7. Compute non-overlapping schema swimlane bounds when groupBySchema is on
  const groups: LayoutGroup[] = [];
  if (groupBySchema) {
    const bySchema = new Map<string, LayoutNode[]>();
    for (const ln of layoutNodes) {
      if (ln.schemaGroup) {
        if (!bySchema.has(ln.schemaGroup)) bySchema.set(ln.schemaGroup, []);
        bySchema.get(ln.schemaGroup)!.push(ln);
      }
    }

    const PAD_X = 18;
    const PAD_TOP = 38;
    const PAD_BOT = 18;

    const rawGroups: { name: string; members: LayoutNode[]; minX: number; minY: number; maxX: number; maxY: number }[] = [];
    for (const [name, members] of bySchema.entries()) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const m of members) {
        minX = Math.min(minX, m.x);
        minY = Math.min(minY, m.y);
        maxX = Math.max(maxX, m.x + m.width);
        maxY = Math.max(maxY, m.y + m.height);
      }
      rawGroups.push({
        name,
        members,
        minX: minX - PAD_X,
        minY: minY - PAD_TOP,
        maxX: maxX + PAD_X,
        maxY: maxY + PAD_BOT,
      });
    }

    // Resolve overlaps along cross-axis between different schema boxes
    if (direction === "LR") {
      rawGroups.sort((a, b) => a.minY - b.minY);
      for (let i = 0; i < rawGroups.length; i++) {
        for (let j = i + 1; j < rawGroups.length; j++) {
          const A = rawGroups[i];
          const B = rawGroups[j];
          const overlapX = A.minX < B.maxX && B.minX < A.maxX;
          const overlapY = A.minY < B.maxY + 14 && B.minY < A.maxY + 14;
          if (overlapX && overlapY && B.minY < A.maxY + 14) {
            const delta = A.maxY + 14 - B.minY;
            B.minY += delta;
            B.maxY += delta;
            for (const m of B.members) m.y += delta;
          }
        }
      }
    } else {
      rawGroups.sort((a, b) => a.minX - b.minX);
      for (let i = 0; i < rawGroups.length; i++) {
        for (let j = i + 1; j < rawGroups.length; j++) {
          const A = rawGroups[i];
          const B = rawGroups[j];
          const overlapY = A.minY < B.maxY && B.minY < A.maxY;
          const overlapX = A.minX < B.maxX + 14 && B.minX < A.maxX + 14;
          if (overlapX && overlapY && B.minX < A.maxX + 14) {
            const delta = A.maxX + 14 - B.minX;
            B.minX += delta;
            B.maxX += delta;
            for (const m of B.members) m.x += delta;
          }
        }
      }
    }

    for (const rg of rawGroups) {
      const collapsed = collapsedSchemas.has(rg.name);
      const count = schemaMembers.get(rg.name)?.length ?? rg.members.length;
      const gx = rg.minX;
      const gy = rg.minY;
      const gw = rg.maxX - rg.minX;
      const gh = rg.maxY - rg.minY;
      groups.push({
        name: rg.name,
        x: gx,
        y: gy,
        width: gw,
        height: gh,
        nodeCount: count,
        collapsed,
        toggleRect: { x: gx + gw - 30, y: gy + 7, w: 22, h: 20 },
      });
    }
  }

  // 8. Compute Bezier control points for edges
  const layoutEdges: LayoutEdge[] = remappedEdges.map((e) => {
    const src = nodeMap.get(e.source)!;
    const tgt = nodeMap.get(e.target)!;
    const reversed = reversedEdgeKeys.has(`${e.source}\0${e.target}`);
    if (direction === "LR") {
      const sx = src.x + src.width;
      const sy = src.y + BASE_CARD_HEIGHT / 2;
      const tx = tgt.x;
      const ty = tgt.y + BASE_CARD_HEIGHT / 2;
      const dx = Math.max(48, Math.abs(tx - sx) * 0.48);
      const arcOffset = reversed ? -48 : 0;
      return {
        edge: e,
        sourceNode: src,
        targetNode: tgt,
        reversed,
        sx,
        sy,
        tx,
        ty,
        cp1x: sx + (reversed ? -dx : dx),
        cp1y: sy + arcOffset,
        cp2x: tx - (reversed ? -dx : dx),
        cp2y: ty + arcOffset,
      };
    } else {
      const sx = src.x + src.width / 2;
      const sy = src.y + src.height;
      const tx = tgt.x + tgt.width / 2;
      const ty = tgt.y;
      const dy = Math.max(42, Math.abs(ty - sy) * 0.48);
      const arcOffset = reversed ? -48 : 0;
      return {
        edge: e,
        sourceNode: src,
        targetNode: tgt,
        reversed,
        sx,
        sy,
        tx,
        ty,
        cp1x: sx + arcOffset,
        cp1y: sy + (reversed ? -dy : dy),
        cp2x: tx + arcOffset,
        cp2y: ty - (reversed ? -dy : dy),
      };
    }
  });

  let maxW = 0;
  let maxH = 0;
  for (const n of layoutNodes) {
    maxW = Math.max(maxW, n.x + n.width + PAD_MARGIN);
    maxH = Math.max(maxH, n.y + n.height + PAD_MARGIN);
  }
  for (const g of groups) {
    maxW = Math.max(maxW, g.x + g.width + PAD_MARGIN);
    maxH = Math.max(maxH, g.y + g.height + PAD_MARGIN);
  }

  return {
    nodes: layoutNodes,
    edges: layoutEdges,
    groups,
    nodeMap,
    width: Math.max(maxW, 400),
    height: Math.max(maxH, 300),
    direction,
  };
}
