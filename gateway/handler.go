package gateway

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
)

// Config configures the Vivid Console HTTP Gateway handler.
type Config struct {
	ClusterName string
	System      vivid.ActorSystem
	Admin       *clusteradmin.Client
	Observer    *ObserverActor

	// AccessMode controls whether write endpoints (drain, revoke, promote, shared-store CAS) are allowed.
	AccessMode AccessMode
	// AuthToken enables single-token Bearer verification when Tokens map is empty.
	AuthToken string
	// Tokens maps Bearer token strings to RBAC Principals (Role + ClusterScopes).
	Tokens map[string]Principal
	// AllowAnonymousRead permits unauthenticated read-only viewer access even when Tokens are configured.
	AllowAnonymousRead bool
	// AllowOrigin configures Access-Control-Allow-Origin (defaults to "*").
	AllowOrigin string
	// RateLimiter optional per-IP HTTP rate limiter (defaults to 12 req/s, burst 24).
	RateLimiter *IPRateLimiter
	// RemoteDrain forwards drain commands to non-local nodes (e.g. via @console-agent Ask).
	RemoteDrain func(ctx context.Context, nodeID string) error
	// SnapshotEnricher augments the base observer snapshot with aggregated per-node metrics,
	// Virtual Actor ownerships (LookupOwnership), tracked shared-store records, and metrics history.
	SnapshotEnricher func(base SnapshotResponse) SnapshotResponse
	// CachedSnapshot optional pre-serialized snapshot JSON bytes served in O(1) without touching Raft.
	CachedSnapshot func() ([]byte, bool)
	// OnStoreMutated optional hook notified when a key is created/updated/deleted via HTTP.
	OnStoreMutated func(namespace, key string, deleted bool)
	// ShardNodes 明确允许 PrepareNode 接纳的稳定编号和广告地址；空表不开放接纳。
	ShardNodes map[uint64]string
	// OnShardAction 接收操作结果供应用保存审计；不包含令牌或引导凭据。
	OnShardAction func(ShardActionAudit)
	// StreamUpgrade optional WebSocket /stream handler (plug in coder/websocket or gorilla/websocket).
	StreamUpgrade http.HandlerFunc
}

type Handler struct {
	cfg       Config
	startedAt time.Time
	mux       *http.ServeMux
}

func NewHandler(cfg Config) *Handler {
	cfg.ShardNodes = maps.Clone(cfg.ShardNodes)
	cfg.Tokens = maps.Clone(cfg.Tokens)
	for key, p := range cfg.Tokens {
		p.ClusterScopes = append([]string(nil), p.ClusterScopes...)
		cfg.Tokens[key] = p
	}
	if cfg.AccessMode == "" {
		cfg.AccessMode = AccessModeReadOnly
	}
	if cfg.AllowOrigin == "" {
		cfg.AllowOrigin = "*"
	}
	if cfg.RateLimiter == nil {
		cfg.RateLimiter = NewIPRateLimiter(12, 24, 2048)
	}

	h := &Handler{
		cfg:       cfg,
		startedAt: time.Now(),
		mux:       http.NewServeMux(),
	}
	h.registerRoutes()
	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Access-Control-Allow-Origin", h.cfg.AllowOrigin)
	w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")

	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if !h.cfg.RateLimiter.Allow(ClientIP(r)) {
		w.Header().Set("Retry-After", "1")
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "rate limit exceeded"})
		return
	}

	if r.URL.Path != "/api/v1/health" && !h.authorize(r) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}

	h.mux.ServeHTTP(w, r)
}

