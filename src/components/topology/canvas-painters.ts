import type { ClusterNode } from '@/types/cluster';
import type { LayerVisibility, ManagedCluster, ThemeMode } from '@/types/console';
import type { PacketKind } from '@/types/telemetry';
import type { VirtualActorFlight, VirtualActorRecord } from '@/types/virtual-actor';
import {
  computeEdgeArcOffset,
  sampleQuadraticEdge,
  type DataCenterRegion,
  type Point2D,
  type TopologyLayout,
} from '@/utils/geometry';
import type { FluidRibbon, NodePulseRipple, TopologyFluidEngine } from './fluid-engine';

export interface PaletteTokens {
  bg: string;
  bgGlow: string;
  gridLine: string;
  dcFill: string;
  dcStroke: string;
  dcText: string;
  nodeFill: string;
  nodeInner: string;
  nodeStroke: string;
  nodeText: string;
  nodeSubtext: string;
  edgeBase: string;
  edgeHighlight: string;
  edgeRaft: string;
  gold: string;
  goldSoft: string;
  up: string;
  joining: string;
  leaving: string;
  error: string;
  removed: string;
  packets: Record<PacketKind, string>;
  pillBg: string;
  pillBorder: string;
  coreSpark: string;
}

export function getCanvasPalette(theme: ThemeMode): PaletteTokens {
  if (theme === 'light') {
    return {
      bg: '#f5f4f0',
      bgGlow: 'rgba(154, 114, 9, 0.045)',
      gridLine: 'rgba(20, 20, 23, 0.045)',
      dcFill: 'rgba(255, 255, 255, 0.56)',
      dcStroke: 'rgba(154, 114, 9, 0.22)',
      dcText: '#5c5850',
      nodeFill: '#ffffff',
      nodeInner: '#faf9f5',
      nodeStroke: '#d4cfc2',
      nodeText: '#141417',
      nodeSubtext: '#6b6760',
      edgeBase: 'rgba(20, 20, 23, 0.08)',
      edgeHighlight: 'rgba(154, 114, 9, 0.45)',
      edgeRaft: 'rgba(180, 125, 10, 0.28)',
      gold: '#9a7209',
      goldSoft: '#b8860b',
      up: '#059669',
      joining: '#0284c7',
      leaving: '#d97706',
      error: '#dc2626',
      removed: '#64748b',
      packets: {
        connection: '#7c3aed',
        telemetry: '#64748b',
        gossip: '#0d9488',
        raft: '#b45309',
        business: '#2563eb',
        migration: '#d97706',
        fence: '#dc2626',
      },
      pillBg: 'rgba(255, 255, 255, 0.95)',
      pillBorder: 'rgba(20, 20, 23, 0.14)',
      coreSpark: '#ffffff',
    };
  }

  return {
    bg: '#08080a',
    bgGlow: 'rgba(212, 175, 55, 0.05)',
    gridLine: 'rgba(244, 244, 245, 0.032)',
    dcFill: 'rgba(22, 22, 29, 0.46)',
    dcStroke: 'rgba(212, 175, 55, 0.17)',
    dcText: '#a1a1aa',
    nodeFill: '#121218',
    nodeInner: '#181822',
    nodeStroke: '#2b2b36',
    nodeText: '#f4f4f5',
    nodeSubtext: '#8b8b98',
    edgeBase: 'rgba(161, 161, 170, 0.09)',
    edgeHighlight: 'rgba(212, 175, 55, 0.55)',
    edgeRaft: 'rgba(212, 175, 55, 0.22)',
    gold: '#d4af37',
    goldSoft: '#e8c547',
    up: '#10b981',
    joining: '#38bdf8',
    leaving: '#f59e0b',
    error: '#ef4444',
    removed: '#64748b',
    packets: {
      connection: '#a78bfa',
      telemetry: '#94a3b8',
      gossip: '#2dd4bf',
      raft: '#e8c547',
      business: '#38bdf8',
      migration: '#fbbf24',
      fence: '#f87171',
    },
    pillBg: 'rgba(14, 14, 20, 0.94)',
    pillBorder: 'rgba(212, 175, 55, 0.34)',
    coreSpark: '#ffffff',
  };
}

