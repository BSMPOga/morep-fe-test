import Decimal from "decimal.js";
import { EntityManager } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import type { MasterRule, RuleContext } from "../setup/master-rules";
import {
	Item,
	ItemUom,
	PutawayRule,
	QualityInspectionParameter,
	QualityInspectionTemplate,
	QualityInspectionTemplateParameter,
	Warehouse,
} from "../setup/entities/masters.entity";

// Quality inspection parameters and templates, and putaway rules: restated from ERPNext's
// quality_inspection_template.py and putaway_rule.py.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const invalid = (message: string) => new BusinessRuleException(message);

// What a warehouse holds of an item now (in stock units).
export async function stockBalance(m: EntityManager, companyId: string, itemId: string, warehouseId: string) {
	const [row] = await m.query(
		`SELECT COALESCE(SUM("actualQty"), 0)::text AS qty FROM stock_ledger_entries
		 WHERE "companyId" = $1 AND "itemId" = $2 AND "warehouseId" = $3`,
		[companyId, itemId, warehouseId],
	);
	return new Decimal(row.qty);
}

// The factor of an item's UOM: 1 for its stock UOM, else from its UOM rows.
export async function uomFactor(m: EntityManager, item: Item, uomId: string | null) {
	if (!uomId || uomId === item.stockUomId) return new Decimal(1);
	const row = await m.findOneBy(ItemUom, { parentId: item.id, uomId });
	if (!row) throw invalid(`UOM is not set up for item ${item.name}; add it to the item's UOMs`);
	return row.conversionFactor;
}

export const stockOperationsRules: Record<
	"Quality Inspection Parameter" | "Quality Inspection Template" | "Putaway Rule",
	MasterRule
> = {
	"Quality Inspection Parameter": {
		entity: QualityInspectionParameter,
		name: (input) => input.parameter,
		nameField: "parameter",
	},

	"Quality Inspection Template": {
		entity: QualityInspectionTemplate,
		name: (input) => input.templateName,
		nameField: "templateName",
		children: {
			parameters: {
				entity: QualityInspectionTemplateParameter,
				links: { parameterId: "Quality Inspection Parameter" },
			},
		},
		async validate(_ctx, input) {
			for (const [index, row] of (input.parameters as Row[]).entries()) {
				const label = `Row ${index + 1}`;
				if (row.numeric) {
					if (row.minValue == null || row.maxValue == null) {
						throw invalid(`${label}: a numeric parameter needs a Minimum and a Maximum Value`);
					}
					if (new Decimal(row.minValue).gt(row.maxValue)) {
						throw invalid(`${label}: Minimum Value cannot be greater than Maximum Value`);
					}
					row.value = null;
				} else {
					if (!row.value) throw invalid(`${label}: a non-numeric parameter needs its expected Value`);
					Object.assign(row, { minValue: null, maxValue: null });
				}
			}
		},
	},

	"Putaway Rule": {
		entity: PutawayRule,
		series: "PUT",
		name: (_input, existing) => existing?.name ?? "",
		links: { itemId: "Item", warehouseId: "Warehouse", uomId: "UOM" },
		async validate({ m, company, existing }: RuleContext, input) {
			const item = await m.findOneByOrFail(Item, { companyId: company.id, id: input.itemId });
			const warehouse = await m.findOneByOrFail(Warehouse, { companyId: company.id, id: input.warehouseId });
			const [taken] = await m.query(
				`SELECT 1 FROM putaway_rules WHERE "companyId" = $1 AND "itemId" = $2 AND "warehouseId" = $3
				 AND id IS DISTINCT FROM $4 LIMIT 1`,
				[company.id, item.id, warehouse.id, existing?.id ?? null],
			);
			if (taken) {
				throw invalid(`Putaway Rule already exists for Item ${item.name} in Warehouse ${warehouse.name}.`);
			}
			if (input.priority < 1) throw invalid("Priority cannot be less than 1.");
			if (!input.disable) {
				if (warehouse.isGroup || warehouse.disabled) {
					throw invalid(`Warehouse ${warehouse.name} must be an enabled warehouse that is not a group.`);
				}
				if (!item.isStockItem) throw invalid(`Item ${item.name} is not a stock item.`);
			}
			const capacity = new Decimal(input.capacity);
			if (!capacity.gt(0)) throw invalid("Capacity must be greater than 0");
			input.uomId ??= item.stockUomId;
			input.conversionFactor = await uomFactor(m, item, input.uomId);
			input.stockCapacity = capacity.mul(input.conversionFactor);
			const balance = await stockBalance(m, company.id, item.id, warehouse.id);
			if (input.stockCapacity.lt(balance)) {
				throw invalid(
					`Warehouse Capacity for Item '${item.name}' must be greater than the existing stock level of ${balance.toString()}.`,
				);
			}
		},
		// The room left: stock capacity less what the warehouse holds now.
		async computed(m, rows) {
			for (const row of rows) {
				const balance = await stockBalance(m, row.companyId, row.itemId, row.warehouseId);
				const free = new Decimal(row.stockCapacity).minus(balance);
				row.freeSpace = Decimal.max(free, 0);
			}
		},
	},
};