func (h *Handler) registerRoutes() {
	h.mux.HandleFunc("GET /api/v1/health", h.handleHealth)
	h.mux.HandleFunc("GET /api/v1/auth/me", h.handleAuthMe)
	h.mux.HandleFunc("GET /api/v1/snapshot", h.requirePermission(PermClusterRead, h.handleSnapshot))
	h.mux.HandleFunc("POST /api/v1/nodes/{id}/drain", h.requirePermission(PermNodeDrain, h.handleDrainNode))
	h.mux.HandleFunc("POST /api/v1/virtual-actors/{kind}/{name}/revoke", h.requirePermission(PermActorRevoke, h.handleRevokeOwnership))
	h.mux.HandleFunc("POST /api/v1/coordination/promote", h.requirePermission(PermCoordPromote, h.handlePromoteLearner))
	h.mux.HandleFunc("GET /api/v1/shards", h.requirePermission(PermClusterRead, h.handleShards))
	h.mux.HandleFunc("GET /api/v1/shards/locate", h.requirePermission(PermClusterRead, h.handleLocateShard))
	h.mux.HandleFunc("GET /api/v1/shards/retirement", h.requirePermission(PermClusterRead, h.handleRetirement))
	h.mux.HandleFunc("GET /api/v1/shards/{id}/migration", h.requirePermission(PermClusterRead, h.handleMigrationPlan))
	h.mux.HandleFunc("GET /api/v1/shards/{id}", h.requirePermission(PermClusterRead, h.handleObserveShard))
	h.mux.HandleFunc("GET /api/v1/shards/{id}/check", h.requirePermission(PermClusterRead, h.handleCheckShard))
	h.mux.HandleFunc("GET /api/v1/shards/{id}/nodes/{nodeId}", h.requirePermission(PermClusterRead, h.handleShardNode))
	h.mux.HandleFunc("POST /api/v1/shards/{id}/{action}", h.requireShardPermission(h.handleShardAction))
	h.mux.HandleFunc("PUT /api/v1/store/{namespace}/{key}", h.requirePermission(PermStoreWrite, h.handleUpsertStore))
	h.mux.HandleFunc("GET /api/v1/store/{namespace}/{key}", h.requirePermission(PermStoreRead, h.handleGetStore))
	h.mux.HandleFunc("DELETE /api/v1/store/{namespace}/{key}", h.requirePermission(PermStoreWrite, h.handleDeleteStore))

	if h.cfg.StreamUpgrade != nil {
		h.mux.HandleFunc("GET /api/v1/stream", h.requirePermission(PermClusterRead, h.cfg.StreamUpgrade))
	}
}

func (h *Handler) resolvePrincipal(r *http.Request) (Principal, bool, bool) {
	authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
	token := ""
	if strings.HasPrefix(authHeader, "Bearer ") {
		token = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
	}
	// Query credentials are accepted only for WebSocket upgrades, where browsers cannot set Authorization.
	if token == "" && r.URL.Path == "/api/v1/stream" {
		token = strings.TrimSpace(r.URL.Query().Get("token"))
	}
	if token == "" {
		if h.cfg.AccessMode == AccessModeReadOnly && h.cfg.AllowAnonymousRead {
			return Principal{Username: "guest", Role: RoleViewer, ClusterScopes: []string{h.cfg.ClusterName}}, true, false
		}
		return Principal{}, false, false
	}
	if len(h.cfg.Tokens) > 0 {
		p, ok := h.cfg.Tokens[token]
		return p, ok, ok
	}
	if h.cfg.AuthToken == "" || token != h.cfg.AuthToken {
		return Principal{}, false, false
	}
	return Principal{Username: "admin-token", Role: RoleSuperAdmin, ClusterScopes: []string{h.cfg.ClusterName}}, true, true
}

func (h *Handler) authorize(r *http.Request) bool {
	_, ok, _ := h.resolvePrincipal(r)
	return ok
}

func (h *Handler) requirePermission(perm Permission, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if h.cfg.AccessMode == AccessModeReadOnly && perm != PermClusterRead && perm != PermStoreRead {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "gateway is configured in readonly mode"})
			return
		}
		p, ok, _ := h.resolvePrincipal(r)
		if !ok || !p.Allows(perm, h.cfg.ClusterName) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "insufficient RBAC permission: " + string(perm)})
			return
		}
		next(w, r)
	}
}

func (h *Handler) handleAuthMe(w http.ResponseWriter, r *http.Request) {
	p, ok, authed := h.resolvePrincipal(r)
	if !ok {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		return
	}
	if !p.Allows(PermClusterRead, h.cfg.ClusterName) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "cluster scope denied"})
		return
	}
	effectiveMode := AccessModeReadOnly
	if h.cfg.AccessMode == AccessModeAdmin && p.Allows(PermNodeDrain, h.cfg.ClusterName) {
		effectiveMode = AccessModeAdmin
	}
	writeJSON(w, http.StatusOK, AuthMeResponse{
		Authenticated: authed,
		Username:      p.Username,
		Role:          p.Role,
		AccessMode:    effectiveMode,
		ClusterScopes: p.ClusterScopes,
	})
}

