import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, LogIn, LogOut, Shield, Users } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ROLE_DEFINITIONS } from '@/config/rbac';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';

export function UserMenu() {
  const {
    users,
    currentUser,
    isLiveAuthMode,
    isAuthenticated,
    switchUser,
    signOut,
    setLoginModalOpen,
  } = useAuth();
  const { setActiveView } = useConsole();
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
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

  // Public live deployment guest state: clear read-only guest indicator + explicit Admin Login button
  if (isLiveAuthMode && !isAuthenticated) {
    return (
      <div className="flex items-center gap-1.5">
        <Button
          size="xs"
          variant="primary"
          icon={<LogIn className="h-3.5 w-3.5" />}
          onClick={() => setLoginModalOpen(true)}
          title="使用网关管理员 Bearer Token 完成服务端身份验证"
        >
          管理员登录
        </Button>
      </div>
    );
  }

  const roleDef = ROLE_DEFINITIONS[currentUser.role];
  const initials = currentUser.displayName.slice(0, 1).toUpperCase();

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        className="flex h-8 items-center gap-2 rounded-md border px-2 text-xs transition-colors hover:brightness-110"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: open ? 'var(--brand-gold)' : 'var(--border-subtle)',
          color: 'var(--text-primary)',
        }}
      >
        <span
          className="font-mono-tabular flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold"
          style={{
            backgroundColor: 'var(--brand-gold-subtle)',
            color: 'var(--brand-gold)',
            border: '1px solid var(--border-brand)',
          }}
        >
          {initials}
        </span>
        <span className="hidden max-w-[96px] truncate font-medium lg:inline">
          {currentUser.username}
        </span>
        <Badge tone={roleDef.tone} className="hidden xl:inline-flex">
          {roleDef.label}
        </Badge>
        <ChevronDown className="h-3 w-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-10 z-50 w-72 overflow-hidden rounded-lg border shadow-xl"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-strong)',
          }}
        >
          <div
            className="border-b px-3.5 py-2.5"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                {currentUser.displayName}
              </span>
              <Badge tone={roleDef.tone}>{roleDef.label}</Badge>
            </div>
            <div className="font-mono-tabular mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {currentUser.email} · Scopes: {currentUser.clusterScopes.join(', ')}
            </div>
          </div>

          {!isLiveAuthMode && (
            <div className="px-2 py-1.5">
              <div className="px-2 py-1 text-[10.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
                快速切换测试身份 (本地沙盒 RBAC)
              </div>
              {users
                .filter((u) => u.status === 'active')
                .map((u) => {
                  const def = ROLE_DEFINITIONS[u.role];
                  const selected = u.id === currentUser.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        switchUser(u.id);
                        setOpen(false);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors"
                      style={{
                        backgroundColor: selected ? 'var(--brand-gold-subtle)' : 'transparent',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                          {u.username}
                        </div>
                        <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          {def.label} · {u.clusterScopes.join(', ')}
                        </div>
                      </div>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--brand-gold)' }} />
                      )}
                    </button>
                  );
                })}
            </div>
          )}

          <div
            className="grid grid-cols-2 gap-1.5 border-t p-2"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
          >
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setActiveView('users');
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors hover:brightness-110"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <Users className="h-3.5 w-3.5" style={{ color: 'var(--brand-gold)' }} />
              权限矩阵
            </button>
            {isLiveAuthMode ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  signOut();
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors hover:brightness-110"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--status-error)',
                }}
              >
                <LogOut className="h-3.5 w-3.5" />
                退出登录
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setLoginModalOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors hover:brightness-110"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <LogIn className="h-3.5 w-3.5" />
                登录切换
              </button>
            )}
          </div>
          <div
            className="flex items-center gap-1.5 border-t px-3 py-1.5 text-[10.5px]"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            <Shield className="h-3 w-3 shrink-0" />
            <span>所有写操作均由服务端 Gateway 校验权限</span>
          </div>
        </div>
      )}
    </div>
  );
}
