import { HttpException, HttpStatus } from "@nestjs/common";
import type { z } from "zod";

// The API's error standard. Every error response has the same shape:
//   { statusCode, error, message, errors? }
// - 400: a business rule refuses the request (BusinessRuleException), with a message the user can act on.
// - 401: no valid credentials. 403: no permission. 404: the record does not exist (or is another company's).
// - 422: the request fails validation (ValidationException), with one message per field in `errors`.
// - 500: anything unexpected, with a generic message; the details are logged, never returned.
// Successful responses are always 200.

export interface FieldError {
	field: string;
	message: string;
}

export interface ErrorBody {
	statusCode: number;
	error: string;
	message: string;
	errors?: FieldError[];
}

// An expected refusal: a business rule, a state that does not allow the action, a duplicate.
export class BusinessRuleException extends HttpException {
	constructor(message: string) {
		super(message, HttpStatus.BAD_REQUEST);
	}
}

// The request is malformed: missing fields, wrong types or formats, values outside the rules.
export class ValidationException extends HttpException {
	constructor(readonly fieldErrors: FieldError[]) {
		super({ fieldErrors }, HttpStatus.UNPROCESSABLE_ENTITY);
	}
}

// A zod issue as a field and a message a person can read. Missing values say "is required".
export function fieldError(issue: z.core.$ZodIssue): FieldError {
	const field = issue.path.length ? issue.path.map(String).join(".") : "body";
	const missing = issue.code === "invalid_type" && /received undefined/.test(issue.message);
	return { field, message: missing ? "This field is required" : issue.message };
}

export const validationError = (issues: z.core.$ZodIssue[]) =>
	new ValidationException(issues.map(fieldError));
