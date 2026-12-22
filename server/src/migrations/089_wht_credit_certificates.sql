-- Register of withholding tax credit certificates collected (the TCC credits that reduce corporate tax payable).
-- Each customer who withholds tax on a payment issues a certificate; the amount is a credit against our own tax.
CREATE TABLE IF NOT EXISTS wht_credit_certificates (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id        UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  certificate_no    VARCHAR(100) NOT NULL,
  customer_id       UUID REFERENCES customers(id) ON DELETE SET NULL,
  issuer_name       VARCHAR(200),
  certificate_date  DATE NOT NULL,
  amount            NUMERIC(18,4) NOT NULL CHECK (amount > 0),
  notes             TEXT,
  created_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, certificate_no)
);

CREATE INDEX IF NOT EXISTS idx_wht_credit_company_date ON wht_credit_certificates(company_id, certificate_date);
