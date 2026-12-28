CREATE TABLE user_cluster_roles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cluster_id TEXT NOT NULL, role TEXT NOT NULL, updated_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, cluster_id)
);
