import { z } from "zod";

export * from "./auth";
export * from "./permissions";
export * from "./documents";
export * from "./lists";
export * from "./setup";

export const healthSchema = z.object({
	status: z.literal("ok"),
});

export type Health = z.infer<typeof healthSchema>;
export * from "./transactions";
export * from "./buying";
export * from "./selling";
export * from "./assets";
export * from "./stock";
export * from "./manufacturing";
export * from "./projects";
export * from "./depreciation";
export * from "./accounts";
export * from "./stock-operations";
export * from "./payment-terms";
export * from "./banking";
export * from "./workflow";
export * from "./user-permissions";
export * from "./customization";
export * from "./data-import";
export * from "./notifications";
export * from "./reports";
