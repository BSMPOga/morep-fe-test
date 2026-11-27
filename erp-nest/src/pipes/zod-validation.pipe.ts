import { validationError } from "../common/errors";
import { PipeTransform } from "@nestjs/common";
import { ZodType } from "zod";

// Validates a request body with a zod schema from src/shared.
export class ZodPipe<T> implements PipeTransform {
	constructor(private readonly schema: ZodType<T>) {}

	transform(value: unknown): T {
		const result = this.schema.safeParse(value);
		if (!result.success) {
			throw validationError(result.error.issues);
		}
		return result.data;
	}
}
