package gateway

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kercylan98/vivid"
	"github.com/kercylan98/vivid/pkg/bootstrap"
	"github.com/kercylan98/vivid/pkg/clusteradmin"
	"github.com/kercylan98/vivid/pkg/log"
)

func storeSystem(t *testing.T) (vivid.ActorSystem, *clusteradmin.Client) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	system := bootstrap.NewActorSystem(
		vivid.WithActorSystemRemoting(address),
		vivid.WithActorSystemLogger(log.NewSilentLogger()),
		vivid.WithActorSystemClusterOptions(
			vivid.WithActorSystemClusterName("console-test"),
			vivid.WithActorSystemClusterBootstrap(true),
			vivid.WithActorSystemClusterLaunchDelay(0),
			vivid.WithActorSystemClusterGracefulShutdownTimeout(50*time.Millisecond),
			vivid.WithActorSystemClusterCoordinationMembers(map[uint64]string{1: address}),
			vivid.WithActorSystemClusterCoordination(vivid.ClusterCoordinationOptions{
				NodeID: 1, Path: filepath.Join(t.TempDir(), "node.wal"), Create: true,
				HeartbeatInterval: 20 * time.Millisecond, ElectionMin: 80 * time.Millisecond, ElectionMax: 160 * time.Millisecond,
			}),
		),
	)
	if err := system.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := system.Stop(3 * time.Second); err != nil {
			t.Error(err)
		}
	})
	admin, err := clusteradmin.New(system)
	if err != nil {
		t.Fatal(err)
	}
	if err := admin.Ready(time.Second).Wait(); err != nil {
		t.Fatal(err)
	}
	// 就绪使用真实多数派读取，而非只观察 Leader 角色。
	deadline := time.Now().Add(3 * time.Second)
	for {
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		_, err := system.Cluster().Store("console").Get(ctx, "ready")
		cancel()
		if err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("store did not become readable: %v", err)
		}
		time.Sleep(10 * time.Millisecond)
	}
	return system, admin
}

func TestGateway_SharedStoreCASAndReadonly(t *testing.T) {
	system, admin := storeSystem(t)
	mutated := 0
	handler := NewHandler(Config{ClusterName: "console-test", System: system, Admin: admin, Observer: NewObserverActor(), AccessMode: AccessModeAdmin,
		Tokens:         map[string]Principal{"secret": {Role: RoleSuperAdmin, ClusterScopes: []string{"console-test"}}},
		OnStoreMutated: func(string, string, bool) { mutated++ },
	})
	call := func(method, path, body, token string) *httptest.ResponseRecorder {
		t.Helper()
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			request.Header.Set("Authorization", "Bearer "+token)
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		return response
	}
	path := "/api/v1/store/config/feature%2Fenabled"
	if w := call("PUT", path, `{"value":"yes"}`, ""); w.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous write: %d", w.Code)
	}
	w := call("PUT", path, `{"value":"yes"}`, "secret")
	if w.Code != http.StatusOK {
		t.Fatalf("create: %d %s", w.Code, w.Body.String())
	}
	var created struct{ Revision string }
	if err := json.Unmarshal(w.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if created.Revision == "" {
		t.Fatal("missing committed version")
	}
	w = call("GET", path, "", "secret")
	if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "no-store" || !strings.Contains(w.Body.String(), `"value":"yes"`) {
		t.Fatalf("read: %d %s", w.Code, w.Body.String())
	}
	w = call("PUT", path, `{"value":"duplicate"}`, "secret")
	if w.Code != http.StatusConflict {
		t.Fatalf("duplicate create: %d %s", w.Code, w.Body.String())
	}
	w = call("PUT", path, `{"value":"invalid","expectedRevision":"12"}`, "secret")
	if w.Code != http.StatusBadRequest {
		t.Fatalf("incomplete revision: %d %s", w.Code, w.Body.String())
	}
	w = call("PUT", path, fmt.Sprintf(`{"value":"updated","expectedRevision":%q}`, created.Revision), "secret")
	if w.Code != http.StatusOK {
		t.Fatalf("CAS: %d %s", w.Code, w.Body.String())
	}
	var updated struct{ Revision string }
	if err := json.Unmarshal(w.Body.Bytes(), &updated); err != nil {
		t.Fatal(err)
	}
	if updated.Revision == "" || updated.Revision == created.Revision {
		t.Fatal("CAS did not advance version")
	}
	w = call("DELETE", path+"?revision="+url.QueryEscape(created.Revision), "", "secret")
	if w.Code != http.StatusConflict {
		t.Fatalf("stale delete: %d", w.Code)
	}
	w = call("DELETE", path+"?revision="+url.QueryEscape(updated.Revision), "", "secret")
	if w.Code != http.StatusOK {
		t.Fatalf("delete: %d %s", w.Code, w.Body.String())
	}
	if mutated != 3 {
		t.Fatalf("unexpected mutation notifications: %d", mutated)
	}
	w = call("GET", path, "", "secret")
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"exists":false`) {
		t.Fatalf("read deleted key: %d %s", w.Code, w.Body.String())
	}
	// 一个已知 Leader 的本地状态不能被转换为“多数派健康”。
	if coordination := ReadCoordination(admin); coordination.LeaderNodeID == 0 || coordination.QuorumHealthy != nil || coordination.HeartbeatIntervalMs != nil || coordination.ElectionMinMs != nil || coordination.ElectionMaxMs != nil {
		t.Fatalf("invalid quorum claim: %+v", coordination)
	}
	readonly := NewHandler(Config{ClusterName: "console-test", System: system, Observer: NewObserverActor(), AccessMode: AccessModeReadOnly, AllowAnonymousRead: true})
	w = httptest.NewRecorder()
	readonly.ServeHTTP(w, httptest.NewRequest("PUT", path, strings.NewReader(`{"value":"denied"}`)))
	if w.Code != http.StatusForbidden {
		t.Fatalf("readonly write: %d", w.Code)
	}
}

func TestGateway_UnobservedCPUIsNull(t *testing.T) {
	data, err := json.Marshal(NodeRuntimeDTO{})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"cpuPercent":null`) {
		t.Fatalf("missing CPU sample must remain unknown: %s", data)
	}
}

func TestGateway_StoreErrorOutcomes(t *testing.T) {
	for _, sample := range []struct {
		err  error
		code int
	}{
		{vivid.ErrorClusterStoreConflict, http.StatusConflict},
		{vivid.ErrorClusterStoreCapacity, http.StatusInsufficientStorage},
		{vivid.ErrorClusterStoreOverloaded, http.StatusTooManyRequests},
		{vivid.ErrorClusterStoreUnavailable, http.StatusServiceUnavailable},
		{vivid.ErrorClusterStoreNotEnabled, http.StatusServiceUnavailable},
		{vivid.ErrorIllegalArgument, http.StatusBadRequest},
		{fmt.Errorf("wrapped: %w", vivid.ErrorClusterStoreOutcomeUnknown), http.StatusServiceUnavailable},
	} {
		w := httptest.NewRecorder()
		writeStoreError(w, sample.err)
		if w.Code != sample.code {
			t.Fatalf("%v: expected %d, received %d", sample.err, sample.code, w.Code)
		}
		if strings.Contains(sample.err.Error(), "outcome is unknown") && !strings.Contains(w.Body.String(), `"outcome":"unknown"`) {
			t.Fatal("unknown write was reported as an ordinary conflict")
		}
	}
}
