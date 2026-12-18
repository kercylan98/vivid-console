# Vivid Admin Gateway Protocol (`v1`)

Vivid Console 通过开放、解耦的 **HTTP + WebSocket JSON 协议** 对接任意 Vivid 集群。任何开发者均可基于 `github.com/kercylan98/vivid` 的 `pkg/clusteradmin`、`pkg/metrics`、`pkg/ves` 与 `system.Cluster().Store` 自行实现该协议，或直接使用本仓库 `gateway/` 目录提供的 Go 参考实现。

---

## 1. 认证与权限模式

- **Bearer Token**：若网关启用鉴权，所有 HTTP 请求携带 `Authorization: Bearer <token>`；WebSocket 连接通过查询参数 `?token=<token>` 传递（或前置由 Cloudflare Access / Nginx / mTLS 网关鉴权）。
- **只读模式 (`accessMode: "readonly"`)**：适用于公开展示或只读观测账号。只读模式下仅放行 `GET /health`、`GET /snapshot` 与 `WS /stream`，所有写接口返回 `403 Forbidden`。

---

## 2. HTTP REST 接口

假设基础路径为 `/api/v1`：

### `GET /api/v1/health`
用于控制台「测试连接」与存活探针。

```json
{
  "protocol": "v1",
  "clusterName": "vivid-cluster-01",
  "accessMode": "admin",
  "localNodeId": "node-east-01-a91f",
  "revision": 1420,
  "uptimeSec": 86400
}
```

### `GET /api/v1/auth/me`
校验当前请求携带的 `Authorization: Bearer <token>`（或未登录访客状态），供控制台登录弹窗完成真实服务端鉴权。携带无效 Token 时返回 `401 Unauthorized`。

```json
{
  "authenticated": true,
  "username": "kercylan",
  "role": "super_admin",
  "accessMode": "admin",
  "clusterScopes": ["*"]
}
```

### `GET /api/v1/snapshot`
返回完整集群基线快照，供控制台初始化或断线重连后校准状态。

```json
{
  "protocol": "v1",
  "clusterName": "vivid-cluster-01",
  "snapshotRevision": 1420,
  "nodes": [
    {
      "id": "node-east-01-a91f",
      "name": "coord-east-01",
      "address": "10.16.1.11:9100",
      "dataCenter": "dc-east",
      "version": "dev",
      "isSeed": true,
      "status": "UP",
      "reachability": "REACHABLE",
      "revision": 42,
      "coordinationKind": "leader",
      "coordinationNodeId": 1,
      "hostsVirtualActors": true,
      "drainProgress": null,
      "fenceProgress": null,
      "createdAt": 1765800000000,
      "remoting": {
        "inboundConnections": 6,
        "outboundConnections": 6,
        "envelopsSentPerSec": 1240,
        "envelopsRecvPerSec": 1210,
        "pendingEnvelops": 4,
        "bytesSentTotal": 8420000000,
        "bytesRecvTotal": 8190000000,
        "rttMs": 2,
        "tlsEnabled": true
      },
      "runtime": {
        "aliveActors": 184,
        "sampledAt": 1765801200000,
        "windowMs": 1600,
        "ratesKnown": true,
        "internalActorProcessedPerSec": 2180,
        "businessRequestsPerSec": null,
        "businessScope": "deployment.probe",
        "admissionRejectedPerSec": 0,
        "mailboxPausedCount": 0,
        "deathLettersTotal": 0,
        "cpuPercent": null,
        "memoryUsedMB": 412,
        "memoryLimitMB": 4096
      }
    }
  ],
  "virtualActors": [],
  "coordination": {
    "enabled": true,
    "term": 8,
    "leaderNodeId": 1,
    "commitIndex": 284910,
    "appliedIndex": 284910,
    "configurationVersion": 5,
    "joint": false,
    "quorumHealthy": null,
    "heartbeatIntervalMs": null,
    "electionMinMs": null,
    "electionMaxMs": null,
    "members": [],
    "replacement": null
  },
  "storeRecords": [],
  "events": [],
  "metricsHistory": []
}
```

### 运维控制接口（仅 `accessMode: "admin"` 可调用）

