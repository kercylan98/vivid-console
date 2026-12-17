# Vivid Console Go Gateway (`github.com/kercylan98/vivid-console/gateway`)

本目录是官方 **Vivid Admin Gateway Protocol v1**（详见 [PROTOCOL.md](../PROTOCOL.md)）的完整 Go 后端实现，基于 `github.com/kercylan98/vivid`（`dev` 分支）的 `pkg/clusteradmin`、`pkg/ves` 与 `system.Cluster().Store`，开箱内置：

- HTTP REST 接口（`/health`、`/auth/me`、`/snapshot`、`/drain`、`/revoke`、`/promote`、共享存储 `/store`）
- 实时 WebSocket 流推送（`NewWebSocketHandler` -> `/api/v1/stream`）
- RBAC 角色与集群作用域鉴权（`super_admin` / `operator` / `viewer`）
- 单 IP 令牌桶限流（`NewIPRateLimiter`）与 WebSocket 全局/单 IP 连接数保护（`NewWSConnectionGuard`）
- O(1) 内存预序列化 Snapshot 缓存钩子（`CachedSnapshot`），高并发读取零 Raft 穿透
- 业务数据分片目录、身份/键定位、本地观察与显式多数派检查；独立于控制组的成员准备、接纳、角色变更与替换

## 安装

```bash
go get github.com/kercylan98/vivid-console/gateway@main
```

## 快速嵌入到已有 Vivid 节点

```go
package main

import (
	"log"
	"net/http"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid-console/gateway"
)

func main() {
	system := bootstrap.NewActorSystem(
		vivid.WithActorSystemRemoting("0.0.0.0:9100", "10.16.1.11:9100"),
		vivid.WithActorSystemClusterOptions(
			vivid.WithActorSystemClusterName("vivid-cluster-01"),
			vivid.WithActorSystemClusterDataCenter("dc-east"),
			vivid.WithActorSystemClusterBootstrap(true),
		),
	)
	if err := system.Start(); err != nil {
		log.Fatal(err)
	}
	defer func() { _ = system.Stop(5 * time.Second) }()

	admin, err := clusteradmin.New(system)
	if err != nil {
		log.Fatal(err)
	}

	observer := gateway.NewObserverActor()
	if _, err := system.ActorOf(observer, vivid.WithActorName("console-observer")); err != nil {
		log.Fatal(err)
	}

	wsGuard := gateway.NewWSConnectionGuard(64, 4)
	handler := gateway.NewHandler(gateway.Config{
		ClusterName:        "vivid-cluster-01",
		System:             system,
		Admin:              admin,
		Observer:           observer,
		AccessMode:         gateway.AccessModeAdmin, // 公开展示时使用 gateway.AccessModeReadOnly
		AllowAnonymousRead: false,                   // admin 模式始终要求服务端认证
		Tokens: map[string]gateway.Principal{
			"replace-with-strong-secret": {
				Username:      "admin",
				Role:          gateway.RoleSuperAdmin,
				ClusterScopes: []string{"*"},
			},
		},
		RateLimiter:   gateway.NewIPRateLimiter(12, 24, 2048),
		StreamUpgrade: gateway.NewWebSocketHandler(observer, wsGuard),
	})

	srv := &http.Server{
		Addr:              ":9443",
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    8192,
	}
	log.Println("Vivid Console Gateway listening on :9443")
	log.Fatal(srv.ListenAndServe())
}
```

## 完整多节点聚合参考实现

如需查看如何通过跨节点 `@console-agent` Actor 采集各节点 `pkg/metrics`、调用 `admin.LookupOwnership` 追踪虚拟 Actor、预序列化 `CachedSnapshot` 及带范围的指标样本；参考节点按实际采集请求/回复及失败尝试、成功部署探测的逻辑请求/回复与原生 Remoting 事件生成 `telemetry`/`business`/`connection` 流光，并通过 `admin.Check` 补充一次多数派读取证据；不推算 Raft/Gossip 流量，请直接参考 [deploy/cmd/vivid-node/main.go](../deploy/cmd/vivid-node/main.go)。

## 数据分片管理

启用 Vivid 原生分片后，Console 的「协调与存储」页面可按 Actor 身份或存储键定位分片，展示所选本地副本容量、复制进度与请求样本。多数派检查由独立按钮触发，普通页面刷新不会发起强一致检查。未托管的分片不会生成虚假的健康样本。

分片成员写操作使用现有 `coord:promote` 权限，还需在网关配置中显式允许新成员身份和地址：

```go
ShardNodes: map[uint64]string{4: "10.16.1.14:9100"},
OnShardAction: func(event gateway.ShardActionAudit) {
    // 将不含凭据的事件写入部署方的审计系统。
    log.Printf("shard=%d action=%s outcome=%s user=%s", event.Shard, event.Action, event.Outcome, event.Username)
},
```

空允许清单拒绝新增成员；回调未配置时页面明确提示无服务端审计。网关只操作当前节点的所选分片，不自动转发 Leader 或重试写入。准备、接纳、变更、替换与取消的请求格式、未知结果核对以及凭据权限见 [协议说明](../PROTOCOL.md#数据分片观察与管理)。

分片准备请求支持 `dataCenter`，无需预声明未来节点。管理者显式启动并接纳目标后，原持久化替换意图继续追平和联合变更。界面可只读查询迁移计划与本机退出条件；检查不执行排空或停止，也不提供后续修改授权。

指标与可选部署探测应用的配置、窗口及空载验证见 [部署指南](../deploy/README.md)。内部 Actor 消息总量含采集开销，不能作为业务 TPS；未观测数据保持未知。


生产访问策略：公开读取必须显式设置 `AccessModeReadOnly` 和 `AllowAnonymousRead: true`。管理模式始终要求有效服务端令牌，空配置拒绝访问。`Principal.ClusterScopes` 空列表不授予权限；显式 `"*"` 才代表全部集群。HTTP 与 WebSocket 在返回数据或升级连接前都校验角色及当前集群范围。`/health` 可匿名读取访问策略，不能据此访问快照或写入；浏览器 UI 模式不授予权限。管理模式登录访客不能回退到匿名身份。通用 Gateway 不生成业务请求、不创建业务 Actor，也不签发本地账号或令牌。
