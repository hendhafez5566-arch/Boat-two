ALTER TABLE marketing_comment_rules ADD COLUMN reply_visibility text NOT NULL DEFAULT 'public'
  CHECK (reply_visibility IN ('public','private'));