| 方法与路径 | 请求体 / 参数 | 对应 Vivid `clusteradmin` / `Store` 操作 |
| :--- | :--- | :--- |
| `GET /api/v1/store/{namespace}/{key}` | 无 | `Store.Get` 一致性读取，返回 `exists`、`revision` 和 UTF-8 `value`，不缓存 |
| `POST /api/v1/nodes/{id}/drain` | 无 | 路由至目标节点执行 `admin.DrainVirtualActors()` 并优雅停止 |
| `POST /api/v1/virtual-actors/{kind}/{name}/revoke` | 无 | `admin.LookupOwnership(kind, name)` → `admin.RevokeOwnership(expected)` |
| `POST /api/v1/coordination/promote` | `{"nodeId": 4}` | `admin.Configuration()` → `admin.ChangeMembers(...)` 晋升 Learner 为 Voter |
| `PUT /api/v1/store/{namespace}/{key}` | `{"value": "...", "expectedRevision": ""}` | 省略或空 `expectedRevision` 调用 `Store.Create`，否则解析完整版本令牌后调用 `Store.CompareAndSwap` |
| `DELETE /api/v1/store/{namespace}/{key}?revision=TOKEN` | URL 编码的完整版本令牌 | `Store.Delete(ctx, key, revision)` |

共享存储的 `revision` 是不透明字符串，包含共识组身份和日志位置；前端必须完整保存并原样提交，不得转为数字或跨键、分片及灾备历史比较。节点、观测快照的 `revision` 仍是数字。

共享存储错误区分版本冲突（409）、容量保护（507）、接纳额度（429）与不可用（503）。写入结果未知时返回 503 和 `{"outcome":"unknown","error":"..."}`；调用方须先一致性读取核对，不得直接重试写入。本文的 `value` 是文本编辑接口，不能无损表示任意二进制数据。

参考节点显式启用主动采集时，每轮以 1200ms 预算调用控制组 `admin.Check`，输出 `quorumCheck: {state, checkedAt, validForMs, term, index, error?}`；默认有效期至少 15000ms（低频采集时为三倍采集间隔）。`available` 且任期匹配时 `quorumHealthy` 为 true，`unavailable` 为 false，取消或任期变化为 null。前端在证据过期后恢复未验证。该周期探测是参考节点的主动观测策略，嵌入网关与业务分片界面不自动增加 Check。`quorumHealthy: null` 表示未取得当前多数派可用性的独立证据；已知 Leader、成员 Up 和本地日志位置均不构成多数派授权。共享存储记录列表只包含网关跟踪的键，不是全群扫描或容量统计。归属撤销要求运维人员已停止或可靠隔离旧所有者，接口不代替隔离动作。

协调成员的 `online` 和 `matchIndex` 没有独立观测来源时同样为 `null`，不将本节点 Commit/Applied 当作每个远端副本的复制进度。

节点 `cpuPercent` 没有进程 CPU 采样时为 `null`；协调心跳与选举窗口未从实际运行配置取得时也为 `null`，不将消息吞吐推算或框架默认常数当作运行期观测。前端对此显示未观测。

### 数据分片观察与管理

控制组协调面板和业务数据分片分别展示。分片接口使用当前网关连接的 `clusteradmin.Client`，管理命令只发送一次，不转发到其他网关，也不自动追随 Leader 重试。

| 方法与路径 | 用途 |
| :--- | :--- |
| `GET /api/v1/shards` | 初始目录，返回 `shards`、`scope: "gateway-local"`、`auditConfigured` |
| `GET /api/v1/shards/locate?type=actor&kind=K&name=N` | 按 Actor 身份只读定位，不激活实例 |
| `GET /api/v1/shards/locate?type=store&namespace=N&key=K` | 按存储键只读定位，不读取值 |
| `GET /api/v1/shards/{id}` | 所选本地副本的安全完成点观察；未托管或采样失败返回 503 |
| `GET /api/v1/shards/{id}/check` | 独立的有界多数派读取；返回 `check` 和 `error`，失败也保留分类和检查时间 |
| `GET /api/v1/shards/{id}/nodes/{nodeId}` | 成员准备进度；默认不返回引导凭据 |
| `POST /api/v1/shards/{id}/prepare` | `{"group":"...","nodeId":4,"address":"host:port"}` 准备成员 |
| `POST /api/v1/shards/{id}/add` | `{"group":"...","nodeId":4}` 接纳已启动的成员为 Learner |
| `POST /api/v1/shards/{id}/change` | `{"group":"...","expectedVersion":1,"voters":[1,2,3],"learners":[4]}` 提交完整角色配置 |
| `POST /api/v1/shards/{id}/replace` | `{"group":"...","oldId":3,"learnerId":4,"expectedRevision":0}` 声明替换；取消使用 `cancel:true` 和当前意图版本 |

