-- Proctoring, decided after the MVP by the product owner. Each Q bank chooses whether it is proctored. Existing and new
-- Q banks are proctored by default. Attempts already in progress keep their original, unproctored rules: an attempt
-- reads its rules from the config it saved at start.
ALTER TABLE qbanks ADD COLUMN proctored boolean NOT NULL DEFAULT true;
ALTER TABLE qbanks ADD COLUMN warnings_allowed smallint NOT NULL DEFAULT 0 CHECK (warnings_allowed BETWEEN 0 AND 5);
ALTER TABLE qbanks ADD COLUMN shuffle_options boolean NOT NULL DEFAULT true;

-- One browser tab holds a proctored attempt at a time. client_seen_at is that tab's last heartbeat, or the time it
-- closed (client_id is then NULL). contender_at records another tab or device trying to open the attempt while the
-- holder was still active. The holder's next heartbeat turns that into a rule break.
ALTER TABLE attempts ADD COLUMN client_id uuid;
ALTER TABLE attempts ADD COLUMN client_seen_at timestamptz;
ALTER TABLE attempts ADD COLUMN contender_at timestamptz;
-- The tab that last released the attempt by closing. A late upload from that closing page must not claim it again.
ALTER TABLE attempts ADD COLUMN released_client_id uuid;
-- The latest browser state reported by the holder, for the live proctoring view.
ALTER TABLE attempts ADD COLUMN client_hidden boolean;
ALTER TABLE attempts ADD COLUMN client_fullscreen boolean;

-- Each rule break, as reported by the browser (same id as its monitoring event) or detected by the server.
-- outcome: 'warning' or 'locked' counts toward the Q bank's limit. 'recorded' does not count: it was part of the same
-- incident as an earlier rule break, happened while the account was already locked, or arrived after the attempt ended.
CREATE TABLE attempt_violations (
 attempt_id uuid NOT NULL REFERENCES attempts(id), id uuid NOT NULL,
 kind text NOT NULL, detail text NOT NULL DEFAULT '',
 observed_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 outcome text NOT NULL CHECK (outcome IN ('warning','locked','recorded')),
 PRIMARY KEY (attempt_id, id)
);
CREATE INDEX attempt_violations_time ON attempt_violations(attempt_id, observed_at);

-- A locked learner can sign in and see why, but cannot start, open, answer, or submit an assessment until an
-- administrator unlocks them. Rows are kept as a lock history.
CREATE TABLE account_locks (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES accounts(id), attempt_id uuid REFERENCES attempts(id),
 reason text NOT NULL, locked_at timestamptz NOT NULL DEFAULT clock_timestamp(), locked_by uuid REFERENCES accounts(id),
 unlocked_at timestamptz, unlocked_by uuid REFERENCES accounts(id), unlock_note text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX one_open_lock ON account_locks(user_id) WHERE unlocked_at IS NULL;

GRANT SELECT, INSERT ON attempt_violations TO "${appUser}";
GRANT SELECT, INSERT, UPDATE ON account_locks TO "${appUser}";
