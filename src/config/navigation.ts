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
    label: '动态拓扑',
    shortLabel: '拓扑',
    description: '集群节点状态、机房分布与实时通讯流演绎',
    shortcut: '1',
  },
  {
    id: 'fleet',
    label: '多集群舰队',
    shortLabel: '集群',
    description: '跨环境管理、接入与切换多个 Vivid 集群',
    shortcut: '2',
  },
  {
    id: 'nodes',
    label: '节点与机房',
    shortLabel: '节点',
    description: '成员生命周期、本地可达性与 Remoting 指标',
    shortcut: '3',
  },
  {
    id: 'virtual-actors',
    label: '虚拟 Actor',
    shortLabel: '虚拟体',
    description: '逻辑身份归属、激活代次、快照与在线迁徙',
    shortcut: '4',
  },
  {
    id: 'coordination',
    label: '协调与 KV',
    shortLabel: '协调',
    description: 'Raft 多数派投票配置与强一致集群 KV 存储',
    shortcut: '5',
  },
  {
    id: 'metrics',
    label: '指标与事件',
    shortLabel: '观测',
    description: 'pkg/metrics 吞吐时序曲线与 EventStream 追踪',
    shortcut: '6',
  },
  {
    id: 'users',
    label: '用户与权限',
    shortLabel: '权限',
    description: 'RBAC 角色作用域、Bearer API 令牌与安全审计日志',
    shortcut: '7',
  },
];
