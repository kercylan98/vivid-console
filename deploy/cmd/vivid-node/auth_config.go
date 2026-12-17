package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/kercylan98/vivid-console/gateway"
)

// Credentials stay on the server. This file is mounted read-only and is never
// included in frontend assets or connection bookmarks.
func readGatewayTokens(path string) (map[string]gateway.Principal, error) {
	tokens := map[string]gateway.Principal{}
	if strings.TrimSpace(path) == "" {
		return tokens, nil
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, fmt.Errorf("cannot open tokens file")
	}
	defer file.Close()
	decoder := json.NewDecoder(io.LimitReader(file, 1<<20))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&tokens); err != nil {
		return nil, fmt.Errorf("invalid tokens file")
	}
	if decoder.Decode(new(any)) != io.EOF {
		return nil, fmt.Errorf("tokens file requires one JSON object")
	}
	for token, p := range tokens {
		if strings.TrimSpace(token) == "" || strings.TrimSpace(p.Username) == "" || len(p.ClusterScopes) == 0 {
			return nil, fmt.Errorf("each credential requires token, username and explicit cluster scopes")
		}
		switch p.Role {
		case gateway.RoleViewer, gateway.RoleOperator, gateway.RoleSuperAdmin:
		default:
			return nil, fmt.Errorf("unknown credential role")
		}
		for _, scope := range p.ClusterScopes {
			if strings.TrimSpace(scope) == "" {
				return nil, fmt.Errorf("empty cluster scope")
			}
		}
	}
	return tokens, nil
}
