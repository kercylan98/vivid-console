import type { ClusterNode } from '@/types/cluster';

export interface Point2D {
  x: number;
  y: number;
}

export interface PositionedNode {
  node: ClusterNode;
  x: number;
  y: number;
  radius: number;
}

export interface DataCenterRegion {
  dataCenter: string;
  x: number;
  y: number;
  radius: number;
  nodeCount: number;
  upCount: number;
}

export interface TopologyLayout {
  nodes: Map<string, PositionedNode>;
  regions: DataCenterRegion[];
}

/**
 * Computes a deterministic, viewport-safe multi-datacenter constellation layout.
 * Strictly clamps orbital radii so DataCenter pills and node labels never clip
 * at viewport edges across compact or widescreen heights.
 */
export function computeTopologyLayout(
  nodes: ClusterNode[],
  width: number,
  height: number
): TopologyLayout {
  const result = new Map<string, PositionedNode>();
  const regions: DataCenterRegion[] = [];
  if (nodes.length === 0) {
    return { nodes: result, regions };
  }

  const cx = width / 2;
  const cy = height / 2 + 4;
  const minDim = Math.max(300, Math.min(width, height));

  const dcGroups = new Map<string, ClusterNode[]>();
  for (const node of nodes) {
    const dc = node.dataCenter || 'default-dc';
    const list = dcGroups.get(dc) ?? [];
    list.push(node);
    dcGroups.set(dc, list);
  }

  const dcEntries = Array.from(dcGroups.entries()).sort((a, b) => {
    const aHasLeader = a[1].some((n) => n.coordinationKind === 'leader') ? 0 : 1;
    const bHasLeader = b[1].some((n) => n.coordinationKind === 'leader') ? 0 : 1;
    if (aHasLeader !== bHasLeader) return aHasLeader - bHasLeader;
    return a[0].localeCompare(b[0]);
  });

  const dcCount = dcEntries.length;

  // Pre-compute each region's internal spread and bounding radius
  const regionMetrics = dcEntries.map(([, members]) => {
    const count = members.length;
    const spread =
      count <= 1
        ? 0
        : Math.min(64, Math.max(36, minDim * 0.105 + count * 4));
    const regionRadius = count <= 1 ? 52 : spread + 44;
    return { spread, regionRadius };
  });

  const maxRegionRadius = Math.max(...regionMetrics.map((m) => m.regionRadius));

  // Clamp orbital radii strictly within safe margins (top pill + bottom labels + legend)
  const safeMaxRx = Math.max(0, width / 2 - maxRegionRadius - 28);
  const safeMaxRy = Math.max(0, height / 2 - maxRegionRadius - 34);
  const orbitRx = dcCount <= 1 ? 0 : Math.min(safeMaxRx, width * 0.32);
  const orbitRy = dcCount <= 1 ? 0 : Math.min(safeMaxRy, height * 0.30);

  dcEntries.forEach(([dc, members], dcIndex) => {
    const angle =
      dcCount === 1
        ? 0
        : -Math.PI / 2 + (dcIndex / dcCount) * Math.PI * 2 + (dcCount === 4 ? Math.PI / 4 : 0);
    const regionCx = cx + Math.cos(angle) * orbitRx;
    const regionCy = cy + Math.sin(angle) * orbitRy;
    const { spread, regionRadius } = regionMetrics[dcIndex];

    const sortedMembers = [...members].sort((a, b) => {
      const weight = (k: ClusterNode['coordinationKind']) =>
        k === 'leader' ? 0 : k === 'voter' ? 1 : k === 'learner' ? 2 : 3;
      const diff = weight(a.coordinationKind) - weight(b.coordinationKind);
      return diff !== 0 ? diff : a.id.localeCompare(b.id);
    });

    const memberCount = sortedMembers.length;

    sortedMembers.forEach((node, idx) => {
      const nodeRadius =
        node.coordinationKind === 'leader'
          ? 24
          : node.coordinationKind === 'voter'
            ? 21
            : 19;

      if (memberCount === 1) {
        result.set(node.id, { node, x: regionCx, y: regionCy, radius: nodeRadius });
        return;
      }

      const subAngle =
        memberCount === 2
          ? idx === 0
            ? Math.PI
            : 0
          : -Math.PI / 2 + (idx / memberCount) * Math.PI * 2;
      const nx = regionCx + Math.cos(subAngle) * spread;
      const ny = regionCy + Math.sin(subAngle) * spread;
      result.set(node.id, { node, x: nx, y: ny, radius: nodeRadius });
    });

    regions.push({
      dataCenter: dc,
      x: regionCx,
      y: regionCy,
      radius: regionRadius,
      nodeCount: memberCount,
      upCount: members.filter((m) => m.status === 'UP').length,
    });
  });

  return { nodes: result, regions };
}

/**
 * Computes a deterministic, collision-avoiding curved arc offset for an edge
 * between two nodes relative to the topology viewport center.
 *
 * - Long cross-cluster chords bow smoothly outward from the center so lines
 *   sweep gracefully instead of cutting straight across inner nodes.
 * - Optional `laneSign` (+1 / -1) creates subtle parallel two-way lanes for
 *   bidirectional message streams riding along the same conduit.
 */
export function computeEdgeArcOffset(
  from: Point2D,
  to: Point2D,
  center: Point2D,
  laneSign: -1 | 0 | 1 = 0,
  extraBend = 0
): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;

  // Canonical orientation so edge (A,B) and (B,A) share the exact same base curve
  const canonical = from.x < to.x || (from.x === to.x && from.y <= to.y);
  const cdx = canonical ? dx : -dx;
  const cdy = canonical ? dy : -dy;
  const nx = -cdy / dist;
  const ny = cdx / dist;

  // Vector from viewport center to edge midpoint determines outward bow direction
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const outDot = (mx - center.x) * nx + (my - center.y) * ny;
  const outwardSign = Math.abs(outDot) > 4 ? (outDot >= 0 ? 1 : -1) : 1;

  // Proportional curvature: short intra-DC edges curve gently, long chords bow wider
  const baseBend = Math.min(72, Math.max(16, dist * 0.165)) + extraBend;
  const canonicalOffset = outwardSign * baseBend;

  // Convert back to caller's (from -> to) local normal direction + subtle two-way lane offset
  const signedBase = canonical ? canonicalOffset : -canonicalOffset;
  return signedBase + laneSign * 7;
}

/**
 * Evaluates a point along a quadratic Bezier curve from A to B with perpendicular curvature.
 */
export function sampleQuadraticEdge(
  from: Point2D,
  to: Point2D,
  t: number,
  arcOffset: number
): { x: number; y: number; ctrlX: number; ctrlY: number } {
  const mx = (from.x + to.x) / 2;
  const my = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;
  const ctrlX = mx + nx * arcOffset;
  const ctrlY = my + ny * arcOffset;

  const inv = 1 - t;
  const x = inv * inv * from.x + 2 * inv * t * ctrlX + t * t * to.x;
  const y = inv * inv * from.y + 2 * inv * t * ctrlY + t * t * to.y;
  return { x, y, ctrlX, ctrlY };
}

export function hitTestNode(
  layout: TopologyLayout,
  worldX: number,
  worldY: number
): ClusterNode | null {
  for (const positioned of layout.nodes.values()) {
    const dist = Math.hypot(worldX - positioned.x, worldY - positioned.y);
    if (dist <= positioned.radius + 10) {
      return positioned.node;
    }
  }
  return null;
}
