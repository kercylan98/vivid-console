import { clusterLabel } from '@/i18n/cluster';
import { t } from '@/i18n/locale';
import { quorumHealth } from '@/utils/telemetry';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Layers, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { useConsole } from '@/store/console-store';

export function ClusterSwitcher() {
  const {
    clusters,
    activeCluster,
    activeClusterId,
    setActiveClusterId,
    setAddClusterOpen,
    setActiveView,
  } = useConsole();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const upCount = activeCluster.nodes.filter((n) => n.status === 'UP' && n.reachability !== 'UNREACHABLE').length;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex h-8 items-center gap-2 rounded-md border px-2.5 text-xs transition-colors hover:brightness-110"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: open ? 'var(--brand-gold)' : 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full"
          title={activeCluster.gateway.status === 'disconnected' ? t('网关连接中断') : quorumHealth(activeCluster) === null ? t('多数派尚未验证或验证已过期') : quorumHealth(activeCluster) ? t('最近一次多数派读取成功') : t('最近一次多数派读取失败')}
          style={{
            backgroundColor: activeCluster.gateway.status === 'disconnected' || quorumHealth(activeCluster) === false ? 'var(--status-error)' : quorumHealth(activeCluster) === true ? 'var(--status-up)' : 'var(--text-muted)',
          }}
        />
        <span className="font-mono-tabular max-w-[160px] truncate font-semibold">
          {clusterLabel(activeCluster)}
        </span>
        <span className="font-mono-tabular hidden text-[11px] sm:inline" style={{ color: 'var(--text-muted)' }}>
          {upCount}/{activeCluster.nodes.length}
        </span>
        <ChevronDown className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute left-0 top-10 z-50 w-80 overflow-hidden rounded-lg border shadow-xl"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div
            className="flex items-center justify-between border-b px-3 py-2 text-[11px]"
            style={{
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-muted)',
            }}
          >
            <span> {t('受管 Vivid 集群 (')} {clusters.length})</span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setActiveView('fleet');
              }}
              className="inline-flex items-center gap-1 font-medium hover:underline"
              style={{ color: 'var(--brand-gold)' }}
            >
              <Layers className="h-3 w-3" />
               {t('全部管理')} </button>
          </div>

          <div className="max-h-72 overflow-y-auto py-1">
            {clusters.map((cluster) => {
              const selected = cluster.id === activeClusterId;
              const healthy = cluster.nodes.filter(
                (n) => n.status === 'UP' && n.reachability !== 'UNREACHABLE'
              ).length;
              return (
                <button
                  key={cluster.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    setActiveClusterId(cluster.id);
                    setOpen(false);
                  }}
                  className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left transition-colors"
                  style={{
                    backgroundColor: selected ? 'var(--brand-gold-subtle)' : 'transparent',
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="font-mono-tabular truncate text-xs font-semibold"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {clusterLabel(cluster)}
                      </span>
                      <Badge tone={cluster.gateway.mode === 'live' ? 'up' : 'gold'} mono>
                        LIVE
                      </Badge>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      <span className="font-mono-tabular">{healthy}/{cluster.nodes.length}  {t('节点')} </span>
                      <span>·</span>
                      <span className="font-mono-tabular">{cluster.virtualActors.length}  {t('虚拟体')} </span>
                      <span>·</span>
                      <span>{quorumHealth(cluster) === null ? t('多数派未验证') : quorumHealth(cluster) ? t('多数派正常') : t('多数派降级')}</span>
                    </div>
                  </div>
                  {selected && (
                    <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--brand-gold)' }} />
                  )}
                </button>
              );
            })}
          </div>

          <div
            className="border-t p-2"
            style={{
              borderColor: 'var(--border-subtle)',
              backgroundColor: 'var(--bg-elevated)',
            }}
          >
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setAddClusterOpen(true);
              }}
              className="flex w-full items-center justify-center gap-1.5 rounded-md border py-1.5 text-xs font-medium transition-colors hover:brightness-110"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-brand)',
                color: 'var(--brand-gold)',
              }}
            >
              <Plus className="h-3.5 w-3.5" />
               {t('接入新 Vivid 集群')} </button>
          </div>
        </div>
      )}
    </div>
  );
}
