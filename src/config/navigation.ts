import { t } from '@/i18n/locale';
import type { ConsoleViewId } from '@/types/console';

export interface NavItemConfig {
  id: ConsoleViewId;
  label: string;
  shortLabel: string;
  description: string;
  shortcut: string;
}

export const CONSOLE_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'topology',
    get label() { return t('动态拓扑'); },
    get shortLabel() { return t('拓扑'); },
    get description() { return t('集群节点状态、机房分布与实时通讯流演绎'); },
    shortcut: '1',
  },
  {
    id: 'fleet',
    get label() { return t('多集群舰队'); },
    get shortLabel() { return t('集群'); },
    get description() { return t('跨环境管理、接入与切换多个 Vivid 集群'); },
    shortcut: '2',
  },
  {
    id: 'nodes',
    get label() { return t('节点与机房'); },
    get shortLabel() { return t('节点'); },
    get description() { return t('成员生命周期、本地可达性与 Remoting 指标'); },
    shortcut: '3',
  },
  {
    id: 'virtual-actors',
    get label() { return t('虚拟 Actor'); },
    get shortLabel() { return t('虚拟体'); },
    get description() { return t('逻辑身份归属、激活代次、快照与在线迁徙'); },
    shortcut: '4',
  },
  {
    id: 'coordination',
    get label() { return t('协调与存储'); },
    get shortLabel() { return t('协调'); },
    get description() { return t('Raft 多数派投票配置与集群共享存储'); },
    shortcut: '5',
  },
  {
    id: 'metrics',
    get label() { return t('指标与事件'); },
    get shortLabel() { return t('观测'); },
    get description() { return t('pkg/metrics 吞吐时序曲线与 EventStream 追踪'); },
    shortcut: '6',
  },
  {
    id: 'users',
    get label() { return t('用户与权限'); },
    get shortLabel() { return t('权限'); },
    get description() { return t('RBAC 角色作用域、Bearer API 令牌与安全审计日志'); },
    shortcut: '7',
  },
];
