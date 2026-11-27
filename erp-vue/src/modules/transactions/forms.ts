import { ACCOUNTS_FORMS } from "../accounts/accounts";
import { ASSET_FORMS } from "../assets/assets";
import { BUYING_FORMS, type BuyingForm } from "../buying/buying";
import { SELLING_FORMS } from "../selling/selling";
import { STOCK_FORMS } from "../stock/stock";
import { MANUFACTURING_FORMS } from "../manufacturing/manufacturing";
import { PROJECT_FORMS } from "../projects/projects";
import { STOCK_OPERATIONS_FORMS } from "../stock-operations/stock-operations";

// Every buying, selling, asset, stock, manufacturing, projects and accounts form, by doctype.
export const TRANSACTION_FORMS: Record<string, BuyingForm> = {
	...BUYING_FORMS,
	...SELLING_FORMS,
	...ASSET_FORMS,
	...STOCK_FORMS,
	...MANUFACTURING_FORMS,
	...PROJECT_FORMS,
	...ACCOUNTS_FORMS,
	...STOCK_OPERATIONS_FORMS,
};
