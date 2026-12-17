import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { liveGatewayAdapter } from '@/services/gateway/live-adapter';
import {
  createLivePresetClusters,
  getConfiguredLiveClusterIds,
  hasConfiguredLiveClusters,
} from '@/services/gateway/live-presets';
import { createInitialClusters } from '@/services/gateway/mock-seeds';
import { deriveWsUrlFromHttp, type GatewayStreamFrame } from '@/services/gateway/protocol';
import {
  loadSavedActiveClusterId,
  loadSavedClusterBookmarks,
  loadSavedTheme,
  saveActiveClusterId,
  saveCustomClusters,
  saveTheme,
} from '@/services/gateway/storage';
import { VividGatewayStreamClient } from '@/services/gateway/ws-stream';
import {
  deleteClusterStoreKey,
  invokeVirtualActorCall,
  joinNewWorkerNode,
  promoteLearnerToVoter,
  purgeRemovedNodes,
  recoverNodeConnection,
  simulateNodeCrash,
  startGracefulDrain,
  stepClusterSimulation,
  triggerManualMigration,
  upsertClusterStoreKey,
} from '@/services/simulation/engine';
import { executeScenario, type ScenarioId } from '@/services/simulation/scenarios';
import type {
  ClusterAccessMode,
  ConsoleViewId,
  LayerVisibility,
  ManagedCluster,
  NewClusterInput,
  NewNodeInput,
  ThemeMode,
} from '@/types/console';
import type { PacketKind } from '@/types/telemetry';

import { useAuth } from './auth-store';
export type LiveFlowHandler = (
  fromNodeId: string,
  toNodeId: string,
  kind: PacketKind,
  rate: number
) => void;

interface ConsoleContextValue {
  clusters: ManagedCluster[];
  activeCluster: ManagedCluster;
  activeClusterId: string;
  activeView: ConsoleViewId;
  selectedNodeId: string | null;
  theme: ThemeMode;
  isReadOnly: boolean;
  isPaused: boolean;
  simSpeed: number;
  layers: LayerVisibility;
  addClusterOpen: boolean;
  joinNodeOpen: boolean;
  setActiveClusterId: (id: string) => void;
  setActiveView: (view: ConsoleViewId) => void;
  setSelectedNodeId: (nodeId: string | null) => void;
  toggleTheme: () => void;
  toggleAccessMode: () => void;
  togglePaused: () => void;
  setSimSpeed: (speed: number) => void;
  toggleLayer: (key: keyof LayerVisibility) => void;
  setAddClusterOpen: (open: boolean) => void;
  setJoinNodeOpen: (open: boolean) => void;
  registerLiveFlowHandler: (handler: LiveFlowHandler) => () => void;
  addCluster: (input: NewClusterInput) => void;
  removeCluster: (clusterId: string) => void;
  joinNode: (input: NewNodeInput) => void;
  drainNode: (nodeId: string) => void;
  crashNode: (nodeId: string) => void;
  recoverNode: (nodeId: string) => void;
  purgeRemoved: () => void;
  invokeActor: (actorId: string) => void;
  migrateActor: (actorId: string, targetNodeId?: string) => void;
  promoteLearner: (coordinationNodeId: number) => void;
  upsertStore: (namespace: string, key: string, value: string) => void;
  deleteStore: (namespace: string, key: string) => void;
  runScenario: (scenario: ScenarioId) => void;
  resetClusterDemo: () => void;
}

const DEFAULT_LAYERS: LayerVisibility = {
  gossip: true,
  raft: true,
  business: true,
  migration: true,
  fence: true,
  showDataCenters: true,
  showAddresses: true,
};

