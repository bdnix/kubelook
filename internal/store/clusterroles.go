package store

import (
	"context"
	"fmt"

	"github.com/bdnix/kubelook/internal/clock"
)

// ClusterRoles stores the Vault role each user chose for a cluster. It outlives the session: the user is asked once.
type ClusterRoles struct {
	db    *DB
	clock clock.Clock
}

// NewClusterRoles returns a ClusterRoles store.
func NewClusterRoles(db *DB, c clock.Clock) *ClusterRoles { return &ClusterRoles{db: db, clock: c} }

// List returns the roles the user chose, by cluster ID.
func (c *ClusterRoles) List(ctx context.Context, userID string) (map[string]string, error) {
	rows, err := c.db.Query(ctx, "SELECT cluster_id, role FROM user_cluster_roles WHERE user_id = ?", userID)
	if err != nil {
		return nil, fmt.Errorf("reading cluster roles: %w", err)
	}
	defer func() { _ = rows.Close() }()
	roles := map[string]string{}
	for rows.Next() {
		var id, role string
		if err := rows.Scan(&id, &role); err != nil {
			return nil, fmt.Errorf("reading cluster roles: %w", err)
		}
		roles[id] = role
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("reading cluster roles: %w", err)
	}
	return roles, nil
}

// Put remembers the role the user chose for the cluster, in place of an earlier one.
func (c *ClusterRoles) Put(ctx context.Context, userID, clusterID, role string) error {
	_, err := c.db.Exec(ctx, `
INSERT INTO user_cluster_roles (user_id, cluster_id, role, updated_at) VALUES (?, ?, ?, ?)
ON CONFLICT (user_id, cluster_id) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at`,
		userID, clusterID, role, ms(c.clock.Now()))
	if err != nil {
		return fmt.Errorf("saving the cluster role: %w", err)
	}
	return nil
}
