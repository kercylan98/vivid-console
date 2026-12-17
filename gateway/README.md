# Vivid Console Go Gateway (`github.com/kercylan98/vivid-console/gateway`)

本目录是官方 **Vivid Admin Gateway Protocol v1**（详见 [PROTOCOL.md](../PROTOCOL.md)）的完整 Go 后端实现，基于 `github.com/kercylan98/vivid`（`dev` 分支）的 `pkg/clusteradmin`、`pkg/ves` 与 `system.Cluster().Store`，开箱内置：

- HTTP REST 接口（`/health`、`/auth/me`、`/snapshot`、`/drain`、`/revoke`、`/promote`、共享存储 `/store`）
- 实时 WebSocket 流推送（`NewWebSocketHandler` -> `/api/v1/stream`）
- RBAC 角色与集群作用域鉴权（`super_admin` / `operator` / `viewer`）
- 单 IP 令牌桶限流（`NewIPRateLimiter`）与 WebSocket 全局/单 IP 连接数保护（`NewWSConnectionGuard`）
- O(1) 内存预序列化 Snapshot 缓存钩子（`CachedSnapshot`），高并发读取零 Raft 穿透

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
		AllowAnonymousRead: true,                    // 匿名访客仅获 viewer 只读，携带有效 Token 升级为管理员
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

如需查看如何通过跨节点 `@console-agent` Actor 采集各节点 `pkg/metrics`、调用 `admin.LookupOwnership` 追踪虚拟 Actor、预序列化 `CachedSnapshot` 并向画布推送 `edge_flow` 实时流光，请直接参考 [deploy/cmd/vivid-node/main.go](../deploy/cmd/vivid-node/main.go)。
