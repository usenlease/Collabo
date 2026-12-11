-- Store the Initiator's named document checklist for each role.
ALTER TABLE project_needs ADD COLUMN documents_list TEXT NOT NULL DEFAULT '';
