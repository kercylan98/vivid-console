import type { ManagedCluster } from '@/types/console';
import type { PacketKind } from '@/types/telemetry';
import type { MigrationReason } from '@/types/virtual-actor';
import type { Point2D, TopologyLayout } from '@/utils/geometry';

export interface FluidRibbon {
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

export interface EdgeFlowHint {
  fromNodeId: string;
  toNodeId: string;
  kind: PacketKind;
  /** Messages per second reported by live WS gateway */
  rate: number;
  expiresAt: number;
}

/**
 * Pure 60fps/120fps requestAnimationFrame animation state decoupled from React renders.
 * Eliminates 15Hz state-tick stutter and replaces discrete particle dots with
 * continuous fluid light-streams, spring-interpolated node coordinates, edge illumination,
 * and arrival absorption ripples.
 */
export class TopologyFluidEngine {
  private seq = 1;
  private ribbons: FluidRibbon[] = [];
  private ripples: NodePulseRipple[] = [];
  private nodePositions = new Map<string, Point2D>();
  private nodeDrainLerp = new Map<string, number>();
  private nodeFenceLerp = new Map<string, number>();
  private nodeScaleLerp = new Map<string, number>();
  private flightProgressLerp = new Map<string, number>();
  private edgeGlow = new Map<string, { intensity: number; kind: PacketKind }>();
  private liveFlowHints: EdgeFlowHint[] = [];
  private seenPacketIds = new Set<string>();
  private emitCarry: Record<PacketKind, number> = {
    gossip: 0,
    raft: 0,
    business: 0,
    migration: 0,
    fence: 0,
  };

