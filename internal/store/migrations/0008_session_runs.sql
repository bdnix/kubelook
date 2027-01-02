-- How many actions (Helm changes, drains, changes of many objects) run with the credentials of the session: it is not
-- deleted before they end. The table jobs is not used any more. It stays for replicas of the version before, which run
-- next to new ones during an upgrade, and goes with the next version.
ALTER TABLE sessions ADD COLUMN runs INTEGER NOT NULL DEFAULT 0;
