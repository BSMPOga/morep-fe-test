import { BusinessRuleException } from "../../common/errors";
import { Injectable, Logger } from "@nestjs/common";
import { env } from "../../config/env";

export interface MailMessage {
	to: string;
	subject: string;
	html: string;
	text: string;
}

// Sends through ZeptoMail's transactional API. The "memory" transport keeps messages in `sent` instead.
@Injectable()
export class MailService {
	private readonly logger = new Logger(MailService.name);
	readonly sent: MailMessage[] = [];

	async send(message: MailMessage): Promise<void> {
		if (env.MAIL_TRANSPORT === "memory") {
			this.sent.push(message);
			return;
		}
		await this.sendWithZeptoMail(message);
	}

	private async sendWithZeptoMail(message: MailMessage): Promise<void> {
		if (!env.ZEPTOMAIL_TOKEN || !env.MAIL_FROM_ADDRESS) {
			throw new BusinessRuleException("Email is not configured");
		}
		// The token is used as given. If it was copied without the prefix, add it.
		const authorization = env.ZEPTOMAIL_TOKEN.startsWith("Zoho-enczapikey")
			? env.ZEPTOMAIL_TOKEN
			: `Zoho-enczapikey ${env.ZEPTOMAIL_TOKEN}`;

		const response = await fetch(env.ZEPTOMAIL_API_URL, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json",
				Authorization: authorization,
			},
			body: JSON.stringify({
				from: { address: env.MAIL_FROM_ADDRESS, name: env.MAIL_FROM_NAME },
				to: [{ email_address: { address: message.to } }],
				subject: message.subject,
				htmlbody: message.html,
				textbody: message.text,
			}),
		});
		if (!response.ok) {
			// The body explains the rejection (bad token, unverified sender). It holds no secrets.
			this.logger.error(`ZeptoMail rejected the message with ${response.status}: ${await response.text()}`);
			throw new BusinessRuleException("Could not send email. Try again.");
		}
	}
}
