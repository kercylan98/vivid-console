import type {
  ClusterMemberStatus,
  ClusterNode,
  ClusterReachability,
  NodeCoordinationKind,
} from '@/types/cluster';
import type { ClusterEventType, EventSeverity, PacketKind } from '@/types/telemetry';
import type { VirtualActorStatus } from '@/types/virtual-actor';

export interface SemanticMeta {
  label: string;
  shortLabel: string;
  tone: 'up' | 'joining' | 'leaving' | 'error' | 'removed' | 'gold';
  description: string;
}

export const MEMBER_STATUS_META: Record<ClusterMemberStatus, SemanticMeta> = {
  NONE: {
    label: '未初始化',
    shortLabel: 'NONE',
    tone: 'removed',
    description: '尚未开始集群加入流程',
  },
  JOINING: {
    label: '加入中',
    shortLabel: 'JOINING',
    tone: 'joining',
    description: '正在向种子节点握手核实身份并同步视图',
  },
  UP: {
    label: '运行中',
    shortLabel: 'UP',
    tone: 'up',
    description: '已完成加入并参与周期 Gossip 与业务路由',
  },
  LEAVING: {
    label: '正在离开',
    shortLabel: 'LEAVING',
    tone: 'leaving',
    description: '已请求退出，正在排空虚拟 Actor 并广播离群状态',
  },
  EXITING: {
    label: '退出收尾',
    shortLabel: 'EXITING',
    tone: 'leaving',
    description: '成员视图趋稳，正在推进最后阶段退出与连接释放',
  },
  REMOVED: {
    label: '已移除',
    shortLabel: 'REMOVED',
    tone: 'removed',
    description: '退出流程已完成，等待 MemberRetention 周期回收记录',
  },
};

export const REACHABILITY_META: Record<ClusterReachability, SemanticMeta> = {
  REACHABLE: {
    label: '直连可达',
    shortLabel: 'REACHABLE',
    tone: 'up',
    description: '在探测预算内收到该实例的直接 Gossip 往返应答',
  },
  UNREACHABLE: {
    label: '探测不可达',
    shortLabel: 'UNREACHABLE',
    tone: 'error',
    description: '直接往返超时或连接中断；不直接等同于 Removed',
  },
  UNKNOWN: {
    label: '待观察',
    shortLabel: 'UNKNOWN',
    tone: 'removed',
    description: '尚未采样、观察已过期，或为本机/已退出记录',
  },
};

const LOCAL_REACHABILITY_META: SemanticMeta = {
  label: '本机（网关）',
  shortLabel: '本机',
  tone: 'removed',
  description: '当前 Admin Gateway 所在节点；不对自身进行 Gossip 直连探测，原始可达性为 UNKNOWN。',
};

export function nodeReachabilityMeta(
  node: Pick<ClusterNode, 'id' | 'reachability'>,
  localNodeId?: string
): SemanticMeta {
  if (localNodeId && node.id === localNodeId && node.reachability === 'UNKNOWN') {
    return LOCAL_REACHABILITY_META;
  }
  return REACHABILITY_META[node.reachability];
}

export const COORDINATION_KIND_META: Record<NodeCoordinationKind, SemanticMeta> = {
  leader: {
    label: 'Raft Leader',
    shortLabel: 'Leader',
    tone: 'gold',
    description: '当前协调组主节点，负责复制日志、心跳与成员变更',
  },
  voter: {
    label: 'Raft Voter',
    shortLabel: 'Voter',
    tone: 'up',
    description: '协调组投票副本，参与多数派提交与选主',
  },
  learner: {
    label: 'Raft Learner',
    shortLabel: 'Learner',
    tone: 'joining',
    description: '非投票同步副本，追平日志后可晋升或替换旧成员',
  },
  worker: {
    label: '业务 Worker',
    shortLabel: 'Worker',
    tone: 'removed',
    description: '无状态计算与虚拟 Actor 托管节点，支持随时扩缩容',
  },
};

