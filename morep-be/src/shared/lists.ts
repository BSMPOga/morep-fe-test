import { z } from "zod";

// List screens and link pickers read one page at a time, so no list or picker silently stops at a fixed size.

const ids = z
	.string()
	.optional()
	.transform((value) => (value ? value.split(",") : undefined))
	.pipe(z.array(z.uuid()).max(200).optional());
const offset = z.coerce.number().int().min(0).default(0);

// One page of a list screen. offset, limit, order and parent are fixed keys; every other key filters a field by its
// text (part of it matches; Yes or No for a flag; a link matches by the linked row's name).
export const LIST_PAGE_MAX = 500;
const FIXED_KEYS = ["offset", "limit", "order", "parent"];
export const listPageQuerySchema = z.preprocess(
	(raw) => {
		const entries = Object.entries((raw ?? {}) as Record<string, unknown>);
		return {
			...Object.fromEntries(entries.filter(([key]) => FIXED_KEYS.includes(key))),
			filters: Object.fromEntries(entries.filter(([key]) => !FIXED_KEYS.includes(key))),
		};
	},
	z.object({
		offset,
		limit: z.coerce.number().int().min(1).max(LIST_PAGE_MAX).default(20),
		order: z.enum(["newest", "oldest", "name"]).default("newest"),
		// Tree masters: "root" for the top level, or a group's id for its children.
		parent: z.union([z.literal("root"), z.uuid()]).optional(),
		filters: z.record(z.string(), z.string().trim().max(140)),
	}),
);
export type ListPageQuery = z.infer<typeof listPageQuerySchema>;

// A link picker's search: rows whose name contains `q`, by name. `ids` fetches given rows instead (the saved value's
// label). Without `limit`, a picker route returns the first 50.
export const OPTIONS_MAX = 200;
export const optionsQuerySchema = z.object({
	q: z.string().trim().max(140).default(""),
	offset,
	limit: z.coerce.number().int().min(1).max(OPTIONS_MAX).default(50),
	ids,
});
export type OptionsQuery = z.infer<typeof optionsQuerySchema>;

// `%` and `_` typed in a search match themselves.
export const likePattern = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
