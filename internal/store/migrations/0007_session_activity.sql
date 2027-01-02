-- How many browser tabs are connected, and when the user last did something as far as is known: it is written when a tab
-- disconnects, never while it is used. 0: the session is of a version that did not write it.
ALTER TABLE sessions ADD COLUMN connections INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN active_at BIGINT NOT NULL DEFAULT 0;
