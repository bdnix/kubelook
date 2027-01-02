# The database

Kubelook keeps its sessions, encrypted session credentials, user settings and audit records in one SQL database.
There are two choices:

- **The built-in database** needs nothing from you: no address, no credentials, no setup. Kubelook creates a SQLite file on its data
  volume (`/data/kubelook.db`) at the first start, readable only by the user it runs as, and looks after it. It is for one replica,
  because one process at a time can use a file.
- **A PostgreSQL server** is for one or more replicas. Set `KUBELOOK_DATABASE_URL` to `postgres://user:password@host:5432/kubelook`. The
  database must exist, and the user must own it. Kubelook does everything with this one user, audit records included.

Replicas tell each other through PostgreSQL's notifications when a user signs out, so that the user's logs and shells close everywhere.
Each replica holds one connection for that. A connection pooler in transaction mode, such as PgBouncer's, loses notifications.
Kubelook notices at the start, says so in its log, and then each replica looks every 5 seconds instead. To avoid that, connect to the server
directly or through session pooling.

## Upgrades

To upgrade, start the new version. When it starts, Kubelook creates or updates its tables by itself, on both databases, at the first
install and at every upgrade. There is no command, script or setting for it.

- **Several replicas** may start together. One updates the schema while the others wait for it, and then they all start.
- **A failed update** changes nothing: each step is applied whole or not at all. The log says which step failed and why, and the next
  start tries it again. If Kubelook is stopped in the middle, the next start goes on from there.
- **A rolling upgrade** keeps the old replicas running until the new ones answer, so a migration must leave the tables usable for the
  version before it.
- **From a version with a jobs list kept in the database** (up to 0.1.0-rc.5): let running Helm jobs, drains and bulk actions finish
  before you upgrade. The new version doesn't pick them up. The table `jobs` isn't used any more; it stays for the replicas of the
  version before, and a later version removes it.
- The chart gives a new pod ten minutes to update the schema before Kubernetes restarts it.

There are no migrations back to an older schema, so take a backup of the database before you upgrade.

## The audit trail outside the database

Every audit record is also written to standard output as a JSON line (`"audit":true`), whatever the database. A log pipeline that
ships the console's output keeps a copy that the console cannot change. This is the only protection a database file can have: the
process that writes the file can change anything in it.
