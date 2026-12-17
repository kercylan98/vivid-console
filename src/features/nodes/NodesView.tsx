import { hasNodeRate } from '@/utils/telemetry';
import { useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  Flame,
  LocateFixed,
  Plus,
  RotateCcw,
  Server,
  Trash2,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { Panel } from '@/components/ui/Panel';
import { SearchInput } from '@/components/ui/SearchInput';
import {
  COORDINATION_KIND_META,
  MEMBER_STATUS_META,
  nodeReachabilityMeta,
} from '@/config/status-meta';
import { useConsole } from '@/store/console-store';
import type { ClusterMemberStatus, ClusterNode } from '@/types/cluster';
import { formatCompactNumber, shortInstanceId } from '@/utils/format';

export function NodesView() {
  const {
    activeCluster,
    selectedNodeId,
    isReadOnly,
    setSelectedNodeId,
    setActiveView,
    setJoinNodeOpen,
    drainNode,
    crashNode,
    recoverNode,
    purgeRemoved,
  } = useConsole();
  const isLive = activeCluster.gateway.mode === 'live';

  const [query, setQuery] = useState('');
  const [dcFilter, setDcFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ClusterMemberStatus>('ALL');

  const dataCenters = useMemo(
    () => Array.from(new Set(activeCluster.nodes.map((n) => n.dataCenter))).sort(),
    [activeCluster.nodes]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeCluster.nodes.filter((n) => {
      if (dcFilter !== 'ALL' && n.dataCenter !== dcFilter) return false;
      if (statusFilter !== 'ALL' && n.status !== statusFilter) return false;
      if (!q) return true;
      return (
        n.name.toLowerCase().includes(q) ||
        n.address.toLowerCase().includes(q) ||
        n.id.toLowerCase().includes(q) ||
        n.dataCenter.toLowerCase().includes(q)
      );
    });
  }, [activeCluster.nodes, query, dcFilter, statusFilter]);

  const removedCount = activeCluster.nodes.filter((n) => n.status === 'REMOVED').length;

  const columns: DataColumn<ClusterNode>[] = [
    {
      key: 'node',
      header: '节点实例 / 广告地址',
      render: (node) => (
        <div>
          <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--text-primary)' }}>
            <span>{node.name}</span>
            {node.isSeed && <Badge tone="gold">Seed</Badge>}
          </div>
          <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {node.address} · {shortInstanceId(node.id)}
          </div>
        </div>
      ),
    },
    {
      key: 'dc',
      header: '机房 (DataCenter)',
      render: (node) => (
        <div>
          <div className="font-mono-tabular font-medium" style={{ color: 'var(--text-primary)' }}>
            {node.dataCenter}
          </div>
          <div className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            vivid {node.version} · rev v{node.revision}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: '成员生命周期',
      render: (node) => {
        const meta = MEMBER_STATUS_META[node.status];
        return (
          <Badge tone={meta.tone} dot pulse={node.status === 'LEAVING' || node.status === 'JOINING'} mono>
            {meta.shortLabel}
          </Badge>
        );
      },
    },
    {
      key: 'reachability',
      header: '本地可达性',
      render: (node) => {
        const meta = nodeReachabilityMeta(node, activeCluster.localNodeId);
        return (
          <div className="flex flex-col gap-0.5" title={meta.description}>
            <Badge tone={meta.tone} dot mono>
              {meta.shortLabel}
            </Badge>
            <span className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              RTT {node.remoting.rttMs} ms
            </span>
          </div>
        );
      },
    },
    {
      key: 'role',
      header: '协调角色',
      render: (node) => {
        const meta = COORDINATION_KIND_META[node.coordinationKind];
        return (
          <Badge tone={meta.tone}>
            {meta.shortLabel}
            {node.coordinationNodeId ? ` #${node.coordinationNodeId}` : ''}
          </Badge>
        );
      },
    },
    {
      key: 'actors',
      header: '虚拟体 / Actor',
      align: 'right',
      render: (node) => {
        const vaCount = activeCluster.virtualActors.filter((va) => va.ownerNodeId === node.id).length;
        return (
          <div className="font-mono-tabular">
            <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
              {vaCount} 虚拟体
            </div>
            <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
              {node.runtime.sampledAt || activeCluster.gateway.mode !== 'live' ? node.runtime.aliveActors : '未知'} 物理 Actor
            </div>
          </div>
        );
      },
    },
    {
      key: 'load',
      header: '内部消息 / 堆',
      align: 'right',
      render: (node) => (
        <div className="font-mono-tabular">
          <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
            {!hasNodeRate(node, activeCluster.gateway.mode === 'live') ? '未观测' : `${formatCompactNumber(node.runtime.internalActorProcessedPerSec)}/s`}
          </div>
          <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
            {node.runtime.sampledAt || activeCluster.gateway.mode !== 'live' ? node.runtime.memoryUsedMB : '未知'} / {node.runtime.memoryLimitMB || '未知'} MiB
          </div>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      render: (node) => {
        const healthy = node.status === 'UP' && node.reachability !== 'UNREACHABLE';
        const recoverable = node.status === 'REMOVED' || node.reachability === 'UNREACHABLE';
        return (
          <div
            className="flex items-center justify-end gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            <Button
              size="xs"
              variant="ghost"
              title="在拓扑画布中聚焦该节点"
              icon={<LocateFixed className="h-3.5 w-3.5" />}
              onClick={() => {
                setSelectedNodeId(node.id);
                setActiveView('topology');
              }}
            />
            {healthy && !isReadOnly && (
              <>
                <Button
                  size="xs"
                  variant="warning"
                  icon={<ArrowRightLeft className="h-3 w-3" />}
                  onClick={() => drainNode(node.id)}
                >
                  排空
                </Button>
                {!isLive && (
                  <Button
                    size="xs"
                    variant="danger"
                    icon={<Flame className="h-3 w-3" />}
                    onClick={() => crashNode(node.id)}
                  >
                    失联
                  </Button>
                )}
              </>
            )}
            {recoverable && !isReadOnly && !isLive && (
              <Button
                size="xs"
                variant="primary"
                icon={<RotateCcw className="h-3 w-3" />}
                onClick={() => recoverNode(node.id)}
              >
                重连
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col p-4">
      <Panel
        className="min-h-0 flex-1"
        title={`集群成员与机房视图 · ${activeCluster.displayName}`}
        subtitle="区分 Gossip 成员生命周期 (Status) 与本地直接往返观察 (Reachability)，支持实时排空与成员维护"
        actions={
          <>
            {removedCount > 0 && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={purgeRemoved}
              >
                回收 REMOVED ({removedCount})
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setJoinNodeOpen(true)}
            >
              加入新节点
            </Button>
          </>
        }
        bodyClassName="flex flex-col overflow-hidden"
      >
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="搜索节点名、实例 ID、广告地址或机房…"
            className="w-full max-w-xs"
          />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="按机房筛选"
              value={dcFilter}
              onChange={(e) => setDcFilter(e.target.value)}
              className="font-mono-tabular h-8 rounded-md border px-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="ALL">全部机房 ({dataCenters.length})</option>
              {dataCenters.map((dc) => (
                <option key={dc} value={dc}>
                  {dc}
                </option>
              ))}
            </select>
            <select
              aria-label="按生命周期状态筛选"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ClusterMemberStatus)}
              className="font-mono-tabular h-8 rounded-md border px-2.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="ALL">全部状态</option>
              <option value="UP">UP</option>
              <option value="JOINING">JOINING</option>
              <option value="LEAVING">LEAVING</option>
              <option value="EXITING">EXITING</option>
              <option value="REMOVED">REMOVED</option>
            </select>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          <DataTable
            columns={columns}
            rows={filtered}
            rowKey={(n) => n.id}
            selectedKey={selectedNodeId}
            onRowClick={(n) => setSelectedNodeId(n.id)}
            empty={
              <EmptyState
                icon={<Server className="h-5 w-5" />}
                title="没有符合条件的节点"
                description="请清除筛选条件，或向集群加入新节点。"
              />
            }
          />
        </div>
      </Panel>
    </div>
  );
}
