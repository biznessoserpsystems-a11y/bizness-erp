-- Accounts Receivable subledger: invoices, receipts and sales returns already tag their
-- journal lines with the customer. Rental charges and rental payments did not, so tag the
-- ones already posted (their reference_id is the rental agreement).
UPDATE journal_entry_lines jel
SET customer_id = ra.customer_id
FROM journal_entries je
JOIN rental_agreements ra ON ra.id = je.reference_id
WHERE jel.journal_entry_id = je.id
  AND je.reference_type IN ('rental_charge', 'rental_payment')
  AND jel.customer_id IS NULL
  AND jel.account_id IN (SELECT account_id FROM gl_account_mappings WHERE mapping_key = 'accounts_receivable' AND company_id = je.company_id);
