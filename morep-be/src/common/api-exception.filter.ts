import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { BusinessRuleException, ErrorBody, ValidationException } from "./errors";

// The parts of Express's request and response this filter uses.
interface Request {
	method: string;
	url: string;
	originalUrl?: string;
}
interface Response {
	status(code: number): { json(body: unknown): void };
}

const TITLES: Record<number, string> = {
	400: "Bad Request",
	401: "Unauthorized",
	403: "Forbidden",
	404: "Not Found",
	422: "Validation Error",
	500: "Internal Server Error",
};

const GENERIC_500 =
	"Something went wrong on our side. Please try again, and contact support if it keeps happening.";

// Turns every error into the API's standard response (see errors.ts). Registered for the whole app in AppModule,
// so every controller, service and pipe follows it.
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
	private readonly logger = new Logger("ApiError");

	catch(exception: unknown, host: ArgumentsHost): void {
		const http = host.switchToHttp();
		const request = http.getRequest<Request>();
		const response = http.getResponse<Response>();
		const body = this.toBody(exception);
		const where = `${request.method} ${request.originalUrl ?? request.url}`;

		if (body.statusCode === 500) {
			this.logger.error(
				`${where}: ${describe(exception)}`,
				exception instanceof Error ? exception.stack : undefined,
			);
		} else {
			this.logger.debug(`${where} -> ${body.statusCode} ${body.message}`);
		}
		response.status(body.statusCode).json(body);
	}

	private toBody(exception: unknown): ErrorBody {
		if (exception instanceof ValidationException) {
			const errors = exception.fieldErrors;
			const [first] = errors;
			const message =
				errors.length === 1 && first
					? `${first.field}: ${first.message}`
					: "Some fields are not valid. Check each one.";
			return { statusCode: 422, error: TITLES[422], message, errors };
		}
		if (exception instanceof BusinessRuleException) {
			return { statusCode: 400, error: TITLES[400], message: String(exception.message) };
		}
		if (exception instanceof HttpException) {
			const status = exception.getStatus();
			if (status === 401 || status === 403 || status === 404) {
				return { statusCode: status, error: TITLES[status], message: messageOf(exception, status) };
			}
			// Nest's own request checks (a malformed id, a body that is not JSON) are validation failures.
			if (status === HttpStatus.BAD_REQUEST) {
				return {
					statusCode: 422,
					error: TITLES[422],
					message: "The request is not valid. Check the values you sent.",
					errors: [{ field: "request", message: requestProblem(exception) }],
				};
			}
			// Any other refusal (a conflict, a file too large) is a business rule.
			if (status < 500) return { statusCode: 400, error: TITLES[400], message: messageOf(exception, 400) };
		}
		return { statusCode: 500, error: TITLES[500], message: GENERIC_500 };
	}
}

// The message Nest or our code gave a 4xx, never an object or stack.
function messageOf(exception: HttpException, status: number): string {
	const response = exception.getResponse();
	const message = typeof response === "string" ? response : (response as { message?: unknown }).message;
	if (typeof message === "string" && message) return message;
	return status === 401
		? "Sign in to continue."
		: status === 403
			? "You do not have permission to do this."
			: status === 404
				? "Not found."
				: "The request could not be completed.";
}

// Nest's built-in 400s, restated without the parser's internals.
function requestProblem(exception: HttpException): string {
	const message = messageOf(exception, 400);
	if (/uuid is expected/i.test(message)) return "The id in the address is not valid";
	if (/json/i.test(message)) return "The request body is not valid JSON";
	return "The request is not valid";
}

const describe = (exception: unknown) =>
	exception instanceof Error ? `${exception.name}: ${exception.message}` : String(exception);
