package gateway

import "slices"

// Role mirrors src/types/auth.ts UserRole for 1:1 RBAC enforcement in Go gateways.
type Role string

const (
	RoleSuperAdmin Role = "super_admin"
	RoleOperator   Role = "operator"
	RoleViewer     Role = "viewer"
)

type Permission string

const (
	PermClusterRead  Permission = "cluster:read"
	PermNodeDrain    Permission = "node:drain"
	PermActorRevoke  Permission = "actor:revoke"
	PermCoordPromote Permission = "coord:promote"
	PermStoreRead    Permission = "store:read"
	PermStoreWrite   Permission = "store:write"
	PermUsersManage  Permission = "users:manage"
)

// Principal represents an authenticated Bearer token holder.
type Principal struct {
	Username      string   `json:"username"`
	Role          Role     `json:"role"`
	ClusterScopes []string `json:"clusterScopes"` // ["*"] or explicit ClusterName allowlist
}

var rolePermissions = map[Role][]Permission{
	RoleSuperAdmin: {
		PermClusterRead, PermNodeDrain, PermActorRevoke,
		PermCoordPromote, PermStoreRead, PermStoreWrite, PermUsersManage,
	},
	RoleOperator: {
		PermClusterRead, PermNodeDrain, PermActorRevoke,
		PermCoordPromote, PermStoreRead, PermStoreWrite,
	},
	RoleViewer: {
		PermClusterRead, PermStoreRead,
	},
}

func (p Principal) Allows(perm Permission, clusterName string) bool {
	allowedPerms := rolePermissions[p.Role]
	if !slices.Contains(allowedPerms, perm) {
		return false
	}
	if slices.Contains(p.ClusterScopes, "*") {
		return true
	}
	return slices.Contains(p.ClusterScopes, clusterName)
}
