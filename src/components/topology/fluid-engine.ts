import type { ClusterNode } from '@/types/cluster';
import type { LayerVisibility, ManagedCluster } from '@/types/console';
import type { FlowVisual, PacketKind } from '@/types/telemetry';
import type { MigrationReason } from '@/types/virtual-actor';
import type { DataCenterRegion, Point2D, PositionedNode, TopologyLayout } from '@/utils/geometry';

export interface NodeStateNotice {
  nodeId: string;
  text: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  progress: number;
}

export interface NodeVisualState {
  node: ClusterNode;
  weight: number;
}

interface NodeAppearance {
  states: Map<string, NodeVisualState>;
  opacity: number;
  radius: number;
  last: PositionedNode;
}

const nodeVisualKey = (node: ClusterNode) =>
  `${node.status}|${node.reachability}|${node.coordinationKind}|${node.coordinationNodeId ?? ''}`;

export interface FluidRibbon extends FlowVisual {
  id: number;
  kind: PacketKind;
  fromNodeId: string;
  toNodeId: string;
  /** Continuous 0..1 progress advanced every RAF frame */
  progress: number;
  /** Units per second */
  speed: number;
  /** Perpendicular Bezier curvature in world px */
  arcOffset: number;
  /** Tail length along t (0.14..0.34) */
  tailSpan: number;
  /** Visual ribbon width */
  width: number;
  label?: string;
}

export interface NodePulseRipple {
  id: number;
  nodeId: string;
  colorKind: PacketKind;
  progress: number;
  maxRadius: number;
}

export interface FluidMigrationBeam {
  flightId: string;
  actorId: string;
  fromNodeId: string;
  toNodeId: string;
  reason: MigrationReason;
  previousGeneration: number;
  nextGeneration: number;
  /** Smoothly interpolated 0..1 visual progress */
  visualProgress: number;
  targetProgress: number;
}

export interface ObservedPath extends FlowVisual {
  fromNodeId: string;
  toNodeId: string;
  kind: PacketKind;
  observedAt: number;
}

export interface EdgeFlowHint extends FlowVisual {
  fromNodeId: string;
  toNodeId: string;
  kind: PacketKind;
  /** Messages per second reported by live WS gateway */
  rate: number;
  expiresAt: number;
  remaining: number;
  nextAt: number;
  intervalMs: number;
}

/**
 * Pure 60fps/120fps requestAnimationFrame animation state decoupled from React renders.
 * Eliminates 15Hz state-tick stutter and replaces discrete particle dots with
 * continuous fluid light-streams, spring-interpolated node coordinates, edge illumination,
 * and arrival absorption ripples.
 */
export class TopologyFluidEngine {
  private seq = 1;
  private observedPaths = new Map<string, ObservedPath>();
  private nodeNotices = new Map<string, NodeStateNotice>();
  private seenEventIds = new Set<string>();
  private ribbons: FluidRibbon[] = [];
  private ripples: NodePulseRipple[] = [];
  private nodeAppearances = new Map<string, NodeAppearance>();
  private nodePositions = new Map<string, Point2D>();
  private regionPositions = new Map<string, DataCenterRegion>();
  private nodeDrainLerp = new Map<string, number>();
  private nodeFenceLerp = new Map<string, number>();
  private nodeScaleLerp = new Map<string, number>();
  private flightProgressLerp = new Map<string, number>();
  private edgeGlow = new Map<string, { intensity: number; kind: PacketKind }>();
  private liveFlowHints: EdgeFlowHint[] = [];
  private seenPacketIds = new Set<string>();


  reset() {
    this.observedPaths.clear();
    this.nodeNotices.clear();
    this.seenEventIds.clear();
    this.ribbons = [];
    this.ripples = [];
    this.nodeAppearances.clear();
    this.nodePositions.clear();
    this.regionPositions.clear();
    this.nodeDrainLerp.clear();
    this.nodeFenceLerp.clear();
    this.nodeScaleLerp.clear();
    this.flightProgressLerp.clear();
    this.edgeGlow.clear();
    this.liveFlowHints = [];
    this.seenPacketIds.clear();
  }