  reset() {
    this.ribbons = [];
    this.ripples = [];
    this.nodePositions.clear();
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
  ingestLiveFlow(fromNodeId: string, toNodeId: string, kind: PacketKind, rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    const now = performance.now();
    this.liveFlowHints.push({
      fromNodeId,
      toNodeId,
      kind,
      rate,
      expiresAt: now + 2400,
    });
    if (this.ribbons.length < 22) {
      this.spawnRibbon(kind, fromNodeId, toNodeId);
    }
    if (this.liveFlowHints.length > 96) {
      this.liveFlowHints = this.liveFlowHints.slice(-64);
    }
  }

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

  getSmoothedLayout(target: TopologyLayout): TopologyLayout {
    const smoothedNodes = new Map(target.nodes);
    for (const [id, targetPos] of target.nodes.entries()) {
      const current = this.nodePositions.get(id);
      if (current) {
        smoothedNodes.set(id, { ...targetPos, x: current.x, y: current.y });
      }
    }
    return { nodes: smoothedNodes, regions: target.regions };
  }

  getSmoothedDrain(nodeId: string, fallback: number): number {
    return this.nodeDrainLerp.get(nodeId) ?? fallback;
  }

  getSmoothedFence(nodeId: string, fallback: number): number {
    return this.nodeFenceLerp.get(nodeId) ?? fallback;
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
    opts?: { speed?: number; arcOffset?: number; tailSpan?: number; width?: number }
  ) {
    if (fromNodeId === toNodeId || this.ribbons.length >= 64) return;
    const baseSpeed: Record<PacketKind, number> = {
      gossip: 0.72,
      raft: 0.96,
      business: 0.88,
      migration: 0.42,
      fence: 0.68,
    };
    const baseTail: Record<PacketKind, number> = {
      gossip: 0.22,
      raft: 0.26,
      business: 0.28,
      migration: 0.36,
      fence: 0.20,
    };
    const baseWidth: Record<PacketKind, number> = {
      gossip: 1.8,
      raft: 2.2,
      business: 2.3,
      migration: 3.1,
      fence: 2.0,
    };

    const sign = this.seq % 2 === 0 ? 1 : -1;
    this.ribbons.push({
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
    simSpeed: number
  ) {
    const safeDt = Math.min(0.05, Math.max(0.001, dtSec));
    const motionDt = isPaused ? 0 : safeDt * simSpeed;

    // 1. Exponentially smooth node coordinates, entry scales, and drain/fence progress bars
    const posFactor = 1 - Math.exp(-9 * safeDt);
    const valFactor = 1 - Math.exp(-7 * safeDt);

    for (const [id, target] of targetLayout.nodes.entries()) {
      const prev = this.nodePositions.get(id);
      if (!prev) {
        this.nodePositions.set(id, { x: target.x, y: target.y });
        this.nodeScaleLerp.set(id, target.node.status === 'JOINING' ? 0.55 : 1);
      } else {
        prev.x += (target.x - prev.x) * posFactor;
        prev.y += (target.y - prev.y) * posFactor;
      }

      const prevScale = this.nodeScaleLerp.get(id) ?? 1;
      const targetScale = target.node.status === 'REMOVED' ? 0.88 : 1;
      this.nodeScaleLerp.set(id, prevScale + (targetScale - prevScale) * valFactor);

      const prevDrain = this.nodeDrainLerp.get(id) ?? target.node.drainProgress;
      this.nodeDrainLerp.set(id, prevDrain + (target.node.drainProgress - prevDrain) * valFactor);

      const prevFence = this.nodeFenceLerp.get(id) ?? target.node.fenceProgress;
      this.nodeFenceLerp.set(id, prevFence + (target.node.fenceProgress - prevFence) * valFactor);
    }

    // Prune stale node interpolation entries
    for (const id of this.nodePositions.keys()) {
      if (!targetLayout.nodes.has(id)) {
        this.nodePositions.delete(id);
        this.nodeDrainLerp.delete(id);
        this.nodeFenceLerp.delete(id);
        this.nodeScaleLerp.delete(id);
      }
    }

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
        if (this.ripples.length < 28) {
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

    // 6. Smooth continuous emitter (driven either by Live WS flow hints or Simulation state)
    const nowPerf = performance.now();
    this.liveFlowHints = this.liveFlowHints.filter((h) => h.expiresAt > nowPerf);

    if (cluster.gateway.mode === 'live') {
      this.emitFromLiveHints(motionDt);
    } else {
      this.emitFromTopologyState(cluster, motionDt);
    }
  }

  private emitFromLiveHints(dt: number) {
    for (const hint of this.liveFlowHints) {
      // Logarithmic mapping: 10 msg/s -> ~0.8 streams/s, 10k msg/s -> ~3.2 streams/s
      const ratePerSec = Math.min(3.5, Math.max(0.35, Math.log10(Math.max(1, hint.rate)) * 0.85));
      if (Math.random() < ratePerSec * dt) {
        this.spawnRibbon(hint.kind, hint.fromNodeId, hint.toNodeId);
      }
    }
  }

  private emitFromTopologyState(cluster: ManagedCluster, dt: number) {
    const healthy = cluster.nodes.filter((n) => n.status === 'UP' && n.reachability === 'REACHABLE');
    if (healthy.length < 2) return;

    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

    // Steady fluid business Tell/Ask routed strictly to healthy owners (never to LEAVING/UNREACHABLE)
    this.emitCarry.business += dt * 2.8;
    while (this.emitCarry.business >= 1) {
      this.emitCarry.business -= 1;
      const activeActors = cluster.virtualActors.filter((va) => va.status === 'ACTIVE' && va.ownerNodeId);
      const va = activeActors.length > 0 ? pick(activeActors) : null;
      const dst = (va && healthy.find((n) => n.id === va.ownerNodeId)) || pick(healthy);
      const callers = healthy.filter((n) => n.id !== dst.id);
      if (callers.length > 0) {
        this.spawnRibbon('business', pick(callers).id, dst.id);
      }
    }

    // Smooth Gossip Ping/Pong cross-DC streams
    this.emitCarry.gossip += dt * 1.65;
    while (this.emitCarry.gossip >= 1) {
      this.emitCarry.gossip -= 1;
      const src = pick(healthy);
      const others = healthy.filter((n) => n.id !== src.id);
      const diffDc = others.filter((n) => n.dataCenter !== src.dataCenter);
      const dst = pick(diffDc.length > 0 ? diffDc : others);
      this.spawnRibbon('gossip', src.id, dst.id, { speed: 0.65, width: 1.6 });
    }

    // Synchronized Raft Leader replication beams
    const leader = healthy.find((n) => n.coordinationKind === 'leader');
    if (leader) {
      this.emitCarry.raft += dt * 1.05;
      while (this.emitCarry.raft >= 1) {
        this.emitCarry.raft -= 1;
        const followers = cluster.nodes.filter(
          (n) =>
            n.id !== leader.id &&
            (n.coordinationKind === 'voter' || n.coordinationKind === 'learner') &&
            n.status === 'UP' &&
            n.reachability === 'REACHABLE'
        );
        for (const f of followers) {
          this.spawnRibbon('raft', leader.id, f.id, { speed: 0.92, arcOffset: -16, width: 2.1 });
        }
      }
    }

    // Outbound shedding streams from LEAVING/EXITING nodes so exiting choreography looks unmistakable!
    const leavingNodes = cluster.nodes.filter((n) => n.status === 'LEAVING' || n.status === 'EXITING');
    if (leavingNodes.length > 0) {
      this.emitCarry.migration += dt * 3.4;
      while (this.emitCarry.migration >= 1) {
        this.emitCarry.migration -= 1;
        const lv = pick(leavingNodes);
        const target = pick(healthy);
        this.spawnRibbon('migration', lv.id, target.id, {
          speed: 0.72,
          tailSpan: 0.34,
          width: 2.6,
          arcOffset: 28,
        });
      }
    }

    // Crimson fencing probe waves toward UNREACHABLE nodes
    const deadNodes = cluster.nodes.filter((n) => n.status === 'UP' && n.reachability === 'UNREACHABLE');
    if (deadNodes.length > 0 && leader) {
      this.emitCarry.fence += dt * 1.9;
      while (this.emitCarry.fence >= 1) {
        this.emitCarry.fence -= 1;
        const dead = pick(deadNodes);
        this.spawnRibbon('fence', leader.id, dead.id, { speed: 0.78, arcOffset: 0, width: 2.0 });
      }
    }
  }
}