export const VIRTUAL_ACTOR_STATUS_META: Record<VirtualActorStatus, SemanticMeta> = {
  UNKNOWN: { label:'归属未验证',shortLabel:'UNKNOWN',tone:'removed',description:'当前归属查询失败，保留历史代次；不把旧归属作为当前归属' },
  ACTIVE: {
    label: '已激活',
    shortLabel: 'ACTIVE',
    tone: 'up',
    description: '当前归属明确且托管节点会话有效',
  },
  MIGRATING: {
    label: '迁移中',
    shortLabel: 'MIGRATING',
    tone: 'leaving',
    description: '正在排空邮箱并转移归属与快照至目标节点',
  },
  FENCING: {
    label: '会话封禁中',
    shortLabel: 'FENCING',
    tone: 'error',
    description: '原节点超时，等待 FailureTimeout 封禁旧会话后跨节点接管',
  },
  PASSIVATED: {
    label: '已钝化',
    shortLabel: 'PASSIVATED',
    tone: 'removed',
    description: '空闲超时已释放内存，下次逻辑调用将按需重新激活',
  },
};

export const PACKET_KIND_META: Record<
  PacketKind,
  { label: string; shortLabel: string; colorVar: string; description: string }
> = {
  telemetry: { label: '节点采集请求 / 应答', shortLabel: '采集', colorVar: '--text-muted', description: '真实采集请求、应答及失败；红色中断表示请求失败，不表示已送达目标' },
  connection: { label: 'Remoting 连接事件', shortLabel: '连接', colorVar: '--status-joining', description: '各节点实际观测到的握手完成、连接断开、连接失败和发送失败；连接事件不等于业务报文' },
  gossip: {
    label: 'Gossip 成员同步',
    shortLabel: 'Gossip',
    colorVar: '--flow-gossip',
    description: 'Ping/Pong 视图版本向量交换与机房轮换探测',
  },
  raft: {
    label: 'Raft 协调复制',
    shortLabel: 'Raft',
    colorVar: '--flow-raft',
    description: 'Leader 心跳、WAL 日志复制与多数派确认',
  },
  business: {
    label: 'Actor Tell / Ask',
    shortLabel: 'Tell/Ask',
    colorVar: '--flow-business',
    description: '位置透明的跨节点业务消息投递与应答',
  },
  migration: {
    label: '虚拟 Actor 迁徙',
    shortLabel: '迁徙',
    colorVar: '--flow-migration',
    description: '实际验证宿主与代次变化后的归属连线；不代表快照传输报文',
  },
  fence: {
    label: '故障探测 / 封禁',
    shortLabel: '封禁',
    colorVar: '--flow-fence',
    description: '可达性超时告警与失效会话条件封禁通知',
  },
};

export const SEVERITY_TONE: Record<EventSeverity, SemanticMeta['tone']> = {
  info: 'joining',
  success: 'up',
  warning: 'leaving',
  error: 'error',
};


export const EVENT_TYPE_LABEL: Record<ClusterEventType, string> = {
  NodeLifecycleChangedEvent: '成员状态',
  NodeReachabilityChangedEvent: '可达性变化',
  RemotingConnectionFailedEvent: '连接失败',
  RemotingEnvelopSendFailedEvent: '发送失败',
  RemotingInboundConnectionEstablishedEvent: '入站连接',
  RemotingOutboundConnectionEstablishedEvent: '出站连接',
  RemotingConnectionClosedEvent: '连接断开',
  ClusterMembersChangedEvent: '成员视图',
  ClusterReachabilityChangedEvent: '探测视图',
  VirtualActorMigratedEvent: 'Actor 迁移',
  VirtualActorFailoverEvent: '故障接管',
  CoordinationRoleChangedEvent: '协调角色',
  ClusterStoreUpdatedEvent: '存储更新',
};
