import Decimal from "decimal.js";

// Money, quantities and rates are stored as numeric(18,4) and read back as Decimal. Never a JS number.
export const moneyColumn = {
	type: "numeric",
	precision: 18,
	scale: 4,
	transformer: {
		to: (value: Decimal | null | undefined) => (value == null ? null : value.toFixed(4)),
		from: (value: string | null) => (value == null ? null : new Decimal(value)),
	},
} as const;

// Rounds to the stored precision. Rounding happens only where a rule needs it (a valuation rate, a
// partial consumption), never on a whole ledger total.
export const roundMoney = (value: Decimal): Decimal => value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

// Exchange rates, conversion factors and valuation rates need more places than money.
export const factorColumn = {
	type: "numeric",
	precision: 21,
	scale: 9,
	transformer: {
		to: (value: Decimal | null | undefined) => (value == null ? null : value.toFixed(9)),
		from: (value: string | null) => (value == null ? null : new Decimal(value)),
	},
} as const;
