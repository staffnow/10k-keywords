CREATE TABLE IF NOT EXISTS reddit_oauth_states (
  state TEXT PRIMARY KEY,
  return_to TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reddit_verifications (
  reddit_user_id TEXT PRIMARY KEY,
  reddit_username TEXT NOT NULL,
  total_karma INTEGER NOT NULL,
  eligible INTEGER NOT NULL CHECK (eligible IN (0, 1)),
  checked_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reddit_verifications_username
ON reddit_verifications(reddit_username);
