-- Tracks whether a fixed asset's cost is in the general ledger yet, so the register can flag assets that
-- are not and offer "Post to ledger" without ever posting one twice.
ALTER TABLE fixed_assets ADD COLUMN IF NOT EXISTS ledger_posted BOOLEAN NOT NULL DEFAULT FALSE;

-- Assets whose acquisition was already posted as a journal entry (and not since reversed).
UPDATE fixed_assets fa
SET ledger_posted = TRUE
WHERE EXISTS (
  SELECT 1 FROM journal_entries je
  WHERE je.company_id = fa.company_id AND je.reference_type = 'asset_acquisition'
    AND je.reference_id = fa.id AND je.status <> 'reversed'
);
