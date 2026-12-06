ALTER TABLE marketing_comments
  ADD COLUMN private_reply_at timestamptz,
  ADD COLUMN private_message_id text,
  ADD COLUMN private_recipient_id text;
