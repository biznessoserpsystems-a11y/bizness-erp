-- Links a standalone sales invoice to the warehouse its stock was sold from.
-- NULL means the invoice did not deduct stock itself (stock leaves via a
-- delivery note when the invoice is against a sales order).
ALTER TABLE sales_invoices ADD COLUMN IF NOT EXISTS stock_warehouse_id UUID REFERENCES warehouses(id);
