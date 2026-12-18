import { t } from '@/i18n/locale';
import {
  Activity,
  Box,
  Database,
  Layers,
  Network,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { CONSOLE_NAV_ITEMS } from '@/config/navigation';
import { useConsole } from '@/store/console-store';
import type { ConsoleViewId } from '@/types/console';

const VIEW_ICON: Record<ConsoleViewId, typeof Network> = {
  topology: Network,
  fleet: Layers,
  nodes: Server,
  'virtual-actors': Box,
  coordination: Database,
  metrics: Activity,
  users: ShieldCheck,
};

export function SidebarNav() {
  const { activeView, setActiveView, clusters, activeCluster } = useConsole();

  const alertCount = activeCluster.nodes.filter(
    (n) => n.reachability === 'UNREACHABLE' || n.status === 'LEAVING' || n.status === 'EXITING'
  ).length;

  return (
    <nav
      aria-label={t('主导航')}
      className="flex w-14 shrink-0 flex-col border-r py-2.5 lg:w-52"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex-1 space-y-1 px-2">
        {CONSOLE_NAV_ITEMS.map((item) => {
          const Icon = VIEW_ICON[item.id];
          const active = activeView === item.id;
          const badgeValue =
            item.id === 'fleet'
              ? clusters.length
              : item.id === 'nodes' && alertCount > 0
                ? alertCount
                : null;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              title={`${item.label} (${item.shortcut}) — ${item.description}`}
              aria-current={active ? 'page' : undefined}
              className="group relative flex w-full items-center justify-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors lg:justify-start"
              style={{
                backgroundColor: active ? 'var(--brand-gold-subtle)' : 'transparent',
                color: active ? 'var(--brand-gold)' : 'var(--text-secondary)',
              }}
            >
              {active && (
                <span
                  className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r"
                  style={{ backgroundColor: 'var(--brand-gold)' }}
                />
              )}
              <Icon className="h-4 w-4 shrink-0" />
              <span className="hidden truncate lg:inline">{item.label}</span>
              {badgeValue !== null && (
                <span
                  className="font-mono-tabular ml-auto hidden rounded px-1.5 py-0.5 text-[10px] leading-none lg:inline"
                  style={{
                    backgroundColor:
                      item.id === 'nodes' && alertCount > 0
                        ? 'var(--status-leaving-bg)'
                        : 'var(--bg-elevated)',
                    color:
                      item.id === 'nodes' && alertCount > 0
                        ? 'var(--status-leaving)'
                        : 'var(--text-muted)',
                  }}
                >
                  {badgeValue}
                </span>
              )}
              {badgeValue === null && (
                <kbd
                  className="font-mono-tabular ml-auto hidden text-[10px] opacity-40 group-hover:opacity-80 lg:inline"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {item.shortcut}
                </kbd>
              )}
            </button>
          );
        })}
      </div>

      {/* Bottom subtle Vivid protocol signature */}
      <div
        className="mt-auto hidden border-t px-3.5 pt-3 text-[11px] lg:block"
        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
      >
        <div className="flex items-center justify-between">
          <span>Vivid Runtime</span>
          <span className="font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
            dev
          </span>
        </div>
        <div className="mt-1 flex items-center justify-between">
          <span> {t('集群协议')} </span>
          <span className="font-mono-tabular" style={{ color: 'var(--text-secondary)' }}>
            Gossip + Raft
          </span>
        </div>
      </div>
    </nav>
  );
}
