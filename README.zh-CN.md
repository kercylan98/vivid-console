# Vivid Console

[English](README.md) | 简体中文

[Vivid](https://github.com/kercylan98/vivid) 分布式 Actor 模型框架的官方多集群管理控制台及 Go Admin Gateway 后端。

> **在线部署（真实多集群 Docker 后端）**：[https://anywhere.ltd/vivid/console/](https://anywhere.ltd/vivid/console/)

## 主要能力

- **多集群管理**：登记、切换并观测多个独立 Vivid 逻辑集群（`WithActorSystemClusterName`），通过 HTTP/WebSocket Admin Gateway 和 `VITE_LIVE_CLUSTERS` 接入，不提供模拟数据回退。
- **60fps 曲线拓扑**：HiDPI Canvas2D 展示 `DataCenter` 分组、观测到的通信方向、流光和到达波纹，以及 `LEAVING → EXITING → REMOVED` 状态变化。归属路径仅来自实际观测到的变更；`UNREACHABLE` 本身不表示已迁移。
- **节点与机房**：分别展示 Gossip `ClusterMemberStatus` 与本地 `ClusterReachability`，保留网关本机 `UNKNOWN` 的语义，并提供 `DrainVirtualActors` 管理操作。
- **虚拟 Actor**：观测 `kind.Ref(key)` 的归属（`LookupOwnership`）、递增 `Generation`、`OnRestoreVirtualState` 持久化快照大小及跨机房迁移。
- **协调与集群共享存储**：本地 Raft、Term / Commit / Applied、Voter / Learner `ChangeMembers` 晋升，以及命名空间 `Cluster().Store` 的 `Create` / `CompareAndSwap` / `Delete`。
- **Go Admin Gateway（`github.com/kercylan98/vivid-console/gateway`）**：
  - 开放的 [Vivid Admin Gateway Protocol v1](PROTOCOL.md)，使用 HTTP 和 WebSocket（`/api/v1/stream`）。
  - 有效缓存可用时使用 `CachedSnapshot` 预序列化快照，读取为 O(1)，并返回 `Cache-Control: private, no-store`；初始化或无缓存诊断仍可能查询本地运行时。
  - `IPRateLimiter` 按 IP 限流，`WSConnectionGuard` 限制全局及每 IP 的 WebSocket 连接数。
  - 服务端令牌验证与 RBAC：`GET /api/v1/auth/me`、`super_admin` / `operator` / `viewer`、集群作用域和严格只读保护。

## 仓库结构

```text
├── go.mod                  # Go 模块：github.com/kercylan98/vivid-console
├── PROTOCOL.md             # HTTP + WebSocket JSON 协议
├── docker-compose.yml      # 前端及两套真实 Vivid 集群
├── gateway/                # 可复用 Go 网关：HTTP、WS、RBAC、限流、观测器
│   ├── auth.go             # 角色和权限矩阵
│   ├── handler.go          # REST、认证、快照缓存和 CORS
│   ├── observer.go         # EventStream 观测与单调快照
│   ├── protocol.go         # DTO 和 StreamFrame
│   ├── ratelimit.go        # HTTP 限流与 WebSocket 连接额度
│   └── stream.go           # WebSocket 流处理器
├── deploy/
│   ├── cmd/vivid-node/     # 参考 Vivid 节点及内嵌网关
│   ├── Dockerfile          # Go 1.27+ 节点和网关镜像
│   ├── Dockerfile.console  # Vite 前端及 Caddy 镜像
│   ├── Caddyfile.console   # 前端及网关反向代理
│   └── docker-compose.yml  # 两套隔离后端集群，共八个基础节点容器
└── src/                    # React 19、TypeScript、Vite 6、Tailwind v4 前端
```

## 快速开始与自行部署

### 方式一：一条命令启动前端和两套真实 Vivid 集群

克隆仓库后，启动 Console（`http://localhost:8080`）及两套隔离的多机房集群：`vivid-primary` 五节点、`vivid-edge` 三节点。

```bash
git clone https://github.com/kercylan98/vivid-console.git
cd vivid-console

# 默认公开只读模式
docker compose up -d --build

# 或启用服务端 Bearer Token 保护的管理写操作
VIVID_GATEWAY_MODE=admin VIVID_GATEWAY_ADMIN_TOKEN="vvd_adm_replace_with_strong_secret" \
  docker compose up -d --build
```

在浏览器打开 **http://localhost:8080**。点击右上角 **Admin sign-in**（切换中文后为“管理员登录”），输入 `VIVID_GATEWAY_ADMIN_TOKEN`，通过 `/api/v1/auth/me` 验证身份。

### 方式二：在已有 Vivid 集群中内嵌 Go 网关

在 Vivid Go 应用中引入网关包：

```bash
go get github.com/kercylan98/vivid-console/gateway@main
```

完整集成代码见 [gateway/README.md](gateway/README.md)，包括 `ObserverActor`、`NewWebSocketHandler`、RBAC 令牌、限流和 `CachedSnapshot`。

### 方式三：前端开发或静态部署

```bash
pnpm install
pnpm dev       # 启动开发服务器；未配置网关时保留空视图
pnpm typecheck # TypeScript 类型检查
pnpm build     # 静态 SPA 输出至 dist/
```

构建时绑定真实网关；默认访客只读，未取得的测量保持未知：

```bash
VITE_LIVE_CLUSTERS='[{"id":"prod","name":"vivid-prod","displayName":"vivid-prod","environment":"production","accessMode":"readonly","endpointUrl":"https://api.example.com/vivid/api/v1"}]' \
  pnpm build
```

## 界面语言

界面默认使用 **English**，即使首次访问时浏览器语言为中文。通过顶部语言选择器切换到 **简体中文**；明确选择后会在本机保存，下次访问恢复。切换保留当前集群、视图、连接及内存中的凭据。页面语言、标题、导航、观测面板、表单校验、提示、无障碍标签，以及已知网关事件和 Canvas 标签均随之切换。

集群名、Actor kind/name、节点身份、地址、存储值、原始诊断载荷和未知应用消息保持原样。内置事件只翻译固定模板，参数保留观测值。语言切换不增加遥测请求，也不修改协议字段。

部署双语预设时，在 `VITE_LIVE_CLUSTERS` 的各项中用 `displayName`、`description` 提供英文说明，并可用 `displayNameZh`、`descriptionZh` 提供中文说明。展示文案随语言选择切换，集群 ID 和网关地址保持不变。

## 后端接口概览（Protocol v1）

完整定义见 [PROTOCOL.md](PROTOCOL.md)：

- `GET /api/v1/health`：网关存活、集群名、协议版本和访问模式。
- `GET /api/v1/auth/me`：验证 `Authorization: Bearer <token>`，返回 `{ authenticated, username, role, accessMode, clusterScopes }`。
- `GET /api/v1/snapshot`：完整快照，包括 `nodes`、`virtualActors`、`coordination`、`storeRecords`、`events`、`metricsHistory`。
- `GET /api/v1/stream`（WebSocket）：实时 `snapshot_patch`、`event`、`edge_flow`、`va_flight`、`metrics`、`ping`。
- `POST /api/v1/nodes/{id}/drain`：调用 `admin.DrainVirtualActors()` 或远程 `@console-agent`。
- `POST /api/v1/virtual-actors/{kind}/{name}/revoke`：调用 `admin.RevokeOwnership()`。
- `POST /api/v1/coordination/promote`：通过 `admin.ChangeMembers()` 将 Learner 晋升为 Voter。
- `PUT /api/v1/store/{namespace}/{key}` 与 `DELETE /api/v1/store/{namespace}/{key}?revision=<rev>`：强一致 `Cluster().Store` CAS 操作。

## 兼容性验证

后端使用 Go 1.27，Vivid 版本固定在 `go.mod`。升级前运行 `go test ./...`、`go vet ./...` 和 `pnpm typecheck`。测试覆盖真实 TCP/WAL 共享存储、条件写入和删除、只读权限及写入结果未知。

参考节点通过 `NewVirtualActorKind[string]` 与 `WithActorSystemVirtualActor` 注册探测 Actor。字符串键保留原逻辑名称及持久化状态身份。网关将虚拟名称视为不透明标识；复合键由应用自己的 `VirtualActorKind` 编解码，Console 使用最终 `(kind, name)` 进行观测及管理。

主动采集时，参考节点执行有界 `admin.Check` 多数派读取并提供 `quorumCheck`（状态、时刻、任期、位置及有效期）。过期或未知检查显示未验证；成功检查不授权后续操作。未显式配置检查的内嵌网关仍返回 `quorumHealthy: null`。存储记录是已跟踪键，并非完整数据库列表；额度来自实际集群配置，界面不从默认常量推断。

## 生产访问与真实观测

Console 只连接真实 Admin Gateway。未配置端点时保留空连接，不生成节点、用户、状态、指标或流量。清空选中节点后，快照更新不会重新打开检视器；选中节点消失时清除选择，不自动改选其他成员。

内嵌网关公开只读需要同时配置 `AccessModeReadOnly` 和 `AllowAnonymousRead: true`。私有或管理网关要求服务端验证凭据。管理模式未配置凭据时拒绝访问，参考节点拒绝启动。HTTP 和 WebSocket 返回数据前都校验角色及显式 `clusterScopes`；空作用域没有任何集群权限。只读模式即使收到管理员令牌也禁止写入。`/health` 允许未登录访问，用于发现访问策略，不授予快照权限。

浏览器只保存连接书签、主题及语言偏好，不持久化凭据或生成身份。令牌只保存在内存并仅发送到已验证端点。账号配置和吊销属于服务端身份系统，Console 不在本地签发令牌。参考节点使用 `VIVID_GATEWAY_ADMIN_TOKEN` 或 `VIVID_GATEWAY_TOKENS_FILE` 指定的服务端 JSON 文件，见[部署说明](deploy/README.md)。可复用网关接收应用提供的 `Tokens` 身份映射。

## 观测范围与可选部署负载

主动遥测默认 `VIVID_TELEMETRY_ENABLED=true`、`VIVID_TELEMETRY_INTERVAL=1600ms`。首次采样或计数重置没有速率依据。内部 Actor 计数包含框架和采集活动。业务吞吐必须来自应用声明范围内的实际埋点，不能由内部消息推算。

`deploy/workload` 是独立且默认关闭的探测应用。设置 `VIVID_DEPLOYMENT_WORKLOAD_ENABLED=true` 后，会注册并调用三个集群唯一 `probeKind.Ref(name)`，名称为 `cluster`、`region-a`、`region-b`；实际保存 Raft 状态后才应答。虚拟 Actor 的作用域跟随发送系统：未配置集群时在本地运行，配置集群后在集群内路由，无需独立启用开关。`VIVID_DEPLOYMENT_WORKLOAD_INTERVAL` 默认为 `900ms`。它们是部署探针，不是订单、会话、房间或推算的用户流量；不会插入示例共享存储记录。普通集成只需引入 `gateway`，无需引入探测应用。

参考节点输出实际遥测请求/应答及失败尝试、成功探测请求/应答、原生 Remoting 建连/断开/失败事件的方向动画，并保留低于每秒一条的速率。失败流光提前终止，不显示成功到达；这些动画不是完整网络流量或路由跳数。Gossip 标签来自实际采集的发送及探测超时，发送不代表对端收到。未逐边埋点的 Raft 流量保持未知，归属变化连线不代表快照传输报文。归属查询失败显示未验证，不把历史宿主当作当前宿主。

有界 `admin.Check` 提供多数派读取状态、Term、Index 和有效期。Leader、Gossip 可达性和 Term 1 都不能单独证明或否定多数派；过期、取消和明确不可用分别表达。检查成功不授权后续操作。

## 部署生命周期与故障演练

可选的宿主机[演练控制器](deploy/rehearsal/README.md)执行真实加入、优雅退出、重启、暂停及崩溃。独立随机时间线可自然重叠，同时保留 Raft 多数派约束。它独立于公开只读 Console，只有运维显式安装启动才启用；包含目标许可清单、恢复日志和 systemd 停止/重启恢复。

验证命令：`pnpm run test:i18n`、`pnpm run test:stream`、`pnpm run test:telemetry`、`pnpm run test:shards`、`pnpm run test:auth`、`pnpm run test:topology`、`pnpm build`、`go test ./...`、`go vet ./...`，以及 `python3 -m unittest discover -s deploy/rehearsal -v`。`scripts/check-collection.ps1` 额外记录真实 TCP/WAL 的空载及探测负载对照。它们验证各自声明的契约，不代表通用业务容量。

节点状态在真实快照间交叉渐变，已消失节点的过渡影像不可交互。未观测到的排空/封禁进度为 null。会话故障窗口属于各调用方，不能从可达性推导全局节点倒计时。

拓扑按机房名和节点地址稳定布局，Leader 变化只更新角色和协调提示，不重新排列机房。节点及机房平滑过渡，并遵循系统减少动态效果偏好。界面保留最近实际观测到的 Leader / Term 变化；投票消息只有采集后才可展示。部署调度支持机房进出、非投票容器驱逐重建及真实宿主排空迁移，见[演练说明](deploy/rehearsal/README.md)。
