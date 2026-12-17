import { Injectable } from "@nestjs/common";
import Decimal from "decimal.js";
import { EntityManager, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { Company } from "../company/entities/company.entity";
import {
	Customer,
	CustomerGroup,
	Item,
	ItemGroup,
	ItemPrice,
	PricingRule,
	PricingRuleDetail,
} from "../setup/entities/masters.entity";
import { Row } from "../transactions/document-tables";

// Selling prices: a row's list rate from the price list, and the pricing rule that discounts it (ERPNext's Pricing
// Rule, price discounts only).
@Injectable()
export class PricingService {
	// The item's price in the list for the row's UOM, else its stock UOM price times the UOM's factor. Null when the
	// list has no price for it.
	async listRate(
		m: EntityManager,
		company: Company,
		item: Item,
		priceListId: string,
		uomId: string,
		conversionFactor: Decimal,
	): Promise<Decimal | null> {
		const inUom = await m.findOneBy(ItemPrice, {
			companyId: company.id,
			itemId: item.id,
			priceListId,
			uomId,
		});
		if (inUom) return inUom.rate;
		const inStockUom = await m.findOneBy(ItemPrice, {
			companyId: company.id,
			itemId: item.id,
			priceListId,
			uomId: item.stockUomId,
		});
		return inStockUom ? inStockUom.rate.mul(conversionFactor) : null;
	}

	// The rule that applies to a row: enabled, for the item or one of its groups' ancestors, for anyone, this customer
	// or one of its group's ancestors, valid on the date, and whose quantity range holds the stock quantity. The highest
	// priority wins; a tie at the top is refused, as ERPNext refuses it.
	async ruleFor(
		m: EntityManager,
		company: Company,
		customer: Customer,
		item: Item,
		stockQty: Decimal,
		date: string,
		label: string,
	): Promise<PricingRule | null> {
		const itemGroups = await this.ancestors(m, ItemGroup, "parentItemGroupId", item.itemGroupId);
		const details = await m.find(PricingRuleDetail, {
			where: [
				{ companyId: company.id, itemId: item.id },
				...(itemGroups.length ? [{ companyId: company.id, itemGroupId: In(itemGroups) }] : []),
			],
		});
		if (!details.length) return null;
		const rules = await m.find(PricingRule, {
			where: {
				companyId: company.id,
				id: In([...new Set(details.map((row) => row.parentId))]),
				disabled: false,
			},
		});
		const customerGroups = customer.customerGroupId
			? await this.ancestors(m, CustomerGroup, "parentCustomerGroupId", customer.customerGroupId)
			: [];
		const applies = (rule: PricingRule) => {
			const appliesOn = details.some(
				(row) =>
					row.parentId === rule.id &&
					(rule.applyOn === "Item Code"
						? row.itemId === item.id
						: itemGroups.includes(row.itemGroupId ?? "")),
			);
			const forCustomer =
				!rule.applicableFor ||
				(rule.applicableFor === "Customer" && rule.customerId === customer.id) ||
				(rule.applicableFor === "Customer Group" && customerGroups.includes(rule.customerGroupId ?? ""));
			const inDates =
				(!rule.validFrom || rule.validFrom <= date) && (!rule.validUpto || rule.validUpto >= date);
			const inQty =
				(!rule.minQty || stockQty.gte(rule.minQty)) &&
				(!rule.maxQty || rule.maxQty.isZero() || stockQty.lte(rule.maxQty));
			return appliesOn && forCustomer && inDates && inQty;
		};
		const matching = rules.filter(applies).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
		if (!matching.length) return null;
		const top = matching.filter((rule) => (rule.priority ?? 0) === (matching[0].priority ?? 0));
		if (top.length > 1) {
			throw new BusinessRuleException(
				`${label}: Multiple pricing rules apply to item ${item.name} (${top
					.map((rule) => rule.name)
					.join(", ")}). Give them different priorities.`,
			);
		}
		return top[0];
	}

	// Sets the row's rate or discount from the rule; the totals engine works out the rate from a discount.
	apply(rule: PricingRule, fields: Row) {
		fields.pricingRuleId = rule.id;
		if (rule.rateOrDiscount === "Rate") {
			fields.rate = rule.rate!.toString();
			fields.discountPercentage = null;
			fields.discountAmount = null;
			return;
		}
		// A discount is off the list rate; without one, off the typed rate.
		fields.priceListRate ??= fields.rate ? new Decimal(fields.rate) : null;
		fields.rate = null;
		fields.discountPercentage =
			rule.rateOrDiscount === "Discount Percentage" ? rule.discountPercentage : null;
		fields.discountAmount = rule.rateOrDiscount === "Discount Amount" ? rule.discountAmount : null;
	}

	// A group and all its ancestors' ids.
	private async ancestors(
		m: EntityManager,
		entity: typeof ItemGroup | typeof CustomerGroup,
		parentField: string,
		id: string,
	): Promise<string[]> {
		const out: string[] = [];
		let current: string | null = id;
		while (current && !out.includes(current)) {
			out.push(current);
			const row: Row | null = await m.findOneBy(entity as typeof ItemGroup, { id: current });
			current = row?.[parentField] ?? null;
		}
		return out;
	}
}
