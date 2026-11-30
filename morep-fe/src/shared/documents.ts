import { accountsSchemas } from "./accounts";
import { assetSchemas } from "./assets";
import { buyingSchemas } from "./buying";
import { sellingSchemas } from "./selling";
import { stockSchemas } from "./stock";
import { manufacturingSchemas } from "./manufacturing";
import { projectSchemas } from "./projects";
import { stockOperationsSchemas } from "./stock-operations";
import { bankingSchemas } from "./banking";
import { z } from "zod";

// One page of a document list, filtered and sorted in the database. `name` matches part of the ID; `docstatus`
// 0 draft, 1 submitted, 2 cancelled.
export const DOCUMENT_PAGE_MAX = 500;
export const documentPageQuerySchema = z.object({
	offset: z.coerce.number().int().min(0).default(0),
	limit: z.coerce.number().int().min(1).max(DOCUMENT_PAGE_MAX).default(20),
	name: z.string().trim().max(140).optional(),
	docstatus: z.coerce.number().int().min(0).max(2).optional(),
	order: z.enum(["newest", "oldest"]).default("newest"),
	// Given documents by id (a link picker's saved value), comma-separated.
	ids: z
		.string()
		.optional()
		.transform((value) => (value ? value.split(",") : undefined))
		.pipe(z.array(z.uuid()).max(200).optional()),
});
export type DocumentPageQuery = z.infer<typeof documentPageQuerySchema>;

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
