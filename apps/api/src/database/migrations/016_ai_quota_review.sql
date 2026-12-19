ALTER TABLE ai_usage_correction_audit
  ADD COLUMN action text NOT NULL DEFAULT 'correction' CHECK (action IN ('correction', 'unblock')),
  ADD COLUMN large_change_confirmed boolean NOT NULL DEFAULT false;

ALTER TABLE ai_token_rejections DROP CONSTRAINT ai_token_rejections_pkey;
ALTER TABLE ai_token_rejections ADD PRIMARY KEY (tenant_id, day, reason);
GRANT SELECT ON ai_token_rejections TO app_user;
