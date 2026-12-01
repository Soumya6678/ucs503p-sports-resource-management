-- 003_refresh_token_sessions.sql
-- Groups refresh tokens into login sessions ("families").
-- Each login starts a new session; every refresh rotates the token inside the same session.
-- The access JWT carries the session id, so logging out (revoking the session) makes that
-- device's access token stop working immediately instead of after it expires.
-- Re-use of an already-rotated refresh token revokes the whole session (theft detection).

ALTER TABLE refresh_tokens
  ADD COLUMN session_id UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN user_agent TEXT,
  ADD COLUMN ip_address VARCHAR(64);

ALTER TABLE refresh_tokens ALTER COLUMN session_id DROP DEFAULT;

CREATE INDEX refresh_tokens_session_idx ON refresh_tokens (session_id);
