-- Cloudflare D1 (SQLite) initial migration for web-studio
-- Only 3 core tables required thanks to stateless Google OIDC + signed JWT sessions.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  repo_mode TEXT NOT NULL DEFAULT 'github', -- 'github' | 'local' (local only in dev)
  github_owner TEXT NOT NULL DEFAULT '',
  github_repo TEXT NOT NULL DEFAULT '',
  github_installation_id TEXT NOT NULL DEFAULT '',
  prod_branch TEXT NOT NULL DEFAULT 'main',
  draft_branch TEXT NOT NULL DEFAULT 'editor/draft',
  live_url TEXT NOT NULL DEFAULT '',
  preview_url TEXT NOT NULL DEFAULT '',
  local_path TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS site_access (
  user_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  can_publish INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, site_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (site_id) REFERENCES sites(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_site_access_user ON site_access(user_id);
CREATE INDEX IF NOT EXISTS idx_site_access_site ON site_access(site_id);
