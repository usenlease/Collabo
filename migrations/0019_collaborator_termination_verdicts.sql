-- Permit the collaborator to record a verdict while the initiator retains final authority.
PRAGMA foreign_keys=OFF;
DROP INDEX IF EXISTS idx_collabo_exits_project;
DROP INDEX IF EXISTS idx_collabo_exits_member;
DROP INDEX IF EXISTS idx_collabo_exits_role;
ALTER TABLE collabo_collaborator_exits RENAME TO collabo_collaborator_exits_old;
CREATE TABLE collabo_collaborator_exits (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL,
 applicant_clerk_id TEXT NOT NULL,
 requested_by TEXT NOT NULL,
 request_type TEXT NOT NULL CHECK(request_type IN ('withdrawal','termination')),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','collaborator_agreed','collaborator_disagreed','completed','declined')),
 reason TEXT NOT NULL,
 initiator_note TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 resolved_at TEXT,
 resolved_by TEXT,
 application_id TEXT
);
INSERT INTO collabo_collaborator_exits
 (id,project_id,applicant_clerk_id,requested_by,request_type,status,reason,initiator_note,created_at,resolved_at,resolved_by,application_id)
SELECT id,project_id,applicant_clerk_id,requested_by,request_type,status,reason,initiator_note,created_at,resolved_at,resolved_by,application_id
FROM collabo_collaborator_exits_old;
DROP TABLE collabo_collaborator_exits_old;
CREATE INDEX idx_collabo_exits_project ON collabo_collaborator_exits(project_id,created_at);
CREATE INDEX idx_collabo_exits_member ON collabo_collaborator_exits(project_id,applicant_clerk_id,status);
CREATE INDEX idx_collabo_exits_role ON collabo_collaborator_exits(project_id,application_id,status);
PRAGMA foreign_keys=ON;
