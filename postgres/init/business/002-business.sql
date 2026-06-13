SELECT format(
  'CREATE SCHEMA IF NOT EXISTS business AUTHORIZATION %I',
  :'business_user'
) \gexec

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

CREATE TABLE IF NOT EXISTS business.workflow_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workflow_name text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

SELECT format(
  'ALTER TABLE business.workflow_events OWNER TO %I',
  :'business_user'
) \gexec
