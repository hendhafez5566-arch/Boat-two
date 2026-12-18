CREATE TABLE login_attempts (
  email_hash text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  failures integer NOT NULL CHECK (failures >= 0)
);
CREATE INDEX login_attempts_window_idx ON login_attempts(window_start);
REVOKE ALL ON login_attempts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON login_attempts TO app_user;
