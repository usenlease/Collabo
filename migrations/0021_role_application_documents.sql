-- Per-role applicant document requirements and private uploaded-document metadata.
ALTER TABLE project_needs ADD COLUMN documents_required INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS role_application_documents (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL,
 need_id TEXT NOT NULL,
 applicant_clerk_id TEXT NOT NULL,
 object_key TEXT NOT NULL UNIQUE,
 file_name TEXT NOT NULL,
 content_type TEXT NOT NULL,
 size_bytes INTEGER NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_role_application_documents ON role_application_documents(project_id,need_id,applicant_clerk_id);
