package gateway

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
)

// ShardActionAudit 描述一次已发送管理请求的结果，不证明异步替换已经完成。
type ShardActionAudit struct {
	At                                 time.Time
	Username, Cluster, Action, Outcome string
	Shard                              uint32
}

func (h *Handler) auditShard(audit ShardActionAudit) {
	if h.cfg.OnShardAction != nil {
		// 审计输出失败不能改变已经提交的管理结果，也不能导致客户端误判后重发。
		defer func() { _ = recover() }()
		h.cfg.OnShardAction(audit)
	}
}

func (h *Handler) handleShards(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.cfg.Admin == nil {
		writeJSON(w, 503, map[string]string{"error": "cluster administration unavailable"})
		return
	}
	shards, err := h.cfg.Admin.Shards()
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error()})
		return
	}
	if shards == nil {
		shards = []clusteradmin.ShardDescriptor{}
	}
	writeJSON(w, 200, map[string]any{"shards": shards, "scope": "gateway-local", "auditConfigured": h.cfg.OnShardAction != nil})
}

func (h *Handler) handleLocateShard(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.cfg.Admin == nil {
		writeJSON(w, 503, map[string]string{"error": "cluster administration unavailable"})
		return
	}
	var descriptor clusteradmin.ShardDescriptor
	var err error
	switch r.URL.Query().Get("type") {
	case "actor":
		descriptor, err = h.cfg.Admin.LocateActor(r.URL.Query().Get("kind"), r.URL.Query().Get("name"))
	case "store":
		descriptor, err = h.cfg.Admin.LocateStore(r.URL.Query().Get("namespace"), r.URL.Query().Get("key"))
	default:
		writeJSON(w, 400, map[string]string{"error": "type must be actor or store"})
		return
	}
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, 200, descriptor)
}

func (h *Handler) selectedShard(r *http.Request) (*clusteradmin.Client, uint32, error) {
	id, err := strconv.ParseUint(r.PathValue("id"), 10, 32)
	if err != nil || h.cfg.Admin == nil {
		return nil, 0, vivid.ErrorIllegalArgument
	}
	shard, err := h.cfg.Admin.Shard(uint32(id))
	return shard, uint32(id), err
}

func (h *Handler) handleObserveShard(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	shard, _, err := h.selectedShard(r)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	// 每次只检查用户选择的一片，不按分片数制造并发请求或跨组抓取。
	observation, err := shard.Observe(2 * time.Second).Result()
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error(), "scope": "gateway-local"})
		return
	}
	writeJSON(w, 200, map[string]any{"observation": observation, "configuration": observation.Configuration, "configurationError": observation.Error, "scope": "gateway-local"})
}

func (h *Handler) requireShardPermission(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		principal, ok, _ := h.resolvePrincipal(r)
		if !ok || h.cfg.AccessMode == AccessModeReadOnly || !principal.Allows(PermCoordPromote, h.cfg.ClusterName) {
			id, _ := strconv.ParseUint(r.PathValue("id"), 10, 32)
			h.auditShard(ShardActionAudit{At: time.Now(), Username: principal.Username, Cluster: h.cfg.ClusterName, Action: r.PathValue("action"), Outcome: "denied", Shard: uint32(id)})
			writeJSON(w, 403, map[string]string{"error": "readonly gateway or insufficient coord:promote permission for this cluster"})
			return
		}
		next(w, r)
	}
}

func (h *Handler) handleCheckShard(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	shard, _, err := h.selectedShard(r)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	check, checkErr := shard.Check(ctx)
	// 即使读取失败也返回诊断分类与时间；它不授予后续操作的权限。
	writeJSON(w, 200, map[string]any{"check": check, "error": errorText(checkErr)})
}

