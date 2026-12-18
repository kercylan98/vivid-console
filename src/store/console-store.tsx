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
import type {
  ClusterAccessMode,
  ConsoleViewId,
  LayerVisibility,
  ManagedCluster,
  NewClusterInput,
  ThemeMode,
} from '@/types/console';
import type { FlowVisual, PacketKind } from '@/types/telemetry';

import { useAuth } from './auth-store';
export type LiveFlowHandler = (
  fromNodeId: string,
  toNodeId: string,
  kind: PacketKind,
  rate: number,
  visual?: FlowVisual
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
  setActiveClusterId: (id: string) => void;
  setActiveView: (view: ConsoleViewId) => void;
  setSelectedNodeId: (nodeId: string | null) => void;
  toggleTheme: () => void;
  toggleAccessMode: () => void;
  togglePaused: () => void;
  setSimSpeed: (speed: number) => void;
  toggleLayer: (key: keyof LayerVisibility) => void;
  setAddClusterOpen: (open: boolean) => void;
  registerLiveFlowHandler: (handler: LiveFlowHandler) => () => void;
  addCluster: (input: NewClusterInput) => void;
  removeCluster: (clusterId: string) => void;
  drainNode: (nodeId: string) => void;
  promoteLearner: (coordinationNodeId: number) => void;
  upsertStore: (namespace: string, key: string, value: string) => void;
  deleteStore: (namespace: string, key: string) => void;
}

const DEFAULT_LAYERS: LayerVisibility = {
  connection: true,
  telemetry: false,
  gossip: true,
  raft: true,
  business: true,
  migration: true,
  fence: true,
  showDataCenters: true,
  showAddresses: true,
};

