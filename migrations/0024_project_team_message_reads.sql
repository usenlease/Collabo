-- Per-member read receipts. A message is unread until that member opens it in the chat.
CREATE TABLE IF NOT EXISTS project_team_message_reads (
 project_id TEXT NOT NULL,
 message_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 read_at TEXT NOT NULL DEFAULT (datetime('now')),
 PRIMARY KEY(project_id,message_id,user_id)
);
CREATE INDEX IF NOT EXISTS idx_team_message_reads_user
 ON project_team_message_reads(project_id,user_id);
