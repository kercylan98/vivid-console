import { useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, Plus, ShieldOff } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';
import type { UserRole } from '@/types/auth';
import { formatRelativeTime } from '@/utils/format';

export function TokensPanel() {
  const { tokens, can, issueToken, revokeToken } = useAuth();
  const { clusters } = useConsole();

  const canManage = can('users:manage');
  const [name, setName] = useState('');
  const [role, setRole] = useState<UserRole>('viewer');
  const [scope, setScope] = useState('*');
  const [ttlDays, setTtlDays] = useState('30');
  const [freshSecret, setFreshSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleIssue = (e: FormEvent) => {
    e.preventDefault();
    if (!canManage || !name.trim()) return;
    const days = Number(ttlDays);
    const created = issueToken({
      name: name.trim(),
      role,
      clusterScopes: [scope],
      ttlDays: Number.isFinite(days) && days > 0 ? days : undefined,
    });
    if (created) {
      setFreshSecret(created.plaintext);
      setCopied(false);
      setName('');
    }
  };

  const handleCopy = async () => {
    if (!freshSecret) return;
    try {
      await navigator.clipboard.writeText(freshSecret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked
    }
  };

  return (
    <Panel
      title="Gateway Bearer API 令牌"
      subtitle="签发带角色与集群范围约束的访问令牌，用于对接 Vivid Admin Gateway 或公开只读大屏"
      bodyClassName="flex flex-col overflow-hidden"
    >
      <form
        onSubmit={handleIssue}
        className="grid shrink-0 grid-cols-1 gap-2 border-b p-3.5 text-xs md:grid-cols-12"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <input
          value={name}
          disabled={!canManage}
          onChange={(e) => setName(e.target.value)}
          placeholder="令牌备注名 (如 anywhere-public-ro)"
          aria-label="令牌备注名"
          className="h-8 rounded-md border px-2.5 outline-none md:col-span-4"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        />
        <select
          value={role}
          disabled={!canManage}
          onChange={(e) => setRole(e.target.value as UserRole)}
          aria-label="令牌角色"
          className="h-8 rounded-md border px-2 outline-none md:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        >
          <option value="viewer">只读观测</option>
          <option value="operator">集群运维</option>
          <option value="super_admin">超级管理员</option>
        </select>
        <select
          value={scope}
          disabled={!canManage}
          onChange={(e) => setScope(e.target.value)}
          aria-label="令牌作用域"
          className="font-mono-tabular h-8 rounded-md border px-2 outline-none md:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        >
          <option value="*">全部集群 (*)</option>
          {clusters.map((c) => (
            <option key={c.id} value={c.name}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={ttlDays}
          disabled={!canManage}
          onChange={(e) => setTtlDays(e.target.value)}
          aria-label="令牌有效期"
          className="h-8 rounded-md border px-2 outline-none md:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        >
          <option value="7">7 天有效</option>
          <option value="30">30 天有效</option>
          <option value="90">90 天有效</option>
          <option value="0">永不过期</option>
        </select>
        <Button
          type="submit"
          size="sm"
          variant="primary"
          className="md:col-span-2"
          disabled={!canManage || !name.trim()}
          icon={<Plus className="h-3.5 w-3.5" />}
        >
          签发令牌
        </Button>
      </form>

      {freshSecret && (
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 text-xs"
          style={{
            backgroundColor: 'var(--status-up-bg)',
            borderColor: 'color-mix(in srgb, var(--status-up) 30%, transparent)',
          }}
        >
          <div className="min-w-0 flex-1">
            <div className="font-semibold" style={{ color: 'var(--status-up)' }}>
              新令牌已签发（仅展示一次，请妥善保存用于 Gateway 配置）：
            </div>
            <code
              className="font-mono-tabular mt-1 block truncate text-[11px]"
              style={{ color: 'var(--text-primary)' }}
            >
              {freshSecret}
            </code>
          </div>
          <Button
            size="xs"
            variant="secondary"
            icon={copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            onClick={handleCopy}
          >
            {copied ? '已复制' : '复制明文'}
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 divide-y overflow-y-auto" style={{ borderColor: 'var(--border-subtle)' }}>
        {tokens.map((tok) => {
          const def = ROLE_DEFINITIONS[tok.role];
          return (
            <div
              key={tok.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              style={{ opacity: tok.revoked ? 0.52 : 1 }}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <KeyRound className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--brand-gold)' }} />
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {tok.name}
                  </span>
                  <Badge tone="removed" mono>
                    {tok.prefix}••••
                  </Badge>
                  <Badge tone={def.tone}>{def.label}</Badge>
                  {tok.revoked && <Badge tone="error">已吊销</Badge>}
                </div>
                <div className="font-mono-tabular mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Scopes: {tok.clusterScopes.join(', ')} · 创建人 {tok.createdBy} · 创建于{' '}
                  {formatRelativeTime(tok.createdAt)}
                  {tok.expiresAt
                    ? ` · 到期 ${new Date(tok.expiresAt).toLocaleDateString('zh-CN')}`
                    : ' · 长期有效'}
                </div>
              </div>

              {canManage && !tok.revoked && (
                <Button
                  size="xs"
                  variant="danger"
                  icon={<ShieldOff className="h-3.5 w-3.5" />}
                  onClick={() => revokeToken(tok.id)}
                >
                  吊销
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
