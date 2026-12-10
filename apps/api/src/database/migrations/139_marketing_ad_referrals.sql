CREATE INDEX messages_whatsapp_ad_referrals
  ON messages (tenant_id, conversation_id, channel_id, created_at DESC, seq DESC)
  WHERE direction = 'in' AND (content #>> '{metaAdReferral,adId}') ~ '^[0-9]{1,32}$';