func (h *Handler) handleHealth(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	localID, rev, _, _ := h.cfg.Observer.LatestState()
	writeJSON(w, http.StatusOK, HealthResponse{
		Protocol:    ProtocolVersion,
		ClusterName: h.cfg.ClusterName,
		AccessMode:  h.cfg.AccessMode,
		PublicRead:  h.cfg.AccessMode == AccessModeReadOnly && h.cfg.AllowAnonymousRead,
		LocalNodeID: localID,
		Revision:    rev,
		UptimeSec:   int64(time.Since(h.startedAt).Seconds()),
	})
}

func (h *Handler) handleSnapshot(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	if h.cfg.CachedSnapshot != nil {
		if raw, ok := h.cfg.CachedSnapshot(); ok && len(raw) > 0 {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(raw)
			return
		}
	}

	localID, rev, nodes, events := h.cfg.Observer.LatestState()
	coord := ReadCoordination(h.cfg.Admin)

	resp := SnapshotResponse{
		LocalNodeID:      localID,
		Protocol:         ProtocolVersion,
		ClusterName:      h.cfg.ClusterName,
		SnapshotRevision: rev,
		Nodes:            nodes,
		VirtualActors:    []VirtualActorDTO{},
		Coordination:     coord,
		StoreRecords:     []StoreRecordDTO{},
		Events:           events,
		MetricsHistory:   []MetricSampleDTO{},
	}
	if h.cfg.SnapshotEnricher != nil {
		resp = h.cfg.SnapshotEnricher(resp)
	}
	writeJSON(w, http.StatusOK, resp)
}

// ReadCoordination queries the local Raft coordination replica via clusteradmin.
func ReadCoordination(admin *clusteradmin.Client) CoordinationDTO {
	if admin == nil {
		return CoordinationDTO{Members: []CoordinationMemberDTO{}}
	}
	status, err := admin.Status(2 * time.Second).Result()
	if err != nil {
		return CoordinationDTO{Members: []CoordinationMemberDTO{}}
	}
	cfg, cfgErr := admin.Configuration(2 * time.Second).Result()
	members := make([]CoordinationMemberDTO, 0)
	if cfgErr == nil {
		for _, id := range cfg.Stable.Voters {
			role := "FOLLOWER"
			if id == status.Leader {
				role = "LEADER"
			} else if id == status.NodeID && status.Role == vivid.CoordinationCandidate {
				role = "CANDIDATE"
			}
			members = append(members, CoordinationMemberDTO{
				NodeID:  id,
				Role:    role,
				IsVoter: true,
			})
		}
		for _, id := range cfg.Stable.Learners {
			members = append(members, CoordinationMemberDTO{
				NodeID:  id,
				Role:    "LEARNER",
				IsVoter: false,
			})
		}
	}

	role := "FOLLOWER"
	if status.Role == vivid.CoordinationCandidate {
		role = "CANDIDATE"
	} else if status.Role == vivid.CoordinationLeader {
		role = "LEADER"
	}
	return CoordinationDTO{
		LocalNodeID: status.NodeID, LocalRole: role,
		Enabled:              true,
		Term:                 status.Term,
		LeaderNodeID:         status.Leader,
		CommitIndex:          status.Commit,
		AppliedIndex:         status.Applied,
		ConfigurationVersion: status.ConfigurationVersion,
		Joint:                status.Joint,
		// Status 只提供本地观察，已知 Leader 不构成当前多数派授权。
		Members: members,
	}
}

func (h *Handler) handleDrainNode(w http.ResponseWriter, r *http.Request) {
	targetID := r.PathValue("id")
	localID, _, _, _ := h.cfg.Observer.LatestState()

	if targetID == localID {
		if err := h.cfg.Admin.DrainVirtualActors(10 * time.Second); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "drained"})
		return
	}

	if h.cfg.RemoteDrain == nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "remote drain hook not configured"})
		return
	}
	if err := h.cfg.RemoteDrain(r.Context(), targetID); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "drain_dispatched"})
}