function buildClusterFromInput(input: NewClusterInput, explicitId?: string): ManagedCluster {
  const id = explicitId ?? `cluster-${Date.now().toString(36)}`;
  const now = Date.now();
  const isLive = input.mode === 'live';
  const seedNodeId = `inst-${input.name.slice(0, 6)}-01`;
  const endpointUrl = input.endpointUrl.trim() || 'http://127.0.0.1:9443/api/v1';
  const wsUrl = input.wsUrl?.trim() || deriveWsUrlFromHttp(endpointUrl);

  return {
    id,
    name: input.name,
    displayName: input.displayName || input.name,
    description: input.description || (isLive ? '通过 Vivid Admin Gateway 接入的实时集群' : '本地仿真集群'),
    environment: input.environment,
    gateway: {
      mode: input.mode,
      accessMode: input.accessMode,
      status: isLive ? 'connecting' : 'simulated',
      endpointUrl,
      wsUrl,
      authToken: input.authToken?.trim() || undefined,
      tlsVerified: endpointUrl.startsWith('https://'),
      pollIntervalMs: 5000,
    },
    settings: {
      gossipIntervalMs: 500,
      probeTimeoutMs: 3000,
      reachabilityTtlMs: 10000,
      memberRetentionMs: 180000,
      rebalanceIntervalMs: 30000,
      failureTimeoutMs: 10000,
    },
    snapshotRevision: isLive ? 0 : 1,
    nodes: isLive
      ? []
      : [
          {
            id: seedNodeId,
            name: `${input.name}-seed-01`,
            address: '10.16.50.11:9100',
            dataCenter: 'dc-primary',
            version: 'dev',
            isSeed: true,
            status: 'UP',
            reachability: 'REACHABLE',
            revision: 1,
            coordinationKind: 'leader',
            coordinationNodeId: 1,
            hostsVirtualActors: true,
            drainProgress: 0,
            fenceProgress: 0,
            createdAt: now,
            remoting: {
              inboundConnections: 1,
              outboundConnections: 1,
              envelopsSentPerSec: 120,
              envelopsRecvPerSec: 118,
              pendingEnvelops: 0,
              bytesSentTotal: 420_000,
              bytesRecvTotal: 405_000,
              rttMs: 9,
              tlsEnabled: endpointUrl.startsWith('https://'),
            },
            runtime: {
              aliveActors: 18,
              internalActorProcessedPerSec: 210,
              mailboxPausedCount: 0,
              deathLettersTotal: 0,
              cpuPercent: 10,
              memoryUsedMB: 96,
              memoryLimitMB: 2048,
            },
          },
          {
            id: `inst-${input.name.slice(0, 6)}-02`,
            name: `${input.name}-worker-01`,
            address: '10.16.50.12:9100',
            dataCenter: 'dc-secondary',
            version: 'dev',
            isSeed: false,
            status: 'JOINING',
            reachability: 'UNKNOWN',
            revision: 1,
            coordinationKind: 'worker',
            hostsVirtualActors: true,
            drainProgress: 0,
            fenceProgress: 0,
            createdAt: now,
            remoting: {
              inboundConnections: 1,
              outboundConnections: 1,
              envelopsSentPerSec: 80,
              envelopsRecvPerSec: 76,
              pendingEnvelops: 0,
              bytesSentTotal: 110_000,
              bytesRecvTotal: 102_000,
              rttMs: 24,
              tlsEnabled: endpointUrl.startsWith('https://'),
            },
            runtime: {
              aliveActors: 10,
              internalActorProcessedPerSec: 140,
              mailboxPausedCount: 0,
              deathLettersTotal: 0,
              cpuPercent: 8,
              memoryUsedMB: 72,
              memoryLimitMB: 2048,
            },
          },
        ],
    virtualActors: isLive
      ? []
      : [
          {
            id: 'service/bootstrap-probe',
            kind: 'service',
            name: 'bootstrap-probe',
            status: 'ACTIVE',
            ownerNodeId: seedNodeId,
            generation: 1,
            snapshotBytes: 256,
            messageCount: 12,
            visitedDataCenters: ['dc-primary'],
            stateSummary: '初始虚拟 Actor 探针',
            lastActiveAt: now,
          },
        ],
    activeFlights: [],
    packets: [],
    coordination: {
      enabled: true,
      term: isLive ? 0 : 1,
      leaderNodeId: isLive ? 0 : 1,
      commitIndex: isLive ? 0 : 12,
      appliedIndex: isLive ? 0 : 12,
      configurationVersion: isLive ? 0 : 1,
      joint: false,
      quorumHealthy: isLive ? null : true,
      heartbeatIntervalMs: isLive ? null : 100,
      electionMinMs: isLive ? null : 1000,
      electionMaxMs: isLive ? null : 2000,
      members: isLive
        ? []
        : [
            {
              nodeId: 1,
              address: '10.16.50.11:9100',
              dataCenter: 'dc-primary',
              role: 'LEADER',
              isVoter: true,
              matchIndex: 12,
              online: true,
            },
          ],
      replacement: null,
    },
    storeRecords: isLive
      ? []
      : [
          {
            namespace: 'system',
            key: 'cluster/created',
            value: JSON.stringify({ name: input.name, mode: input.mode }),
            revision: 'simulation:1',
            sizeBytes: 48,
            updatedAt: now,
          },
        ],
    events: [
      {
        id: `evt-new-${now}`,
        timestamp: now,
        type: 'ClusterMembersChangedEvent',
        severity: 'info',
        summary: `集群 ${input.displayName || input.name} 已注册 (${isLive ? 'LIVE' : 'DEMO'})`,
        detail: `入口=${endpointUrl} · 权限=${input.accessMode}`,
      },
    ],
    metricsHistory: isLive
      ? []
      : [
          {
            timestamp: now - 4000,
            internalActorProcessedPerSec: 210,
            remotingEnvelopsPerSec: 120,
            remotingBytesPerSec: 48000,
            aliveActors: 18,
            pendingEnvelops: 0,
            deathLettersDelta: 0,
            coordinationLatencyMs: 4.5,
          },
          {
            timestamp: now - 2000,
            internalActorProcessedPerSec: 280,
            remotingEnvelopsPerSec: 160,
            remotingBytesPerSec: 64000,
            aliveActors: 24,
            pendingEnvelops: 1,
            deathLettersDelta: 0,
            coordinationLatencyMs: 5.1,
          },
        ],
  };
}

