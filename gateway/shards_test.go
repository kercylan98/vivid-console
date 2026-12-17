package gateway

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/log"
)

func shardSystem(t *testing.T) (vivid.ActorSystem, *clusteradmin.Client) {
	t.Helper()
	// 采用独立地址与 WAL，真实启用两片并同时托管控制组，核对选片不会落回控制组。
	address := reserveAddress(t)
	path := t.TempDir()
	system := bootstrap.NewActorSystem(vivid.WithActorSystemRemoting(address), vivid.WithActorSystemLogger(log.NewSilentLogger()),
		vivid.WithActorSystemClusterOptions(vivid.WithActorSystemClusterName("shard-console"), vivid.WithActorSystemClusterBootstrap(true),
			vivid.WithActorSystemClusterLaunchDelay(0), vivid.WithActorSystemClusterGracefulShutdownTimeout(50*time.Millisecond),
			vivid.WithActorSystemClusterCoordinationMembers(map[uint64]string{1: address}),
			vivid.WithActorSystemClusterCoordination(vivid.ClusterCoordinationOptions{NodeID: 1, Path: filepath.Join(path, "control.wal"), Create: true}),
			vivid.WithActorSystemClusterSharding(vivid.ClusterShardingOptions{Shards: []vivid.ClusterShardOptions{{Voters: []uint64{1}}, {Voters: []uint64{1}}}, DataCenters: map[uint64]string{1: "east", 4: "east"}, NodeID: 1, Path: filepath.Join(path, "shards"), Create: true})))
	if err := system.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := system.Stop(5 * time.Second); err != nil {
			t.Error(err)
		}
	})
	admin, err := clusteradmin.New(system)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []uint32{0, 1} {
		shard, err := admin.Shard(id)
		if err != nil {
			t.Fatal(err)
		}
		deadline := time.Now().Add(5 * time.Second)
		for {
			ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
			_, err = shard.Check(ctx)
			cancel()
			if err == nil {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal(err)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	return system, admin
}

func reserveAddress(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	return address
}

func TestGateway_ShardScopePermissionsAndAdmission(t *testing.T) {
	system, admin := shardSystem(t)
	address := reserveAddress(t)
	var audits []ShardActionAudit
	config := Config{ClusterName: "shard-console", System: system, Admin: admin, Observer: NewObserverActor(), AccessMode: AccessModeAdmin,
		Tokens:     map[string]Principal{"admin": {Role: RoleSuperAdmin, ClusterScopes: []string{"shard-console"}}, "viewer": {Role: RoleViewer, ClusterScopes: []string{"shard-console"}}, "other": {Role: RoleSuperAdmin, ClusterScopes: []string{"other"}}},
		ShardNodes: map[uint64]string{4: address}, OnShardAction: func(audit ShardActionAudit) { audits = append(audits, audit) }, RateLimiter: NewIPRateLimiter(1000, 1000, 64)}
	h := NewHandler(config)
	call := func(handler http.Handler, method, path, body, token string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+token)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	directory, err := admin.Shards()
	if err != nil {
		t.Fatal(err)
	}
	for _, token := range []string{"viewer", "other"} {
		w := call(h, "POST", "/api/v1/shards/0/add", `{"nodeId":4}`, token)
		if w.Code != 403 {
			t.Fatalf("permission %s: %d %s", token, w.Code, w.Body.String())
		}
	}
	if w := call(h, "GET", "/api/v1/shards", "", "other"); w.Code != 403 {
		t.Fatalf("cluster scope read: %d", w.Code)
	}
	if w := call(h, "GET", "/api/v1/shards/retirement", "", "other"); w.Code != 403 {
		t.Fatalf("cluster scope retirement: %d", w.Code)
	}
	if w := call(h, "GET", "/api/v1/shards/retirement", "", "viewer"); w.Code != 200 || !strings.Contains(w.Body.String(), `"ReadyToStop":false`) {
		t.Fatalf("retirement must expose blockers without stopping: %d %s", w.Code, w.Body.String())
	}
	readonly := config
	readonly.AccessMode = AccessModeReadOnly
	if w := call(NewHandler(readonly), "POST", "/api/v1/shards/0/prepare", `{"nodeId":4}`, "admin"); w.Code != 403 {
		t.Fatalf("readonly write: %d", w.Code)
	}
	if len(audits) != 3 || audits[0].Outcome != "denied" {
		t.Fatalf("denied audit missing: %+v", audits)
	}
	for id := 0; id < 2; id++ {
		w := call(h, "GET", fmt.Sprintf("/api/v1/shards/%d", id), "", "viewer")
		if w.Code != 200 {
			t.Fatalf("observe: %d %s", w.Code, w.Body.String())
		}
		var data struct{ Observation clusteradmin.ShardObservation }
		if err := json.Unmarshal(w.Body.Bytes(), &data); err != nil {
			t.Fatal(err)
		}
		if data.Observation.Group != directory[id].Group || data.Observation.ObservedAt.IsZero() {
			t.Fatalf("wrong group observation: %+v", data.Observation)
		}
	}
	var observed struct{ Observation clusteradmin.ShardObservation }
	w := call(h, "GET", "/api/v1/shards/0", "", "viewer")
	if err := json.Unmarshal(w.Body.Bytes(), &observed); err != nil {
		t.Fatal(err)
	}
	if observed.Observation.Group == directory[1].Group {
		t.Fatal("siblings share group")
	}
	w = call(h, "GET", "/api/v1/shards/1/check", "", "viewer")
	var checked struct{ Check clusteradmin.ShardCheck }
	if err := json.Unmarshal(w.Body.Bytes(), &checked); err != nil || w.Code != 200 || checked.Check.Group != directory[1].Group || checked.Check.State != "available" || checked.Check.CheckedAt.IsZero() {
		t.Fatalf("explicit check: %d %s %v", w.Code, w.Body.String(), err)
	}
	for _, query := range []string{"type=actor&kind=account&name=42", "type=store&namespace=accounts&key=42"} {
		w = call(h, "GET", "/api/v1/shards/locate?"+query, "", "viewer")
		var located clusteradmin.ShardDescriptor
		if err := json.Unmarshal(w.Body.Bytes(), &located); err != nil || w.Code != 200 || located.Group != directory[located.ID].Group {
			t.Fatalf("locate: %d %s %v", w.Code, w.Body.String(), err)
		}
	}
	wrong := fmt.Sprintf(`{"group":%q,"nodeId":4,"address":%q}`, directory[0].Group, "other.example:9999")
	if w := call(h, "POST", "/api/v1/shards/0/prepare", wrong, "admin"); w.Code != 403 {
		t.Fatalf("address mismatch allowed: %d %s", w.Code, w.Body.String())
	}
	if w := call(h, "POST", "/api/v1/shards/0/prepare", fmt.Sprintf(`{"group":%q,"nodeId":4,"address":%q}`, directory[1].Group, address), "admin"); w.Code != 409 {
		t.Fatalf("cross group accepted: %d", w.Code)
	}
	valid := fmt.Sprintf(`{"group":%q,"nodeId":4,"address":%q,"dataCenter":"new-region"}`, directory[0].Group, address)
	w = call(h, "POST", "/api/v1/shards/0/prepare", valid, "admin")
	if w.Code != 200 {
		t.Fatalf("prepare: %d %s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `"DataCenter":"new-region"`) {
		t.Fatalf("committed region missing: %s", w.Body.String())
	}
	w = call(h, "GET", "/api/v1/shards/0/migration?oldId=1&targetId=4", "", "viewer")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"NextAction":"declare_replacement"`) || strings.Contains(w.Body.String(), `"Digest"`) {
		t.Fatalf("migration plan must not leak bootstrap credentials: %d %s", w.Code, w.Body.String())
	}
	// 已有预留也不能绕过新网关撤销的接纳允许清单。
	revoked := config
	revoked.ShardNodes = nil
	for action, body := range map[string]string{
		"add":     fmt.Sprintf(`{"group":%q,"nodeId":4}`, directory[0].Group),
		"change":  fmt.Sprintf(`{"group":%q,"expectedVersion":1,"voters":[1],"learners":[4]}`, directory[0].Group),
		"replace": fmt.Sprintf(`{"group":%q,"oldId":1,"learnerId":4}`, directory[0].Group),
	} {
		if w := call(NewHandler(revoked), "POST", "/api/v1/shards/0/"+action, body, "admin"); w.Code != 403 {
			t.Fatalf("revoked %s allowed: %d %s", action, w.Code, w.Body.String())
		}
	}
	if w := call(h, "POST", "/api/v1/shards/0/prepare", valid+`{}`, "admin"); w.Code != 400 {
		t.Fatalf("multiple objects accepted: %d", w.Code)
	}
	// 审计目的地异常不能把已知读取/预留结果改写成失败并诱发重发。
	panicAudit := config
	panicAudit.OnShardAction = func(ShardActionAudit) { panic("audit unavailable") }
	if w := call(NewHandler(panicAudit), "POST", "/api/v1/shards/0/prepare", valid, "admin"); w.Code != 200 {
		t.Fatalf("audit changed accepted response: %d %s", w.Code, w.Body.String())
	}
	w = call(h, "GET", "/api/v1/shards/0/nodes/4?credentials=true", "", "viewer")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"Bootstrap":null`) {
		t.Fatalf("viewer credentials leaked: %d %s", w.Code, w.Body.String())
	}
	w = call(h, "GET", "/api/v1/shards/0/nodes/4?credentials=true", "", "admin")
	if w.Code != 200 || strings.Contains(w.Body.String(), `"Bootstrap":null`) {
		t.Fatalf("admin cannot recover prepared credentials: %d %s", w.Code, w.Body.String())
	}
	// 另一片不能看到该次预留，控制组查询也不能把它当作自身管理操作。
	w = call(h, "GET", "/api/v1/shards/1/nodes/4", "", "viewer")
	if w.Code != 200 || strings.Contains(w.Body.String(), address) {
		t.Fatalf("preparation leaked to sibling: %s", w.Body.String())
	}
	preparation, err := admin.Node(4, time.Second).Result()
	if err != nil || preparation.Phase != clusteradmin.NodeUnregistered {
		t.Fatalf("operation reached control group: %+v %v", preparation, err)
	}
	for _, audit := range audits {
		if strings.Contains(fmt.Sprint(audit), "Digest") {
			t.Fatal("credential leaked into audit")
		}
	}
	// 纯调用网关有路由目录，但没有本地副本时必须返回缺失，不能伪造零值健康样本。
	caller := bootstrap.NewActorSystem(vivid.WithActorSystemRemoting(reserveAddress(t)), vivid.WithActorSystemLogger(log.NewSilentLogger()),
		vivid.WithActorSystemClusterOptions(vivid.WithActorSystemClusterName("shard-console"), vivid.WithActorSystemClusterBootstrap(true),
			vivid.WithActorSystemClusterLaunchDelay(0), vivid.WithActorSystemClusterGracefulShutdownTimeout(50*time.Millisecond),
			vivid.WithActorSystemClusterCoordinationMembers(map[uint64]string{1: directory[0].InitialReplicas[0].Address}),
			vivid.WithActorSystemClusterSharding(vivid.ClusterShardingOptions{Shards: []vivid.ClusterShardOptions{{Voters: []uint64{1}}, {Voters: []uint64{1}}}, DataCenters: map[uint64]string{1: "east", 4: "east"}})))
	if err := caller.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = caller.Stop(5 * time.Second) })
	callerAdmin, err := clusteradmin.New(caller)
	if err != nil {
		t.Fatal(err)
	}
	callerConfig := config
	callerConfig.System, callerConfig.Admin = caller, callerAdmin
	if w := call(NewHandler(callerConfig), "GET", "/api/v1/shards/0", "", "viewer"); w.Code != 503 || strings.Contains(w.Body.String(), `"observation"`) {
		t.Fatalf("unhosted observation fabricated: %d %s", w.Code, w.Body.String())
	}
}
