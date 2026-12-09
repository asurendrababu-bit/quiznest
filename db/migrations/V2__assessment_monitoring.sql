ALTER TABLE attempts ADD COLUMN offscreen_ms bigint NOT NULL DEFAULT 0;
ALTER TABLE attempts ADD COLUMN monitoring_last_seen timestamptz;
CREATE TABLE attempt_monitor_events (
 attempt_id uuid NOT NULL REFERENCES attempts(id), id uuid NOT NULL,
 kind text NOT NULL, observed_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 hidden boolean NOT NULL, fullscreen boolean NOT NULL, offscreen_ms integer NOT NULL CHECK(offscreen_ms>=0),
 PRIMARY KEY(attempt_id,id)
);
GRANT SELECT, INSERT ON attempt_monitor_events TO "${appUser}";
