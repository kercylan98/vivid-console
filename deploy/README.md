# Vivid 集群和 Console 部署

控制台只连接真实 Gateway，未接入时保持空状态。公开只读是服务端访问策略；集群内的观测、选举、持久化和节点生命周期都是真实运行结果。

## 启动

仓库根目录的 `docker compose up -d --build` 启动前端、Caddy 和两套隔离集群。已有静态站点时运行：

```sh
docker compose -f deploy/docker-compose.yml up -d --build
```

基础节点为 primary 三副本加两台 Worker、edge 三副本，共八台。网关分别只绑定宿主机 `127.0.0.1:19443` 和 `127.0.0.1:19444`。Compose 配置的每容器 96 MiB、0.25 CPU 和日志轮转是资源上限，不是实测业务容量。

## 访问控制

默认 `VIVID_GATEWAY_MODE=readonly`，允许匿名读取，所有写操作被服务端拒绝。管理部署设置：

```sh
VIVID_GATEWAY_MODE=admin VIVID_GATEWAY_ADMIN_TOKEN='<server-secret>' docker compose -f deploy/docker-compose.yml up -d --build
```

此时所有快照、流和管理接口均需登录；`/health` 仅提供健康和访问策略发现。没有凭据时管理节点拒绝启动。浏览器通过 `/auth/me` 验证身份、角色和集群范围后，只在内存中保存令牌。只读网关即使管理员登录也不能写入。管理令牌从服务端环境读取，切勿写进 `VITE_*`、前端构建产物、Git 或浏览器持久存储。

需要多个角色或范围时，节点支持 `VIVID_GATEWAY_TOKENS_FILE=/run/secrets/gateway-tokens.json`。文件通过只读挂载传入；Compose 自定义 override 中为相应网关设置挂载和环境变量。格式为：

```json
{
  "<operator-secret>": {"username":"operator","role":"operator","clusterScopes":["vivid-primary"]},
  "<viewer-secret>": {"username":"viewer","role":"viewer","clusterScopes":["vivid-edge"]}
}
```

角色为 `super_admin`、`operator`、`viewer`，集群名显式列出，只有 `"*"` 代表全部；空范围不会放行。账号和凭据的发放、轮换、吊销由部署方身份系统负责。文件修改后重启相应节点生效，已建立的 WebSocket 随节点重启关闭。通用 Gateway 可通过 `Config.Tokens` 接入应用自己的身份来源。

## 真实观测

`VIVID_TELEMETRY_ENABLED` 默认为 `true`；`VIVID_TELEMETRY_INTERVAL` 默认为 `1600ms`，支持 `100ms..1m`。跨节点采集并行执行，无法采集的节点不会使其他节点逐个排队超时。首次、重启和过期样本保留未知状态。内部 Actor 计数包含遥测和框架消息，不作为业务 TPS。

多数派状态来自有超时预算的 `admin.Check`，返回检查时刻、Term、Index 和有效期。未配置检查、检查取消或证据过期显示未验证；明确不可用显示失败。Leader 或 Gossip 可达不能代替多数派读取证据。Term 1 是正常初始任期。

网络计数与流量帧使用独立采集循环；归属、共享存储和多数派检查在另一条不重叠的循环中执行。慢查询不阻止下一轮网络观测，HTTP 快照缓存会分别合并两类最新结果，因此不同面板的数据更新时间可能不同。多数派证据仍按检查时间过期，不能用正在更新的流量证明多数派可用。

聚合流量按实际计数在采样窗口内分散播放，最多保留十秒的有限播放预算；计数缺失时只提示一次。失败与断开不显示成功到达，观测中断后动画结束，不用持续动画掩盖数据缺失。

演练重启或暂停当前 WebSocket 所在节点时，已有连接无法由 HTTP 代理迁移，会出现真实观测空档。控制台按采样周期检测停顿：超过三个采样周期且至少五秒未收到周期流量帧就重连；事件、迁移提示和心跳不刷新流量样本的新鲜度。采集关闭时遵守服务端每 25 秒的心跳，35 秒静默后重连；连接建立最多等待八秒，首次重试等待 250ms，连续失败最多退避到 15 秒。画布保留最后快照并显示观测中断及最近流量样本时间，HTTP 成功不会把断开的实时流标为已连接。流式快照正常更新时不重复拉取基线，迟到的 HTTP 基线也不会覆盖更新的流式快照。

