-- Ported from main. Not applied anywhere yet.
-- Original file: apps/api/src/database/migrations/009_reusable_channel_identifier.sql
-- Original number: 009
-- Source commit: 3aea9dc7 (main)
-- Ported number: 142. Body below is byte-identical to the original.

ALTER TABLE channels DROP CONSTRAINT channels_type_external_id_key;
CREATE UNIQUE INDEX channels_live_type_external_id_key
  ON channels (type, external_id) WHERE deleted_at IS NULL;
