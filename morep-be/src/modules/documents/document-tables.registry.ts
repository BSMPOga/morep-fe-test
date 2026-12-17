import { ACCOUNTS_TABLES } from "../accounts/accounts-documents.service";
import { BANK_TRANSACTION_TABLES } from "../accounts/banking.service";
import { ASSET_TABLES } from "../assets/assets-documents.service";
import { BUYING_TABLES } from "../buying/buying-documents.service";
import { MANUFACTURING_TABLES } from "../manufacturing/manufacturing-documents.service";
import { MANUFACTURING_EXTENDED_TABLES } from "../manufacturing/manufacturing-extended.service";
import { EXPENSE_CLAIM_TABLES, SALARY_SLIP_TABLES } from "../projects/project-hr.service";
import { TIMESHEET_TABLES } from "../projects/projects.service";
import { SELLING_TABLES } from "../selling/selling-documents.service";
import { STOCK_TABLES } from "../stock/stock-documents.service";
import { LANDED_COST_TABLES } from "../stock-operations/landed-cost.service";
import { PACKING_SLIP_TABLES, SHIPMENT_TABLES } from "../stock-operations/packing.service";
import { PICK_LIST_TABLES } from "../stock-operations/pick-list.service";
import { QUALITY_TABLES } from "../stock-operations/quality.service";
import type { DoctypeTables } from "../transactions/document-tables";

// Every document doctype's typed tables, by doctype: what user permissions read the link fields of.
export const DOCUMENT_TABLES: Record<string, DoctypeTables> = {
	...ACCOUNTS_TABLES,
	"Bank Transaction": BANK_TRANSACTION_TABLES,
	...ASSET_TABLES,
	...BUYING_TABLES,
	...MANUFACTURING_TABLES,
	...MANUFACTURING_EXTENDED_TABLES,
	"Expense Claim": EXPENSE_CLAIM_TABLES,
	"Salary Slip": SALARY_SLIP_TABLES,
	Timesheet: TIMESHEET_TABLES,
	...SELLING_TABLES,
	...STOCK_TABLES,
	"Landed Cost Voucher": LANDED_COST_TABLES,
	"Packing Slip": PACKING_SLIP_TABLES,
	Shipment: SHIPMENT_TABLES,
	"Pick List": PICK_LIST_TABLES,
	"Quality Inspection": QUALITY_TABLES,
};