export function drawBackgroundField(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: PaletteTokens
) {
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle ambient center radial vignette for depth
  const radial = ctx.createRadialGradient(
    width * 0.5,
    height * 0.46,
    20,
    width * 0.5,
    height * 0.46,
    Math.max(width, height) * 0.62
  );
  radial.addColorStop(0, palette.bgGlow);
  radial.addColorStop(1, 'transparent');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, width, height);

  // Precision hairline engineering grid (crisp, non-grainy)
  const step = 40;
  ctx.beginPath();
  ctx.strokeStyle = palette.gridLine;
  ctx.lineWidth = 1;
  for (let x = 0.5; x < width; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = 0.5; y < height; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();
}

export function drawDataCenterRegions(
  ctx: CanvasRenderingContext2D,
  regions: DataCenterRegion[],
  palette: PaletteTokens
) {
  for (const region of regions) {
    ctx.save();
    ctx.globalAlpha *= region.opacity ?? 1;
    ctx.beginPath();
    ctx.arc(region.x, region.y, region.radius, 0, Math.PI * 2);
    ctx.fillStyle = palette.dcFill;
    ctx.fill();
    ctx.setLineDash([4, 6]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = palette.dcStroke;
    ctx.stroke();
    ctx.setLineDash([]);

    const label = `${region.dataCenter}  ${region.upCount}/${region.nodeCount}`;
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 14;
    const pillH = 18;
    const px = region.x - pillW / 2;
    const py = region.y - region.radius - pillH / 2;

    drawRoundedRect(ctx, px, py, pillW, pillH, 9);
    ctx.fillStyle = palette.pillBg;
    ctx.fill();
    ctx.strokeStyle = palette.dcStroke;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = palette.dcText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, region.x, py + pillH / 2 + 0.5);
    ctx.restore();
  }
}

