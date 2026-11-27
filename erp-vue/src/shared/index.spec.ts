import { expect, it } from "vitest";
import { healthSchema } from "./index";

it("accepts an ok health payload and rejects anything else", () => {
	expect(healthSchema.parse({ status: "ok" })).toEqual({ status: "ok" });
	expect(() => healthSchema.parse({ status: "down" })).toThrow();
});
