import { useMemo, useState } from 'react';
import { ArrowRightLeft, Box, Network, Send } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { Panel } from '@/components/ui/Panel';
import { SearchInput } from '@/components/ui/SearchInput';
import { VIRTUAL_ACTOR_STATUS_META } from '@/config/status-meta';
import { useConsole } from '@/store/console-store';
import type { VirtualActorRecord, VirtualActorStatus } from '@/types/virtual-actor';
import { formatBytes, formatCompactNumber, formatRelativeTime } from '@/utils/format';

const MAX_SNAPSHOT_BYTES = 64 * 1024; // Vivid virtual-actor.mdx 64 KiB cap

export function VirtualActorsView() {
  const {
    activeCluster,
    isReadOnly,
    invokeActor,
    migrateActor,
    setSelectedNodeId,
    setActiveView,
  } = useConsole();

  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | VirtualActorStatus>('ALL');

  const kinds = useMemo(
    () => Array.from(new Set(activeCluster.virtualActors.map((va) => va.kind))).sort(),
    [activeCluster.virtualActors]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeCluster.virtualActors.filter((va) => {
      if (kindFilter !== 'ALL' && va.kind !== kindFilter) return false;
      if (statusFilter !== 'ALL' && va.status !== statusFilter) return false;
      if (!q) return true;
      return (
        va.id.toLowerCase().includes(q) ||
        va.stateSummary.toLowerCase().includes(q) ||
        (va.preferredDataCenter ?? '').toLowerCase().includes(q)
      );
    });
  }, [activeCluster.virtualActors, query, kindFilter, statusFilter]);

  const nodeById = useMemo(
    () => new Map(activeCluster.nodes.map((n) => [n.id, n])),
    [activeCluster.nodes]
  );

  const columns: DataColumn<VirtualActorRecord>[] = [
    {
      key: 'id',
      header: 'VirtualRef(kind, name)',
      render: (va) => (
        <div className="max-w-[230px]">
          <div className="font-mono-tabular truncate font-semibold" style={{ color: 'var(--text-primary)' }}>
            {va.id}
          </div>
          <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {va.stateSummary}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: '归属状态',
      render: (va) => {
        const meta = VIRTUAL_ACTOR_STATUS_META[va.status];
        return (
          <Badge tone={meta.tone} dot pulse={va.status === 'MIGRATING' || va.status === 'FENCING'} mono>
            {meta.shortLabel}
          </Badge>
        );
      },
    },
    {
      key: 'owner',
      header: '当前托管节点',
      render: (va) => {
        const owner = va.ownerNodeId ? nodeById.get(va.ownerNodeId) : undefined;
        return (
          <div className="max-w-[190px]">
            {owner ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedNodeId(owner.id);
                  setActiveView('topology');
                }}
                className="font-mono-tabular block truncate font-medium hover:underline"
                style={{ color: 'var(--brand-gold)' }}
              >
                {owner.name} ({owner.dataCenter})
              </button>
            ) : (
              <span style={{ color: 'var(--text-muted)' }}>已钝化</span>
            )}
            <div className="font-mono-tabular mt-0.5 truncate text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {va.preferredDataCenter ? `优先 ${va.preferredDataCenter}` : '自动发现'}
            </div>
          </div>
        );
      },
    },
    {
      key: 'gen',
      header: '代次',
      align: 'center',
      render: (va) => (
        <Badge tone="gold" mono>
          Gen {va.generation}
        </Badge>
      ),
    },
    {
      key: 'snapshot',
      header: '快照 (64 KiB)',
      render: (va) => {
        const pct = Math.min(100, Math.round((va.snapshotBytes / MAX_SNAPSHOT_BYTES) * 100));
        return (
          <div className="w-24">
            <div className="font-mono-tabular flex justify-between text-[11px]">
              <span style={{ color: 'var(--text-primary)' }}>{formatBytes(va.snapshotBytes)}</span>
              <span style={{ color: 'var(--text-muted)' }}>{pct}%</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--bg-subtle)' }}>
              <div
                className="h-full rounded-full"
                style={{
                  width: `${Math.max(4, pct)}%`,
                  backgroundColor: pct > 80 ? 'var(--status-error)' : 'var(--brand-gold)',
                }}
              />
            </div>
          </div>
        );
      },
    },
    {
      key: 'traffic',
      header: '消息数',
      align: 'right',
      render: (va) => (
        <div className="font-mono-tabular">
          <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            {formatCompactNumber(va.messageCount)}
          </div>
          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {formatRelativeTime(va.lastActiveAt)}
          </div>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      render: (va) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            size="xs"
            variant="secondary"
            disabled={isReadOnly || va.status === 'MIGRATING' || va.status === 'FENCING'}
            icon={<Send className="h-3 w-3" />}
            onClick={() => invokeActor(va.id)}
          >
            {va.status === 'PASSIVATED' ? '唤醒' : 'Ask'}
          </Button>
          <Button
            size="xs"
            variant="warning"
            disabled={isReadOnly || va.status !== 'ACTIVE'}
            icon={<ArrowRightLeft className="h-3 w-3" />}
            onClick={() => migrateActor(va.id)}
          >
            迁徙
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-4">
      {/* Live in-flight migrations banner */}
      {activeCluster.activeFlights.length > 0 && (
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--status-leaving-bg)',
            borderColor: 'color-mix(in srgb, var(--status-leaving) 35%, transparent)',
          }}
        >
          <div className="flex items-center gap-2 font-medium" style={{ color: 'var(--status-leaving)' }}>
            <ArrowRightLeft className="h-4 w-4 shrink-0" />
            <span>
              当前有 {activeCluster.activeFlights.length} 个虚拟 Actor 正在跨节点迁移快照：
              {activeCluster.activeFlights
                .map((f) => `${f.actorId} (Gen ${f.previousGeneration}→${f.nextGeneration})`)
                .join(' · ')}
            </span>
          </div>
          <Button
            size="xs"
            variant="secondary"
            icon={<Network className="h-3.5 w-3.5" />}
            onClick={() => setActiveView('topology')}
          >
            前往拓扑查看轨迹
          </Button>
        </div>
      )}

      <Panel
        className="min-h-0 flex-1"
        title={`虚拟 Actor 归属与快照 · ${activeCluster.displayName}`}
        subtitle="基于多数派归属表与 OnRestoreVirtualState 快照实现代次隔离与故障自动接管"
        bodyClassName="flex flex-col overflow-hidden"
      >
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="搜索 kind/name、状态摘要或优先机房…"
            className="w-full max-w-xs"
          />
          <div className="flex items-center gap-2">
            <select
              aria-label="按 Kind 筛选"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
              className="font-mono-tabular h-8 rounded-md border px-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="ALL">全部 Kind ({kinds.length})</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
            <select
              aria-label="按归属状态筛选"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | VirtualActorStatus)}
              className="font-mono-tabular h-8 rounded-md border px-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="ALL">全部状态</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="MIGRATING">MIGRATING</option>
              <option value="FENCING">FENCING</option>
              <option value="PASSIVATED">PASSIVATED</option>
            </select>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          <DataTable
            columns={columns}
            rows={filtered}
            rowKey={(va) => va.id}
            empty={
              <EmptyState
                icon={<Box className="h-5 w-5" />}
                title="没有匹配的虚拟 Actor"
                description="清除筛选条件，或等待业务调用按需激活新的逻辑身份。"
              />
            }
          />
        </div>
      </Panel>
    </div>
  );
}