export function drawMeshEdges(
  ctx: CanvasRenderingContext2D,
  layout: TopologyLayout,
  fluidEngine: TopologyFluidEngine,
  center: Point2D,
  selectedNodeId: string | null,
  hoveredNodeId: string | null,
  timeSec: number,
  palette: PaletteTokens
) {
  const positioned = Array.from(layout.nodes.values());
  const focusId = hoveredNodeId ?? selectedNodeId;
  const dense = positioned.length >= 6;

  for (let i = 0; i < positioned.length; i++) {
    for (let j = i + 1; j < positioned.length; j++) {
      const a = positioned[i];
      const b = positioned[j];
      if (a.node.status === 'REMOVED' && b.node.status === 'REMOVED') continue;

      const sameDc = a.node.dataCenter === b.node.dataCenter;
      const isRaftPair =
        a.node.coordinationKind !== 'worker' &&
        b.node.coordinationKind !== 'worker' &&
        (a.node.coordinationKind === 'leader' || b.node.coordinationKind === 'leader');
      const isConnectedToFocus = Boolean(focusId && (a.node.id === focusId || b.node.id === focusId));
      const isLeavingEdge =
        a.node.status === 'LEAVING' ||
        b.node.status === 'LEAVING' ||
        a.node.status === 'EXITING' ||
        b.node.status === 'EXITING';
      const isBrokenEdge =
        a.node.reachability === 'UNREACHABLE' ||
        b.node.reachability === 'UNREACHABLE' ||
        a.node.status === 'REMOVED' ||
        b.node.status === 'REMOVED';

      const liveGlow = fluidEngine.getEdgeGlow(a.node.id, b.node.id);

      // In dense clusters, keep non-structural background mesh whisper-quiet unless active or focused
      const isStructural = sameDc || isRaftPair || isLeavingEdge || isBrokenEdge || isConnectedToFocus || Boolean(liveGlow);
      if (dense && !isStructural) {
        continue;
      }

      const arcOffset = computeEdgeArcOffset(a, b, center, 0);
      const sample = sampleQuadraticEdge(a, b, 0.5, arcOffset);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(sample.ctrlX, sample.ctrlY, b.x, b.y);

      if (isBrokenEdge) {
        ctx.strokeStyle =
          a.node.status === 'REMOVED' || b.node.status === 'REMOVED'
            ? 'rgba(100,116,139,0.14)'
            : 'rgba(239,68,68,0.32)';
        ctx.setLineDash([4, 7]);
        ctx.lineWidth = isConnectedToFocus ? 1.5 : 1.1;
      } else if (isLeavingEdge) {
        ctx.strokeStyle = 'rgba(245,158,11,0.44)';
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -timeSec * 38;
        ctx.lineWidth = 1.45;
      } else if (isRaftPair) {
        ctx.strokeStyle = isConnectedToFocus ? palette.gold : palette.edgeRaft;
        ctx.lineWidth = isConnectedToFocus ? 1.8 : 1.25;
      } else if (isConnectedToFocus) {
        ctx.strokeStyle = palette.edgeHighlight;
        ctx.lineWidth = 1.35;
      } else if (sameDc) {
        ctx.strokeStyle = palette.edgeBase;
        ctx.lineWidth = 1;
      } else {
        // Subtle ephemeral conduit appearing softly when a live stream crosses it
        ctx.strokeStyle = palette.edgeBase;
        ctx.globalAlpha = liveGlow ? Math.min(0.65, liveGlow.intensity * 0.7) : 0.45;
        ctx.lineWidth = 0.9;
      }
      ctx.stroke();

      // Dynamic curved conduit illumination synchronized with traversing fluid light-ribbons
      if (liveGlow && !isBrokenEdge) {
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(sample.ctrlX, sample.ctrlY, b.x, b.y);
        ctx.strokeStyle = palette.packets[liveGlow.kind];
        ctx.globalAlpha = liveGlow.intensity * 0.30;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}

/**
 * Draws smooth, continuous luminous Bezier light-ribbons riding directly along
 * each pair's shared curved orbital conduit (with parallel two-way lanes).
 */
export function drawFluidRibbons(
  ctx: CanvasRenderingContext2D,
  ribbons: readonly FluidRibbon[],
  layout: TopologyLayout,
  center: Point2D,
  layers: LayerVisibility,
  palette: PaletteTokens
) {
  const labels: {key: string; text: string; x: number; y: number; color: string; alpha: number; priority: number}[] = [];
  for (const r of ribbons) {
    if (!layers[r.kind]) continue;
    const from = layout.nodes.get(r.fromNodeId);
    const to = layout.nodes.get(r.toNodeId);
    if (!from || !to) continue;

    const interrupted = r.outcome === 'failed' || r.outcome === 'closed';
    const headT = Math.min(1, r.progress) * (interrupted ? 0.68 : 1);
    const tailT = Math.max(0, headT - r.tailSpan);
    if (headT - tailT < 0.008) continue;

    // Ride the exact same curved highway as the conduit, shifted onto a clean one-way lane
    const laneArc = computeEdgeArcOffset(from, to, center, 1);
    const color = r.outcome === 'failed' ? palette.error : r.outcome === 'closed' ? palette.leaving : palette.packets[r.kind];
    const samples = 16;
    const pts: Point2D[] = [];
    for (let i = 0; i <= samples; i++) {
      const t = tailT + ((headT - tailT) * i) / samples;
      const p = sampleQuadraticEdge(from, to, t, laneArc);
      pts.push({ x: p.x, y: p.y });
    }

    const tailPt = pts[0];
    const headPt = pts[pts.length - 1];

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (interrupted) ctx.setLineDash([5, 4]);

    const grad = ctx.createLinearGradient(tailPt.x, tailPt.y, headPt.x, headPt.y);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.55, hexToRgba(color, 0.55));
    grad.addColorStop(1, color);

    // 1. Soft atmospheric light-bloom pass
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.strokeStyle = grad;
    ctx.globalAlpha = r.kind === 'gossip' ? 0.22 : 0.34;
    ctx.lineWidth = r.width * 3.1;
    ctx.stroke();

    // 2. Razor-sharp luminous core stream
    ctx.globalAlpha = r.kind === 'gossip' ? 0.78 : 0.96;
    ctx.lineWidth = r.width;
    ctx.stroke();

    // 3. Crisp specular head flare (smooth radial glow, no hard bead)
    if (r.progress <= 1) {
      const flareR = r.width * 2.2;
      const flare = ctx.createRadialGradient(headPt.x, headPt.y, 0.4, headPt.x, headPt.y, flareR);
      flare.addColorStop(0, palette.coreSpark);
      flare.addColorStop(0.45, color);
      flare.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = flare;
      ctx.beginPath();
      ctx.arc(headPt.x, headPt.y, flareR, 0, Math.PI * 2);
      ctx.fill();
    }

    if (interrupted && r.progress > 0.65) {
      ctx.setLineDash([]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(headPt.x - 4, headPt.y - 4); ctx.lineTo(headPt.x + 4, headPt.y + 4);
      ctx.moveTo(headPt.x + 4, headPt.y - 4); ctx.lineTo(headPt.x - 4, headPt.y + 4);
      ctx.stroke();
    }
    if (r.label && r.progress > 0.28 && r.progress < 0.9) {
      labels.push({
        key: `${r.fromNodeId}|${r.toNodeId}|${r.kind}|${r.label}|${r.outcome}`,
        text: r.label + (r.oneShot && (r.count ?? 0) > 1 ? ` ×${r.count}` : ''),
        x: headPt.x, y: headPt.y - 15, color,
        alpha: Math.min(1, (r.progress - 0.28) * 12, (0.9 - r.progress) * 12),
        priority: interrupted ? 3 : r.oneShot ? 2 : r.kind === 'business' ? 1 : 0,
      });
    }
    ctx.restore();
  }
  // Prioritize faults and connection changes; avoid repeated labels obscuring nodes.
  const keys = new Set<string>();
  const boxes: {left: number; top: number; right: number; bottom: number}[] = [];
  ctx.save();
  ctx.font = '500 9px "JetBrains Mono", monospace';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const label of labels.sort((a, b) => b.priority - a.priority || b.alpha - a.alpha)) {
    if (keys.has(label.key)) continue;
    const width = ctx.measureText(label.text).width + 12;
    const box = {left: label.x - width / 2, right: label.x + width / 2, top: label.y - 8, bottom: label.y + 8};
    if (boxes.some(other => box.left < other.right + 4 && box.right > other.left - 4 && box.top < other.bottom + 3 && box.bottom > other.top - 3)) continue;
    keys.add(label.key); boxes.push(box);
    ctx.globalAlpha = label.alpha;
    drawRoundedRect(ctx, box.left, box.top, width, 16, 4);
    ctx.fillStyle = palette.pillBg; ctx.fill();
    ctx.fillStyle = label.color; ctx.fillText(label.text, label.x, label.y);
  }
  ctx.restore();
}

export function drawArrivalRipples(
  ctx: CanvasRenderingContext2D,
  ripples: readonly NodePulseRipple[],
  layout: TopologyLayout,
  layers: LayerVisibility,
  palette: PaletteTokens
) {
  for (const rp of ripples) {
    if (!layers[rp.colorKind]) continue;
    const nodePos = layout.nodes.get(rp.nodeId);
    if (!nodePos) continue;

    // Ease-out expansion
    const eased = 1 - Math.pow(1 - rp.progress, 3);
    const radius = nodePos.radius + eased * rp.maxRadius;
    const alpha = (1 - rp.progress) * (rp.colorKind === 'migration' ? 0.65 : 0.36);

    ctx.save();
    ctx.beginPath();
    ctx.arc(nodePos.x, nodePos.y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = palette.packets[rp.colorKind];
    ctx.globalAlpha = alpha;
    ctx.lineWidth = rp.colorKind === 'migration' ? 2.2 : 1.3;
    ctx.stroke();
    ctx.restore();
  }
}

export function drawVirtualActorFlights(
  ctx: CanvasRenderingContext2D,
  flights: VirtualActorFlight[],
  layout: TopologyLayout,
  center: Point2D,
  fluidEngine: TopologyFluidEngine,
  layers: LayerVisibility,
  palette: PaletteTokens
) {
  if (!layers.migration) return;

  for (const flight of flights) {
    const from = layout.nodes.get(flight.fromNodeId);
    const to = layout.nodes.get(flight.toNodeId);
    if (!from || !to) continue;

    const arc = computeEdgeArcOffset(from, to, center, flight.reason === 'failover' ? -1 : 1, 24);
    const smoothProgress = fluidEngine.getSmoothedFlightProgress(flight.id, flight.progress);
    const easedT = easeInOutCubic(smoothProgress);
    const pos = sampleQuadraticEdge(from, to, easedT, arc);
    const color = flight.reason === 'failover' ? palette.error : palette.leaving;

    ctx.save();
    // Subtle full guide curve
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.quadraticCurveTo(pos.ctrlX, pos.ctrlY, to.x, to.y);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.24;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Sweeping luminous golden migration ribbon behind capsule
    const tailT = Math.max(0, easedT - 0.34);
    const segs = 16;
    const pts: Point2D[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = tailT + ((easedT - tailT) * i) / segs;
      const p = sampleQuadraticEdge(from, to, t, arc);
      pts.push({ x: p.x, y: p.y });
    }
    if (pts.length >= 2) {
      const grad = ctx.createLinearGradient(pts[0].x, pts[0].y, pos.x, pos.y);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(0.5, hexToRgba(color, 0.6));
      grad.addColorStop(1, color);

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.lineCap = 'round';
      ctx.strokeStyle = grad;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 9;
      ctx.stroke();

      ctx.globalAlpha = 1;
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Glowing Virtual Actor vessel capsule
    const halo = ctx.createRadialGradient(pos.x, pos.y, 1, pos.x, pos.y, 16);
    halo.addColorStop(0, palette.coreSpark);
    halo.addColorStop(0.35, color);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 16, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pos.x, pos.y, 4.8, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }
}

export function drawVirtualActorFlightLabels(
  ctx: CanvasRenderingContext2D,
  flights: VirtualActorFlight[],
  layout: TopologyLayout,
  center: Point2D,
  fluidEngine: TopologyFluidEngine,
  layers: LayerVisibility,
  palette: PaletteTokens
) {
  if (!layers.migration) return;

  for (const flight of flights) {
    const from = layout.nodes.get(flight.fromNodeId);
    const to = layout.nodes.get(flight.toNodeId);
    if (!from || !to) continue;

    const arc = computeEdgeArcOffset(from, to, center, flight.reason === 'failover' ? -1 : 1, 24);
    const smoothProgress = fluidEngine.getSmoothedFlightProgress(flight.id, flight.progress);
    const easedT = easeInOutCubic(smoothProgress);
    const pos = sampleQuadraticEdge(from, to, easedT, arc);
    const color = flight.reason === 'failover' ? palette.error : palette.leaving;

    ctx.save();
    const tag = `${flight.actorId} · Gen ${flight.previousGeneration}→${flight.nextGeneration}`;
    ctx.font = '600 10px "JetBrains Mono", monospace';
    const w = ctx.measureText(tag).width + 12;
    const h = 19;
    const pillY = pos.y < pos.ctrlY ? pos.y - 30 : pos.y + 14;
    drawRoundedRect(ctx, pos.x - w / 2, pillY, w, h, 5);
    ctx.fillStyle = palette.pillBg;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, pos.x, pillY + h / 2);
    ctx.restore();
  }
}

export function drawNodes(
  ctx: CanvasRenderingContext2D,
  cluster: ManagedCluster,
  layout: TopologyLayout,
  fluidEngine: TopologyFluidEngine,
  selectedNodeId: string | null,
  hoveredNodeId: string | null,
  showAddresses: boolean,
  timeSec: number,
  reducedMotion: boolean,
  palette: PaletteTokens
) {
  const actorsByNode = new Map<string, VirtualActorRecord[]>();
  for (const va of cluster.virtualActors) {
    if (!va.ownerNodeId || va.status === 'PASSIVATED') continue;
    const list = actorsByNode.get(va.ownerNodeId) ?? [];
    list.push(va);
    actorsByNode.set(va.ownerNodeId, list);
  }

  for (const positioned of layout.nodes.values()) {
    const { node, x, y } = positioned;
    const scale = fluidEngine.getNodeScale(node.id);
    const radius = positioned.radius * scale;
    const isSelected = node.id === selectedNodeId;
    const isHovered = node.id === hoveredNodeId;
    const hostedActors = actorsByNode.get(node.id) ?? [];
    const smoothDrain = fluidEngine.getSmoothedDrain(node.id, node.drainProgress ?? 0);
    const smoothFence = fluidEngine.getSmoothedFence(node.id, node.fenceProgress ?? 0);

    ctx.save();
    ctx.globalAlpha *= fluidEngine.getNodeOpacity(node.id);
    const visualStates = fluidEngine.getNodeVisualStates(node);
    const statusColor = blendNodeAccent(visualStates, palette);

    for (const state of visualStates) {
      ctx.save();
      ctx.globalAlpha *= state.weight;
      drawNodeStateAura(ctx, state.node, x, y, radius, smoothDrain, smoothFence, timeSec, reducedMotion, palette);
      ctx.restore();
    }

    // 3. Selection / Hover precision reticle
    if (isSelected || isHovered) {
      ctx.beginPath();
      ctx.arc(x, y, radius + 10.5, 0, Math.PI * 2);
      ctx.strokeStyle = isSelected ? palette.gold : palette.nodeStroke;
      ctx.lineWidth = isSelected ? 1.8 : 1.1;
      ctx.stroke();
    }

    // 4. Layered instrument chassis body
    const chassisGrad = ctx.createRadialGradient(x - radius * 0.25, y - radius * 0.25, 2, x, y, radius);
    chassisGrad.addColorStop(0, palette.nodeInner);
    chassisGrad.addColorStop(1, palette.nodeFill);

    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = chassisGrad;
    ctx.fill();
    ctx.lineWidth = node.coordinationKind === 'leader' ? 2.2 : 1.7;
    ctx.strokeStyle = statusColor;
    if (node.status === 'REMOVED') ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 5. Inner role glyph
    for (const state of visualStates) {
      ctx.save();
      ctx.globalAlpha *= state.weight;
      drawNodeRoleGlyph(ctx, state.node, x, y, resolveNodeAccent(state.node, palette), palette);
      ctx.restore();
    }

    // 6. Smooth orbiting Virtual Actor indicators
    if (hostedActors.length > 0 && node.status !== 'REMOVED') {
      hostedActors.forEach((va, idx) => {
        const orbitAngle =
          -Math.PI / 4 +
          (idx / Math.max(hostedActors.length, 3)) * Math.PI * 2 +
          (reducedMotion ? 0 : timeSec * 0.22);
        const ox = x + Math.cos(orbitAngle) * (radius + 2);
        const oy = y + Math.sin(orbitAngle) * (radius + 2);
        ctx.beginPath();
        ctx.arc(ox, oy, 3.1, 0, Math.PI * 2);
        ctx.fillStyle =
          va.status === 'FENCING'
            ? palette.error
            : va.status === 'MIGRATING'
              ? palette.leaving
              : palette.goldSoft;
        ctx.fill();
        ctx.strokeStyle = palette.nodeFill;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      });
    }

    // 7. Crisp node labels beneath chassis
    ctx.font = '600 11.5px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillStyle = palette.nodeText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(node.name, x, y + radius + 9);

    if (showAddresses) {
      ctx.font = '400 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = palette.nodeSubtext;
      ctx.fillText(node.address, x, y + radius + 24);
    }

    // Dynamic state badge pill when node is transitioning or unreachable
    if (node.status !== 'UP' || node.reachability === 'UNREACHABLE') {
      const stateText =
        node.reachability === 'UNREACHABLE' && node.status === 'UP'
          ? 'UNREACHABLE'
          : node.status === 'LEAVING' || node.status === 'EXITING'
            ? node.status
            : node.status;
      ctx.font = '600 9px "JetBrains Mono", monospace';
      const tw = ctx.measureText(stateText).width + 10;
      drawRoundedRect(ctx, x - tw / 2, y - radius - 22, tw, 15, 4);
      ctx.fillStyle = palette.pillBg;
      ctx.fill();
      ctx.strokeStyle = statusColor;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = statusColor;
      ctx.textBaseline = 'middle';
      ctx.fillText(stateText, x, y - radius - 14.5);
    }

    ctx.restore();
  }
}

export function drawNodeStateNotices(ctx: CanvasRenderingContext2D, engine: TopologyFluidEngine, layout: TopologyLayout, palette: PaletteTokens) {
  for (const notice of engine.getNodeNotices()) {
    const position = layout.nodes.get(notice.nodeId);
    if (!position) continue;
    const alpha = Math.min(1, notice.progress * 10, (1 - notice.progress) * 5);
    const color = notice.severity === 'error' ? palette.error : notice.severity === 'warning' ? palette.leaving : notice.severity === 'success' ? palette.up : palette.joining;
    ctx.save();
    ctx.globalAlpha = alpha * engine.getNodeOpacity(notice.nodeId);
    ctx.font = '600 9px "JetBrains Mono", monospace';
    const width = ctx.measureText(notice.text).width + 14;
    const y = position.y - position.radius - 45;
    drawRoundedRect(ctx, position.x - width / 2, y, width, 19, 5);
    ctx.fillStyle = palette.pillBg; ctx.fill();
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(notice.text, position.x, y + 9.5);
    ctx.restore();
  }
}

function drawNodeStateAura(ctx: CanvasRenderingContext2D, node: ClusterNode, x: number, y: number, radius: number, smoothDrain: number, smoothFence: number, timeSec: number, reducedMotion: boolean, palette: PaletteTokens) {
  const baseAlpha = ctx.globalAlpha;
    // 1. State-specific smooth continuous aura & orbital telemetry rings
    if (!reducedMotion) {
      if (node.status === 'UP' && node.reachability !== 'UNREACHABLE' && node.coordinationKind === 'leader') {
        const pulse = (timeSec * 0.42) % 1;
        const eased = 1 - Math.pow(1 - pulse, 3);
        ctx.beginPath();
        ctx.arc(x, y, radius + 5 + eased * 22, 0, Math.PI * 2);
        ctx.strokeStyle = palette.gold;
        ctx.globalAlpha *= (1 - pulse) * 0.32;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.globalAlpha = baseAlpha;

        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(timeSec * 0.28);
        ctx.beginPath();
        ctx.arc(0, 0, radius + 5.5, 0, Math.PI * 2);
        ctx.strokeStyle = palette.gold;
        ctx.setLineDash([14, 7]);
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.restore();
      } else if (node.status === 'JOINING') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(-timeSec * 1.15);
        ctx.beginPath();
        ctx.arc(0, 0, radius + 7, 0, Math.PI * 2);
        ctx.strokeStyle = palette.joining;
        ctx.setLineDash([10, 6]);
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      } else if (node.status === 'LEAVING' || node.status === 'EXITING') {
        const wave = (timeSec * 0.65) % 1;
        const eased = 1 - Math.pow(1 - wave, 2);
        ctx.beginPath();
        ctx.arc(x, y, radius + 5 + eased * 22, 0, Math.PI * 2);
        ctx.strokeStyle = palette.leaving;
        ctx.globalAlpha *= (1 - wave) * 0.42;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.globalAlpha = baseAlpha;
      } else if (node.reachability === 'UNREACHABLE' && node.status === 'UP') {
        const alertWave = (timeSec * 0.85) % 1;
        const eased = 1 - Math.pow(1 - alertWave, 2);
        ctx.beginPath();
        ctx.arc(x, y, radius + 4 + eased * 18, 0, Math.PI * 2);
        ctx.strokeStyle = palette.error;
        ctx.globalAlpha *= (1 - alertWave) * 0.5;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.globalAlpha = baseAlpha;
      }
    }

    // Only draw progress arcs when runtime supplied an actual measurement.
    if (node.drainProgress != null && (node.status === 'LEAVING' || node.status === 'EXITING')) {
      ctx.beginPath();
      ctx.arc(x, y, radius + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * smoothDrain);
      ctx.strokeStyle = palette.leaving;
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      ctx.stroke();
    } else if (node.fenceProgress != null && node.reachability === 'UNREACHABLE' && smoothFence > 0 && node.status === 'UP') {
      ctx.beginPath();
      ctx.arc(x, y, radius + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * smoothFence);
      ctx.strokeStyle = palette.error;
      ctx.lineWidth = 2.8;
      ctx.lineCap = 'round';
      ctx.stroke();
    }


}

function blendNodeAccent(states: readonly {node: ClusterNode; weight: number}[], palette: PaletteTokens): string {
  const channels = [0, 0, 0];
  let total = 0;
  for (const state of states) {
    const color = resolveNodeAccent(state.node, palette).slice(1);
    total += state.weight;
    for (let channel = 0; channel < 3; channel++) channels[channel] += parseInt(color.slice(channel * 2, channel * 2 + 2), 16) * state.weight;
  }
  return `rgb(${channels.map(value => Math.round(value / Math.max(total, 0.001))).join(',')})`;
}

function resolveNodeAccent(node: ClusterNode, palette: PaletteTokens): string {
  if (node.status === 'REMOVED') return palette.removed;
  if (node.reachability === 'UNREACHABLE') return palette.error;
  if (node.status === 'LEAVING' || node.status === 'EXITING') return palette.leaving;
  if (node.status === 'JOINING') return palette.joining;
  if (node.coordinationKind === 'leader') return palette.gold;
  if (node.coordinationKind === 'learner') return palette.joining;
  return palette.up;
}

function drawNodeRoleGlyph(
  ctx: CanvasRenderingContext2D,
  node: ClusterNode,
  x: number,
  y: number,
  color: string,
  palette: PaletteTokens
) {
  ctx.save();
  if (node.reachability === 'UNREACHABLE' && node.status === 'UP') {
    ctx.strokeStyle = palette.error;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 5.5, y - 5.5);
    ctx.lineTo(x + 5.5, y + 5.5);
    ctx.moveTo(x + 5.5, y - 5.5);
    ctx.lineTo(x - 5.5, y + 5.5);
    ctx.stroke();
  } else if (node.coordinationKind === 'leader') {
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = palette.gold;
    ctx.fillRect(-5.2, -5.2, 10.4, 10.4);
    ctx.fillStyle = palette.nodeFill;
    ctx.fillRect(-2.3, -2.3, 4.6, 4.6);
  } else if (node.coordinationKind === 'voter') {
    ctx.font = '700 10.5px "JetBrains Mono", monospace';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`V${node.coordinationNodeId ?? ''}`, x, y + 0.5);
  } else if (node.coordinationKind === 'learner') {
    ctx.font = '700 10.5px "JetBrains Mono", monospace';
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`L${node.coordinationNodeId ?? ''}`, x, y + 0.5);
  } else {
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.restore();
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
