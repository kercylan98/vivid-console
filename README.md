# Vivid Console

Official multi-cluster management and live communication visualization console for the [Vivid](https://github.com/kercylan98/vivid) Actor Model framework.

## Key Capabilities

- **Multi-Cluster Fleet Management**: Register, switch, and monitor multiple independent Vivid logical clusters (`WithActorSystemClusterName`), supporting both live HTTP/WebSocket Admin Gateways and built-in deterministic simulation sandboxes.
- **Live Animated Topology & Protocol Choreography**: 60fps HiDPI Canvas2D visualization of `DataCenter` regions, Raft backbone edges, Gossip Ping/Pong synchronization, Raft AppendEntries heartbeats, location-transparent Actor `Tell`/`Ask` traffic, graceful `LEAVING → EXITING → REMOVED` draining with live traffic redirection, and `UNREACHABLE` session-fencing failover flights (`Generation + 1`).
- **Nodes & DataCenters**: Strict separation of Gossip `ClusterMemberStatus` and local `ClusterReachability`, with one-click `DrainVirtualActors`, fault simulation, reconnection, and `REMOVED` cleanup.
- **Virtual Actors**: Inspect `VirtualRef(kind, name)` ownership, monotonic `Generation`, `OnRestoreVirtualState` snapshot usage (64 KiB cap), manual `Ask` invocation, and live rebalancing migrations.
- **Coordination (Raft) & Cluster KV Store**: Quorum status, Term/Commit/Applied index, Voter/Learner management (`ChangeMembers` promotion), and interactive namespace KV CRUD (`Create` / `CompareAndSwap` / `Delete`).
- **Metrics & EventStream**: Live charts aligned with `github.com/kercylan98/vivid/pkg/metrics` and searchable `ves` cluster events.
- **Users, RBAC & Audit Logs**: Built-in role-based access control (`super_admin` / `operator` / `viewer`) with cluster-name scoping, Bearer API token issuance/revocation, permission matrix, and security audit logging — mirrored 1:1 in `gateway/auth.go`.
- **Single-Host Multi-DC Docker Demo Stack**: Ready-to-run `deploy/docker-compose.yml` launching 5 isolated Vivid nodes across 3 simulated DataCenter bridge subnets (`dc-east`, `dc-west`, `dc-south`) with persistent WAL volumes and an embedded Console Gateway.

## Architecture

```text
├── PROTOCOL.md      # Open Vivid Admin Gateway Protocol v1 (HTTP + WebSocket JSON spec)
├── gateway/         # Zero-dependency Go reference gateway using pkg/clusteradmin + RBAC
├── deploy/          # Multi-DC Docker Compose demo stack & Dockerfile
└── src/
    ├── styles/      # Obsidian & Burnished Gold dark/light design tokens and base rules
    ├── types/       # 1:1 TypeScript models mirroring Vivid Go structs & RBAC entities
    ├── config/      # Navigation, status metadata, standard node templates, RBAC role matrix
    ├── utils/       # Formatting helpers and collision-avoiding curved orbital geometry
    ├── services/
    │   ├── gateway/ # Protocol v1, HTTP/WS stream client, localStorage persistence
    │   └── simulation/ # Real-time Vivid state machine & choreography scenarios
    ├── store/       # Decoupled AuthProvider (RBAC/audit) + ConsoleProvider (multi-cluster)
    ├── components/  # Reusable UI primitives, AppShell, UserMenu, 60fps fluid TopologyCanvas, Modals
    └── features/    # Modular route views (topology, fleet, nodes, virtual-actors, coordination, metrics, users)
```

## Development & Build

```bash
pnpm install
pnpm dev       # Start local dev server
pnpm typecheck # Strict TypeScript verification
pnpm build     # Output static assets to dist/ (ready for Cloudflare Pages or Go //go:embed)
```

## Real Vivid Admin Gateway Contract

When adding a cluster in **Live Gateway (`live`)** mode, `LiveVividGatewayAdapter` expects a Go gateway backed by `pkg/clusteradmin`, `pkg/metrics`, and `EventStream` exposing:

- `GET /snapshot` — Returns current `ManagedCluster` state snapshot (`nodes`, `virtualActors`, `coordination`, `storeRecords`, `events`, `metricsHistory`).
- `POST /nodes/:id/drain` — Invokes `admin.DrainVirtualActors()` and node graceful stop.
- `POST /virtual-actors/:kind/:name/revoke` — Invokes `admin.RevokeOwnership()`.
- `PUT /store/:namespace/:key` — Invokes `system.Cluster().Store(ns).Create / CompareAndSwap`.
- `DELETE /store/:namespace/:key?revision=<rev>` — Invokes `system.Cluster().Store(ns).Delete`.
- `WS /stream` — Streams real-time `ClusterEventItem` and `MessageFlowPacket` frames.
