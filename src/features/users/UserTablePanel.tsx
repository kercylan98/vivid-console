import { useState, type FormEvent } from 'react';
import { Ban, CheckCircle2, Plus, Trash2, UserCheck } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Panel } from '@/components/ui/Panel';
import { ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';
import type { UserRole } from '@/types/auth';
import { formatRelativeTime } from '@/utils/format';

export function UserTablePanel() {
  const {
    users,
    currentUser,
    can,
    createUser,
    updateUserRole,
    updateUserScopes,
    toggleUserStatus,
    deleteUser,
    switchUser,
  } = useAuth();
  const { clusters } = useConsole();

  const canManage = can('users:manage');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('operator');
  const [scopeInput, setScopeInput] = useState('*');
  const [error, setError] = useState<string | null>(null);

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    const scopes = scopeInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const res = createUser({
      username,
      displayName,
      email,
      role,
      clusterScopes: scopes.length > 0 ? scopes : ['*'],
    });
    if (!res.ok) {
      setError(res.error ?? '创建失败');
      return;
    }
    setError(null);
    setUsername('');
    setDisplayName('');
    setEmail('');
    setScopeInput('*');
  };

  return (
    <Panel
      title="成员账号与角色作用域"
      subtitle="按角色 (Super Admin / Operator / Viewer) 与集群作用域 (ClusterName 或 *) 控制读写权限"
      bodyClassName="flex flex-col overflow-hidden"
    >
      {/* Inline create user bar (Super Admin only) */}
      <form
        onSubmit={handleCreate}
        className="grid shrink-0 grid-cols-1 gap-2 border-b p-3.5 text-xs md:grid-cols-12"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <input
          value={username}
          onChange={(e) => {
            setUsername(e.target.value);
            setError(null);
          }}
          disabled={!canManage}
          placeholder="用户名 *"
          aria-label="新用户名"
          className="font-mono-tabular h-8 rounded-md border px-2.5 outline-none md:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        />
        <input
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          disabled={!canManage}
          placeholder="显示名称"
          aria-label="显示名称"
          className="h-8 rounded-md border px-2.5 outline-none md:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        />
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={!canManage}
          placeholder="邮箱 (可选)"
          aria-label="邮箱"
          className="font-mono-tabular h-8 rounded-md border px-2.5 outline-none md:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        />
        <select
          value={role}
          disabled={!canManage}
          onChange={(e) => setRole(e.target.value as UserRole)}
          aria-label="角色"
          className="h-8 rounded-md border px-2 outline-none md:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        >
          <option value="super_admin">超级管理员</option>
          <option value="operator">集群运维</option>
          <option value="viewer">只读观测</option>
        </select>
        <input
          value={scopeInput}
          disabled={!canManage}
          onChange={(e) => setScopeInput(e.target.value)}
          placeholder="* 或集群名逗号分隔"
          aria-label="授权集群范围"
          title={`可用集群：${clusters.map((c) => c.name).join(', ')}`}
          className="font-mono-tabular h-8 rounded-md border px-2.5 outline-none md:col-span-2"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
        />
        <Button
          type="submit"
          size="sm"
          variant="primary"
          className="md:col-span-2"
          disabled={!canManage || !username.trim()}
          icon={<Plus className="h-3.5 w-3.5" />}
        >
          添加成员
        </Button>
        {error && (
          <div className="text-[11px] md:col-span-12" style={{ color: 'var(--status-error)' }}>
            {error}
          </div>
        )}
      </form>

      {/* Users list */}
      <div className="min-h-0 flex-1 divide-y overflow-y-auto" style={{ borderColor: 'var(--border-subtle)' }}>
        {users.map((u) => {
          const isSelf = u.id === currentUser.id;
          const def = ROLE_DEFINITIONS[u.role];
          return (
            <div
              key={u.id}
              className="flex flex-col justify-between gap-3 px-4 py-3 text-xs lg:flex-row lg:items-center"
              style={{
                backgroundColor: isSelf ? 'var(--brand-gold-subtle)' : 'transparent',
                opacity: u.status === 'disabled' ? 0.58 : 1,
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono-tabular font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {u.username}
                  </span>
                  <span style={{ color: 'var(--text-secondary)' }}>{u.displayName}</span>
                  <Badge tone={def.tone}>{def.label}</Badge>
                  <Badge tone={u.status === 'active' ? 'up' : 'error'} dot>
                    {u.status === 'active' ? '活跃' : '已禁用'}
                  </Badge>
                  {isSelf && <Badge tone="gold">当前会话</Badge>}
                </div>
                <div className="font-mono-tabular mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <span>{u.email}</span>
                  <span>·</span>
                  <span>Scopes: {u.clusterScopes.join(', ')}</span>
                  <span>·</span>
                  <span>最近登录 {formatRelativeTime(u.lastLoginAt)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {canManage && (
                  <>
                    <select
                      aria-label={`修改 ${u.username} 角色`}
                      value={u.role}
                      onChange={(e) => updateUserRole(u.id, e.target.value as UserRole)}
                      className="h-7 rounded-md border px-2 text-[11px] outline-none"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <option value="super_admin">超级管理员</option>
                      <option value="operator">集群运维</option>
                      <option value="viewer">只读观测</option>
                    </select>
                    <select
                      aria-label={`修改 ${u.username} 集群范围`}
                      value={u.clusterScopes.includes('*') ? '*' : u.clusterScopes[0] ?? '*'}
                      onChange={(e) => updateUserScopes(u.id, [e.target.value])}
                      className="font-mono-tabular h-7 rounded-md border px-2 text-[11px] outline-none"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      <option value="*">全部集群 (*)</option>
                      {clusters.map((c) => (
                        <option key={c.id} value={c.name}>
                          仅 {c.name}
                        </option>
                      ))}
                    </select>
                  </>
                )}

                {!isSelf && u.status === 'active' && (
                  <Button
                    size="xs"
                    variant="secondary"
                    icon={<UserCheck className="h-3 w-3" />}
                    onClick={() => switchUser(u.id)}
                  >
                    切换身份
                  </Button>
                )}

                {canManage && !isSelf && (
                  <>
                    <Button
                      size="xs"
                      variant={u.status === 'active' ? 'warning' : 'secondary'}
                      icon={u.status === 'active' ? <Ban className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
                      onClick={() => toggleUserStatus(u.id)}
                    >
                      {u.status === 'active' ? '禁用' : '启用'}
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={`删除用户 ${u.username}`}
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      onClick={() => deleteUser(u.id)}
                    />
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
