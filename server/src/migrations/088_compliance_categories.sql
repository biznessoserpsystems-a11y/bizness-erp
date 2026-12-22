-- Custom compliance categories.
-- The calendar category, document type and incident type were locked to fixed lists by CHECK constraints.
-- They now come from compliance_categories, which each company can add to, rename and switch off.
-- The application checks every value against this table, so the constraints are dropped.

ALTER TABLE compliance_calendar_items DROP CONSTRAINT IF EXISTS compliance_calendar_items_category_check;
ALTER TABLE compliance_documents DROP CONSTRAINT IF EXISTS compliance_documents_document_type_check;
ALTER TABLE compliance_incidents DROP CONSTRAINT IF EXISTS compliance_incidents_incident_type_check;

CREATE TABLE IF NOT EXISTS compliance_categories (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  scope       VARCHAR(20) NOT NULL CHECK (scope IN ('calendar', 'document', 'incident')),
  code        VARCHAR(50) NOT NULL,
  label       VARCHAR(100) NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  is_builtin  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (company_id, scope, code)
);

CREATE INDEX IF NOT EXISTS idx_compliance_categories_company ON compliance_categories(company_id, scope);
