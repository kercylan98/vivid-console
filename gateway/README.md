# Vivid Console Go Gateway Reference (`gateway/`)

本目录提供一个零外部 HTTP 依赖的 Go 参考实现，演示如何基于 `github.com/kercylan98/vivid`（`dev` 分支）的 `pkg/clusteradmin`、`pkg/ves` 和 `system.Cluster().Store` 实现 **Vivid Admin Gateway Protocol v1**（详见上级目录 [PROTOCOL.md](../PROTOCOL.md)）。

## 快速挂载示例

```go
package main

import (
	"log"
	"net/http"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"your-module/gateway"
)

func main() {
	system := bootstrap.NewActorSystem(
		vivid.WithActorSystemRemoting("0.0.0.0:9100", "10.16.1.11:9100"),
		vivid.WithActorSystemClusterOptions(
			vivid.WithActorSystemClusterName("vivid-cluster-01"),
			vivid.WithActorSystemClusterBootstrap(true),
		),
	)
	if err := system.Start(); err != nil {
		log.Fatal(err)
	}
	defer system.Stop()

	admin, err := clusteradmin.New(system)
	if err != nil {
		log.Fatal(err)
	}

	observer := gateway.NewObserverActor()
	if _, err := system.ActorOf(observer, vivid.WithActorName("console-observer")); err != nil {
		log.Fatal(err)
	}

	handler := gateway.NewHandler(gateway.Config{
		ClusterName: "vivid-cluster-01",
		System:      system,
		Admin:       admin,
		Observer:    observer,
		AccessMode:  gateway.AccessModeAdmin, // 公开展示时改为 gateway.AccessModeReadOnly
		AuthToken:   "replace-with-strong-secret",
		AllowOrigin: "*",
	})

	log.Println("Vivid Console Gateway listening on :9443")
	log.Fatal(http.ListenAndServe(":9443", handler))
}
```

## 扩展实时 WebSocket (`/api/v1/stream`) 与单二进制内嵌

1. **接入 WebSocket**：使用任意 Go WebSocket 库（如 `github.com/coder/websocket`）实现 `Config.StreamUpgrade`，连接建立后调用 `ch := observer.Subscribe()` 循环将 `StreamFrame` 编码为 JSON 下发，并每 30 秒发送 `{"type":"ping","ts":...}` 即可。
2. **边缘流量动画 (`edge_flow`)**：周期调用 `observer.PublishFrame(gateway.StreamFrame{Type: "edge_flow", WindowMs: 400, Flows: ...})`，前端画布会自动把速率映射为 60fps 连续流光光带。
3. **内嵌前端静态产物**：先在上级目录执行 `pnpm build` 生成 `dist/`，再通过 Go `//go:embed dist/*` 挂载到根路径 `/`，即可实现单二进制开箱即用的官方控制台。
