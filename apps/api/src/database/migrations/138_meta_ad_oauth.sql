ALTER TABLE meta_connections DROP CONSTRAINT meta_connections_kind_check;
ALTER TABLE meta_connections ADD CONSTRAINT meta_connections_kind_check
  CHECK (kind IN ('facebook','instagram','whatsapp','ads'));
ALTER TABLE marketing_meta_ad_accounts ADD COLUMN disconnected_at timestamptz;
