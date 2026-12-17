package gateway

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAuthenticationAndClusterScope(t *testing.T) {
	tokens := map[string]Principal{
		"admin":   {Username: "admin", Role: RoleSuperAdmin, ClusterScopes: []string{"production"}},
		"viewer":  {Username: "viewer", Role: RoleViewer, ClusterScopes: []string{"production"}},
		"foreign": {Username: "foreign", Role: RoleSuperAdmin, ClusterScopes: []string{"other"}},
		"empty":   {Username: "empty", Role: RoleSuperAdmin},
	}
	cases := []struct {
		name        string
		mode        AccessMode
		anonymous   bool
		path, token string
		want        int
	}{
		{"admin requires login", AccessModeAdmin, true, "/snapshot", "", 401},
		{"admin websocket requires login", AccessModeAdmin, true, "/stream", "", 401},
		{"public readonly", AccessModeReadOnly, true, "/snapshot", "", 200},
		{"private readonly", AccessModeReadOnly, false, "/snapshot", "", 401},
		{"valid scoped viewer", AccessModeAdmin, false, "/snapshot", "viewer", 200},
		{"foreign HTTP scope", AccessModeAdmin, false, "/snapshot", "foreign", 403},
		{"foreign websocket scope", AccessModeAdmin, false, "/stream", "foreign", 403},
		{"empty scope", AccessModeAdmin, false, "/snapshot", "empty", 403},
		{"foreign identity", AccessModeAdmin, false, "/auth/me", "foreign", 403},
		{"query tokens rejected on HTTP", AccessModeAdmin, false, "/snapshot?token=admin", "", 401},
		{"query tokens accepted on websocket", AccessModeAdmin, false, "/stream?token=viewer", "", 204},
		{"public health", AccessModeAdmin, false, "/health", "", 200},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			upgraded := false
			h := NewHandler(Config{ClusterName: "production", Observer: NewObserverActor(), AccessMode: tc.mode, AllowAnonymousRead: tc.anonymous, Tokens: tokens,
				StreamUpgrade:  func(w http.ResponseWriter, r *http.Request) { upgraded = true; w.WriteHeader(204) },
				CachedSnapshot: func() ([]byte, bool) { return []byte(`{"nodes":[]}`), true },
			})
			r := httptest.NewRequest("GET", "/api/v1"+tc.path, nil)
			if tc.token != "" {
				r.Header.Set("Authorization", "Bearer "+tc.token)
			}
			w := httptest.NewRecorder()
			h.ServeHTTP(w, r)
			if w.Header().Get("Cache-Control") != "private, no-store" {
				t.Fatal("authenticated responses and authentication errors must not be cached")
			}
			if w.Code != tc.want {
				t.Fatalf("status %d, want %d: %s", w.Code, tc.want, w.Body.String())
			}
			if tc.want != 204 && upgraded {
				t.Fatal("unauthorized request reached stream upgrader")
			}
		})
	}
	for _, mode := range []AccessMode{AccessModeAdmin, AccessModeReadOnly} {
		t.Run(string(mode)+" write guard", func(t *testing.T) {
			for _, token := range []string{"viewer", "foreign", "empty", ""} {
				h := NewHandler(Config{ClusterName: "production", Observer: NewObserverActor(), AccessMode: mode, AllowAnonymousRead: true, Tokens: tokens})
				r := httptest.NewRequest("POST", "/api/v1/nodes/test/drain", nil)
				if token != "" {
					r.Header.Set("Authorization", "Bearer "+token)
				}
				w := httptest.NewRecorder()
				h.ServeHTTP(w, r)
				if w.Code != 401 && w.Code != 403 {
					t.Fatalf("write permitted for %q: %d", token, w.Code)
				}
			}
			if mode == AccessModeReadOnly {
				h := NewHandler(Config{ClusterName: "production", Observer: NewObserverActor(), AccessMode: mode, Tokens: tokens})
				r := httptest.NewRequest("POST", "/api/v1/nodes/test/drain", nil)
				r.Header.Set("Authorization", "Bearer admin")
				w := httptest.NewRecorder()
				h.ServeHTTP(w, r)
				if w.Code != 403 {
					t.Fatalf("readonly admin write: %d", w.Code)
				}
			}
		})
	}
	// Empty credentials must fail closed even if the embedding application misconfigures anonymous reads.
	h := NewHandler(Config{ClusterName: "production", AccessMode: AccessModeAdmin, AllowAnonymousRead: true})
	for _, path := range []string{"/snapshot", "/stream"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1"+path, nil))
		if w.Code != 401 {
			t.Fatalf("empty credentials allowed %s", path)
		}
	}
}
