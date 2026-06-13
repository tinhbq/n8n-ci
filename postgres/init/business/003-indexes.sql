CREATE INDEX IF NOT EXISTS workflow_events_created_at_idx
  ON business.workflow_events (created_at DESC);

CREATE INDEX IF NOT EXISTS workflow_events_workflow_name_idx
  ON business.workflow_events (workflow_name);
