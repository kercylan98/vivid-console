import { observationText } from '@/i18n/observation';
import { t } from '@/i18n/locale';
import { useState, type FormEvent } from 'react';
import { KeyRound, Lock } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';

export function LoginModal() {
  const {
    loginModalOpen,
    setLoginModalOpen,
    signInWithGatewayToken,
  } = useAuth();
  const { activeCluster } = useConsole();

  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLiveTokenSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim()) {
      setError(t('请输入访问凭据'));
      return;
    }
    setSubmitting(true);
    setError(null);
    const res = await signInWithGatewayToken(activeCluster.gateway.endpointUrl, token);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error ?? t('认证失败'));
      return;
    }
    setToken('');
    setLoginModalOpen(false);
  };

  return (
      <Modal
        open={loginModalOpen}
        onClose={() => {
          setError(null);
          setLoginModalOpen(false);
        }}
        title={t('Vivid Admin Gateway 访问认证')}
        subtitle={t('凭据将直接发往后端网关 /api/v1/auth/me 完成服务端身份与权限校验，不存储在 localStorage')}
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="ghost" onClick={() => setLoginModalOpen(false)}>
               {t('取消')} </Button>
            <Button
              variant="primary"
              type="submit"
              form="vivid-live-login-form"
              disabled={!token.trim() || submitting}
            >
              {submitting ? t('验证中…') : t('验证并登录')}
            </Button>
          </>
        }
      >
        <form id="vivid-live-login-form" onSubmit={(e) => void handleLiveTokenSubmit(e)} className="space-y-3.5 text-xs">
          <div
            className="flex items-start gap-2.5 rounded-lg border p-3 text-[11px] leading-relaxed"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--brand-gold)' }} />
            <div>
               {t('公开只读网关可以以')} <strong style={{ color: 'var(--text-primary)' }}> {t('只读访客')} </strong> {t('身份开放观测；所有写接口（排空、归属撤销、Raft 变更、存储写入）均由服务端强制校验权限并受限流保护。')} </div>
          </div>

          <div>
            <label className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
               {t('当前验证网关端点')} </label>
            <div
              className="font-mono-tabular truncate rounded-md border px-2.5 py-2 text-[11px]"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-muted)',
              }}
            >
              {activeCluster.gateway.endpointUrl}/auth/me
            </div>
          </div>

          <div>
            <label htmlFor="login-bearer-token" className="mb-1 flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-secondary)' }}>
              <KeyRound className="h-3.5 w-3.5" style={{ color: 'var(--brand-gold)' }} />
               {t('访问 Bearer Token')} </label>
            <input
              id="login-bearer-token"
              type="password"
              required
              autoFocus
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setError(null);
              }}
              placeholder={t('输入 VIVID_GATEWAY_ADMIN_TOKEN')}
              className="font-mono-tabular h-9 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          {error && (
            <div
              className="rounded-md border px-3 py-2 text-[11px]"
              style={{
                backgroundColor: 'var(--status-error-bg)',
                borderColor: 'color-mix(in srgb, var(--status-error) 35%, transparent)',
                color: 'var(--status-error)',
              }}
            >
              {observationText(error)}
            </div>
          )}
        </form>
      </Modal>
    );
}