流光展示实际采集请求与回复、采集失败尝试、成功部署探测对应的逻辑请求与回复，以及节点真实收到的 Remoting 连接建立、断开、连接失败和发送失败事件。红色中断线表示失败，橙色表示断开，不产生成功到达效果。节点加入、离开、失联和恢复由实际成员快照变化生成提示，不伪造成网络报文。未埋点的 Gossip/Raft/迁移流量保持未知，不用随机节点或计数推算。没有流光不能证明网络没有消息。

## 独立稳定对照集群

保持原故障演练运行时，可另外启动固定五节点、三个机房标签的稳定集群：

```sh
VIVID_NODE_IMAGE=vivid-live-node:dev VIVID_DEPLOYMENT_WORKLOAD_ENABLED=true docker compose -f deploy/docker-compose.stable.yml up -d
```

镜像须先从本仓库构建。该文件使用独立 Compose 项目 `vivid-stable-cluster`、`172.30.*` 网络、三份 WAL 卷及 `vivid-stable-*` 容器名，启动前确认子网和端口未被占用。现有 rehearsal 控制器仅操作显式目标清单，不包含这些节点；不要把稳定节点加入清单。它们仍运行在同一宿主机，不能模拟真实地区延迟或消除宿主机资源争用。

三个只读网关分别监听 loopback 的 `19449 / 19450 / 19451`，可按演练入口的同类健康检查代理到 `/api/vivid-stable/*`。前端构建时在 `VITE_LIVE_CLUSTERS` 加入 `id/name: vivid-stable`、`endpointUrl: /api/vivid-stable/api/v1` 的入口。资源额度、采集和可选探测频率与主集群一致，比较时记录镜像、负载、采样覆盖、消息间隔、待发和死信趋势；首次采样及过期计数不能解释为零流量。

## 可选部署探测应用

`deploy/workload` 与通用 `gateway` 独立，默认关闭：

```sh
VIVID_DEPLOYMENT_WORKLOAD_ENABLED=true docker compose -f deploy/docker-compose.yml up -d --build
```

所有节点注册 `deployment-probe` Provider，网关按 `VIVID_DEPLOYMENT_WORKLOAD_INTERVAL`（默认 `900ms`）发送实际请求，三个名字为 `cluster`、`region-a`、`region-b`。它们通过 `probeKind.Ref(name)` 创建逻辑身份，随系统的集群配置自动在集群内路由并保持唯一性，无需独立启用开关；保存真实 Raft 状态后才回复。指标范围为 `deployment.probe`，统计处理尝试，不等于成功提交速率。界面累计值是最后收到的成功应答。它们不是订单、房间或会话业务。控制台不插入样例共享存储键。

宿主显示 `UNREACHABLE` 时不会直接改写虚拟 Actor 归属。后续逻辑请求须通过多数派一致性读取观察旧会话，跨过其 `FailureTimeout` 且续约版本未变化，才能条件封禁并回收原代次；没有业务请求时不会主动重新激活。旧宿主仍能向多数派续约或当前无多数派时，不应接管。控制台只展示已观察的归属与新代次，不主动迁移，也不重发未知业务请求。

## 定时加入、退出和故障

[独立演练服务说明](rehearsal/README.md) 包含安装、暂停、随机频率和恢复日志。`rehearsal` Compose profile 仅声明两台临时 Worker；启动普通栈不会启用演练。控制器可以同时扰动多台 Worker，以及不同集群的副本。同一个三副本组保留至少两名投票者，健康条件不满足时跳过故障。演练使用正常停止、容器重建、进程重启、SIGKILL 和暂停/恢复，不删除任何业务数据卷。

## 验证

```sh
go test ./...
go vet ./...
python3 -m unittest discover -s deploy/rehearsal -v
pnpm run test:telemetry
pnpm run test:shards
pnpm run test:auth
pnpm run test:stream
pnpm build
```

Go 集成用例使用真实 TCP、WAL 和多调用者验证同一逻辑 Actor 只有一个归属、代次一致、状态累计一致，并关闭多数投票者确认检查不可用；另有真实 TCP/WebSocket 回归，验证存储查询阻塞时流量帧与 HTTP 缓存仍能推进。`scripts/check-collection.ps1` 额外比较空载关闭采集、空载开启采集、开启实际探测请求三种模式，输出原始窗口、计数和错误；它不是业务容量测试。
