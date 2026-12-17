// Amounts are kept as text with up to 4 decimal places, the same rule the API applies. Totals are summed in whole
// units of 0.0001, so no float ever touches a ledger amount.
const SCALE = 10000n;

export function toUnits(value: string): bigint {
	const trimmed = value.trim();
	if (trimmed === "") return 0n;
	const negative = trimmed.startsWith("-");
	const [whole, fraction = ""] = (negative ? trimmed.slice(1) : trimmed).split(".");
	const units = BigInt(whole || "0") * SCALE + BigInt(fraction.padEnd(4, "0").slice(0, 4) || "0");
	return negative ? -units : units;
}

export function fromUnits(units: bigint): string {
	const negative = units < 0n;
	const abs = negative ? -units : units;
	const whole = abs / SCALE;
	const fraction = (abs % SCALE).toString().padStart(4, "0");
	return `${negative ? "-" : ""}${whole}.${fraction}`;
}

export function sum(values: string[]): string {
	return fromUnits(values.reduce((total, value) => total + toUnits(value), 0n));
}