响应中的 Vivid 原生对象保留 Go 字段命名，例如目录的 `ID`、`Group`、`Local`，观察的 `ObservedAt`、`Status`、`Replicas`、`Capacity`、`Requests`。观察响应包含 `observation`、同一采样边界的 `configuration`、`configurationError`。目录的 `InitialReplicas` 是初始声明，当前角色必须看观察中的副本与配置。`MatchKnown:false` 不得显示为已追平。请求计数、耗时累计与最大值仅属于该本地副本本次运行；均值不是 P99。

本地观察不会执行多数派读取。`check.State` 为 `available`、`unavailable` 或 `unknown`，只解释该次读取；轮询不得自动调用 Check，也不能用其结果授权后续写入或接管。界面一次只采集所选分片。采样排队超时与没有本地副本均不表示业务数据丢失。

分片写接口要求管理模式及对应集群的 `coord:promote` 权限。所有请求绑定目录中的完整 `group`；新成员 ID 和广告地址必须符合网关 `ShardNodes` 允许清单，后续接纳、角色变更和替换继续校验该限制。空清单拒绝新增成员，初始成员身份仍可用于角色配置。`credentials=true` 只向具备相同写权限的管理员显式返回准备凭据；普通查询、观测和审计不包含凭据。

写响应 `outcome:"accepted"` 表示命令已接纳，替换仍须查询配置阶段；503 的 `outcome:"unknown"` 表示结果未知。客户端不得自动重发，应读取成员准备和配置后核对。Console 在当前浏览器会话保留待核对标记，只有显式确认后才解除。浏览器管理输入仅接受 JavaScript 可精确表示的正整数；更大节点 ID 或配置版本请使用 Go 运维工具。

可配置 `OnShardAction` 接收管理结果审计事件，包含时间、操作者、集群、分片、动作及结果，不包含 Token 或引导凭据。`auditConfigured:false` 表示服务端未配置审计回调，浏览器记录不构成服务端持久化审计。

---

## 3. WebSocket 实时流 (`WS /api/v1/stream`)

为防止高频业务消息打爆浏览器，协议区分 **精确控制面事件** 与 **时间窗聚合数据面流**：

### 3.1 成员/状态增量快照 (`snapshot_patch`)
```json
{
  "type": "snapshot_patch",
  "revision": 1421,
  "nodes": [ /* 最新节点列表 */ ],
  "coordination": { /* 可选：最新协调状态 */ }
}
```

### 3.2 集群事件 (`event`)
```json
{
  "type": "event",
  "event": {
    "id": "evt-1765801200",
    "timestamp": 1765801200000,
    "type": "ClusterMembersChangedEvent",
    "severity": "warning",
    "sourceNode": "worker-east-01",
    "summary": "节点 worker-east-01 进入 LEAVING",
    "detail": "正在排空虚拟 Actor"
  }
}
```

### 3.3 边缘流量聚合帧 (`edge_flow`)

仅以实际按边/协议记录的计数生成 `observation: "observed"` 流量。已测量窗口为空时使用 `no_observed_traffic`，没有埋点则使用 `unknown`；未知不能以固定值、随机端点、成员关系或 Actor 归属推算流量。参考节点提供 `telemetry`（实际跨节点采集请求、成功回复及失败尝试）、`business`（成功部署探测对应的逻辑请求与回复）和 `connection`（真实 Remoting 连接建立、关闭、连接失败、发送失败事件）观测。端点以当前节点实例 ID 标识，地址无法唯一匹配时只保留事件，不画边；`rate` 支持小数，窗口内没有成功采样时保持 `unknown`。这些是逻辑应答端点，不表示中间路由。Gossip 提供本地逐边操作观测，语义见下文；Raft 逐边报文仍未采集。以下仅为协议格式示例：
```json
{
  "type": "edge_flow",
  "observation": "observed",
  "windowMs": 400,
  "flows": [
    { "fromNodeId": "node-east-01-a91f", "toNodeId": "node-west-02-b40c", "kind": "raft", "rate": 20 },
    { "fromNodeId": "node-west-w1-e812", "toNodeId": "node-east-w1-d210", "kind": "business", "rate": 840 },
    { "fromNodeId": "node-east-01-a91f", "toNodeId": "node-south-w1-f305", "kind": "gossip", "rate": 5 }
  ]
}
```

### 3.4 虚拟 Actor 迁移/故障接管轨迹 (`va_flight`)
```json
{
  "type": "va_flight",
  "flight": {
    "id": "flt-01",
    "actorId": "order/shard-01",
    "kind": "order",
    "name": "shard-01",
    "fromNodeId": "node-east-w1-d210",
    "toNodeId": "node-west-w1-e812",
    "reason": "drain",
    "previousGeneration": 7,
    "nextGeneration": 8,
    "snapshotBytes": 12288,
    "progress": 0.25,
    "startedAt": 1765801200000
  }
}
```

