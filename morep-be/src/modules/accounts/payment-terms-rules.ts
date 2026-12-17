import Decimal from "decimal.js";
import { BusinessRuleException } from "../../common/errors";
import type { MasterRule } from "../setup/master-rules";
import {
	PaymentTerm,
	PaymentTermsTemplate,
	PaymentTermsTemplateDetail,
} from "../setup/entities/masters.entity";

// Payment terms and their templates, restated from ERPNext's payment_term.py and payment_terms_template.py.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const invalid = (message: string) => new BusinessRuleException(message);
const RULE_FIELDS = [
	"description",
	"invoicePortion",
	"dueDateBasedOn",
	"creditDays",
	"creditMonths",
	"discountType",
	"discount",
	"discountValidityBasedOn",
	"discountValidity",
];

const checkDiscount = (row: Row, label: string) => {
	if (row.discountType === "Percentage" && new Decimal(row.discount ?? 0).gt(100)) {
		throw invalid(`${label}: a percentage discount cannot be above 100`);
	}
};

export const paymentTermsRules: Record<"Payment Term" | "Payment Terms Template", MasterRule> = {
	"Payment Term": {
		entity: PaymentTerm,
		name: (input) => input.paymentTermName,
		nameField: "paymentTermName",
		async validate(_ctx, input) {
			const portion = new Decimal(input.invoicePortion ?? 0);
			if (portion.gt(100)) throw invalid("Invoice Portion cannot be above 100");
			checkDiscount(input, "Payment Term");
		},
	},

	"Payment Terms Template": {
		entity: PaymentTermsTemplate,
		name: (input) => input.templateName,
		nameField: "templateName",
		children: { terms: { entity: PaymentTermsTemplateDetail, links: { paymentTermId: "Payment Term" } } },
		async validate({ m, company }, input) {
			const seen = new Set<string>();
			let total = new Decimal(0);
			for (const [index, row] of (input.terms as Row[]).entries()) {
				const label = `Row ${index + 1}`;
				if (input.allocatePaymentBasedOnPaymentTerms && !row.paymentTermId) {
					throw invalid(`${label}: Payment Term is mandatory`);
				}
				// A row naming a term without its own portion takes the term's rule.
				if (row.paymentTermId && row.invoicePortion == null) {
					const term = await m.findOneByOrFail(PaymentTerm, { companyId: company.id, id: row.paymentTermId });
					for (const field of RULE_FIELDS) row[field] = term[field as keyof PaymentTerm] ?? row[field];
					row.invoicePortion = term.invoicePortion?.toString() ?? null;
				}
				checkDiscount(row, label);
				const key = [row.paymentTermId, row.creditDays, row.creditMonths, row.dueDateBasedOn].join("|");
				if (seen.has(key)) throw invalid(`The Payment Term at row ${index + 1} is possibly a duplicate.`);
				seen.add(key);
				total = total.plus(row.invoicePortion ?? 0);
			}
			if (!total.toDecimalPlaces(2).eq(100)) throw invalid("Combined invoice portion must equal 100%");
		},
	},
};
