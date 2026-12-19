ALTER TABLE channels DROP CONSTRAINT channels_type_external_id_key;
CREATE UNIQUE INDEX channels_live_type_external_id_key
  ON channels (type, external_id) WHERE deleted_at IS NULL;