### 3.5 时序指标点 (`metrics`) 与心跳 (`ping` / `pong`)
```json
{ "type": "metrics", "sample": { "timestamp": 1765801200000, "internalActorProcessedPerSec": 12400, "remotingEnvelopsPerSec": 7400, "remotingBytesPerSec": 3020000, "aliveActors": 1260, "pendingEnvelops": 6, "deathLettersDelta": 0, "coordinationLatencyMs": null, "source": "node_counters", "rateSampledNodes": 2, "sampledNodes": 2, "expectedNodes": 2, "windowStart": 1765801198400, "windowEnd": 1765801200000, "businessRequestsPerSec": null, "admissionRejectedPerSec": 0 } }
{ "type": "ping", "ts": 1765801200000 }
```
客户端收到 `ping` 自动回 `{"type":"pong","ts":...}`。

---

## 4. 跨节点聚合推荐架构 (`@console-agent`)

`pkg/clusteradmin` 与 `pkg/metrics` 均为节点本地视角。推荐在各业务节点注册一个极轻量的内部运维 Actor（例如 `@console-agent`）：
1. Gateway 所在节点通过 `admin.Snapshot()` 取得当前所有 `UP` 成员地址；
2. 利用 Vivid 自身的 **位置透明 `Ask`** 周期向各节点 `@console-agent` 收集本地 `Runtime / Remoting / HostedVirtualActors` 汇总；
3. 收到 `POST /nodes/{id}/drain` 时，若目标非本机，直接通过 Remoting `Ask` 转发至目标节点 `@console-agent` 执行其本地 `admin.DrainVirtualActors()`。

### 在线扩容诊断

`POST /shards/{id}/prepare` 增加 `dataCenter`，随新节点地址持久化登记地域；目标启动地域须匹配Bootstrap。`GET /shards/{id}/migration?oldId=A&targetId=B`返回同一安全完成点的替换计划、下一步与阻塞原因，始终剔除Bootstrap凭据。`GET /shards/retirement`汇总本网关节点全部副本及虚拟排空状态；两接口要求cluster:read，不执行修改，不解锁未知管理请求。

## 5. 指标口径与采集元数据

- `internalActorProcessedPerSec` 来自 `messages_processed_total` 的差值，包含内部 Actor、框架协议与采集开销，不是业务 TPS。
- `businessRequestsPerSec` 为可空值，仅由真实业务处理边界计数；`businessScope` 声明范围，参考节点只统计 `deployment.probe`，包含保存失败尝试，不表示提交数。
- `remotingEnvelopsPerSec` 与 `remotingBytesPerSec` 为本地发送计数速率，包含全部 Remoting 流量，跨节点相加不表示独立业务请求数。
- `admissionRejectedPerSec` 来自实际准入拒绝事件；`pendingEnvelops` 为端点队列采样，不是全部入口或业务邮箱积压。
- `coordinationLatencyMs` 没有实际测量时为 `null`。`memoryLimitMB=0` 表示未观测限制；连接建立计数是启动后累计值，不是当前活动连接数。

每个节点的 `runtime` 返回 `sampledAt`（Unix ms）、`windowMs`、`ratesKnown`、`businessScope`。首次观察、计数回退或节点重启没有速率依据，`ratesKnown=false`，前端显示未观测。聚合 `metrics` 还返回 `source: "node_counters"`、`sampledNodes`、`expectedNodes`、`rateSampledNodes`、`windowStart/windowEnd`；后两项是各节点窗口并集，不保证节点时钟同步，缺少节点不能视为零负载。

快照和 `snapshot_patch.telemetry` 声明 `enabled`、`intervalMs`、`deploymentWorkloadEnabled`、`trafficObservation`。参考节点默认遥测开启、1600ms间隔，部署探测请求关闭；分别由 `VIVID_TELEMETRY_ENABLED` 与 `VIVID_DEPLOYMENT_WORKLOAD_ENABLED` 控制。关闭采集不关闭底层集群协议或用户显式查询。保留上次样本时必须保留原采样时间，不能冒充当前值。

Virtual Actor 的 `stateObserved=false` 表示仅取得归属，不能把默认 `snapshotBytes/messageCount/lastActiveAt` 当成状态测量；部署探测请求确认后可标记该范围的状态观察。


### Access-policy clarification

