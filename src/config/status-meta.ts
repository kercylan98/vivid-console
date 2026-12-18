import { t } from '@/i18n/locale';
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
    get label() { return t('未初始化'); },
    shortLabel: 'NONE',
    tone: 'removed',
    get description() { return t('尚未开始集群加入流程'); },
  },
  JOINING: {
    get label() { return t('加入中'); },
    shortLabel: 'JOINING',
    tone: 'joining',
    get description() { return t('正在向种子节点握手核实身份并同步视图'); },
  },
  UP: {
    get label() { return t('运行中'); },
    shortLabel: 'UP',
    tone: 'up',
    get description() { return t('已完成加入并参与周期 Gossip 与业务路由'); },
  },
  LEAVING: {
    get label() { return t('正在离开'); },
    shortLabel: 'LEAVING',
    tone: 'leaving',
    get description() { return t('已请求退出，正在排空虚拟 Actor 并广播离群状态'); },
  },
  EXITING: {
    get label() { return t('退出收尾'); },
    shortLabel: 'EXITING',
    tone: 'leaving',
    get description() { return t('成员视图趋稳，正在推进最后阶段退出与连接释放'); },
  },
  REMOVED: {
    get label() { return t('已移除'); },
    shortLabel: 'REMOVED',
    tone: 'removed',
    get description() { return t('退出流程已完成，等待 MemberRetention 周期回收记录'); },
  },
};

export const REACHABILITY_META: Record<ClusterReachability, SemanticMeta> = {
  REACHABLE: {
    get label() { return t('直连可达'); },
    shortLabel: 'REACHABLE',
    tone: 'up',
    get description() { return t('在探测预算内收到该实例的直接 Gossip 往返应答'); },
  },
  UNREACHABLE: {
    get label() { return t('探测不可达'); },
    shortLabel: 'UNREACHABLE',
    tone: 'error',
    get description() { return t('直接往返超时或连接中断；不直接等同于 Removed'); },
  },
  UNKNOWN: {
    get label() { return t('待观察'); },
    shortLabel: 'UNKNOWN',
    tone: 'removed',
    get description() { return t('尚未采样、观察已过期，或为本机/已退出记录'); },
  },
};

const LOCAL_REACHABILITY_META: SemanticMeta = {
  get label() { return t('本机（网关）'); },
  get shortLabel() { return t('本机'); },
  tone: 'removed',
  get description() { return t('当前 Admin Gateway 所在节点；不对自身进行 Gossip 直连探测，原始可达性为 UNKNOWN。'); },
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
    get description() { return t('当前协调组主节点，负责复制日志、心跳与成员变更'); },
  },
  voter: {
    label: 'Raft Voter',
    shortLabel: 'Voter',
    tone: 'up',
    get description() { return t('协调组投票副本，参与多数派提交与选主'); },
  },
  learner: {
    label: 'Raft Learner',
    shortLabel: 'Learner',
    tone: 'joining',
    get description() { return t('非投票同步副本，追平日志后可晋升或替换旧成员'); },
  },
  worker: {
    get label() { return t('业务 Worker'); },
    shortLabel: 'Worker',
    tone: 'removed',
    get description() { return t('无状态计算与虚拟 Actor 托管节点，支持随时扩缩容'); },
  },
};

export const VIRTUAL_ACTOR_STATUS_META: Record<VirtualActorStatus, SemanticMeta> = {
  UNKNOWN: { get label() { return t('归属未验证'); },shortLabel:'UNKNOWN',tone:'removed',get description() { return t('当前归属查询失败，保留历史代次；不把旧归属作为当前归属'); } },
  ACTIVE: {
    get label() { return t('已激活'); },
    shortLabel: 'ACTIVE',
    tone: 'up',
    get description() { return t('当前归属明确且托管节点会话有效'); },
  },
  MIGRATING: {
    get label() { return t('迁移中'); },
    shortLabel: 'MIGRATING',
    tone: 'leaving',
    get description() { return t('正在排空邮箱并转移归属与快照至目标节点'); },
  },
  FENCING: {
    get label() { return t('会话封禁中'); },
    shortLabel: 'FENCING',
    tone: 'error',
    get description() { return t('原节点超时，等待 FailureTimeout 封禁旧会话后跨节点接管'); },
  },
  PASSIVATED: {
    get label() { return t('已钝化'); },
    shortLabel: 'PASSIVATED',
    tone: 'removed',
    get description() { return t('空闲超时已释放内存，下次逻辑调用将按需重新激活'); },
  },
};

