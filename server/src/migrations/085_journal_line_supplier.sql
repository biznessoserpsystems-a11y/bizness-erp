-- Accounts Payable subledger: every journal line posted to Accounts Payable records which
-- supplier it belongs to (the AP counterpart of journal_entry_lines.customer_id for receivables).
ALTER TABLE journal_entry_lines ADD COLUMN IF NOT EXISTS supplier_id UUID REFERENCES suppliers(id);
CREATE INDEX IF NOT EXISTS idx_journal_entry_lines_supplier ON journal_entry_lines(supplier_id) WHERE supplier_id IS NOT NULL;

-- Tag the Accounts Payable lines already posted by purchase invoices, supplier payments and
-- purchase returns. Lines from other sources (manual journals, opening balances) stay untagged
-- and show up under "Not assigned to a supplier" in the AP ledger.
UPDATE journal_entry_lines jel
SET supplier_id = src.supplier_id
FROM journal_entries je
JOIN LATERAL (
  SELECT supplier_id FROM purchase_invoices WHERE je.reference_type = 'purchase_invoice' AND id = je.reference_id
  UNION ALL
  SELECT supplier_id FROM supplier_payments WHERE je.reference_type = 'supplier_payment' AND id = je.reference_id
  UNION ALL
  SELECT supplier_id FROM purchase_returns WHERE je.reference_type = 'purchase_return' AND id = je.reference_id
) src ON TRUE
WHERE jel.journal_entry_id = je.id
  AND jel.supplier_id IS NULL
  AND jel.account_id IN (SELECT account_id FROM gl_account_mappings WHERE mapping_key = 'accounts_payable' AND company_id = je.company_id);
