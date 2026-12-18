import { observationText } from '@/i18n/observation';
import { t } from '@/i18n/locale';
import { useState, type FormEvent } from 'react';
import { CheckCircle2, Eye, KeyRound, PlugZap, ShieldAlert, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { liveGatewayAdapter } from '@/services/gateway/live-adapter';
import { deriveWsUrlFromHttp } from '@/services/gateway/protocol';
import { useAuth } from '@/store/auth-store';
import { useConsole } from '@/store/console-store';
import type { ClusterAccessMode, ManagedCluster } from '@/types/console';

export function AddClusterModal() {
  const { signInWithGatewayToken } = useAuth();
  const { addClusterOpen, setAddClusterOpen, addCluster } = useConsole();
  const [name, setName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [environment, setEnvironment] = useState<ManagedCluster['environment']>('production');
  const [accessMode, setAccessMode] = useState<ClusterAccessMode>('admin');
  const [endpointUrl, setEndpointUrl] = useState('http://127.0.0.1:9443/api/v1');
  const [wsUrl, setWsUrl] = useState('');
  const [authToken, setAuthToken] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const handleTest = async () => {
    if (!endpointUrl.trim()) return;
    setTesting(true);
    setTestResult(null);
    const res = await liveGatewayAdapter.testConnection(endpointUrl, authToken);
    setTesting(false);
    if (res.ok && res.health) {
      setTestResult({
        ok: true,
        text: t('连接成功 · {0} (protocol {1} · rev #{2})', res.health.clusterName, res.health.protocol, res.health.revision),
      });
      if (!name.trim() && res.health.clusterName) {
        setName(res.health.clusterName);
      }
      if (res.health.accessMode === 'readonly') {
        setAccessMode('readonly');
      }
    } else {
      setTestResult({
        ok: false,
        text: t('连接失败：{0}', res.error ?? t('请确认网关地址、CORS 与 Token 配置')),
      });
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) return;
    if (authToken.trim()) {
      const verified = await signInWithGatewayToken(endpointUrl, authToken);
      if (!verified.ok) { setTestResult({ok:false,text:verified.error ?? t('身份验证失败')}); return; }
    }
    addCluster({
      name: cleanName,
      displayName: displayName.trim() || cleanName,
      description: description.trim(),
      environment,
      mode: 'live',
      accessMode,
      endpointUrl: endpointUrl.trim(),
      wsUrl: wsUrl.trim() || deriveWsUrlFromHttp(endpointUrl),
      authToken: authToken.trim() || undefined,
    });
    setName('');
    setDisplayName('');
    setDescription('');
    setAuthToken('');
    setWsUrl('');
    setTestResult(null);
    setAddClusterOpen(false);
  };

  return (
    <Modal
      open={addClusterOpen}
      onClose={() => setAddClusterOpen(false)}
      title={t('接入 Vivid 集群')}
      subtitle={t('对接 Vivid Admin Gateway；数据与操作权限均由服务端提供')}
      maxWidthClass="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={() => setAddClusterOpen(false)}>
             {t('取消')} </Button>
          <Button variant="primary" type="submit" form="add-cluster-form" disabled={!name.trim()}>
             {t('保存并接入')} </Button>
        </>
      }
    >
      <form id="add-cluster-form" onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        {/* Access Mode */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setAccessMode('admin')}
            className="flex items-center gap-2 rounded-md border px-3 py-2 text-left transition-colors"
            style={{
              backgroundColor: accessMode === 'admin' ? 'var(--bg-elevated)' : 'transparent',
              borderColor: accessMode === 'admin' ? 'var(--brand-gold)' : 'var(--border-subtle)',
            }}
          >
            <Wrench className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--brand-gold)' }} />
            <div>
              <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                 {t('运维管理 (Admin)')} </div>
              <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                 {t('允许排空、晋升与共享存储 CAS 写入')} </div>
            </div>
          </button>
          <button
            type="button"
            onClick={() => setAccessMode('readonly')}
            className="flex items-center gap-2 rounded-md border px-3 py-2 text-left transition-colors"
            style={{
              backgroundColor: accessMode === 'readonly' ? 'var(--bg-elevated)' : 'transparent',
              borderColor: accessMode === 'readonly' ? 'var(--status-joining)' : 'var(--border-subtle)',
            }}
          >
            <Eye className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--status-joining)' }} />
            <div>
              <div className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                 {t('公开只读 (Read-Only)')} </div>
              <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                 {t('仅观测拓扑与事件，禁用变更指令')} </div>
            </div>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="cluster-name" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
               {t('逻辑集群名 (ClusterName) *')} </label>
            <input
              id="cluster-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('例如 vivid-prod-01')}
              className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
          <div>
            <label htmlFor="cluster-env" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
               {t('环境标识')} </label>
            <select
              id="cluster-env"
              value={environment}
              onChange={(e) => setEnvironment(e.target.value as ManagedCluster['environment'])}
              className="h-8 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="production">Production</option>
              <option value="staging">Staging</option>
              <option value="development">Development</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="cluster-endpoint" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
             {t('Admin Gateway HTTP 地址')} </label>
          <div className="flex gap-2">
            <input
              id="cluster-endpoint"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://admin.example.com/api/v1"
              className="font-mono-tabular h-8 min-w-0 flex-1 rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            {(
              <Button
                size="sm"
                variant="secondary"
                disabled={testing || !endpointUrl.trim()}
                icon={<PlugZap className="h-3.5 w-3.5" />}
                onClick={handleTest}
              >
                {testing ? t('检测中…') : t('测试连接')}
              </Button>
            )}
          </div>
          {testResult && (
            <div
              className="mt-1.5 flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px]"
              style={{
                backgroundColor: testResult.ok ? 'var(--status-up-bg)' : 'var(--status-error-bg)',
                borderColor: testResult.ok
                  ? 'color-mix(in srgb, var(--status-up) 30%, transparent)'
                  : 'color-mix(in srgb, var(--status-error) 32%, transparent)',
                color: testResult.ok ? 'var(--status-up)' : 'var(--status-error)',
              }}
            >
              {testResult.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>{observationText(testResult.text)}</span>
            </div>
          )}
        </div>

        {(
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="cluster-ws" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
                 {t('WebSocket Stream（可选，默认自动推导）')} </label>
              <input
                id="cluster-ws"
                value={wsUrl}
                onChange={(e) => setWsUrl(e.target.value)}
                placeholder={deriveWsUrlFromHttp(endpointUrl)}
                className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
            <div>
              <label htmlFor="cluster-token" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
                <span className="inline-flex items-center gap-1">
                  <KeyRound className="h-3 w-3" />
                   {t('Bearer Token（可选）')} </span>
              </label>
              <input
                id="cluster-token"
                type="password"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                placeholder={t('只读公开网关可留空')}
                className="font-mono-tabular h-8 w-full rounded-md border px-2.5 outline-none"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="cluster-display" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
               {t('控制台展示名称')} </label>
            <input
              id="cluster-display"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={t('留空则使用逻辑集群名')}
              className="h-8 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
          <div>
            <label htmlFor="cluster-desc" className="mb-1 block font-medium" style={{ color: 'var(--text-secondary)' }}>
               {t('备注说明')} </label>
            <input
              id="cluster-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('集群用途或区域说明')}
              className="h-8 w-full rounded-md border px-2.5 outline-none"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}
