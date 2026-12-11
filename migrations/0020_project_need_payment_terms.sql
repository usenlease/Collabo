-- Initiator-defined pay offered for each role/resource.
ALTER TABLE project_needs ADD COLUMN rate_amount REAL;
ALTER TABLE project_needs ADD COLUMN currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE project_needs ADD COLUMN rate_period TEXT NOT NULL DEFAULT 'project';
