-- AI Assistant session telemetry & step-by-step tool trace logs
CREATE TABLE IF NOT EXISTS ai_session_logs (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  site_name TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL,
  user_email TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  page_path TEXT NOT NULL DEFAULT '/',
  prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed', -- 'completed' | 'max_steps' | 'aborted' | 'error'
  steps_count INTEGER NOT NULL DEFAULT 0,
  tool_calls_count INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  modified_paths TEXT NOT NULL DEFAULT '[]',
  reply_preview TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  events_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ai_logs_created ON ai_session_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_logs_site ON ai_session_logs(site_id, created_at DESC);
