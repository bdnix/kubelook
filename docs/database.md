# The database

Kubelook keeps its sessions, encrypted session credentials, user settings, durable jobs and audit records in one SQL database.
It reaches the database through one URL, `KUBELOOK_DATABASE_URL`:

| URL | Database |
| --- | --- |
| `sqlite:///data/kubelook.db` (the default) | A database file. One replica: a file can be used by one process at a time |
| `postgres://user:password@host:5432/kubelook` | A PostgreSQL server. One or more replicas |

The database and a user that owns it are all you provide. Kubelook uses that one user for everything.

## Upgrades

To upgrade, start the new version. When it starts, Kubelook creates or updates its tables by itself, on both databases, at the first
install and at every upgrade. There is no command, script or setting for it.

- **Several replicas** may start together. One updates the schema while the others wait for it, and then they all start.
- **A failed update** changes nothing: each step is applied whole or not at all. The log says which step failed and why, and the next
  start tries it again. If Kubelook is stopped in the middle, the next start goes on from there.
- **A rolling upgrade** keeps the old replicas running until the new ones answer, so a migration must leave the tables usable for the
  version before it.
- The chart gives a new pod ten minutes to update the schema before Kubernetes restarts it.

There are no migrations back to an older schema, so take a backup of the database before you upgrade.

## The audit trail outside the database

Every audit record is also written to standard output as a JSON line (`"audit":true`), whatever the database. A log pipeline that
ships the console's output keeps a copy that the console cannot change. This is the only protection a database file can have: the
process that writes the file can change anything in it.