func (h *Handler) handleRevokeOwnership(w http.ResponseWriter, r *http.Request) {
	kind := r.PathValue("kind")
	name := r.PathValue("name")
	ownership, err := h.cfg.Admin.LookupOwnership(kind, name, 3*time.Second).Result()
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if !ownership.Exists {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "ownership does not exist"})
		return
	}
	ok, err := h.cfg.Admin.RevokeOwnership(ownership, 3*time.Second).Result()
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"revoked": ok})
}

func (h *Handler) handlePromoteLearner(w http.ResponseWriter, r *http.Request) {
	var body struct {
		NodeID uint64 `json:"nodeId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.NodeID == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid nodeId"})
		return
	}
	cfg, err := h.cfg.Admin.Configuration(2 * time.Second).Result()
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	voters := slices.Clone(cfg.Stable.Voters)
	if !slices.Contains(voters, body.NodeID) {
		voters = append(voters, body.NodeID)
	}
	learners := make([]uint64, 0, len(cfg.Stable.Learners))
	for _, id := range cfg.Stable.Learners {
		if id != body.NodeID {
			learners = append(learners, id)
		}
	}
	res, err := h.cfg.Admin.ChangeMembers(vivid.CoordinationConfigurationChange{
		ExpectedVersion: cfg.Stable.Version,
		Voters:          voters,
		Learners:        learners,
		Timeout:         5 * time.Second,
	}).Result()
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]uint64{"version": res.Version})
}

func (h *Handler) handleUpsertStore(w http.ResponseWriter, r *http.Request) {
	ns := r.PathValue("namespace")
	key := r.PathValue("key")
	var body struct {
		Value            string `json:"value"`
		ExpectedRevision string `json:"expectedRevision"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid json"})
		return
	}
	var expected vivid.ClusterStoreRevision
	if err := expected.UnmarshalText([]byte(body.ExpectedRevision)); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "valid complete revision token required"})
		return
	}
	store := h.cfg.System.Cluster().Store(ns)
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var (
		rev vivid.ClusterStoreRevision
		err error
	)
	if body.ExpectedRevision == "" {
		rev, err = store.Create(ctx, key, []byte(body.Value))
	} else {
		rev, err = store.CompareAndSwap(ctx, key, expected, []byte(body.Value))
	}
	if err != nil {
		writeStoreError(w, err)
		return
	}
	if h.cfg.OnStoreMutated != nil {
		h.cfg.OnStoreMutated(ns, key, false)
	}
	writeJSON(w, http.StatusOK, map[string]string{"revision": rev.String()})
}

func (h *Handler) handleDeleteStore(w http.ResponseWriter, r *http.Request) {
	ns := r.PathValue("namespace")
	key := r.PathValue("key")
	var rev vivid.ClusterStoreRevision
	if err := rev.UnmarshalText([]byte(r.URL.Query().Get("revision"))); err != nil || rev == (vivid.ClusterStoreRevision{}) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "valid nonempty revision token required"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	if err := h.cfg.System.Cluster().Store(ns).Delete(ctx, key, rev); err != nil {
		writeStoreError(w, err)
		return
	}
	if h.cfg.OnStoreMutated != nil {
		h.cfg.OnStoreMutated(ns, key, true)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (h *Handler) handleGetStore(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	record, err := h.cfg.System.Cluster().Store(r.PathValue("namespace")).Get(ctx, r.PathValue("key"))
	if err != nil {
		writeStoreError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"exists": record.Exists, "revision": record.Revision.String(), "value": string(record.Value)})
}

func writeStoreError(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	switch {
	case errors.Is(err, vivid.ErrorClusterStoreOutcomeUnknown):
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "写入结果未知，请先读取核对，不要直接重试", "outcome": "unknown"})
		return
	case errors.Is(err, vivid.ErrorClusterStoreConflict):
		status = http.StatusConflict
	case errors.Is(err, vivid.ErrorIllegalArgument):
		status = http.StatusBadRequest
	case errors.Is(err, vivid.ErrorClusterStoreCapacity):
		status = http.StatusInsufficientStorage
	case errors.Is(err, vivid.ErrorClusterStoreOverloaded):
		status = http.StatusTooManyRequests
	case errors.Is(err, vivid.ErrorClusterStoreNotEnabled), errors.Is(err, vivid.ErrorClusterStoreUnavailable):
		status = http.StatusServiceUnavailable
	}
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
