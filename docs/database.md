# The database

Kubelook keeps its sessions, encrypted session credentials, user settings, durable jobs and audit records in one SQL database.
It reaches the database through one URL, `KUBELOOK_DATABASE_URL`:

| URL | Database |
| --- | --- |
| `sqlite:///data/kubelook.db` (the default) | A database file. One replica: a file can be used by one process at a time |
| `postgres://user:password@host:5432/kubelook` | A PostgreSQL server. One or more replicas |

The schema is the same on every database. `kubelook serve` applies it when it starts (`database.migrateOnStart`, default `true`);
`kubelook migrate` applies it on its own. Kubelook does not create database users, roles or grants: the credentials in the URL are
the ones it uses.

## Credentials for each task (optional)

On a database server you can give each Kubelook task only the rights it needs. Kubelook takes a separate URL for each task, and
falls back to `KUBELOOK_DATABASE_URL` when one is not set:

| Variable | Used by | Needs |
| --- | --- | --- |
| `KUBELOOK_MIGRATE_DATABASE_URL` | `kubelook migrate` | To create and change tables |
| `KUBELOOK_DATABASE_URL` | `kubelook serve` | To read and write its tables; on the audit table, only to insert |
| `KUBELOOK_AUDIT_CLEANUP_DATABASE_URL` | `kubelook audit-cleanup` | To read the `time` column of the audit table and delete its old rows |

When the schema is migrated with its own credentials, set `database.migrateOnStart: false` so that the server does not try to change
the schema with credentials that may not allow it. The Helm chart does this for you when `database.migrationSecret` is set.

### Example for PostgreSQL

Run this as the database owner after every `kubelook migrate`, so that tables added by a later migration get their grants too. It
makes the audit table insert-only for the server's role, and lets the cleanup role delete only rows older than 90 days:

```sql
CREATE ROLE kubelook_app LOGIN PASSWORD '...';
CREATE ROLE kubelook_cleanup LOGIN PASSWORD '...';

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO kubelook_app;
REVOKE ALL ON audit_events, schema_migrations FROM kubelook_app;
GRANT SELECT ON schema_migrations TO kubelook_app;
GRANT INSERT ON audit_events TO kubelook_app;
GRANT SELECT (time), DELETE ON audit_events TO kubelook_cleanup;

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY audit_insert ON audit_events FOR INSERT TO kubelook_app WITH CHECK (true);
CREATE POLICY audit_cleanup_select ON audit_events FOR SELECT TO kubelook_cleanup
  USING (time < (extract(epoch FROM now() - interval '90 days') * 1000)::bigint);
CREATE POLICY audit_cleanup_delete ON audit_events FOR DELETE TO kubelook_cleanup
  USING (time < (extract(epoch FROM now() - interval '90 days') * 1000)::bigint);
```

`time` is in milliseconds since 1970. Keep the interval equal to `audit.retentionDays`. With this setup a console that is taken over
cannot erase its own audit trail through its database credentials. It does not protect against someone who holds the owner's
credentials, or against the database server itself.

## The audit trail outside the database

Every audit record is also written to standard output as a JSON line (`"audit":true`), whatever the database. A log pipeline that
ships the console's output keeps a copy that the console cannot change. This is the only protection a database file can have: the
process that writes the file can change anything in it.
