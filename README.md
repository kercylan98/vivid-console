# Vivid Console

Official multi-cluster management console and Go Admin Gateway backend for the [Vivid](https://github.com/kercylan98/vivid) distributed Actor Model framework.

> **Live Deployment (Real Multi-Cluster Docker Backend)**: [https://anywhere.ltd/vivid/console/](https://anywhere.ltd/vivid/console/)

## Key Capabilities

- **Multi-Cluster Fleet Management**: Register, switch, and monitor multiple independent Vivid logical clusters (`WithActorSystemClusterName`), supporting live HTTP/WebSocket Admin Gateways (`VITE_LIVE_CLUSTERS`) and a local sandbox fallback for UI development.
- **60fps Fluid Curved-Conduit Topology**: HiDPI Canvas2D visualization of `DataCenter` regions, outward-bowing non-overlapping mesh conduits, gradient light-ribbons for explicitly observed traffic (simulation generates illustrative Gossip, Raft, Business, Migration and Fencing flows), arrival ripples, graceful `LEAVING → EXITING → REMOVED` draining, and `UNREACHABLE` failover flights.
- **Nodes & DataCenters**: Strict separation of Gossip `ClusterMemberStatus` and local `ClusterReachability` (including Vivid's local observer `UNKNOWN` semantics), with `DrainVirtualActors` management.
- **Virtual Actors**: Real-time `VirtualRef(kind, name)` ownership (`LookupOwnership`), monotonic `Generation`, `OnRestoreVirtualState` persisted snapshot size, and cross-DC migration tracking.
- **Coordination (Raft) & Cluster Shared Store**: Local Raft observations, Term / Commit / Applied index, Voter / Learner `ChangeMembers` promotion, and interactive namespace `Cluster().Store` CRUD (`Create` / `CompareAndSwap` / `Delete`).
- **Production-Hardened Go Backend (`github.com/kercylan98/vivid-console/gateway`)**:
  - Open **Vivid Admin Gateway Protocol v1** ([PROTOCOL.md](./PROTOCOL.md)) over HTTP + WebSocket (`/api/v1/stream`).
  - **O(1) Pre-Serialized Snapshot Cache** (`CachedSnapshot`) + `Cache-Control: public, max-age=1` when a populated cache is available; initial or uncached diagnostics can still query the local runtime.
  - **Per-IP Token Bucket Rate Limiter** (`IPRateLimiter`) & **WebSocket Connection Cap** (`WSConnectionGuard`, global + per-IP).
  - **RBAC + Server-Side Token Auth** (`GET /api/v1/auth/me`, `super_admin` / `operator` / `viewer`, cluster scopes, strict `readonly` enforcement).

## Repository Layout

```text
├── go.mod                  # Go module: github.com/kercylan98/vivid-console
├── PROTOCOL.md             # Open Vivid Admin Gateway Protocol v1 (HTTP + WebSocket JSON spec)
├── docker-compose.yml      # One-command full-stack launch (Frontend UI + 2 real Vivid Go clusters)
├── gateway/                # Reusable Go backend package (HTTP, WS stream, RBAC, rate limit, observer)
│   ├── auth.go             # Role & Permission matrix (super_admin / operator / viewer)
│   ├── handler.go          # REST endpoints, /api/v1/auth/me, O(1) snapshot cache, CORS
│   ├── observer.go         # Vivid EventStream ObserverActor & monotonic snapshot state
│   ├── protocol.go         # Wire DTOs & StreamFrame definitions
│   ├── ratelimit.go        # Bounded per-IP HTTP rate limiter & WebSocket connection guard
│   └── stream.go           # Ready-to-use gorilla/websocket /api/v1/stream handler
├── deploy/
│   ├── cmd/vivid-node/     # Full reference Vivid node + embedded Console Gateway binary
│   ├── Dockerfile          # Multi-stage Go 1.27+ Vivid node + gateway image
│   ├── Dockerfile.console  # Multi-stage Vite frontend + Caddy reverse proxy image
│   ├── Caddyfile.console   # Self-hosted Caddy reverse proxy for UI + gateways
│   └── docker-compose.yml  # Pure backend stack: 2 isolated Vivid clusters (8 Go containers)
└── src/                    # Modular React 19 + TypeScript + Vite 6 + Tailwind v4 frontend
```

## Quick Start & Self-Hosting

### Option 1: One-Command Full Stack (Frontend + 2 Real Vivid Clusters)

Clone the repository and launch both the Console Web UI (`http://localhost:8080`) and 2 real isolated multi-DC Vivid Go clusters (`vivid-primary` 5 nodes + `vivid-edge` 3 nodes):

```bash
git clone https://github.com/kercylan98/vivid-console.git
cd vivid-console

# Public read-only mode (default, safe for open previews)
docker compose up -d --build

# Or enable admin write operations protected by a server-verified Bearer Token:
VIVID_GATEWAY_MODE=admin VIVID_GATEWAY_ADMIN_TOKEN="vvd_adm_replace_with_strong_secret" \
  docker compose up -d --build
```

Then open **http://localhost:8080** in your browser. Click **管理员登录** in the top-right corner and enter your `VIVID_GATEWAY_ADMIN_TOKEN` to authenticate against `/api/v1/auth/me`.

### Option 2: Embed the Official Go Gateway in Your Existing Vivid Cluster

Import `github.com/kercylan98/vivid-console/gateway` directly in your own Vivid Go application:

```bash
go get github.com/kercylan98/vivid-console/gateway@main
```

See [gateway/README.md](./gateway/README.md) for the complete 20-line integration snippet (including `ObserverActor`, `NewWebSocketHandler`, RBAC tokens, rate limiting, and `CachedSnapshot`).

### Option 3: Frontend Development or Static Hosting

```bash
pnpm install
pnpm dev       # Start local dev server (uses local sandbox fallback when VITE_LIVE_CLUSTERS is unset)
pnpm typecheck # Strict TypeScript verification
pnpm build     # Output static SPA to dist/
```

To bind a static build directly to your live Vivid Gateways (gateway-supplied data, guest read-only by default; unavailable measurements stay unknown):

```bash
VITE_LIVE_CLUSTERS='[{"id":"prod","name":"vivid-prod","displayName":"vivid-prod","environment":"production","accessMode":"readonly","endpointUrl":"https://api.example.com/vivid/api/v1"}]' \
  pnpm build
```

## Backend API Overview (Protocol v1)

Full specification in [PROTOCOL.md](./PROTOCOL.md):

- `GET /api/v1/health` — Gateway liveness, cluster name, protocol version, and access mode.
- `GET /api/v1/auth/me` — Verifies `Authorization: Bearer <token>` and returns `{ authenticated, username, role, accessMode, clusterScopes }`.
- `GET /api/v1/snapshot` — Full cluster snapshot (`nodes`, `virtualActors`, `coordination`, `storeRecords`, `events`, `metricsHistory`).
- `GET /api/v1/stream` (WebSocket) — Streams real-time `snapshot_patch`, `event`, `edge_flow`, `va_flight`, `metrics`, and `ping` frames.
- `POST /api/v1/nodes/{id}/drain` — Invokes `admin.DrainVirtualActors()` (or remote `@console-agent` hook).
- `POST /api/v1/virtual-actors/{kind}/{name}/revoke` — Invokes `admin.RevokeOwnership()`.
- `POST /api/v1/coordination/promote` — Invokes `admin.ChangeMembers()` to promote a Learner to Voter.
- `PUT /api/v1/store/{namespace}/{key}` & `DELETE /api/v1/store/{namespace}/{key}?revision=<rev>` — Strong-consistent `Cluster().Store` CAS operations.

## Compatibility checks

The backend targets Go 1.27 and the Vivid commit pinned in `go.mod`. Run `go test ./...`, `go vet ./...` and `pnpm typecheck` before upgrading Vivid. Tests exercise real TCP/WAL shared-store operations, conditional writes/deletes, read-only permissions and unknown write outcomes.

The live Gateway reports an unverified quorum as `null`; a local Leader observation is not authorization for a new operation. Store records are tracked keys, not a complete database listing. Capacity limits belong to the configured Vivid cluster; the UI does not infer them from default constants.

## Telemetry scope and demonstration traffic

The reference node does **not** start demo Actor writes or seed shared-store records by default. `VIVID_DEMO_TRAFFIC_ENABLED=true` enables both; `VIVID_DEMO_TRAFFIC_INTERVAL` defaults to `900ms`. Active collection is independent: `VIVID_TELEMETRY_ENABLED` defaults to `true`, and `VIVID_TELEMETRY_INTERVAL` to `1600ms`. Both intervals accept `100ms..1m`. These switches also work with Docker Compose.

`internalActorProcessedPerSec` is a delta of the runtime's complete Actor processing counter, including framework work and telemetry itself; it is not business TPS. Network envelope and byte counters include all Remoting traffic. `businessRequestsPerSec` counts only requests handled at the declared `businessScope` (the reference node instruments `demo.virtualTick`), including attempts whose state save fails. It is not a generic application counter or confirmed-commit rate. Queue samples cover endpoint pending envelopes; admission rejection is counted from actual rejection events.

The first observation and counter resets have no rate (`ratesKnown=false`). Node windows use two timestamps from that node; cluster points sum valid node rates over their respective windows and report coverage, not a globally synchronized window. Stale node rates are excluded by the UI. Uninstrumented business latency, CPU, resource limits and directed protocol traffic are unknown; the gateway never infers Raft/Gossip/business edges from ownership or random callers. Empty animation does not prove no network traffic.

Run `./scripts/check-collection.ps1 -OutputDirectory <outside-repo-path>` for a real local TCP/WAL check of idle/no collection, idle/collection and enabled demonstration modes. It records raw before/after counters, windows, business confirmations and errors. This bounded fixture validates classification; it is not a capacity benchmark or evidence of an external deployment. The browser's built-in simulation remains explicitly marked SIMULATION.
