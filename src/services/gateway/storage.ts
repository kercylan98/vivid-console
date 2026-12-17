import type { ManagedCluster, NewClusterInput, ThemeMode } from '@/types/console';

const STORAGE_CLUSTERS_KEY = 'vivid_console.saved_clusters.v1';
const STORAGE_THEME_KEY = 'vivid_console.theme.v1';
const STORAGE_ACTIVE_ID_KEY = 'vivid_console.active_cluster.v1';

export interface SavedClusterBookmark extends NewClusterInput {
  id: string;
}

export function loadSavedTheme(): ThemeMode {
  try {
    const val = window.localStorage.getItem(STORAGE_THEME_KEY);
    return val === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveTheme(theme: ThemeMode) {
  try {
    window.localStorage.setItem(STORAGE_THEME_KEY, theme);
  } catch {
    // ignore private browsing quota errors
  }
}

export function loadSavedActiveClusterId(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_ACTIVE_ID_KEY);
  } catch {
    return null;
  }
}

export function saveActiveClusterId(id: string) {
  try {
    window.localStorage.setItem(STORAGE_ACTIVE_ID_KEY, id);
  } catch {
    // ignore
  }
}

export function loadSavedClusterBookmarks(): SavedClusterBookmark[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_CLUSTERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedClusterBookmark[]).filter(b => b.mode === 'live' && typeof b.endpointUrl === 'string').map(({authToken: _token,...bookmark})=>bookmark) : [];
  } catch {
    return [];
  }
}

export function saveCustomClusters(clusters: ManagedCluster[], builtInIds: ReadonlySet<string>) {
  try {
    // Persist user-added clusters (all non-default IDs) cleanly across page reloads
    const custom: SavedClusterBookmark[] = clusters
      .filter((c) => !builtInIds.has(c.id))
      .map((c) => ({
        id: c.id,
        name: c.name,
        displayName: c.displayName,
        description: c.description,
        environment: c.environment,
        mode: c.gateway.mode,
        accessMode: c.gateway.accessMode,
        endpointUrl: c.gateway.endpointUrl,
        wsUrl: c.gateway.wsUrl,
      }));
    window.localStorage.setItem(STORAGE_CLUSTERS_KEY, JSON.stringify(custom));
  } catch {
    // ignore
  }
}
