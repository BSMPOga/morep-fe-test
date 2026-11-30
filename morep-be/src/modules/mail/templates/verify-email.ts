import type { MailMessage } from "../mail.service";

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

export function verifyEmailMessage(to: string, companyName: string, link: string): MailMessage {
	const subject = "Verify your email to activate your Morep account";
	const text = [
		`Welcome to Morep. You registered ${companyName}.`,
		"",
		"Verify your email address to activate the admin account:",
		link,
		"",
		"The link expires in 24 hours. If you did not register, ignore this email.",
	].join("\n");
	const html = `<p>Welcome to Morep. You registered <strong>${escape(companyName)}</strong>.</p>
<p>Verify your email address to activate the admin account:</p>
<p><a href="${escape(link)}">Verify email address</a></p>
<p>The link expires in 24 hours. If you did not register, ignore this email.</p>`;
	return { to, subject, html, text };
}
