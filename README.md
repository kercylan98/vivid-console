# Vivid Console

English | [简体中文](README.zh-CN.md)

Official multi-cluster management console and Go Admin Gateway backend for the [Vivid](https://github.com/kercylan98/vivid) distributed Actor Model framework.

> **Live Deployment (Real Multi-Cluster Docker Backend)**: [https://anywhere.ltd/vivid/console/](https://anywhere.ltd/vivid/console/)

## Key Capabilities

- **Multi-Cluster Fleet Management**: Register, switch, and monitor multiple independent Vivid logical clusters (`WithActorSystemClusterName`), supporting live HTTP/WebSocket Admin Gateways (`VITE_LIVE_CLUSTERS`); no simulation fallback is provided.
- **60fps Fluid Curved-Conduit Topology**: HiDPI Canvas2D visualization of `DataCenter` regions, outward-bowing non-overlapping mesh conduits, gradient light-ribbons for explicitly observed traffic, arrival ripples, graceful `LEAVING → EXITING → REMOVED` draining, and paths for observed ownership changes. Unreachability alone does not imply migration.
- **Nodes & DataCenters**: Strict separation of Gossip `ClusterMemberStatus` and local `ClusterReachability` (including Vivid's local observer `UNKNOWN` semantics), with `DrainVirtualActors` management.
- **Virtual Actors**: Real-time `kind.Ref(key)` ownership (`LookupOwnership`), monotonic `Generation`, `OnRestoreVirtualState` persisted snapshot size, and cross-DC migration tracking.
- **Coordination (Raft) & Cluster Shared Store**: Local Raft observations, Term / Commit / Applied index, Voter / Learner `ChangeMembers` promotion, and interactive namespace `Cluster().Store` CRUD (`Create` / `CompareAndSwap` / `Delete`).
- **Go Admin Gateway Backend (`github.com/kercylan98/vivid-console/gateway`)**:
  - Open **Vivid Admin Gateway Protocol v1** ([PROTOCOL.md](./PROTOCOL.md)) over HTTP + WebSocket (`/api/v1/stream`).
  - **O(1) Pre-Serialized Snapshot Cache** (`CachedSnapshot`) + `Cache-Control: private, no-store` when a populated cache is available; initial or uncached diagnostics can still query the local runtime.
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

Then open **http://localhost:8080** in your browser. Click **Admin sign-in** in the top-right corner and enter your `VIVID_GATEWAY_ADMIN_TOKEN` to authenticate against `/api/v1/auth/me`.

### Option 2: Embed the Official Go Gateway in Your Existing Vivid Cluster

Import `github.com/kercylan98/vivid-console/gateway` directly in your own Vivid Go application:

```bash
go get github.com/kercylan98/vivid-console/gateway@main
```

See [gateway/README.md](./gateway/README.md) for the complete 20-line integration snippet (including `ObserverActor`, `NewWebSocketHandler`, RBAC tokens, rate limiting, and `CachedSnapshot`).

### Option 3: Frontend Development or Static Hosting

```bash
pnpm install
pnpm dev       # Start the dev server; without configured gateways, the view remains empty
pnpm typecheck # Strict TypeScript verification
pnpm build     # Output static SPA to dist/
```

To bind a static build directly to your live Vivid Gateways (gateway-supplied data, guest read-only by default; unavailable measurements stay unknown):

```bash
VITE_LIVE_CLUSTERS='[{"id":"prod","name":"vivid-prod","displayName":"vivid-prod","environment":"production","accessMode":"readonly","endpointUrl":"https://api.example.com/vivid/api/v1"}]' \
  pnpm build
```

## Interface languages

The interface defaults to **English**, including first visits from a Chinese-language browser. Select **简体中文** in the header to switch to Chinese; the explicit choice is saved locally and restored on the next visit. Switching language preserves the active cluster, selected view, connection, and in-memory credentials. The document language, page title, navigation, observation panels, form validation, tooltips, accessibility labels, and known Gateway event/Canvas labels follow the choice.

Cluster names, Actor kinds/names, node identities, addresses, store values, raw diagnostic payloads, and unknown application messages remain unchanged. Built-in event templates translate only their fixed wording; parameters retain the observed values. The UI does not request extra telemetry or change protocol fields to translate observations.

For bilingual deployment presets, set `displayName` and `description` in English and optionally provide `displayNameZh` and `descriptionZh` in each `VITE_LIVE_CLUSTERS` entry. These captions follow the language choice while cluster IDs and gateway endpoints remain unchanged.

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

The reference node registers probe actors with `NewVirtualActorKind[string]` and `WithActorSystemVirtualActor`. String keys retain their existing logical names and persisted state identities. The Gateway treats virtual names as opaque identifiers; applications encode and decode composite keys with their own `VirtualActorKind`, while Console uses the resulting `(kind, name)` for observation and management.

The reference node performs a bounded `admin.Check` majority read during active collection and includes `quorumCheck` (state, time, term, index, expiry). The UI treats expired or unknown checks as unverified; a successful check is never authorization for a later operation. Embedded Gateways without an explicit check still report `quorumHealthy: null`. Store records are tracked keys, not a complete database listing. Capacity limits belong to the configured Vivid cluster; the UI does not infer them from default constants.

## Production access and truthful observations

Console only connects to real Admin Gateways. Without configured endpoints it starts with an empty connection; no generated nodes, users, state, metrics or traffic are inserted. Clearing a selected node keeps the inspector closed across snapshot updates. Removed node selections clear without selecting another member.

Public read-only mode requires `AccessModeReadOnly` plus `AllowAnonymousRead: true` in an embedded gateway. A private or admin gateway requires server-verified credentials. Admin mode without configured credentials fails closed; the reference node refuses to start. Roles and explicit `clusterScopes` are enforced for both HTTP and WebSocket before data is returned. An empty scope grants no cluster access. Read-only mode forbids writes even with an administrator token. `/health` exposes access-policy discovery without login; it grants no access to snapshots.

The browser stores connection bookmarks, theme and language preferences, never credentials or generated identities. A token is held in memory and sent only to its verified endpoint. Account provisioning and revocation belong to the server identity system; Console does not issue local tokens. For the reference node, use `VIVID_GATEWAY_ADMIN_TOKEN` or a server-side JSON token file through `VIVID_GATEWAY_TOKENS_FILE` (see [deployment guide](deploy/README.md)). The reusable Gateway accepts a `Tokens` principal map from the embedding application.

## Observation scope and optional deployment workload

Active telemetry defaults to `VIVID_TELEMETRY_ENABLED=true` at `VIVID_TELEMETRY_INTERVAL=1600ms`. A first sample or counter reset has no rate. Internal Actor counters include framework and collection activity. Business throughput is unknown unless the application instruments its declared scope; it is never inferred from internal messages.

`deploy/workload` is a separate opt-in probe application, disabled by default. `VIVID_DEPLOYMENT_WORKLOAD_ENABLED=true` registers and drives three cluster-unique `probeKind.Ref(name)` entities (`cluster`, `region-a`, `region-b`) with actual Raft-backed state saves before replying. Virtual Actor scope follows the sending system: local without cluster configuration, cluster-wide with it; no separate enable switch is required. `VIVID_DEPLOYMENT_WORKLOAD_INTERVAL` defaults to `900ms`. These are deployment probes, not orders, sessions, rooms or inferred customer traffic. No sample shared-store records are inserted. Generic integrations import `gateway`, without importing this workload.

The reference node emits observed telemetry requests/replies and failed attempts, successful probe request/reply pairs, and native Remoting connection establishment/closure/failure observations as directed animation hints, retaining fractional rates below one message/second. Failure ribbons terminate early and never signal successful delivery. They do not describe routing hops or complete network traffic. Gossip labels come from collected dispatches and probe timeouts; dispatch does not prove peer receipt. Raft traffic stays unknown without explicit per-edge instrumentation. Ownership-change paths do not represent snapshot-transfer packets. Ownership query failures are displayed as unverified rather than reusing a historical owner as current.

A real bounded `admin.Check` majority read provides state, term, index and an expiry. Leader identity, Gossip reachability and Term 1 do not prove or disprove a majority. Expired, canceled and unavailable observations remain distinct. A successful read check is never authorization for a later operation.

## Deployment lifecycle and fault rehearsal

An optional host-side [rehearsal controller](deploy/rehearsal/README.md) performs real joins, graceful exits, restarts, pauses and crashes. Independent randomized schedules overlap naturally while preserving Raft majority constraints. It is independent of the public read-only Console and disabled unless explicitly installed and started by the operator. It includes allowlisted targets, a recovery journal and systemd stop/restart recovery.

Run `pnpm run test:i18n`, `pnpm run test:stream`, `pnpm run test:telemetry`, `pnpm run test:shards`, `pnpm run test:auth`, `pnpm run test:topology`, `pnpm build`, `go test ./...`, `go vet ./...`, and `python3 -m unittest discover -s deploy/rehearsal -v`. `scripts/check-collection.ps1` additionally records real TCP/WAL idle and probe-load comparisons. These checks validate their stated contracts, not general application capacity.

Node state changes crossfade between observed snapshots; disappearance ghosts are noninteractive. Unobserved drain/fencing progress is null. Session failure windows are caller-specific and cannot be inferred as a global node countdown from reachability.

Topology placement is stable by region name and node address. Leader changes update roles and coordination notices without rearranging regions. Nodes and regions transition smoothly and respect reduced-motion preferences. Recent observed Leader / Term changes remain visible; voting messages appear only if actually collected. The rehearsal supports region joins/exits, worker eviction and recreation, and draining confirmed Actor hosts; see the [rehearsal guide](deploy/rehearsal/README.md).
