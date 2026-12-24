-- Composite and functional indexes for high-concurrency spreadsheet hot paths
-- (200+ concurrent users, 5,000-10,000+ row sheets).

-- Fast assignment-group lookup on every sheet save (avoids full workbooks scan)
CREATE INDEX IF NOT EXISTS idx_workbooks_source_workbook_id
    ON workbooks ((metadata->>'source_workbook_id'))
    WHERE deleted_at IS NULL
      AND metadata->>'source_workbook_id' IS NOT NULL
      AND metadata->>'source_workbook_id' <> '';

-- Ordered sheet audit timeline scan (avoids sort on (created_at DESC, id DESC))
CREATE INDEX IF NOT EXISTS idx_operation_logs_sheet_created_id
    ON operation_logs (sheet_id, created_at DESC, id DESC)
    WHERE sheet_id IS NOT NULL;

-- Principal-first reverse-lookup indexes for single-query candidate workbook
-- filtering in GET /api/workbooks (eliminates N+1 per-workbook/per-sheet queries)
CREATE INDEX IF NOT EXISTS idx_principal_sheet_permissions_principal
    ON principal_sheet_permissions (principal_type, principal_id, sheet_id);

CREATE INDEX IF NOT EXISTS idx_principal_cell_permissions_principal
    ON principal_cell_permissions (principal_type, principal_id, sheet_id);

CREATE INDEX IF NOT EXISTS idx_user_sheet_permissions_user
    ON user_sheet_permissions (user_id, sheet_id);

CREATE INDEX IF NOT EXISTS idx_sheet_permissions_role
    ON sheet_permissions (role_id, sheet_id);

CREATE INDEX IF NOT EXISTS idx_cell_permissions_role
    ON cell_permissions (role_id, sheet_id);

-- Partial index on sheets carrying visual protections so workbook visibility
-- scans skip 95%+ of unprotected sheets without touching TOASTed config blobs.
CREATE INDEX IF NOT EXISTS idx_sheets_has_protections
    ON sheets (workbook_id, id)
    WHERE config->'protections' IS NOT NULL
      AND config->'protections' <> '{}'::jsonb
      AND config->'protections' <> 'null'::jsonb;
