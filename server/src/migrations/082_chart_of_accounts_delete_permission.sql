-- Adds a delete permission for the Chart of Accounts. Not auto-assigned to
-- any role — admins grant it manually per role under Access Control.
-- The delete itself is further limited in code: only an account that has
-- never been used (no journal lines, mappings, bank/petty cash links or
-- sub-accounts) can be removed; anything else must be deactivated.
INSERT INTO permissions (module, action, code, description) VALUES
  ('accounting', 'delete_coa', 'accounting.coa.delete', 'Delete unused accounts from the Chart of Accounts')
ON CONFLICT DO NOTHING;