export const PACKET_KIND_META: Record<
  PacketKind,
  { label: string; shortLabel: string; colorVar: string; description: string }
> = {
  telemetry: { get label() { return t('节点采集请求 / 应答'); }, get shortLabel() { return t('采集'); }, colorVar: '--text-muted', get description() { return t('网关向各节点发起的真实采集请求与应答，天然呈星状；默认隐藏，红色中断表示请求失败'); } },
  connection: { get label() { return t('Remoting 连接事件'); }, get shortLabel() { return t('连接'); }, colorVar: '--status-joining', get description() { return t('虚线表示近期握手、断开和失败事件；方向表示拨号或失败动作，不代表全部活跃 TCP 会话'); } },
  gossip: {
    get label() { return t('Gossip 成员同步'); },
    shortLabel: 'Gossip',
    colorVar: '--flow-gossip',
    get description() { return t('框架实际处理的 Ping / Pong / Ack 与探测超时，按秒聚合；发送不代表对端收到，接收计数不重复画流光'); },
  },
  raft: {
    get label() { return t('Raft 协调复制'); },
    shortLabel: 'Raft',
    colorVar: '--flow-raft',
    get description() { return t('当前网关未逐边采集 Raft 心跳、复制和投票；选主结果见节点与事件'); },
  },
  business: {
    label: 'Actor Tell / Ask',
    shortLabel: 'Tell/Ask',
    colorVar: '--flow-business',
    get description() { return t('位置透明的跨节点业务消息投递与应答'); },
  },
  migration: {
    get label() { return t('虚拟 Actor 迁徙'); },
    get shortLabel() { return t('迁徙'); },
    colorVar: '--flow-migration',
    get description() { return t('实际验证宿主与代次变化后的归属连线；不代表快照传输报文'); },
  },
  fence: {
    get label() { return t('故障探测 / 封禁'); },
    get shortLabel() { return t('封禁'); },
    colorVar: '--flow-fence',
    get description() { return t('仅显示协议明确上报的封禁流；不从节点失联推导报文'); },
  },
};

export const SEVERITY_TONE: Record<EventSeverity, SemanticMeta['tone']> = {
  info: 'joining',
  success: 'up',
  warning: 'leaving',
  error: 'error',
};


export const EVENT_TYPE_LABEL: Record<ClusterEventType, string> = {
  get NodeLifecycleChangedEvent() { return t('成员状态'); },
  get NodeReachabilityChangedEvent() { return t('可达性变化'); },
  get RemotingConnectionFailedEvent() { return t('连接失败'); },
  get RemotingEnvelopSendFailedEvent() { return t('发送失败'); },
  get RemotingInboundConnectionEstablishedEvent() { return t('入站连接'); },
  get RemotingOutboundConnectionEstablishedEvent() { return t('出站连接'); },
  get RemotingConnectionClosedEvent() { return t('连接断开'); },
  get ClusterMembersChangedEvent() { return t('成员视图'); },
  get ClusterReachabilityChangedEvent() { return t('探测视图'); },
  get VirtualActorMigratedEvent() { return t('Actor 迁移'); },
  get VirtualActorFailoverEvent() { return t('故障接管'); },
  get CoordinationRoleChangedEvent() { return t('协调角色'); },
  get ClusterStoreUpdatedEvent() { return t('存储更新'); },
};
