ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
CREATE TABLE account_email_actions (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('verify','reset')),
 email text NOT NULL,
 token_hash text NOT NULL UNIQUE,
 session_version integer NOT NULL,
 expires_at timestamptz NOT NULL,
 payload_enc text,
 delivery_status text NOT NULL DEFAULT 'pending' CHECK(delivery_status IN ('pending','sending','accepted','failed')),
 UNIQUE(user_id,kind)
);
REVOKE ALL ON account_email_actions FROM PUBLIC,app_user,boat_platform;
CREATE FUNCTION auth_queue_email_action(address text, action_kind text, action_id uuid, digest text, encrypted text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE u users%ROWTYPE;
BEGIN
 IF action_kind NOT IN ('verify','reset') OR length(digest)<>64 OR length(encrypted)>4096 THEN RAISE EXCEPTION 'Invalid email action'; END IF;
 SELECT * INTO u FROM users WHERE email=lower(trim(address)) AND disabled_at IS NULL AND password_hash LIKE 'scrypt$%' FOR UPDATE;
 IF NOT FOUND OR (action_kind='verify' AND u.email_verified_at IS NOT NULL) THEN RETURN; END IF;
 DELETE FROM account_email_actions WHERE user_id=u.id AND expires_at<=now();
 INSERT INTO account_email_actions(id,user_id,kind,email,token_hash,session_version,expires_at,payload_enc)
 VALUES(action_id,u.id,action_kind,u.email,digest,u.session_version,now()+interval '30 minutes',encrypted)
 ON CONFLICT(user_id,kind) DO UPDATE SET id=EXCLUDED.id,email=EXCLUDED.email,token_hash=EXCLUDED.token_hash,
 session_version=EXCLUDED.session_version,expires_at=EXCLUDED.expires_at,payload_enc=EXCLUDED.payload_enc,delivery_status='pending';
END $$;
CREATE FUNCTION auth_claim_email_actions(batch_size integer)
RETURNS TABLE(id uuid,email text,kind text,payload_enc text)
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 WITH picked AS (
 SELECT a.id FROM account_email_actions a JOIN users u ON u.id=a.user_id
 WHERE a.delivery_status='pending' AND a.expires_at>now() AND a.email=u.email AND u.disabled_at IS NULL AND a.session_version=u.session_version
 ORDER BY a.expires_at,a.id LIMIT LEAST(10,GREATEST(0,batch_size)) FOR UPDATE OF a SKIP LOCKED
 ), claimed AS (
 UPDATE account_email_actions a SET delivery_status='sending' FROM picked WHERE a.id=picked.id
 RETURNING a.id,a.email,a.kind,a.payload_enc
 ) SELECT * FROM claimed
$$;
CREATE FUNCTION auth_finish_email_action(action_id uuid, accepted boolean)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 UPDATE account_email_actions SET delivery_status=CASE WHEN accepted THEN 'accepted' ELSE 'failed' END,payload_enc=NULL
 WHERE id=action_id AND delivery_status='sending'
$$;
CREATE FUNCTION auth_prune_email_actions()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
 DELETE FROM account_email_actions WHERE expires_at<=now()
$$;
CREATE FUNCTION auth_consume_email_action(action_kind text,digest text,new_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE action account_email_actions%ROWTYPE; u users%ROWTYPE;
BEGIN
 IF action_kind NOT IN ('verify','reset') OR length(digest)<>64 OR
 (action_kind='reset' AND (new_hash IS NULL OR new_hash NOT LIKE 'scrypt$%')) THEN RETURN false; END IF;
 SELECT * INTO action FROM account_email_actions WHERE token_hash=digest AND kind=action_kind AND expires_at>now();
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO u FROM users WHERE id=action.user_id FOR UPDATE;
 IF NOT FOUND OR u.disabled_at IS NOT NULL OR u.email<>action.email OR u.session_version<>action.session_version OR u.password_hash NOT LIKE 'scrypt$%' THEN RETURN false; END IF;
 DELETE FROM account_email_actions WHERE id=action.id AND token_hash=digest AND expires_at>now();
 IF NOT FOUND THEN RETURN false; END IF;
 IF action_kind='reset' THEN
 UPDATE users SET password_hash=new_hash,session_version=session_version+1,email_verified_at=COALESCE(email_verified_at,now()) WHERE id=u.id;
 UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=u.id AND revoked_at IS NULL;
 DELETE FROM account_email_actions WHERE user_id=u.id;
 ELSE
 UPDATE users SET email_verified_at=COALESCE(email_verified_at,now()) WHERE id=u.id;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION auth_queue_email_action(text,text,uuid,text,text),auth_claim_email_actions(integer),auth_finish_email_action(uuid,boolean),auth_prune_email_actions(),auth_consume_email_action(text,text,text) FROM PUBLIC,app_user,boat_platform;
GRANT EXECUTE ON FUNCTION auth_queue_email_action(text,text,uuid,text,text),auth_claim_email_actions(integer),auth_finish_email_action(uuid,boolean),auth_prune_email_actions(),auth_consume_email_action(text,text,text) TO app_user;