  /**
   * Injects real-time aggregated EdgeFlowDelta frames received from a Live WebSocket gateway.
   */
  ingestLiveFlow(fromNodeId: string, toNodeId: string, kind: PacketKind, rate: number, visual: FlowVisual = {}, visible = true) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    const observed = Number.isFinite(visual.count) ? Math.max(0, Math.floor(visual.count!)) : 1;
    if (observed === 0) return;
    const now = performance.now();
    const pathKey = JSON.stringify([fromNodeId, toNodeId, kind]);
    this.observedPaths.delete(pathKey);
    this.observedPaths.set(pathKey, {...visual, fromNodeId, toNodeId, kind, observedAt: now});
    if (this.observedPaths.size > 512) this.observedPaths.delete(this.observedPaths.keys().next().value!);
    this.liveFlowHints = this.liveFlowHints.filter(h => !(h.fromNodeId === fromNodeId && h.toNodeId === toNodeId && h.kind === kind && h.label === visual.label));
    if (!visible) return;
    const windowMs = Number.isFinite(visual.windowMs) && visual.windowMs! > 0 ? Math.min(10_000, visual.windowMs!) : 2400;
    const failed = visual.outcome === 'failed' || visual.outcome === 'closed';
    // 聚合计数按实际采样窗口平摊为有限动画，不靠随机抽样制造空档，也不持续外推流量。
    const count = failed ? 1 : Math.min(observed, Math.max(1, Math.ceil(3.5 * windowMs / 1000)));
    const intervalMs = windowMs / count;
    if (count > 1) {
      this.liveFlowHints.push({
        ...visual,
        fromNodeId,
        toNodeId,
        kind,
        rate,
        expiresAt: now + windowMs,
        remaining: count - 1,
        nextAt: now + intervalMs,
        intervalMs,
      });
    }
    if (visual.oneShot && this.ribbons.length >= 48) {
      const background = this.ribbons.findIndex(ribbon => !ribbon.oneShot);
      if (background >= 0) this.ribbons.splice(background, 1);
    }
    if (this.ribbons.length < 22 || visual.oneShot || visual.outcome === 'failed') {
      this.spawnRibbon(kind, fromNodeId, toNodeId, visual);
    }
    if (this.liveFlowHints.length > 96) {
      this.liveFlowHints = this.liveFlowHints.slice(-64);
    }
  }

  getObservedPaths(layers: LayerVisibility, now = performance.now()): readonly ObservedPath[] {
    const paths: ObservedPath[] = [];
    for (const [key, path] of this.observedPaths) {
      if (now - path.observedAt >= 10000) this.observedPaths.delete(key);
      else if (layers[path.kind]) paths.push(path);
    }
    return paths;
  }

  getNodeNotices(): readonly NodeStateNotice[] { return [...this.nodeNotices.values()]; }

  getRibbons(): readonly FluidRibbon[] {
    return this.ribbons;
  }

  getRipples(): readonly NodePulseRipple[] {
    return this.ripples;
  }

  getEdgeGlow(aId: string, bId: string): { intensity: number; kind: PacketKind } | undefined {
    const key = aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`;
    return this.edgeGlow.get(key);
  }

  getSmoothedLayout(target: TopologyLayout, includeDeparting = false): TopologyLayout {
    const smoothedNodes = new Map(target.nodes);
    for (const [id, targetPos] of target.nodes.entries()) {
      const current = this.nodePositions.get(id);
      if (current) {
        smoothedNodes.set(id, { ...targetPos, x: current.x, y: current.y, radius: this.nodeAppearances.get(id)?.radius ?? targetPos.radius });
      }
    }
    if (includeDeparting) {
      for (const [id, appearance] of this.nodeAppearances) {
        if (!target.nodes.has(id)) smoothedNodes.set(id, appearance.last);
      }
    }
    const regions = target.regions.map(region => ({...region, ...this.regionPositions.get(region.dataCenter)}));
    if (includeDeparting) {
      const current = new Set(target.regions.map(region => region.dataCenter));
      for (const [name, region] of this.regionPositions) if (!current.has(name)) regions.push(region);
    }
    return { nodes: smoothedNodes, regions };
  }

  getSmoothedDrain(nodeId: string, fallback: number): number {
    return this.nodeDrainLerp.get(nodeId) ?? fallback;
  }

  getSmoothedFence(nodeId: string, fallback: number): number {
    return this.nodeFenceLerp.get(nodeId) ?? fallback;
  }

  getNodeOpacity(nodeId: string): number {
    return this.nodeAppearances.get(nodeId)?.opacity ?? 1;
  }

  getNodeVisualStates(node: ClusterNode): readonly NodeVisualState[] {
    return [...(this.nodeAppearances.get(node.id)?.states.values() ?? [{node, weight: 1}])];
  }

  getNodeScale(nodeId: string): number {
    return this.nodeScaleLerp.get(nodeId) ?? 1;
  }

  getSmoothedFlightProgress(flightId: string, fallback: number): number {
    return this.flightProgressLerp.get(flightId) ?? fallback;
  }

  private edgeKey(a: string, b: string): string {
    return a < b ? `${a}|${b}` : `${b}|${a}`;
  }

  private spawnRibbon(
    kind: PacketKind,
    fromNodeId: string,
    toNodeId: string,
    opts?: FlowVisual & { speed?: number; arcOffset?: number; tailSpan?: number; width?: number }
  ) {
    if (fromNodeId === toNodeId || this.ribbons.length >= 64) return;
    const baseSpeed: Record<PacketKind, number> = {
      connection: 0.65,
      telemetry: 0.72,
      gossip: 0.72,
      raft: 0.96,
      business: 0.88,
      migration: 0.42,
      fence: 0.68,
    };
    const baseTail: Record<PacketKind, number> = {
      connection: 0.18,
      telemetry: 0.22,
      gossip: 0.22,
      raft: 0.26,
      business: 0.28,
      migration: 0.36,
      fence: 0.20,
    };
    const baseWidth: Record<PacketKind, number> = {
      connection: 2.6,
      telemetry: 1.8,
      gossip: 1.8,
      raft: 2.2,
      business: 2.3,
      migration: 3.1,
      fence: 2.0,
    };

    const sign = this.seq % 2 === 0 ? 1 : -1;
    this.ribbons.push({
      label: opts?.label,
      outcome: opts?.outcome,
      count: opts?.count,
      oneShot: opts?.oneShot,
      dispatchOnly: opts?.dispatchOnly,
      id: this.seq++,
      kind,
      fromNodeId,
      toNodeId,
      progress: 0,
      speed: opts?.speed ?? baseSpeed[kind] * (0.9 + Math.random() * 0.22),
      arcOffset: opts?.arcOffset ?? sign * (18 + Math.random() * 20),
      tailSpan: opts?.tailSpan ?? baseTail[kind],
      width: opts?.width ?? baseWidth[kind],
    });
  }

  step(
    cluster: ManagedCluster,
    targetLayout: TopologyLayout,
    dtSec: number,
    isPaused: boolean,
    simSpeed: number,
    reducedMotion = false
  ) {
    const safeDt = Math.min(0.05, Math.max(0.001, dtSec));
    const motionDt = isPaused ? 0 : safeDt * simSpeed;

    // 1. Exponentially smooth node coordinates, entry scales, and drain/fence progress bars
    const posFactor = reducedMotion ? 1 : 1 - Math.exp(-9 * safeDt);
    const valFactor = reducedMotion ? 1 : 1 - Math.exp(-5 * safeDt);
    const stateFactor = reducedMotion ? 1 : 1 - Math.exp(-safeDt / 0.22);

    const activeRegions = new Set(targetLayout.regions.map(region => region.dataCenter));
    for (const target of targetLayout.regions) {
      const previous = this.regionPositions.get(target.dataCenter);
      this.regionPositions.set(target.dataCenter, previous ? {
        ...target,
        x: previous.x + (target.x - previous.x) * posFactor,
        y: previous.y + (target.y - previous.y) * posFactor,
        radius: previous.radius + (target.radius - previous.radius) * posFactor,
        opacity: (previous.opacity ?? 1) + (1 - (previous.opacity ?? 1)) * stateFactor,
      } : {...target, opacity: reducedMotion ? 1 : stateFactor});
    }
    for (const [name, region] of this.regionPositions) {
      if (activeRegions.has(name)) continue;
      region.opacity = reducedMotion ? 0 : (region.opacity ?? 1) * (1 - stateFactor);
      if (region.opacity < 0.01) this.regionPositions.delete(name);
    }

    for (const [id, target] of targetLayout.nodes.entries()) {
      const prev = this.nodePositions.get(id);
      if (!prev) {
        this.nodePositions.set(id, { x: target.x, y: target.y });
        this.nodeScaleLerp.set(id, reducedMotion ? 1 : 0.72);
      } else {
        prev.x += (target.x - prev.x) * posFactor;
        prev.y += (target.y - prev.y) * posFactor;
      }

      const key = nodeVisualKey(target.node);
      let appearance = this.nodeAppearances.get(id);
      if (!appearance) {
        appearance = {states: new Map([[key, {node: target.node, weight: 1}]]), opacity: reducedMotion ? 1 : 0, radius: target.radius, last: target};
        this.nodeAppearances.set(id, appearance);
      }
      if (!appearance.states.has(key)) appearance.states.set(key, {node: target.node, weight: 0});
      for (const [stateKey, state] of appearance.states) {
        if (stateKey === key) state.node = target.node;
        state.weight += ((stateKey === key ? 1 : 0) - state.weight) * stateFactor;
        if (stateKey !== key && state.weight < 0.002) appearance.states.delete(stateKey);
      }
      const targetOpacity = target.node.status === 'REMOVED' ? 0.35 : 1;
      appearance.opacity += (targetOpacity - appearance.opacity) * stateFactor;
      appearance.radius += (target.radius - appearance.radius) * valFactor;
      appearance.last = {...target, ...this.nodePositions.get(id), radius: appearance.radius};

      const prevScale = this.nodeScaleLerp.get(id) ?? 1;
      const targetScale = target.node.status === 'REMOVED' ? 0.88 : 1;
      this.nodeScaleLerp.set(id, prevScale + (targetScale - prevScale) * valFactor);

      const prevDrain = this.nodeDrainLerp.get(id) ?? (target.node.drainProgress ?? 0);
      this.nodeDrainLerp.set(id, prevDrain + ((target.node.drainProgress ?? 0) - prevDrain) * valFactor);

      const prevFence = this.nodeFenceLerp.get(id) ?? (target.node.fenceProgress ?? 0);
      this.nodeFenceLerp.set(id, prevFence + ((target.node.fenceProgress ?? 0) - prevFence) * valFactor);
    }

    // Prune stale node interpolation entries
    for (const id of this.nodePositions.keys()) {
      if (!targetLayout.nodes.has(id)) {
        const appearance = this.nodeAppearances.get(id);
        if (appearance && !reducedMotion && appearance.opacity > 0.005) {
          appearance.opacity *= Math.exp(-safeDt / 0.18);
          const scale = this.nodeScaleLerp.get(id) ?? 1;
          this.nodeScaleLerp.set(id, scale + (0.65 - scale) * valFactor);
          continue;
        }
        this.nodeAppearances.delete(id);
        this.nodePositions.delete(id);
        this.nodeDrainLerp.delete(id);
        this.nodeFenceLerp.delete(id);
        this.nodeScaleLerp.delete(id);
      }
    }

    for (const [id, notice] of this.nodeNotices) {
      notice.progress += safeDt / 3.6;
      if (reducedMotion || notice.progress >= 1) this.nodeNotices.delete(id);
    }
    // These notices name observed lifecycle changes; they never manufacture network packets.
    for (const event of [...(cluster.events ?? [])].reverse()) {
      if (this.seenEventIds.has(event.id) || !event.targetNode || !targetLayout.nodes.has(event.targetNode)) continue;
      if (!['NodeLifecycleChangedEvent', 'NodeReachabilityChangedEvent', 'CoordinationRoleChangedEvent', 'VirtualActorMigratedEvent'].includes(event.type)) continue;
      if (Date.now() - event.timestamp > 8000 || event.timestamp - Date.now() > 5000) continue;
      this.seenEventIds.add(event.id);
      if (!reducedMotion) this.nodeNotices.set(event.targetNode, {nodeId:event.targetNode, text:event.summary.split('：').slice(1).join('：') || event.summary, severity:event.severity, progress:0});
    }
    if (this.seenEventIds.size > 500) this.seenEventIds = new Set((cluster.events ?? []).map(event => event.id));

    // Smoothly extrapolate & damp Virtual Actor migration flights every single RAF frame
    const activeFlightIds = new Set<string>();
    for (const f of cluster.activeFlights) {
      activeFlightIds.add(f.id);
      const prev = this.flightProgressLerp.get(f.id);
      if (prev === undefined) {
        this.flightProgressLerp.set(f.id, f.progress);
      } else {
        const predicted = Math.min(1, prev + 0.38 * motionDt);
        const blended = predicted + (f.progress - predicted) * Math.min(1, safeDt * 6);
        this.flightProgressLerp.set(f.id, Math.max(prev, Math.min(1, blended)));
      }
    }
    for (const id of this.flightProgressLerp.keys()) {
      if (!activeFlightIds.has(id)) {
        this.flightProgressLerp.delete(id);
      }
    }

    if (motionDt <= 0) return;

    // 2. Decay edge illumination smoothly
    for (const [key, glow] of this.edgeGlow.entries()) {
      glow.intensity *= Math.exp(-2.6 * motionDt);
      if (glow.intensity < 0.02) {
        this.edgeGlow.delete(key);
      }
    }

    // 3. Bridge explicit one-shot domain packets (e.g., manual Ask, StoreCAS, Migration trigger)
    for (const pkt of cluster.packets) {
      if (!this.seenPacketIds.has(pkt.id)) {
        this.seenPacketIds.add(pkt.id);
        this.spawnRibbon(pkt.kind, pkt.fromNodeId, pkt.toNodeId, {
          speed: pkt.speed,
          arcOffset: pkt.arcOffset,
        });
      }
    }
    if (this.seenPacketIds.size > 400) {
      const activeIds = new Set(cluster.packets.map((p) => p.id));
      this.seenPacketIds = activeIds;
    }

    // 4. Advance continuous light-streams & trigger arrival absorption ripples
    const nextRibbons: FluidRibbon[] = [];
    for (const r of this.ribbons) {
      r.progress += r.speed * motionDt;

      // Illuminate underlying mesh conduit softly while ribbon glides along it
      const key = this.edgeKey(r.fromNodeId, r.toNodeId);
      const currentGlow = this.edgeGlow.get(key);
      const peak = r.kind === 'migration' ? 0.95 : r.kind === 'raft' ? 0.65 : 0.48;
      if (!currentGlow || peak > currentGlow.intensity) {
        this.edgeGlow.set(key, { intensity: peak, kind: r.kind });
      }

      if (r.progress >= 1 + r.tailSpan * 0.45) {
        // Spawn gentle arrival absorption ring at target node
        if (!r.dispatchOnly && r.outcome !== 'failed' && r.outcome !== 'closed' && this.ripples.length < 28) {
          this.ripples.push({
            id: this.seq++,
            nodeId: r.toNodeId,
            colorKind: r.kind,
            progress: 0,
            maxRadius: r.kind === 'migration' ? 28 : r.kind === 'raft' ? 18 : 14,
          });
        }
      } else {
        nextRibbons.push(r);
      }
    }
    this.ribbons = nextRibbons;

    // 5. Advance arrival absorption ripples
    const nextRipples: NodePulseRipple[] = [];
    for (const rp of this.ripples) {
      rp.progress += motionDt * 1.85;
      if (rp.progress < 1) {
        nextRipples.push(rp);
      }
    }
    this.ripples = nextRipples;

    // 6. Smooth continuous emitter (driven only by measured live flow hints)
    const nowPerf = performance.now();
    this.liveFlowHints = this.liveFlowHints.filter((h) => h.expiresAt > nowPerf);

    this.emitFromLiveHints();
  }

  private emitFromLiveHints() {
    const now = performance.now();
    for (const hint of this.liveFlowHints) {
      if (hint.remaining > 0 && now >= hint.nextAt) {
        this.spawnRibbon(hint.kind, hint.fromNodeId, hint.toNodeId, hint);
        hint.remaining--;
        hint.nextAt = now + hint.intervalMs;
      }
    }
    this.liveFlowHints = this.liveFlowHints.filter(hint => hint.remaining > 0);
  }

}
