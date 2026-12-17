import type { ClusterNode } from '@/types/cluster';
import type { ClusterStoreRecord, CoordinationState } from '@/types/coordination';
import type { ClusterEventItem, FlowVisual, MetricSample, PacketKind, TelemetryObservation } from '@/types/telemetry';
import type { VirtualActorFlight, VirtualActorRecord } from '@/types/virtual-actor';

/**
 * Vivid Admin Gateway Protocol v1
 * Open HTTP + WebSocket contract implemented by any Go Vivid node using pkg/clusteradmin.
 */
export const VIVID_GATEWAY_PROTOCOL_VERSION = 'v1';

export interface GatewayHealthResponse {
  publicRead?: boolean;
  protocol: string;
  clusterName: string;
  accessMode: 'admin' | 'readonly';
  localNodeId: string;
  revision: number;
  uptimeSec: number;
}

export interface GatewayAuthMeResponse {
  authenticated: boolean;
  username: string;
  role: 'super_admin' | 'operator' | 'viewer';
  accessMode: 'admin' | 'readonly';
  clusterScopes: string[];
}

export interface GatewaySnapshotResponse {
  localNodeId?: string;
  telemetry?: TelemetryObservation;
  protocol: string;
  clusterName: string;
  snapshotRevision: number;
  nodes: ClusterNode[];
  virtualActors: VirtualActorRecord[];
  coordination: CoordinationState;
  storeRecords: ClusterStoreRecord[];
  events: ClusterEventItem[];
  metricsHistory: MetricSample[];
}

export interface EdgeFlowDelta extends FlowVisual {
  fromNodeId: string;
  toNodeId: string;
  kind: PacketKind;
  /** Aggregated message rate during the last sampling window (msg/s) */
  rate: number;
  bytesPerSec?: number;
}

/**
 * Real-time frames pushed over WS /api/v1/stream.
 */
export type GatewayStreamFrame =
  | {
      type: 'snapshot_patch';
      localNodeId?: string;
      telemetry?: TelemetryObservation;
      revision: number;
      nodes?: ClusterNode[];
      virtualActors?: VirtualActorRecord[];
      coordination?: CoordinationState;
      storeRecords?: ClusterStoreRecord[];
    }
  | {
      type: 'event';
      event: ClusterEventItem;
    }
  | {
      type: 'edge_flow';
      observation: 'unknown' | 'observed' | 'no_observed_traffic';
      windowMs: number;
      flows: EdgeFlowDelta[];
    }
  | {
      type: 'va_flight';
      flight: VirtualActorFlight;
    }
  | {
      type: 'metrics';
      sample: MetricSample;
    }
  | {
      type: 'ping';
      ts: number;
    };

export function deriveWsUrlFromHttp(httpUrl: string): string {
  const trimmed = httpUrl.trim().replace(/\/$/, '');
  if (!trimmed) return '';
  const absolute =
    trimmed.startsWith('/') && typeof window !== 'undefined'
      ? `${window.location.origin}${trimmed}`
      : trimmed;
  const wsBase = absolute.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return wsBase.endsWith('/stream') ? wsBase : `${wsBase}/stream`;
}