const ConsoleContext = createContext<ConsoleContextValue | null>(null);

export function ConsoleProvider({ children }: { children: ReactNode }) {
  const {
    can,
    recordAudit,
    isLiveAuthMode,
    isAuthenticated,
    gatewayToken,
    gatewayAccessMode,
  } = useAuth();
  const builtInIds = useMemo(
    () =>
      new Set(
        hasConfiguredLiveClusters()
          ? getConfiguredLiveClusterIds()
          : ['cluster-primary', 'cluster-secondary']
      ),
    []
  );

  const [clusters, setClusters] = useState<ManagedCluster[]>(() => {
    const defaults = hasConfiguredLiveClusters()
      ? createLivePresetClusters()
      : createInitialClusters();
    const defaultIds = new Set(defaults.map((c) => c.id));
    const bookmarks = loadSavedClusterBookmarks()
      .filter((b) => !defaultIds.has(b.id))
      .map((b) => buildClusterFromInput(b, b.id));
    return [...defaults, ...bookmarks];
  });

  const [activeClusterId, setActiveClusterIdState] = useState<string>(() => {
    const saved = loadSavedActiveClusterId();
    const defaults = hasConfiguredLiveClusters()
      ? createLivePresetClusters()
      : createInitialClusters();
    const bookmarks = loadSavedClusterBookmarks();
    const knownIds = new Set([...defaults.map((c) => c.id), ...bookmarks.map((b) => b.id)]);
    if (saved && knownIds.has(saved)) return saved;
    return defaults[0]?.id ?? 'cluster-primary';
  });
  const [activeView, setActiveView] = useState<ConsoleViewId>('topology');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() =>
    hasConfiguredLiveClusters() ? null : 'node-east-w1-d210'
  );
  const [theme, setTheme] = useState<ThemeMode>(() => loadSavedTheme());
  const [isPaused, setIsPaused] = useState(false);
  const [simSpeed, setSimSpeed] = useState(1);
  const [layers, setLayers] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [addClusterOpen, setAddClusterOpen] = useState(false);
  const [joinNodeOpen, setJoinNodeOpen] = useState(false);

  const flowHandlersRef = useRef(new Set<LiveFlowHandler>());

  const registerLiveFlowHandler = useCallback((handler: LiveFlowHandler) => {
    flowHandlersRef.current.add(handler);
    return () => {
      flowHandlersRef.current.delete(handler);
    };
  }, []);

  // Persist theme & sync root class
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveTheme(theme);
  }, [theme]);

  // Persist user-added cluster bookmarks
  useEffect(() => {
    saveCustomClusters(clusters, builtInIds);
  }, [clusters, builtInIds]);

  // Keyboard shortcuts (1..6 switch views)
  useEffect(() => {
    const viewOrder: ConsoleViewId[] = [
      'topology',
      'fleet',
      'nodes',
      'virtual-actors',
      'coordination',
      'metrics',
      'users',
    ];
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const num = Number(e.key);
      if (num >= 1 && num <= viewOrder.length) {
        setActiveView(viewOrder[num - 1]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Discrete simulation state tick (~6Hz; all continuous motion runs at 60/120fps in TopologyFluidEngine)
  useEffect(() => {
    if (isPaused) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const nowPerf = performance.now();
      const dtSec = Math.min(0.3, ((nowPerf - last) / 1000) * simSpeed);
      last = nowPerf;
      const epochNow = Date.now();
      setClusters((prev) =>
        prev.map((c) =>
          c.gateway.mode === 'live'
            ? c
            : c.id === activeClusterId
              ? stepClusterSimulation(c, dtSec, epochNow)
              : stepClusterSimulation(c, dtSec * 0.25, epochNow)
        )
      );
    }, 150);
    return () => window.clearInterval(timer);
  }, [isPaused, simSpeed, activeClusterId]);

  const activeCluster = useMemo(
    () => clusters.find((c) => c.id === activeClusterId) ?? clusters[0],
    [clusters, activeClusterId]
  );

  // Auto-select first live node when active cluster populates or switches
  useEffect(() => {
    if (activeCluster.nodes.length === 0) return;
    setSelectedNodeId((prev) => {
      if (prev && activeCluster.nodes.some((n) => n.id === prev)) return prev;
      return activeCluster.nodes[0]?.id ?? null;
    });
  }, [activeCluster.id, activeCluster.nodes]);

  // Background lightweight snapshot polling for OTHER live clusters (for Fleet Overview & Switcher)
  const otherLiveTargetsKey = useMemo(
    () =>
      clusters
        .filter((c) => c.gateway.mode === 'live' && c.id !== activeCluster.id)
        .map((c) => `${c.id}|${c.gateway.endpointUrl}|${c.gateway.authToken ?? ''}`)
        .join(';'),
    [clusters, activeCluster.id]
  );

  useEffect(() => {
    if (!otherLiveTargetsKey) return;
    let cancelled = false;
    const targets = otherLiveTargetsKey.split(';').map((entry) => {
      const [id, endpointUrl, authToken] = entry.split('|');
      return { id, endpointUrl, authToken: authToken || undefined };
    });

    const syncOthers = async () => {
      await Promise.all(
        targets.map(async (t) => {
          try {
            const patch = await liveGatewayAdapter.fetchSnapshotByEndpoint(
              t.endpointUrl,
              t.authToken
            );
            if (cancelled) return;
            setClusters((prev) =>
              prev.map((c) =>
                c.id === t.id
                  ? {
                      ...c,
                      ...patch,
                      gateway: {
                        ...c.gateway,
                        status: 'connected',
                        lastError: undefined,
                        lastSyncedAt: Date.now(),
                      },
                    }
                  : c
              )
            );
          } catch (err) {
            if (cancelled) return;
            const message = err instanceof Error ? err.message : '无法连接到 Admin Gateway';
            setClusters((prev) =>
              prev.map((c) =>
                c.id === t.id
                  ? { ...c, gateway: { ...c.gateway, status: 'disconnected', lastError: message } }
                  : c
              )
            );
          }
        })
      );
    };

    void syncOthers();
    const timer = window.setInterval(() => void syncOthers(), 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [otherLiveTargetsKey]);

  // Live Gateway HTTP baseline snapshot + WebSocket /stream real-time subscription
  const activeMode = activeCluster.gateway.mode;
  const activeEndpoint = activeCluster.gateway.endpointUrl;
  const activeWsUrl = activeCluster.gateway.wsUrl;
  const activeToken = activeCluster.gateway.authToken;
  const activePollMs = activeCluster.gateway.pollIntervalMs;

  useEffect(() => {
    if (activeMode !== 'live') return;

    let cancelled = false;
    const targetId = activeCluster.id;

    const fetchBaseline = async () => {
      try {
        const patch = await liveGatewayAdapter.fetchSnapshotByEndpoint(activeEndpoint, activeToken);
        if (cancelled) return;
        setClusters((prev) =>
          prev.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  ...patch,
                  gateway: {
                    ...c.gateway,
                    status: 'connected',
                    lastError: undefined,
                    lastSyncedAt: Date.now(),
                  },
                }
              : c
          )
        );
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : '无法连接到 Admin Gateway';
        setClusters((prev) =>
          prev.map((c) =>
            c.id === targetId
              ? { ...c, gateway: { ...c.gateway, status: 'disconnected', lastError: message } }
              : c
          )
        );
      }
    };

    const handleFrame = (frame: GatewayStreamFrame) => {
      if (cancelled) return;

      // High-frequency aggregated traffic frames bypass React state and feed the 60fps canvas directly
      if (frame.type === 'edge_flow') {
        if (frame.observation !== 'observed') return;
        for (const flow of frame.flows ?? []) {
          if (!Number.isFinite(flow.rate) || flow.rate <= 0) continue;
          for (const handler of flowHandlersRef.current) {
            handler(flow.fromNodeId, flow.toNodeId, flow.kind, flow.rate);
          }
        }
        return;
      }

      setClusters((prev) =>
        prev.map((c) => {
          if (c.id !== targetId) return c;
          if (frame.type === 'snapshot_patch') {
            return {
              ...c,
              telemetry: frame.telemetry ?? c.telemetry,
              snapshotRevision: Math.max(c.snapshotRevision, frame.revision),
              nodes: Array.isArray(frame.nodes) ? frame.nodes : c.nodes,
              virtualActors: Array.isArray(frame.virtualActors) ? frame.virtualActors : c.virtualActors,
              coordination: frame.coordination
                ? {
                    ...frame.coordination,
                    members: Array.isArray(frame.coordination.members)
                      ? frame.coordination.members
                      : [],
                  }
                : c.coordination,
              storeRecords: Array.isArray(frame.storeRecords) ? frame.storeRecords : c.storeRecords,
              gateway: { ...c.gateway, status: 'connected', lastSyncedAt: Date.now(), lastError: undefined },
            };
          }
          if (frame.type === 'event') {
            return {
              ...c,
              events: [frame.event, ...c.events].slice(0, 80),
            };
          }
          if (frame.type === 'va_flight') {
            const exists = c.activeFlights.some((f) => f.id === frame.flight.id);
            const activeFlights =
              frame.flight.progress >= 1
                ? c.activeFlights.filter((f) => f.id !== frame.flight.id)
                : exists
                  ? c.activeFlights.map((f) => (f.id === frame.flight.id ? frame.flight : f))
                  : [...c.activeFlights, frame.flight];
            return { ...c, activeFlights };
          }
          if (frame.type === 'metrics') {
            return {
              ...c,
              metricsHistory: [...c.metricsHistory.slice(-29), frame.sample],
            };
          }
          return c;
        })
      );
    };

    void fetchBaseline();
    const pollTimer = window.setInterval(() => void fetchBaseline(), Math.max(3000, activePollMs));

    const wsClient = new VividGatewayStreamClient(activeWsUrl || activeEndpoint, activeToken, {
      onStatusChange: (status, err) => {
        if (cancelled) return;
        setClusters((prev) =>
          prev.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  gateway: {
                    ...c.gateway,
                    status,
                    lastError: err ?? (status === 'connected' ? undefined : c.gateway.lastError),
                  },
                }
              : c
          )
        );
      },
      onFrame: handleFrame,
    });
    wsClient.connect();

    return () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      wsClient.disconnect();
    };
  }, [activeCluster.id, activeMode, activeEndpoint, activeWsUrl, activeToken, activePollMs]);

  // Sync server-verified Gateway Bearer token & accessMode onto built-in live clusters
  useEffect(() => {
    if (!isLiveAuthMode) return;
    setClusters((prev) =>
      prev.map((c) => {
        if (!builtInIds.has(c.id)) return c;
        return {
          ...c,
          gateway: {
            ...c.gateway,
            authToken: gatewayToken ?? undefined,
            accessMode: isAuthenticated && gatewayAccessMode === 'admin' ? 'admin' : 'readonly',
          },
        };
      })
    );
  }, [isLiveAuthMode, isAuthenticated, gatewayToken, gatewayAccessMode, builtInIds]);

  const isReadOnly =
    activeCluster.gateway.accessMode === 'readonly' ||
    !can('node:drain', activeCluster.name);

  const updateActive = useCallback(
    (updater: (cluster: ManagedCluster) => ManagedCluster) => {
      setClusters((prev) => prev.map((c) => (c.id === activeCluster.id ? updater(c) : c)));
    },
    [activeCluster.id]
  );

  const setActiveClusterId = useCallback((id: string) => {
    setActiveClusterIdState(id);
    saveActiveClusterId(id);
    setSelectedNodeId(null);
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const toggleAccessMode = useCallback(() => {
    if (isLiveAuthMode && !isAuthenticated) return;
    updateActive((c) => {
      const nextMode: ClusterAccessMode = c.gateway.accessMode === 'admin' ? 'readonly' : 'admin';
      return { ...c, gateway: { ...c.gateway, accessMode: nextMode } };
    });
  }, [isLiveAuthMode, isAuthenticated, updateActive]);

  const togglePaused = useCallback(() => setIsPaused((p) => !p), []);

  const toggleLayer = useCallback((key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const addCluster = useCallback((input: NewClusterInput) => {
    const newCluster = buildClusterFromInput(input);
    setClusters((prev) => [newCluster, ...prev]);
    setActiveClusterIdState(newCluster.id);
    saveActiveClusterId(newCluster.id);
    setSelectedNodeId(newCluster.nodes[0]?.id ?? null);
    setActiveView('topology');
  }, []);

  const removeCluster = useCallback(
    (clusterId: string) => {
      setClusters((prev) => {
        if (prev.length <= 1) return prev;
        const filtered = prev.filter((c) => c.id !== clusterId);
        if (clusterId === activeCluster.id && filtered[0]) {
          setActiveClusterIdState(filtered[0].id);
          saveActiveClusterId(filtered[0].id);
          setSelectedNodeId(null);
        }
        return filtered;
      });
    },
    [activeCluster.id]
  );

  const joinNode = useCallback(
    (input: NewNodeInput) => {
      if (isReadOnly) return;
      updateActive((c) => joinNewWorkerNode(c, input));
    },
    [isReadOnly, updateActive]
  );

  const drainNode = useCallback(
    (nodeId: string) => {
      if (isReadOnly) {
        recordAudit('node.drain', `${activeCluster.name}/${nodeId}`, 'denied', '只读模式或缺少 node:drain 权限');
        return;
      }
      const node = activeCluster.nodes.find((n) => n.id === nodeId);
      recordAudit('node.drain', `${activeCluster.name}/${node?.name ?? nodeId}`, 'allowed', '发起 DrainVirtualActors 优雅排空');
      if (activeCluster.gateway.mode === 'live') {
        void liveGatewayAdapter.drainNode(activeCluster, nodeId);
        return;
      }
      updateActive((c) => startGracefulDrain(c, nodeId));
    },
    [isReadOnly, activeCluster, updateActive, recordAudit]
  );

  const crashNode = useCallback(
    (nodeId: string) => {
      if (isReadOnly || activeCluster.gateway.mode === 'live') return;
      const node = activeCluster.nodes.find((n) => n.id === nodeId);
      recordAudit('node.simulate_crash', `${activeCluster.name}/${node?.name ?? nodeId}`, 'allowed', '仿真注入节点失联故障');
      updateActive((c) => simulateNodeCrash(c, nodeId));
    },
    [isReadOnly, activeCluster.gateway.mode, activeCluster.name, activeCluster.nodes, updateActive, recordAudit]
  );

  const recoverNode = useCallback(
    (nodeId: string) => {
      if (isReadOnly || activeCluster.gateway.mode === 'live') return;
      updateActive((c) => recoverNodeConnection(c, nodeId));
    },
    [isReadOnly, activeCluster.gateway.mode, updateActive]
  );

  const purgeRemoved = useCallback(() => {
    if (isReadOnly) return;
    updateActive((c) => purgeRemovedNodes(c));
  }, [isReadOnly, updateActive]);

  const invokeActor = useCallback(
    (actorId: string) => {
      if (isReadOnly) return;
      updateActive((c) => invokeVirtualActorCall(c, actorId));
    },
    [isReadOnly, updateActive]
  );

  const migrateActor = useCallback(
    (actorId: string, targetNodeId?: string) => {
      if (isReadOnly) return;
      updateActive((c) => triggerManualMigration(c, actorId, 'rebalance', targetNodeId));
    },
    [isReadOnly, updateActive]
  );

  const promoteLearner = useCallback(
    (coordinationNodeId: number) => {
      if (isReadOnly || !can('coord:promote', activeCluster.name)) {
        recordAudit('coord.promote', `${activeCluster.name}/Node#${coordinationNodeId}`, 'denied', '缺少 coord:promote 权限');
        return;
      }
      recordAudit('coord.promote', `${activeCluster.name}/Node#${coordinationNodeId}`, 'allowed', '通过 ChangeMembers 晋升 Learner 为 Voter');
      if (activeCluster.gateway.mode === 'live') {
        void liveGatewayAdapter.promoteLearner(activeCluster, coordinationNodeId);
        return;
      }
      updateActive((c) => promoteLearnerToVoter(c, coordinationNodeId));
    },
    [isReadOnly, can, activeCluster, updateActive, recordAudit]
  );

  const upsertStore = useCallback(
    (namespace: string, key: string, value: string) => {
      if (isReadOnly || !can('store:write', activeCluster.name)) {
        recordAudit('store.upsert', `${activeCluster.name}/${namespace}/${key}`, 'denied', '缺少 store:write 权限');
        return;
      }
      recordAudit('store.upsert', `${activeCluster.name}/${namespace}/${key}`, 'allowed', '执行 ClusterStore CAS 写入');
      if (activeCluster.gateway.mode === 'live') {
        const existing = activeCluster.storeRecords.find(
          (r) => r.namespace === namespace && r.key === key
        );
        void liveGatewayAdapter.upsertStoreRecord(activeCluster, {
          namespace,
          key,
          value,
          revision: existing?.revision ?? '',
        });
        return;
      }
      updateActive((c) => upsertClusterStoreKey(c, namespace, key, value));
    },
    [isReadOnly, can, activeCluster, updateActive, recordAudit]
  );

  const deleteStore = useCallback(
    (namespace: string, key: string) => {
      if (isReadOnly || !can('store:write', activeCluster.name)) {
        recordAudit('store.delete', `${activeCluster.name}/${namespace}/${key}`, 'denied', '缺少 store:write 权限');
        return;
      }
      recordAudit('store.delete', `${activeCluster.name}/${namespace}/${key}`, 'allowed', '执行 ClusterStore 条件删除');
      if (activeCluster.gateway.mode === 'live') {
        const existing = activeCluster.storeRecords.find(
          (r) => r.namespace === namespace && r.key === key
        );
        void liveGatewayAdapter.deleteStoreRecord(
          activeCluster,
          namespace,
          key,
          existing?.revision ?? ''
        );
        return;
      }
      updateActive((c) => deleteClusterStoreKey(c, namespace, key));
    },
    [isReadOnly, can, activeCluster, updateActive, recordAudit]
  );

  const runScenario = useCallback(
    (scenario: ScenarioId) => {
      if (isReadOnly || activeCluster.gateway.mode === 'live') return;
      updateActive((c) => executeScenario(c, scenario));
    },
    [isReadOnly, activeCluster.gateway.mode, updateActive]
  );

  const resetClusterDemo = useCallback(() => {
    const fresh = createInitialClusters();
    const bookmarks = loadSavedClusterBookmarks().map((b) => buildClusterFromInput(b, b.id));
    setClusters([...bookmarks, ...fresh]);
    setActiveClusterIdState(fresh[0].id);
    saveActiveClusterId(fresh[0].id);
    setSelectedNodeId('node-east-w1-d210');
  }, []);

  const value = useMemo<ConsoleContextValue>(
    () => ({
      clusters,
      activeCluster,
      activeClusterId: activeCluster.id,
      activeView,
      selectedNodeId,
      theme,
      isReadOnly,
      isPaused,
      simSpeed,
      layers,
      addClusterOpen,
      joinNodeOpen,
      setActiveClusterId,
      setActiveView,
      setSelectedNodeId,
      toggleTheme,
      toggleAccessMode,
      togglePaused,
      setSimSpeed,
      toggleLayer,
      setAddClusterOpen,
      setJoinNodeOpen,
      registerLiveFlowHandler,
      addCluster,
      removeCluster,
      joinNode,
      drainNode,
      crashNode,
      recoverNode,
      purgeRemoved,
      invokeActor,
      migrateActor,
      promoteLearner,
      upsertStore,
      deleteStore,
      runScenario,
      resetClusterDemo,
    }),
    [
      clusters,
      activeCluster,
      activeView,
      selectedNodeId,
      theme,
      isReadOnly,
      isPaused,
      simSpeed,
      layers,
      addClusterOpen,
      joinNodeOpen,
      setActiveClusterId,
      toggleTheme,
      toggleAccessMode,
      togglePaused,
      toggleLayer,
      registerLiveFlowHandler,
      addCluster,
      removeCluster,
      joinNode,
      drainNode,
      crashNode,
      recoverNode,
      purgeRemoved,
      invokeActor,
      migrateActor,
      promoteLearner,
      upsertStore,
      deleteStore,
      runScenario,
      resetClusterDemo,
    ]
  );

  return <ConsoleContext.Provider value={value}>{children}</ConsoleContext.Provider>;
}

export function useConsole(): ConsoleContextValue {
  const ctx = useContext(ConsoleContext);
  if (!ctx) throw new Error('useConsole must be used inside ConsoleProvider');
  return ctx;
}

export type { PacketKind };
