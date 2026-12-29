-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/008_login_attempts.sql
-- Original number: 008
-- Source commit: 3aea9dc7 (main)
-- Ported number: 141. Body below is byte-identical to the original.

CREATE TABLE login_attempts (
  email_hash text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  failures integer NOT NULL CHECK (failures >= 0)
);
CREATE INDEX login_attempts_window_idx ON login_attempts(window_start);
REVOKE ALL ON login_attempts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON login_attempts TO app_user;
