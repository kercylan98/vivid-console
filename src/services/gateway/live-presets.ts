import type { ClusterAccessMode, ManagedCluster } from '@/types/console';
import { deriveWsUrlFromHttp } from './protocol';

export interface LiveClusterPresetConfig {
  id: string;
  name: string;
  displayName?: string;
  description?: string;
  displayNameZh?: string;
  descriptionZh?: string;
  environment?: ManagedCluster['environment'];
  accessMode?: ClusterAccessMode;
  endpointUrl: string;
  wsUrl?: string;
  pollIntervalMs?: number;
}

let cachedPresets: LiveClusterPresetConfig[] | null = null;

function parseLivePresets(): LiveClusterPresetConfig[] {
  if (cachedPresets !== null) return cachedPresets;
  const raw = import.meta.env.VITE_LIVE_CLUSTERS;
  if (!raw || typeof raw !== 'string') {
    cachedPresets = [];
    return cachedPresets;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      cachedPresets = [];
      return cachedPresets;
    }
    cachedPresets = parsed.filter(
      (item): item is LiveClusterPresetConfig =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof (item as LiveClusterPresetConfig).id === 'string' &&
            typeof (item as LiveClusterPresetConfig).name === 'string' &&
            typeof (item as LiveClusterPresetConfig).endpointUrl === 'string'
        )
    );
    return cachedPresets;
  } catch {
    cachedPresets = [];
    return cachedPresets;
  }
}

export function hasConfiguredLiveClusters(): boolean {
  return parseLivePresets().length > 0;
}

export function getConfiguredLiveClusterIds(): string[] {
  return parseLivePresets().map((p) => p.id);
}

/**
 * Builds real live ManagedCluster records when VITE_LIVE_CLUSTERS is provided at build time.
 * Zero mock or simulated nodes are injected — all cluster state comes directly from the
 * backing Vivid Admin Gateway HTTP /snapshot & WebSocket /stream endpoints.
 */
export function createLivePresetClusters(): ManagedCluster[] {
  return parseLivePresets().map((preset) => {
    const endpointUrl = preset.endpointUrl.trim().replace(/\/$/, '');
    const wsUrl = preset.wsUrl?.trim() || deriveWsUrlFromHttp(endpointUrl);
    const accessMode: ClusterAccessMode = 'readonly';

    return {
      id: preset.id,
      name: preset.name,
      displayName: preset.displayName || preset.name,
      description: preset.description || 'Live Vivid distributed Actor cluster (Vivid Admin Gateway Protocol v1)',
      displayNameZh: preset.displayNameZh,
      descriptionZh: preset.descriptionZh || (!preset.description ? '实时 Vivid 分布式 Actor 集群（Vivid Admin Gateway Protocol v1）' : undefined),
      environment: preset.environment || 'production',
      gateway: {
        mode: 'live',
        accessMode,
        status: 'connecting',
        endpointUrl,
        wsUrl,
        tlsVerified: endpointUrl.startsWith('https://'),
        pollIntervalMs: preset.pollIntervalMs ?? 5000,
      },
      settings: {
        gossipIntervalMs: 0,
        probeTimeoutMs: 0,
        reachabilityTtlMs: 0,
        memberRetentionMs: 0,
        rebalanceIntervalMs: 0,
        failureTimeoutMs: 0,
      },
      snapshotRevision: 0,
      nodes: [],
      virtualActors: [],
      activeFlights: [],
      packets: [],
      coordination: {
        enabled: true,
        term: 0,
        leaderNodeId: 0,
        commitIndex: 0,
        appliedIndex: 0,
        configurationVersion: 0,
        joint: false,
        quorumHealthy: null,
        heartbeatIntervalMs: null,
        electionMinMs: null,
        electionMaxMs: null,
        members: [],
        replacement: null,
      },
      storeRecords: [],
      events: [],
      metricsHistory: [],
    };
  });
}
