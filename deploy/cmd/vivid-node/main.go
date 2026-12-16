package main

import (
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"vivid-demo-node/gateway"
)

func main() {
	clusterName := envOr("VIVID_CLUSTER_NAME", "vivid-demo-01")
	dc := envOr("VIVID_DC", "dc-east")
	bindAddr := envOr("VIVID_BIND_ADDR", "0.0.0.0:9100")
	advertiseAddr := envOr("VIVID_ADVERTISE_ADDR", "127.0.0.1:9100")
	isBootstrap := os.Getenv("VIVID_BOOTSTRAP") == "true"
	hostVirtual := os.Getenv("VIVID_HOST_VIRTUAL_ACTORS") != "false"

	clusterOpts := []vivid.ActorSystemClusterOption{
		vivid.WithActorSystemClusterName(clusterName),
		vivid.WithActorSystemClusterDataCenter(dc),
		vivid.WithActorSystemClusterBootstrap(isBootstrap),
	}

	if seeds := parseCSV(os.Getenv("VIVID_SEEDS")); len(seeds) > 0 {
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterSeeds(seeds...))
	}

	if members := parseCoordMembers(os.Getenv("VIVID_COORD_MEMBERS")); len(members) > 0 {
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterCoordinationMembers(members))
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterVirtualActors(vivid.VirtualActorRoutingOptions{}))
	}

	if rawID := os.Getenv("VIVID_COORD_NODE_ID"); rawID != "" {
		nodeID, err := strconv.ParseUint(rawID, 10, 64)
		if err != nil {
			log.Fatalf("invalid VIVID_COORD_NODE_ID: %v", err)
		}
		walPath := envOr("VIVID_WAL_PATH", "/data/node.wal")
		_, statErr := os.Stat(walPath)
		clusterOpts = append(clusterOpts, vivid.WithActorSystemClusterCoordination(vivid.ClusterCoordinationOptions{
			NodeID: nodeID,
			Path:   walPath,
			Create: os.IsNotExist(statErr),
		}))
	}

	sysOpts := []vivid.ActorSystemOption{
		vivid.WithActorSystemRemoting(bindAddr, advertiseAddr),
		vivid.WithActorSystemClusterOptions(clusterOpts...),
	}

	if hostVirtual {
		sysOpts = append(sysOpts, vivid.WithActorSystemVirtualActorProvider("counter",
			vivid.VirtualActorProviderFN(func(kind, name string) vivid.Actor {
				return vivid.ActorFN(func(ctx vivid.ActorContext) {
					if delta, ok := ctx.Message().(int); ok {
						ctx.Reply(delta)
					}
				})
			}),
		))
	}

	system := bootstrap.NewActorSystem(sysOpts...)
	if err := system.Start(); err != nil {
		log.Fatalf("vivid start failed: %v", err)
	}
	defer func() {
		_ = system.Stop(8 * time.Second)
	}()

	admin, err := clusteradmin.New(system)
	if err != nil {
		log.Fatalf("clusteradmin init failed: %v", err)
	}

	observer := gateway.NewObserverActor()
	if _, err := system.ActorOf(observer, vivid.WithActorName("console-observer")); err != nil {
		log.Fatalf("spawn observer failed: %v", err)
	}

	if gwAddr := os.Getenv("VIVID_GATEWAY_ADDR"); gwAddr != "" {
		mode := gateway.AccessModeReadOnly
		if strings.EqualFold(os.Getenv("VIVID_GATEWAY_MODE"), "admin") {
			mode = gateway.AccessModeAdmin
		}
		tokens := map[string]gateway.Principal{}
		if adminTok := os.Getenv("VIVID_GATEWAY_ADMIN_TOKEN"); adminTok != "" {
			tokens[adminTok] = gateway.Principal{
				Username:      "admin",
				Role:          gateway.RoleSuperAdmin,
				ClusterScopes: []string{"*"},
			}
		}
		h := gateway.NewHandler(gateway.Config{
			ClusterName: clusterName,
			System:      system,
			Admin:       admin,
			Observer:    observer,
			AccessMode:  mode,
			Tokens:      tokens,
		})
		go func() {
			log.Printf("Vivid Console Gateway listening on %s (mode=%s)", gwAddr, mode)
			if err := http.ListenAndServe(gwAddr, h); err != nil {
				log.Printf("gateway stopped: %v", err)
			}
		}()
	}

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	sig := <-sigCh
	log.Printf("received %s, draining virtual actors before shutdown...", sig)
	_ = admin.DrainVirtualActors(6 * time.Second)
}

func envOr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func parseCSV(raw string) []string {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func parseCoordMembers(raw string) map[uint64]string {
	out := make(map[uint64]string)
	for _, item := range parseCSV(raw) {
		k, v, ok := strings.Cut(item, "=")
		if !ok {
			continue
		}
		id, err := strconv.ParseUint(strings.TrimSpace(k), 10, 64)
		if err != nil {
			continue
		}
		out[id] = strings.TrimSpace(v)
	}
	return out
}
