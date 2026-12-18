import type { ManagedCluster } from '@/types/console';
import { getLocale, t } from './locale';

// 自定义名称原样显示；预设可显式提供中文展示名，不改变逻辑身份。
export function clusterLabel(cluster: ManagedCluster) {
  return getLocale() === 'zh-CN' ? cluster.displayNameZh || cluster.displayName : cluster.displayName;
}

export function clusterDescription(cluster: ManagedCluster) {
  const description = getLocale() === 'zh-CN' ? cluster.descriptionZh || cluster.description : cluster.description;
  return description || t('通过 Vivid Admin Gateway 接入的集群');
}