func (h *Handler) handleMigrationPlan(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	shard, _, err := h.selectedShard(r)
	oldID, oldErr := strconv.ParseUint(r.URL.Query().Get("oldId"), 10, 64)
	targetID, targetErr := strconv.ParseUint(r.URL.Query().Get("targetId"), 10, 64)
	if err != nil || oldErr != nil || targetErr != nil || oldID == 0 || targetID == 0 || oldID == targetID {
		writeJSON(w, 400, map[string]string{"error": "select distinct valid source and target members"})
		return
	}
	plan, err := shard.PlanMigration(oldID, targetID, 2*time.Second)
	// 迁移计划只提供操作依据；启动凭据仍只能通过显式受权的节点查询获取。
	if plan.Target != nil {
		plan.Target.Bootstrap = nil
	}
	if plan.Observation.Preparation != nil {
		plan.Observation.Preparation.Bootstrap = nil
	}
	if err != nil {
		writeJSON(w, 503, map[string]any{"error": err.Error(), "plan": plan})
		return
	}
	writeJSON(w, 200, plan)
}

func (h *Handler) handleRetirement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if h.cfg.Admin == nil {
		writeJSON(w, 503, map[string]string{"error": "cluster administration unavailable"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	report, err := h.cfg.Admin.Retirement(ctx)
	if err != nil {
		writeJSON(w, 503, map[string]any{"error": err.Error(), "retirement": report})
		return
	}
	writeJSON(w, 200, report)
}

func (h *Handler) handleShardNode(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	shard, _, err := h.selectedShard(r)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	id, err := strconv.ParseUint(r.PathValue("nodeId"), 10, 64)
	if err != nil || id == 0 {
		writeJSON(w, 400, map[string]string{"error": "invalid nodeId"})
		return
	}
	preparation, err := shard.Node(id, time.Second).Result()
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error()})
		return
	}
	// 凭据只向具有同等写权限的管理者显式返回，不进入普通只读观察或审计内容。
	principal, _, _ := h.resolvePrincipal(r)
	if r.URL.Query().Get("credentials") != "true" || h.cfg.AccessMode != AccessModeAdmin || !principal.Allows(PermCoordPromote, h.cfg.ClusterName) {
		preparation.Bootstrap = nil
	}
	writeJSON(w, 200, preparation)
}

type shardActionRequest struct {
	Group            string   `json:"group"`
	NodeID           uint64   `json:"nodeId"`
	Address          string   `json:"address"`
	DataCenter       string   `json:"dataCenter"`
	ExpectedVersion  uint64   `json:"expectedVersion"`
	Voters           []uint64 `json:"voters"`
	Learners         []uint64 `json:"learners"`
	OldID            uint64   `json:"oldId"`
	LearnerID        uint64   `json:"learnerId"`
	ExpectedRevision uint64   `json:"expectedRevision"`
	Cancel           bool     `json:"cancel"`
}

