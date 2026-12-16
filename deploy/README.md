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

所有 8 个容器均配置了硬资源上限（`mem_limit: 96m`、`cpus: 0.25`、`pids_limit: 128`、日志轮转 `5m × 2`），实测稳态总内存约 `60–80 MiB`。

## 3. 实时故障与弹性演练命令

```bash
# 1. 优雅排空退出（SIGTERM -> DrainVirtualActors -> LEAVING -> EXITING -> REMOVED）
docker compose -f deploy/docker-compose.yml stop worker-east-01

# 2. 模拟断电失联（SIGKILL -> UNREACHABLE -> FailureTimeout 会话封禁 -> 快照跨节点接管）
docker compose -f deploy/docker-compose.yml kill worker-west-01

# 3. 节点重新上线加入集群
docker compose -f deploy/docker-compose.yml start worker-east-01 worker-west-01
```
