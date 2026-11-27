import { accountsSchemas } from "./accounts";
import { assetSchemas } from "./assets";
import { buyingSchemas } from "./buying";
import { sellingSchemas } from "./selling";
import { stockSchemas } from "./stock";
import { manufacturingSchemas } from "./manufacturing";
import { projectSchemas } from "./projects";
import { stockOperationsSchemas } from "./stock-operations";
import { bankingSchemas } from "./banking";

// Payload schema per doctype. A doctype not listed here has no body to save.
export const documentPayloadSchemas = {
	...accountsSchemas,
	...stockSchemas,
	...buyingSchemas,
	...sellingSchemas,
	...assetSchemas,
	...manufacturingSchemas,
	...projectSchemas,
	...stockOperationsSchemas,
	...bankingSchemas,
} as const;
