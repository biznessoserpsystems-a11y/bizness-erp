-- Management Accounts pack: the parts of the board-pack template that cannot be computed from the ledger
-- (cover details, CEO statement, borrowings table, covenant limits, forecast, risks, sign-off) are saved per reporting period.
CREATE TABLE IF NOT EXISTS management_report_pack (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id  UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  from_date   DATE NOT NULL,
  to_date     DATE NOT NULL,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, from_date, to_date)
);
