import { observationText } from '@/i18n/observation';
import { t } from '@/i18n/locale';
import type { GatewayConfig } from '@/types/console';

export function streamObservation(gateway: GatewayConfig) {
  if (gateway.status !== 'connected') {
    return {
      healthy: false,
      label: gateway.status === 'connecting' ? t('正在连接实时观测')
        : gateway.status === 'disconnected' ? t('实时观测连接已断开') : t('实时观测中断，正在重连'),
      detail: observationText(gateway.lastError || t('保留最后收到的数据；当前没有新的实时观测，不能据此判断集群没有消息。')),
    };
  }
  const status = gateway.flowStatus ?? 'waiting';
  const labels = {
    waiting: t('等待首个流量样本'),
    observed: t('实时流量采样正常'),
    no_observed_traffic: t('本窗口未观测到通信'),
    unknown: t('本窗口流量未知'),
    stale: t('流量采样中断，正在重连'),
    disabled: t('流量采集已关闭'),
  };
  return {
    healthy: status === 'observed' || status === 'no_observed_traffic',
    label: labels[status],
    detail: status === 'stale'
      ? t('保留最后收到的数据；采样中断不代表集群没有消息。')
      : t('仅展示实际收到的流量样本；未采集的通信保持未知。'),
  };
}
