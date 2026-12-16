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
      "drainProgress": 0,
      "fenceProgress": 0,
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
        "messagesPerSec": 2180,
        "mailboxPausedCount": 0,
        "deathLettersTotal": 0,
        "cpuPercent": 24,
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
    "quorumHealthy": true,
    "heartbeatIntervalMs": 100,
    "electionMinMs": 1000,
    "electionMaxMs": 2000,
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
| `POST /api/v1/nodes/{id}/drain` | 无 | 路由至目标节点执行 `admin.DrainVirtualActors()` 并优雅停止 |
| `POST /api/v1/virtual-actors/{kind}/{name}/revoke` | 无 | `admin.LookupOwnership(kind, name)` → `admin.RevokeOwnership(expected)` |
| `POST /api/v1/coordination/promote` | `{"nodeId": 4}` | `admin.Configuration()` → `admin.ChangeMembers(...)` 晋升 Learner 为 Voter |
| `PUT /api/v1/store/{namespace}/{key}` | `{"value": "...", "expectedRevision": 0}` | `expectedRevision == 0` 调用 `Store.Create`，否则调用 `Store.CompareAndSwap` |
| `DELETE /api/v1/store/{namespace}/{key}?revision=N` | 查询参数 `revision` | `Store.Delete(ctx, key, revision)` |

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

### 3.3 边缘流量聚合帧 (`edge_flow`) — 驱动 60fps 流光动画
建议每 `250ms–500ms` 汇总每个定向边 `(fromNodeId, toNodeId, kind)` 的消息速率并推送：
```json
{
  "type": "edge_flow",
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
{ "type": "metrics", "sample": { "timestamp": 1765801200000, "messagesPerSec": 12400, "remotingEnvelopsPerSec": 7400, "remotingBytesPerSec": 3020000, "aliveActors": 1260, "pendingEnvelops": 6, "deathLettersDelta": 0, "coordinationLatencyMs": 4.8 } }
{ "type": "ping", "ts": 1765801200000 }
```
客户端收到 `ping` 自动回 `{"type":"pong","ts":...}`。

---

## 4. 跨节点聚合推荐架构 (`@console-agent`)

`pkg/clusteradmin` 与 `pkg/metrics` 均为节点本地视角。推荐在各业务节点注册一个极轻量的内部运维 Actor（例如 `@console-agent`）：
1. Gateway 所在节点通过 `admin.Snapshot()` 取得当前所有 `UP` 成员地址；
2. 利用 Vivid 自身的 **位置透明 `Ask`** 周期向各节点 `@console-agent` 收集本地 `Runtime / Remoting / HostedVirtualActors` 汇总；
3. 收到 `POST /nodes/{id}/drain` 时，若目标非本机，直接通过 Remoting `Ask` 转发至目标节点 `@console-agent` 执行其本地 `admin.DrainVirtualActors()`。
