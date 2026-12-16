# 单机 Docker 多机房隔离演示部署指南 (`deploy/`)

本目录提供一套可在**单台服务器（约 320MB 总内存占用）**上运行的 Docker Compose 编排：
- **3 个逻辑隔离机房网络**：`dc_east` (`172.28.1.0/24`)、`dc_west` (`172.28.2.0/24`)、`dc_south` (`172.28.3.0/24`) + `vivid_mesh` 互联骨干网 (`172.28.10.0/24`)。
- **5 个独立 Vivid 节点容器**：3 个 Raft Voter 协调节点（各自挂载持久化 WAL 卷）+ 2 个业务 Virtual Actor Worker 节点。
- **内置 Console Gateway**：`coord-east-01` 仅绑定到宿主机 `127.0.0.1:19443`，默认以 `readonly` 只读模式安全对外，配合 Caddy 反向代理至 `https://anywhere.ltd/api/vivid/`。

## 启动集群

```bash
cd vivid-console
# 公开只读演示模式（推荐对外展示）
docker compose -f deploy/docker-compose.yml up -d --build

# 如需开启运维写入并配置管理 Token：
VIVID_GATEWAY_MODE=admin VIVID_GATEWAY_ADMIN_TOKEN="vvd_adm_your_secret" \
  docker compose -f deploy/docker-compose.yml up -d --build
```

## 实时故障与弹性演练命令

```bash
# 1. 优雅排空退出（SIGTERM -> DrainVirtualActors -> LEAVING -> EXITING -> REMOVED）
docker compose -f deploy/docker-compose.yml stop worker-east-01

# 2. 模拟断电失联（SIGKILL -> UNREACHABLE -> FailureTimeout 会话封禁 -> 快照跨节点接管）
docker compose -f deploy/docker-compose.yml kill worker-west-01

# 3. 节点重新上线加入集群
docker compose -f deploy/docker-compose.yml start worker-east-01 worker-west-01
```
