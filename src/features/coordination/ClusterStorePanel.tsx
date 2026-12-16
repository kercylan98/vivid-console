import { useMemo, useState, type FormEvent } from 'react';
import { KeyRound, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { useConsole } from '@/store/console-store';
import { formatBytes, formatRelativeTime } from '@/utils/format';

const MAX_STORE_BYTES = 16 * 1024 * 1024; // Vivid store.mdx 16 MiB quota
const MAX_STORE_KEYS = 32_768;

export function ClusterStorePanel() {
  const { activeCluster, isReadOnly, upsertStore, deleteStore } = useConsole();
  const [nsFilter, setNsFilter] = useState('ALL');
  const [namespace, setNamespace] = useState('config');
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');

  const namespaces = useMemo(
    () => Array.from(new Set(activeCluster.storeRecords.map((r) => r.namespace))).sort(),
    [activeCluster.storeRecords]
  );

  const visibleRecords = useMemo(
    () =>
      activeCluster.storeRecords.filter((r) => nsFilter === 'ALL' || r.namespace === nsFilter),
    [activeCluster.storeRecords, nsFilter]
  );

  const totalBytes = activeCluster.storeRecords.reduce((s, r) => s + r.sizeBytes, 0);

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!namespace.trim() || !key.trim() || !activeCluster.coordination.quorumHealthy) return;
    upsertStore(namespace.trim(), key.trim(), value);
    setKey('');
    setValue('');
  };

  return (
    <Panel
      title="集群强一致 KV 存储 (Cluster().Store)"
      subtitle="按命名空间执行 Create / CompareAndSwap / Delete，所有写入均需多数派提交"
      actions={
        <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--text-muted)' }}>
          {activeCluster.storeRecords.length}/{MAX_STORE_KEYS.toLocaleString()} 条 · {formatBytes(totalBytes)} /{' '}
          {formatBytes(MAX_STORE_BYTES)}
        </span>
      }
      bodyClassName="flex flex-col overflow-hidden"
    >
      {/* Quick CAS write form */}
      <form
        onSubmit={handleSave}
        className="grid shrink-0 grid-cols-1 gap-2 border-b p-3.5 text-xs sm:grid-cols-12"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <input
          value={namespace}
          onChange={(e) => setNamespace(e.target.value)}
          placeholder="namespace"
          aria-label="命名空间"
          className="font-mono-tabular h-8 rounded-md border px-2.5 outline-none sm:col-span-2"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        />
        <input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="key (如 rooms/1001)"
          aria-label="键名"
          className="font-mono-tabular h-8 rounded-md border px-2.5 outline-none sm:col-span-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        />
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder='value (如 {"status":"started"})'
          aria-label="值"
          className="font-mono-tabular h-8 rounded-md border px-2.5 outline-none sm:col-span-5"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-primary)',
          }}
        />
        <Button
          type="submit"
          size="sm"
          variant="primary"
          className="sm:col-span-2"
          disabled={isReadOnly || !key.trim() || !activeCluster.coordination.quorumHealthy}
          icon={<Plus className="h-3.5 w-3.5" />}
        >
          CAS 写入
        </Button>
      </form>

      {/* Namespace filter pills */}
      <div
        className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3.5 py-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        {['ALL', ...namespaces].map((ns) => (
          <button
            key={ns}
            type="button"
            onClick={() => setNsFilter(ns)}
            className="font-mono-tabular rounded-md border px-2 py-0.5 text-[11px] transition-colors"
            style={{
              backgroundColor: nsFilter === ns ? 'var(--brand-gold-subtle)' : 'var(--bg-elevated)',
              borderColor: nsFilter === ns ? 'var(--brand-gold)' : 'var(--border-subtle)',
              color: nsFilter === ns ? 'var(--brand-gold)' : 'var(--text-secondary)',
            }}
          >
            {ns === 'ALL' ? '全部命名空间' : ns}
          </button>
        ))}
      </div>

      {/* Records list */}
      <div className="min-h-0 flex-1 divide-y overflow-y-auto" style={{ borderColor: 'var(--border-subtle)' }}>
        {visibleRecords.map((rec) => (
          <div
            key={`${rec.namespace}/${rec.key}`}
            className="flex items-start justify-between gap-3 px-4 py-3 text-xs"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <KeyRound className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--brand-gold)' }} />
                <span className="font-mono-tabular font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {rec.namespace}/{rec.key}
                </span>
                <Badge tone="gold" mono>
                  rev {rec.revision}
                </Badge>
                <span className="font-mono-tabular text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  {formatBytes(rec.sizeBytes)} · {formatRelativeTime(rec.updatedAt)}
                </span>
              </div>
              <pre
                className="font-mono-tabular mt-1.5 overflow-x-auto rounded border px-2.5 py-1.5 text-[11px]"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                {rec.value}
              </pre>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="xs"
                variant="secondary"
                onClick={() => {
                  setNamespace(rec.namespace);
                  setKey(rec.key);
                  setValue(rec.value);
                }}
              >
                编辑
              </Button>
              <Button
                size="xs"
                variant="ghost"
                disabled={isReadOnly || !activeCluster.coordination.quorumHealthy}
                aria-label={`删除 ${rec.namespace}/${rec.key}`}
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => deleteStore(rec.namespace, rec.key)}
              />
            </div>
          </div>
        ))}
      </div>
    </Panel>
  );
}