function buildClusterFromInput(input: NewClusterInput, explicitId?: string): ManagedCluster {
 const endpointUrl = input.endpointUrl.trim() || '/api/v1';
 return {
  id: explicitId ?? `cluster-${Date.now().toString(36)}`, name: input.name, displayName: input.displayName || input.name,
  description: input.description || '', environment: input.environment,
  gateway:{mode:'live',accessMode:'readonly',status:'connecting',endpointUrl,wsUrl:input.wsUrl?.trim() || deriveWsUrlFromHttp(endpointUrl),tlsVerified:false,pollIntervalMs:5000},
  settings:{gossipIntervalMs:0,probeTimeoutMs:0,reachabilityTtlMs:0,memberRetentionMs:0,rebalanceIntervalMs:0,failureTimeoutMs:0},
  snapshotRevision:0,nodes:[],virtualActors:[],activeFlights:[],packets:[],storeRecords:[],events:[],metricsHistory:[],
  coordination:{enabled:false,term:0,leaderNodeId:0,commitIndex:0,appliedIndex:0,configurationVersion:0,joint:false,quorumHealthy:null,heartbeatIntervalMs:null,electionMinMs:null,electionMaxMs:null,members:[],replacement:null},
 };
}
function initialClusters(): ManagedCluster[] {
 const configured=createLivePresetClusters();
 return configured.length ? configured : [buildClusterFromInput({name:'vivid',displayName:'Vivid',description:'Configure a live Admin Gateway to begin observation',environment:'production',mode:'live',accessMode:'readonly',endpointUrl:'/api/v1'},'cluster-default')];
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
    verifiedEndpoint,
  } = useAuth();
  const builtInIds = useMemo(
    () =>
      new Set(
        hasConfiguredLiveClusters() ? getConfiguredLiveClusterIds() : ['cluster-default']
      ),
    []
  );

  const [clusters, setClusters] = useState<ManagedCluster[]>(() => {
    const defaults = initialClusters();
    const defaultIds = new Set(defaults.map((c) => c.id));
    const bookmarks = loadSavedClusterBookmarks()
      .filter((b) => !defaultIds.has(b.id))
      .map((b) => buildClusterFromInput(b, b.id));
    return [...defaults, ...bookmarks];
  });

  const [activeClusterId, setActiveClusterIdState] = useState<string>(() => {
    const saved = loadSavedActiveClusterId();
    const defaults = initialClusters();
    const bookmarks = loadSavedClusterBookmarks();
    const knownIds = new Set([...defaults.map((c) => c.id), ...bookmarks.map((b) => b.id)]);
    if (saved && knownIds.has(saved)) return saved;
    return defaults[0]?.id ?? 'cluster-primary';
  });
  const [activeView, setActiveView] = useState<ConsoleViewId>('topology');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => loadSavedTheme());
  const [isPaused, setIsPaused] = useState(false);
  const [simSpeed, setSimSpeed] = useState(1);
  const [layers, setLayers] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [addClusterOpen, setAddClusterOpen] = useState(false);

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

  const activeCluster = useMemo(
    () => clusters.find((c) => c.id === activeClusterId) ?? clusters[0],
    [clusters, activeClusterId]
  );

  // Selection belongs to the user. Snapshot updates may clear a vanished node,
  // but must never replace an explicit blank selection with the first member.
  useEffect(() => {
    setSelectedNodeId(previous =>
      previous && activeCluster.nodes.some(node => node.id === previous) ? previous : null
    );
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
                        authenticationRequired: false,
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
                  ? { ...c, gateway: { ...c.gateway, status: 'disconnected', lastError: message, authenticationRequired: err instanceof Error && err.name === 'GatewayAuthenticationRequired' } }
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
    let baselineInFlight = false;
    let streamSnapshotVersion = 0;
    let lastStreamSnapshotAt = 0;
    let streamIntervalMs = 1600;

    const fetchBaseline = async () => {
      if (baselineInFlight || (lastStreamSnapshotAt > 0
        && Date.now() - lastStreamSnapshotAt < Math.max(5000, streamIntervalMs * 3))) return;
      baselineInFlight = true;
      const version = streamSnapshotVersion;
      try {
        const patch = await liveGatewayAdapter.fetchSnapshotByEndpoint(activeEndpoint, activeToken);
        if (cancelled || version !== streamSnapshotVersion) return;
        setClusters((prev) =>
          prev.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  ...patch,
                  gateway: {
                    ...c.gateway,
                    lastSyncedAt: Date.now(),
                    authenticationRequired: false,
                  },
                }
              : c
          )
        );
      } catch (err) {
        if (cancelled || version !== streamSnapshotVersion) return;
        const message = err instanceof Error ? err.message : '无法连接到 Admin Gateway';
        setClusters((prev) =>
          prev.map((c) =>
            c.id === targetId
              ? {
                  ...c,
                  gateway: {
                    ...c.gateway,
                    lastError: c.gateway.status === 'connected' ? c.gateway.lastError : c.gateway.lastError || message,
                    authenticationRequired: err instanceof Error && err.name === 'GatewayAuthenticationRequired',
                  },
                }
              : c
          )
        );
      } finally {
        baselineInFlight = false;
      }
    };

    const handleFrame = (frame: GatewayStreamFrame) => {
      if (cancelled) return;
      if (frame.type === 'snapshot_patch') {
        streamSnapshotVersion++;
        lastStreamSnapshotAt = Date.now();
        if (frame.telemetry?.intervalMs && Number.isFinite(frame.telemetry.intervalMs)) {
          streamIntervalMs = frame.telemetry.intervalMs;
        }
      }

      // High-frequency aggregated traffic frames bypass React state and feed the 60fps canvas directly
      if (frame.type === 'edge_flow') {
        if (frame.observation !== 'observed') return;
        for (const flow of frame.flows ?? []) {
          if (!Number.isFinite(flow.rate) || flow.rate <= 0) continue;
          for (const handler of flowHandlersRef.current) {
            handler(flow.fromNodeId, flow.toNodeId, flow.kind, flow.rate, { ...flow, windowMs: frame.windowMs });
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
              localNodeId: frame.localNodeId ?? c.localNodeId,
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
              gateway: { ...c.gateway, status: 'connected', lastSyncedAt: Date.now(),
                        authenticationRequired: false, lastError: undefined },
            };
          }
          if (frame.type === 'event') {
            return {
              ...c,
              events: [frame.event, ...c.events.filter(event => event.id !== frame.event.id)].slice(0, 80),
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
      onFlowStatusChange: (flowStatus, lastFlowAt) => {
        if (cancelled) return;
        setClusters(prev => prev.map(c =>
          c.id === targetId ? { ...c, gateway: { ...c.gateway, flowStatus, lastFlowAt } } : c
        ));
      },
    }, activeEndpoint);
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
        const matches = c.gateway.endpointUrl.replace(/\/$/,'') === verifiedEndpoint;
        const clearPrivateState = c.gateway.authToken && (!matches || !gatewayToken);
        return {
          ...c,
          ...(clearPrivateState ? {nodes:[],virtualActors:[],events:[],storeRecords:[],metricsHistory:[],activeFlights:[],packets:[],localNodeId:undefined} : {}),
          gateway: {
            ...c.gateway,
            ...(clearPrivateState ? {authenticationRequired:true,status:'connecting' as const} : {}),
            authToken: matches ? gatewayToken ?? undefined : undefined,
            accessMode: matches && isAuthenticated && gatewayAccessMode === 'admin' ? 'admin' : 'readonly',
          },
        };
      })
    );
  }, [isLiveAuthMode, isAuthenticated, gatewayToken, gatewayAccessMode, verifiedEndpoint]);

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
    if (!isAuthenticated || gatewayAccessMode !== 'admin' || activeCluster.gateway.endpointUrl.replace(/\/$/,'') !== verifiedEndpoint) return;
    updateActive((c) => {
      const nextMode: ClusterAccessMode = c.gateway.accessMode === 'admin' ? 'readonly' : 'admin';
      return { ...c, gateway: { ...c.gateway, accessMode: nextMode } };
    });
  }, [isAuthenticated, gatewayAccessMode, activeCluster.gateway.endpointUrl, verifiedEndpoint, updateActive]);

  const togglePaused = useCallback(() => setIsPaused((p) => !p), []);

  const toggleLayer = useCallback((key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const addCluster = useCallback((input: NewClusterInput) => {
    const newCluster = buildClusterFromInput(input);
    setClusters((prev) => [newCluster, ...prev]);
    setActiveClusterIdState(newCluster.id);
    saveActiveClusterId(newCluster.id);
    setSelectedNodeId(null);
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
    },
    [isReadOnly, activeCluster, updateActive, recordAudit]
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
    },
    [isReadOnly, can, activeCluster, updateActive, recordAudit]
  );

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
      setActiveClusterId,
      setActiveView,
      setSelectedNodeId,
      toggleTheme,
      toggleAccessMode,
      togglePaused,
      setSimSpeed,
      toggleLayer,
      setAddClusterOpen,
      registerLiveFlowHandler,
      addCluster,
      removeCluster,
      drainNode,
      promoteLearner,
      upsertStore,
      deleteStore,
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
      setActiveClusterId,
      toggleTheme,
      toggleAccessMode,
      togglePaused,
      toggleLayer,
      registerLiveFlowHandler,
      addCluster,
      removeCluster,
      drainNode,
      promoteLearner,
      upsertStore,
      deleteStore,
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