func (h *Handler) handleShardAction(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	shard, id, err := h.selectedShard(r)
	if err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	action := r.PathValue("action")
	if action != "prepare" && action != "add" && action != "change" && action != "replace" {
		writeJSON(w, 404, map[string]string{"error": "unknown shard action"})
		return
	}
	principal, _, _ := h.resolvePrincipal(r)
	outcome := "failed"
	defer func() {
		h.auditShard(ShardActionAudit{At: time.Now(), Username: principal.Username, Cluster: h.cfg.ClusterName, Action: action, Outcome: outcome, Shard: id})
	}()
	var body shardActionRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&body); err != nil {
		writeJSON(w, 400, map[string]string{"error": "invalid request body"})
		return
	}
	if decoder.Decode(new(any)) != io.EOF {
		writeJSON(w, 400, map[string]string{"error": "one JSON object required"})
		return
	}
	directory, directoryErr := h.cfg.Admin.Shards()
	if directoryErr != nil || int(id) >= len(directory) || body.Group == "" || body.Group != directory[id].Group {
		writeJSON(w, 409, map[string]string{"error": "shard group changed or missing; refresh the directory before issuing a new action"})
		return
	}
	var result any
	switch action {
	case "prepare":
		allowed, ok := h.cfg.ShardNodes[body.NodeID]
		address, valid := normalizedShardAddress(body.Address)
		approved, allowValid := normalizedShardAddress(allowed)
		if !ok || !valid || !allowValid || address != approved {
			writeJSON(w, 403, map[string]string{"error": "node ID and address are not in the gateway admission allowlist"})
			return
		}
		result, err = shard.PrepareNode(clusteradmin.NodeRequest{ID: body.NodeID, Address: address, DataCenter: body.DataCenter}).Result()
	case "add":
		if !h.allowedShardNode(shard, body.NodeID) {
			writeJSON(w, 403, map[string]string{"error": "node is not admitted by this gateway allowlist"})
			return
		}
		result, err = shard.AddNode(body.NodeID, 5*time.Second).Result()
	case "change":
		if body.ExpectedVersion == 0 {
			writeJSON(w, 400, map[string]string{"error": "expectedVersion is required"})
			return
		}
		for _, node := range append(append([]uint64(nil), body.Voters...), body.Learners...) {
			if !h.allowedShardNode(shard, node) {
				writeJSON(w, 403, map[string]string{"error": "target configuration contains a node outside the gateway allowlist"})
				return
			}
		}
		result, err = shard.ChangeMembers(vivid.CoordinationConfigurationChange{ExpectedVersion: body.ExpectedVersion, Voters: body.Voters, Learners: body.Learners, Timeout: 5 * time.Second}).Result()
	case "replace":
		if !body.Cancel && !h.allowedShardNode(shard, body.LearnerID) {
			writeJSON(w, 403, map[string]string{"error": "replacement target is not admitted by this gateway allowlist"})
			return
		}
		result, err = shard.ReplaceMember(vivid.CoordinationMemberReplacement{OldID: body.OldID, LearnerID: body.LearnerID, ExpectedRevision: body.ExpectedRevision, Cancel: body.Cancel, Timeout: 5 * time.Second}).Result()
	}
	if err != nil {
		// 管理命令只发送一次；不确定错误保留未知语义，后续通过观察查询核对。
		if errors.Is(err, vivid.ErrorCoordinationOutcomeUnknown) || errors.Is(err, vivid.ErrorFutureTimeout) || errors.Is(err, context.DeadlineExceeded) {
			outcome = "unknown"
			writeJSON(w, 503, map[string]string{"error": "管理请求结果未知，请查询该分片的配置和成员准备进度，不要直接重试", "outcome": outcome})
			return
		}
		writeJSON(w, 409, map[string]string{"error": err.Error(), "outcome": outcome})
		return
	}
	outcome = "accepted"
	writeJSON(w, 200, map[string]any{"outcome": outcome, "result": result, "auditConfigured": h.cfg.OnShardAction != nil})
}

// 初始成员沿用稳定目录身份；新增成员每次提交前仍须在当前允许清单内，不能靠已有预留绕过撤销。
func (h *Handler) allowedShardNode(shard *clusteradmin.Client, id uint64) bool {
	if id == 0 {
		return false
	}
	directory, err := h.cfg.Admin.Shards()
	if err != nil {
		return false
	}
	for _, descriptor := range directory {
		for _, replica := range descriptor.InitialReplicas {
			if replica.ID == id {
				return true
			}
		}
	}
	allowed, ok := h.cfg.ShardNodes[id]
	if !ok {
		return false
	}
	approved, valid := normalizedShardAddress(allowed)
	if !valid {
		return false
	}
	preparation, err := shard.Node(id, time.Second).Result()
	if err != nil {
		return false
	}
	address, valid := normalizedShardAddress(preparation.Address)
	return valid && address == approved
}

func normalizedShardAddress(value string) (string, bool) {
	host, port, err := net.SplitHostPort(strings.TrimSpace(value))
	if err != nil || host == "" {
		return "", false
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 {
		return "", false
	}
	return net.JoinHostPort(strings.ToLower(host), fmt.Sprint(n)), true
}

func errorText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}
