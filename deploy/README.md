# Docker 多集群与全栈部署指南 (`deploy/`)

本仓库提供两种开箱即用的 Docker Compose 部署模式：

## 1. 全栈一键启动（推荐本地体验或独立自托管）

在仓库根目录执行，同时拉起 **前端控制台 + Caddy 反代（`http://localhost:8080`）** 以及 **2 套真实隔离的 Vivid Go 集群（共 8 个节点容器）**：

```bash
# 公开只读模式（默认，适合对外展示）
docker compose up -d --build

# 开启服务端鉴权运维模式（浏览器点击「管理员登录」输入该 Token）
VIVID_GATEWAY_MODE=admin VIVID_GATEWAY_ADMIN_TOKEN="vvd_adm_your_strong_secret" \
  docker compose up -d --build
```

## 2. 仅启动后端多集群网关（配合已有 Nginx / Caddy 静态站点）

适合将前端托管在 CDN / Caddy 静态目录（例如 `anywhere.ltd/vivid/console/`），仅在服务器后台运行 Vivid Go 集群：

```bash
docker compose -f deploy/docker-compose.yml up -d --build
```

启动后宿主机本地回环端口：
- `vivid-primary`（3 机房 `dc-east`/`dc-west`/`dc-south`，5 节点，3 Raft Voter + 2 Worker）：`http://127.0.0.1:19443/api/v1`
- `vivid-edge`（2 机房 `dc-ap`/`dc-eu`，3 节点，3 Raft Voter）：`http://127.0.0.1:19444/api/v1`

所有 8 个容器均配置了硬资源上限（`mem_limit: 96m`、`cpus: 0.25`、`pids_limit: 128`、日志轮转 `5m × 2`）。这些是部署限制，不是本版本的内存实测结果。

## 3. 实时故障与弹性演练命令

```bash
# 1. 优雅排空退出（SIGTERM -> DrainVirtualActors -> LEAVING -> EXITING -> REMOVED）
docker compose -f deploy/docker-compose.yml stop worker-east-01

# 2. 模拟断电失联（SIGKILL -> UNREACHABLE -> FailureTimeout 会话封禁 -> 快照跨节点接管）
docker compose -f deploy/docker-compose.yml kill worker-west-01

# 3. 节点重新上线加入集群
docker compose -f deploy/docker-compose.yml start worker-east-01 worker-west-01
```

## 4. 接入业务数据分片

默认 Compose 用于演示控制组与 Actor 集群，不代表已经启用业务数据分片。`vivid-node` 可通过 `VIVID_SHARDING_OPTIONS` 接收 Vivid 原生 `ClusterShardingOptions` JSON；参与节点需使用一致的分片目录、地域与存储策略，并分别设置本地 `NodeID`、`Path` 及创建/恢复选项。例：

```json
{"Shards":[{"Voters":[1,2,3],"MinDataCenters":2},{"Voters":[1,2,3],"MinDataCenters":2}],"DataCenters":{"1":"dc-east","2":"dc-west","3":"dc-south","4":"dc-east"},"NodeID":1,"Path":"/data/shards","Create":true}
```

所有初始成员地址仍由 `VIVID_COORD_MEMBERS` 声明。`Create:true` 仅用于首次创建，恢复已有数据时须按 Vivid 的恢复规则设置；不得通过更改分片数量或目录来搬迁持久化数据。已启用分片的节点网关会自动公开目录与本地观察，前端「协调与存储」页面可直接使用。

允许 Console 准备新成员时，还需配置 `VIVID_SHARD_ADMISSION_NODES="4=node-4:9100"`，格式与 `VIVID_COORD_MEMBERS` 相同。运行在管理模式且具备对应权限后，页面才允许单次发送管理命令。该清单限制节点 ID 与广告地址，不等于授予投票权；成员仍须通过准备、启动、接纳和完整角色变更流程。部署程序输出不包含凭据的分片动作审计日志，审计日志的留存由部署方配置。

分片运维接口只面向当前网关的本地副本。若其不是所选分片 Leader，请切换到目标节点网关，不要反复提交相同写请求。结果未知时先读取准备进度与配置核对，故障期间仍遵循各分片的多数派边界。

## 5. 主动采集与演示业务

默认只开启遥测，不自动发送演示业务或写入初始共享存储记录。环境变量独立配置：

| 变量 | 默认值 | 行为 |
| --- | --- | --- |
| `VIVID_TELEMETRY_ENABLED` | `true` | 周期向各节点采集计数、查询跟踪身份与键；设为 `false` 停止后台主动采集 |
| `VIVID_TELEMETRY_INTERVAL` | `1600ms` | 非重叠采集间隔，接受 `100ms..1m`，实际窗口按节点采样时间计算 |
| `VIVID_DEMO_TRAFFIC_ENABLED` | `false` | 显式启用演示 Virtual Actor 请求和初始共享存储写入 |
| `VIVID_DEMO_TRAFFIC_INTERVAL` | `900ms` | 演示请求间隔，接受 `100ms..1m`，不重发结果未知的同一请求 |

关闭主动采集不关闭 Gossip、共识、浏览器 HTTP/WS 或用户显式诊断请求；这些仍可能产生内部消息和网络流量。遥测本身同样会增加运行时与 Remoting 计数。

`internalActorProcessedPerSec` 表示全部内部 Actor 处理速率，不能作为业务 TPS。`businessRequestsPerSec` 仅统计 `demo.virtualTick` 处理入口收到的请求，包含保存失败的尝试；未埋点业务不能由总消息量推算。节点窗口、有效速率节点数和采样覆盖随响应返回；首次采样、重启回退与未观测指标不冒充零。没有按边、按协议计数时，`edge_flow.observation` 为 `unknown`，不展示随机 Raft/Gossip/业务动画。

三模式本地 TCP/WAL 核对：

```powershell
./scripts/check-collection.ps1 -OutputDirectory C:/Temp/vivid-console-collection
```

输出原始计数、采样窗口与业务确认；它不读取或验证已部署站点，不代表持续负载验收。CLI 单测使用 400ms 采集、200ms 演示间隔和每模式约 3 秒，区别于默认部署间隔。