`health.publicRead` is true only for a read-only gateway explicitly permitting anonymous read. Admin mode requires authentication regardless of `AllowAnonymousRead`. Empty principal scopes grant no access; wildcard access requires `"*"`. `/stream` checks cluster read permission and scope before upgrade. Query credentials are accepted only on the WebSocket route; normal HTTP uses the Authorization header. Authenticated snapshots use `Cache-Control: private, no-store`.

`telemetry.deploymentWorkloadEnabled` describes an optional deployment-owned probe application, not a Console data source or customer-traffic claim. Uninstrumented business rates are null. Virtual Actor `status: "UNKNOWN"` means current ownership lookup failed; a historical owner is not exposed as current. `PASSIVATED` requires a successful lookup reporting no owner.


`edge_flow.flows[]` 可附带 `label`、`outcome: "ok" | "failed" | "closed"`、`count`、`oneShot`。失败/断开以中断边和终止标记表达，不产生成功到达涟漪；`oneShot` 不作为持续速率循环播放。聚合成功消息按 `count` 在帧的 `windowMs` 内分散呈现，播放次数不超过实际计数，高流量时有界抽样。播放窗口最多十秒，观测中断后不会持续外推，也不会在浏览器恢复时补播积压；没有 `count` 的兼容帧只播放一次。失败、断开和单次迁移仍为一次提示。入站连接事件保留历史，由出站观察负责连接建立动画，避免重复。

节点 `drainProgress`、`fenceProgress` 为可空观测值。框架未公开进度时必须返回 `null`，不可用默认零值伪装进度。成员不可达不等于会话已开始封禁：FailureTimeout 属于调用方对同一会话版本的连续观察窗口，没有全局节点封禁截止时间。成员/可达性变化使用 `NodeLifecycleChangedEvent` / `NodeReachabilityChangedEvent`，不能推算成 Gossip 报文数量。

### 协调变化与归属切换观测

Coordination 增加可选的 `localNodeId`、`localRole` 和 `lastTransition`（previousTerm / term、previousLeaderNodeId / leaderNodeId、previousRole / role、observedAt）。只在成功的本地 Status 采样间比较；首次采样不生成事件，采样错误不生成 Leader 丢失。Leader 0 显示未知，实际 CANDIDATE 才显示本地竞选。最近变更随快照保留，事件类型为 CoordinationRoleChangedEvent；节点引用使用当前成员实例 ID。它们不证明多数派授权，也不还原采样间的投票报文。

已验证 Actor 宿主改变且提交代次提高时，VirtualActorMigratedEvent 的 sourceNode / targetNode 均为成员实例 ID，同时发布单次 migration 归属关系动画。归属动画表示观测到的所有权变化，不代表状态传输报文、字节数或完成进度。短暂 UNKNOWN 期间仍保留内部历史比较基线，公开当前归属继续显示 UNKNOWN。

HTTP snapshot 与 WS snapshot_patch 的可选 localNodeId 指向生成该采样的网关成员实例，前端优先采用该值；同一入口在网关副本间故障切换时，不再用另一条 health 请求的本地 ID 标注当前快照。

### Gossip 逐边观测与拓扑语义

部署节点启用 Vivid 的 `WithActorSystemClusterGossipTrafficObservation`，订阅 `ves.ClusterGossipTrafficEvent`。框架每批至多 128 个元数据组合、至多每秒一批；节点代理最多保留 256 个累计组合，60 秒未更新后回收，并报告额度丢弃。批次不含载荷，不保证 EventStream、采集和 WebSocket 无丢失。

`telemetry.gossip` 提供 `enabledNodes`、`reportingNodes`、`expectedNodes` 与 `dropped`；reportingNodes 是近采样有效期内收到 Gossip 批次的节点数，不是集群健康或报文完整率。Dropped 是仍有新鲜节点样本中的累计额度丢弃数，节点重启、离开或样本过期时可能降低。

Gossip 流光由节点本地 dispatch 计数的增量产生，`dispatchOnly: true` 表示交给 Remoting / UDP 发送队列，不确认网络写入或对端接收；不播放到达确认波纹。receive 保留计数及覆盖依据，不再重复画一次同报文。timeout 单次表示直接探测预算耗尽，标记 failed。启动基线、旧批次、过期样本、无法唯一关联到当前启动实例的地址不产生流光。

背景路径仅保留最近十秒实际观测的通信，不根据同机房、Leader、选中或悬停关系补线；切换图层同时隐藏相应路径与流光。机房圆是分组，不是入口或路由器。采集流量默认隐藏；连接事件虚线表示近期连接动作，方向不是业务方向，亦不表示完整的存活 TCP 会话表。Raft 逐边报文仍未采集，选主结果见节点和事件。
