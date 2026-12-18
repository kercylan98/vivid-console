import { clusterDescription, clusterLabel } from '@/i18n/cluster';
import { t, getLocale } from '@/i18n/locale';
import { internalProcessing, quorumHealth } from '@/utils/telemetry';
import { useMemo, useState } from 'react';
import {
  Activity,
  Box,
  Database,
  Layers,
  Network,
  Plus,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { MetricChip } from '@/components/ui/MetricChip';
import { Panel } from '@/components/ui/Panel';
import { SearchInput } from '@/components/ui/SearchInput';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';
import type { ManagedCluster } from '@/types/console';
import { formatCompactNumber } from '@/utils/format';

export function FleetView() {
  const { can } = useAuth();
  const {
    clusters,
    activeClusterId,
    setActiveClusterId,
    setActiveView,
    setAddClusterOpen,
    removeCluster,
  } = useConsole();
  const canManageClusters = can('cluster:manage');

  const [query, setQuery] = useState('');
  const [envFilter, setEnvFilter] = useState<'all' | ManagedCluster['environment']>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clusters.filter((c) => {
      if (envFilter !== 'all' && c.environment !== envFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        clusterLabel(c).toLowerCase().includes(q) ||
        c.gateway.endpointUrl.toLowerCase().includes(q)
      );
    });
  }, [clusters, query, envFilter, getLocale()]);

  const totals = useMemo(() => {
    let upNodes = 0;
    let totalNodes = 0;
    let totalActors = 0;
    let totalMsg = 0;
    let healthyQuorums = 0;
    let unknownQuorums = 0;

    for (const c of clusters) {
      totalNodes += c.nodes.length;
      upNodes += c.nodes.filter((n) => n.status === 'UP' && n.reachability !== 'UNREACHABLE').length;
      totalActors += c.virtualActors.length;
      totalMsg += internalProcessing(c).value;
      if (quorumHealth(c)) healthyQuorums += 1;
      if (quorumHealth(c) === null) unknownQuorums += 1;
    }
    return { upNodes, totalNodes, totalActors, totalMsg, healthyQuorums, unknownQuorums };
  }, [clusters, getLocale()]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Fleet aggregate KPI strip */}
      <div
        className="grid shrink-0 grid-cols-2 border-b lg:grid-cols-4"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <MetricChip
          label={t('受管集群总数')}
          value={clusters.length}
          subvalue={t('{0} 已验证正常 · {1} 未验证', totals.healthyQuorums, totals.unknownQuorums)}
          accent="var(--brand-gold)"
          icon={<Layers className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label={t('全局在线节点')}
          value={`${totals.upNodes}/${totals.totalNodes}`}
          accent="var(--status-up)"
          icon={<Server className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label={t('登记虚拟 Actor')}
          value={totals.totalActors}
          icon={<Box className="h-3.5 w-3.5" />}
        />
        <MetricChip
          label={t('内部 Actor 总处理')}
          value={clusters.some(c=>internalProcessing(c).observed>0) ? t('{0}/s（已采集节点）', formatCompactNumber(totals.totalMsg)) : t('未观测')}
          accent="var(--flow-business)"
          icon={<Activity className="h-3.5 w-3.5" />}
        />
      </div>

      {/* Main content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <Panel
          title={t('多集群管理')}
          subtitle={t('统一管理多个独立的 Vivid 逻辑集群，支持随时接入真实 Admin Gateway 或切换活跃上下文')}
          actions={
            <Button
              variant="primary"
              size="sm"
              disabled={!canManageClusters}
              title={canManageClusters ? t('接入一个新的 Vivid Admin Gateway') : t('仅管理员或运维角色可变更受管集群列表')}
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setAddClusterOpen(true)}
            >
               {t('接入新集群')} </Button>
          }
        >
          {/* Filters */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder={t('按集群名称或 Gateway 地址搜索…')}
              className="w-full max-w-xs"
            />
            <div className="flex items-center gap-1.5 text-xs">
              {(['all', 'production', 'staging', 'development'] as const).map((env) => (
                <button
                  key={env}
                  type="button"
                  onClick={() => setEnvFilter(env)}
                  className="rounded-md border px-2.5 py-1 text-[11px] font-medium capitalize transition-colors"
                  style={{
                    backgroundColor: envFilter === env ? 'var(--brand-gold-subtle)' : 'var(--bg-elevated)',
                    borderColor: envFilter === env ? 'var(--brand-gold)' : 'var(--border-subtle)',
                    color: envFilter === env ? 'var(--brand-gold)' : 'var(--text-secondary)',
                  }}
                >
                  {env === 'all' ? t('全部环境') : env}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<Layers className="h-5 w-5" />}
              title={t('没有匹配的集群')}
              description={t('调整搜索条件，或点击右上角接入一个新的 Vivid 集群。')}
            />
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {filtered.map((cluster) => {
                const isActive = cluster.id === activeClusterId;
                const upCount = cluster.nodes.filter(
                  (n) => n.status === 'UP' && n.reachability !== 'UNREACHABLE'
                ).length;
                const dcs = Array.from(new Set(cluster.nodes.map((n) => n.dataCenter)));
                const msgRate = internalProcessing(cluster).value;

                return (
                  <div
                    key={cluster.id}
                    className="flex flex-col justify-between gap-4 px-4 py-4 transition-colors lg:flex-row lg:items-center"
                    style={{
                      backgroundColor: isActive ? 'var(--brand-gold-subtle)' : 'transparent',
                    }}
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {clusterLabel(cluster)}
                        </span>
                        <Badge tone={cluster.gateway.mode === 'live' ? 'up' : 'gold'} mono>
                          LIVE
                        </Badge>
                        <Badge tone="removed" mono>
                          {cluster.environment}
                        </Badge>
                        {cluster.gateway.tlsVerified && (
                          <Badge tone="up">
                            <ShieldCheck className="h-3 w-3" />
                            mTLS
                          </Badge>
                        )}
                        {isActive && <Badge tone="gold"> {t('当前活跃')} </Badge>}
                      </div>

                      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                        {clusterDescription(cluster)}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        <span className="font-mono-tabular">ClusterName: {cluster.name}</span>
                        <span className="font-mono-tabular">Gateway: {cluster.gateway.endpointUrl}</span>
                        <span className="font-mono-tabular">DataCenters: {dcs.join(', ')}</span>
                      </div>
                    </div>

                    {/* Right metrics + actions */}
                    <div className="flex flex-wrap items-center gap-4">
                      <div className="grid grid-cols-3 gap-4 text-right text-xs">
                        <div>
                          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                             {t('在线节点')} </div>
                          <div className="font-mono-tabular font-semibold" style={{ color: 'var(--text-primary)' }}>
                            {upCount}/{cluster.nodes.length}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                             {t('Raft 多数派')} </div>
                          <div
                            className="font-mono-tabular inline-flex items-center gap-1 font-semibold"
                            style={{
                              color: quorumHealth(cluster) === null ? 'var(--text-muted)' : quorumHealth(cluster)
                                ? 'var(--status-up)'
                                : 'var(--status-error)',
                            }}
                          >
                            <Database className="h-3 w-3" />
                            T{cluster.coordination.term}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                             {t('内部消息处理')} </div>
                          <div className="font-mono-tabular font-semibold" style={{ color: 'var(--flow-business)' }}>
                            {internalProcessing(cluster).observed ? t('{0}/s · {1}/{2}节点', formatCompactNumber(msgRate), internalProcessing(cluster).observed, cluster.nodes.length) : t('未观测')}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          size="xs"
                          variant={isActive ? 'primary' : 'secondary'}
                          icon={<Network className="h-3.5 w-3.5" />}
                          onClick={() => {
                            setActiveClusterId(cluster.id);
                            setActiveView('topology');
                          }}
                        >
                           {t('查看拓扑')} </Button>
                        {clusters.length > 1 && (
                          <Button
                            size="xs"
                            variant="ghost"
                            icon={<Trash2 className="h-3.5 w-3.5" />}
                            aria-label={t('移除集群 {0}', clusterLabel(cluster))}
                            onClick={() => removeCluster(cluster.id)}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
