import { clusterLabel } from '@/i18n/cluster';
import { observationText } from '@/i18n/observation';
import { t, getLocale } from '@/i18n/locale';
import { useMemo, useState } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Panel } from '@/components/ui/Panel';
import { SearchInput } from '@/components/ui/SearchInput';
import { Sparkline } from '@/components/ui/Sparkline';
import { EVENT_TYPE_LABEL, SEVERITY_TONE } from '@/config/status-meta';
import { useConsole } from '@/store/console-store';
import type { EventSeverity } from '@/types/telemetry';
import { formatBytes, formatCompactNumber, formatTimeClock } from '@/utils/format';

export function MetricsView() {
  const { activeCluster } = useConsole();
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState<'all' | EventSeverity>('all');

  const history = activeCluster.metricsHistory;
  const latest = history[history.length - 1];

  const filteredEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeCluster.events.filter((evt) => {
      if (severity !== 'all' && evt.severity !== severity) return false;
      if (!q) return true;
      return (
        observationText(evt.summary).toLowerCase().includes(q) ||
        observationText(evt.detail).toLowerCase().includes(q) ||
        evt.type.toLowerCase().includes(q)
      );
    });
  }, [activeCluster.events, query, severity, getLocale()]);

  const live = activeCluster.gateway.mode === 'live';
  const fresh = latest != null && Date.now() - latest.timestamp <= Math.max(
    5000, activeCluster.gateway.pollIntervalMs * 2, (activeCluster.telemetry?.intervalMs ?? 1600) * 3
  );
  const rateKnown = !live || (fresh && (latest?.rateSampledNodes ?? 0) > 0);
  const sampleKnown = !live || (fresh && (latest?.sampledNodes ?? 0) > 0);
  const rateHistory = history.filter((sample) => !live || (sample.rateSampledNodes ?? 0) > 0);
  const sampledHistory = history.filter((sample) => !live || (sample.sampledNodes ?? 0) > 0);
  const charts = [
    {
      metricName: 'messages_processed_total',
      title: t('内部 Actor 消息处理（含采集）'),
      value: rateKnown ? `${formatCompactNumber(latest?.internalActorProcessedPerSec ?? 0)} /s` : t('未观测'),
      data: rateHistory.map((sample) => sample.internalActorProcessedPerSec),
      color: 'var(--flow-business)',
    },
    {
      metricName: 'remoting_envelop_sent_total',
      title: t('跨节点 Remoting Envelop'),
      value: rateKnown ? `${formatCompactNumber(latest?.remotingEnvelopsPerSec ?? 0)} /s` : t('未观测'),
      data: rateHistory.map((sample) => sample.remotingEnvelopsPerSec),
      color: 'var(--flow-gossip)',
    },
    {
      metricName: 'remoting_bytes_sent_total',
      title: t('Remoting 字节吞吐'),
      value: rateKnown ? `${formatBytes(latest?.remotingBytesPerSec ?? 0)}/s` : t('未观测'),
      data: rateHistory.map((sample) => sample.remotingBytesPerSec),
      color: 'var(--brand-gold)',
    },
    {
      metricName: 'alive_actor_count',
      title: t('集群存活 Actor 数'),
      value: sampleKnown ? String(latest?.aliveActors ?? 0) : t('未观测'),
      data: sampledHistory.map((sample) => sample.aliveActors),
      color: 'var(--status-up)',
    },
    {
      metricName: 'remoting_pending_envelops',
      title: t('出站待发 Envelop 队列'),
      value: sampleKnown ? String(latest?.pendingEnvelops ?? 0) : t('未观测'),
      data: sampledHistory.map((sample) => sample.pendingEnvelops),
      color: 'var(--status-leaving)',
    },
    {
      metricName: 'coordination_storage_duration_seconds',
      title: t('协调存储耗时（未采集时未知）'),
      value: latest?.coordinationLatencyMs == null ? t('未观测') : `${latest.coordinationLatencyMs.toFixed(1)} ms`,
      data: history.flatMap((h) => h.coordinationLatencyMs == null ? [] : [h.coordinationLatencyMs]),
      color: 'var(--brand-gold-soft)',
    },
    {
      metricName: 'business_requests',
      title: t('业务请求（{0}）', latest?.businessScope ?? t('未埋点')),
      value: !rateKnown || latest?.businessRequestsPerSec == null
        ? t('未观测') : `${formatCompactNumber(latest.businessRequestsPerSec)}/s`,
      data: rateHistory.flatMap((sample) => sample.businessRequestsPerSec == null ? [] : [sample.businessRequestsPerSec]),
      color: 'var(--flow-business)',
    },
    {
      metricName: 'admission_rejected',
      title: t('Remoting 准入拒绝'),
      value: !rateKnown || latest?.admissionRejectedPerSec == null
        ? t('未观测') : `${formatCompactNumber(latest.admissionRejectedPerSec)}/s`,
      data: rateHistory.flatMap((sample) => sample.admissionRejectedPerSec == null ? [] : [sample.admissionRejectedPerSec]),
      color: 'var(--status-error)',
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto p-4">
      <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
        {live ? <>
           {t('主动遥测：')} {activeCluster.telemetry?.enabled ? t('开启') : t('关闭或未报告')}  {t('·\r\n          部署探测负载：')} {activeCluster.telemetry?.deploymentWorkloadEnabled ? t('开启（真实请求）') : t('关闭')}  {t('·\r\n          有效速率节点')} {latest?.rateSampledNodes ?? 0}/{latest?.expectedNodes ?? 0}  {t('·\r\n          各节点采样窗口并集')} {latest?.windowStart || '—'}–{latest?.windowEnd || '—'}  {t('ms。\r\n          采集请求计入内部 Actor 与网络计数，业务请求只包含声明的埋点范围。')} </> : t('请连接真实网关后查看观测数据。')}
      </p>
      {/* Live pkg/metrics charts grid */}
      <div className="grid shrink-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {charts.map((chart) => (
          <div
            key={chart.metricName}
            className="rounded-lg border p-3.5"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  {chart.title}
                </div>
                <div className="font-mono-tabular mt-0.5 break-all text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  {chart.metricName}
                </div>
              </div>
              <span className="font-mono-tabular shrink-0 whitespace-nowrap text-sm font-bold" style={{ color: chart.color }}>
                {chart.value}
              </span>
            </div>
            <div className="mt-2">
              {chart.data.length >= 2 ? (
                <Sparkline data={chart.data} color={chart.color} height={72} label={chart.title} />
              ) : (
                <div className="flex h-[72px] items-center text-xs" style={{ color: 'var(--text-muted)' }}>
                   {t('等待至少两个有效样本')} </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* EventStream full log */}
      <Panel
        className="min-h-[280px] flex-1"
        title={t('EventStream 完整事件追踪 · {0}', clusterLabel(activeCluster))}
        subtitle={t('实时记录成员视图变更、可达性探测、虚拟 Actor 迁徙/接管与协调角色事件')}
        bodyClassName="flex flex-col overflow-hidden"
      >
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder={t('过滤事件类型、节点名或摘要…')}
            className="w-full max-w-xs"
          />
          <div className="flex items-center gap-1.5">
            {(['all', 'info', 'success', 'warning', 'error'] as const).map((sev) => (
              <button
                key={sev}
                type="button"
                onClick={() => setSeverity(sev)}
                className="rounded-md border px-2.5 py-1 text-[11px] font-medium capitalize"
                style={{
                  backgroundColor: severity === sev ? 'var(--brand-gold-subtle)' : 'var(--bg-elevated)',
                  borderColor: severity === sev ? 'var(--brand-gold)' : 'var(--border-subtle)',
                  color: severity === sev ? 'var(--brand-gold)' : 'var(--text-secondary)',
                }}
              >
                {{ all: t('全部级别'), info: t('信息'), success: t('成功'), warning: t('警告'), error: t('错误') }[sev]}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 divide-y overflow-y-auto" style={{ borderColor: 'var(--border-subtle)' }}>
          {filteredEvents.map((evt) => (
            <div key={evt.id} className="flex flex-col gap-1 px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:gap-3">
              <span className="font-mono-tabular shrink-0 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {formatTimeClock(evt.timestamp)}
              </span>
              <span title={evt.type}><Badge tone={SEVERITY_TONE[evt.severity]} mono className="w-fit shrink-0">
                {EVENT_TYPE_LABEL[evt.type] ?? evt.type}
              </Badge></span>
              <div className="min-w-0 flex-1">
                <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                  {observationText(evt.summary)}
                </span>
                <span className="ml-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {observationText(evt.detail)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
