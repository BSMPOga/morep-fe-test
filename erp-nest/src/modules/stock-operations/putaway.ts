import Decimal from "decimal.js";
import { EntityManager } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { Item, PutawayRule, Uom } from "../setup/entities/masters.entity";
import { Row } from "../transactions/document-tables";
import { stockBalance, uomFactor } from "./stock-operations-rules";

interface Fields {
	// The row's target warehouse field, and its source warehouse field (a transfer), if any.
	warehouse: string;
	source?: string;
}

// Splits rows over their items' enabled putaway rules, as ERPNext's putaway_rule.py does: warehouses by priority
// (then more free space), each up to its free space (stock capacity less current stock), which this save's rows use
// up as they go. Rows of items without rules stay as they are. What the rules cannot hold is refused rather than
// dropped. Quantities are the input's (strings in the row's UOM); serial numbers are split in order.
export async function applyPutaway(
	m: EntityManager,
	companyId: string,
	rows: Row[],
	fields: Fields,
): Promise<Row[]> {
	const free = new Map<string, { warehouseId: string; free: Decimal; priority: number }[]>();
	const out: Row[] = [];
	for (const row of rows) {
		const item = await m.findOneBy(Item, { companyId, id: row.itemId });
		if (!item) {
			out.push(row);
			continue;
		}
		if (!free.has(item.id)) {
			const rules = await m.find(PutawayRule, { where: { companyId, itemId: item.id, disable: false } });
			const slots: { warehouseId: string; free: Decimal; priority: number }[] = [];
			for (const rule of rules) {
				const balance = await stockBalance(m, companyId, item.id, rule.warehouseId);
				slots.push({
					warehouseId: rule.warehouseId,
					free: Decimal.max(rule.stockCapacity.minus(balance), 0),
					priority: rule.priority,
				});
			}
			free.set(item.id, slots);
		}
		const source = fields.source ? row[fields.source] : null;
		const slots = free
			.get(item.id)!
			.filter((slot) => slot.warehouseId !== source)
			.sort((a, b) => a.priority - b.priority || b.free.comparedTo(a.free));
		if (!slots.length) {
			out.push(row);
			continue;
		}
		const factor = await uomFactor(m, item, row.uomId ?? null);
		const uom = row.uomId ? await m.findOneBy(Uom, { id: row.uomId }) : null;
		const whole = Boolean(uom?.mustBeWholeNumber);
		const serials: string[] = [...(row.serialNos ?? [])];
		let pending = new Decimal(row.qty).mul(factor);
		const asked = pending;
		for (const slot of slots) {
			if (!pending.gt(0)) break;
			if (!slot.free.gt(0)) continue;
			let qty = Decimal.min(pending, slot.free).div(factor);
			if (whole) qty = qty.floor();
			const stockQty = qty.mul(factor);
			if (!qty.gt(0)) continue;
			out.push({
				...row,
				qty: qty.toDecimalPlaces(4).toString(),
				[fields.warehouse]: slot.warehouseId,
				serialNos: serials.length ? serials.splice(0, stockQty.toNumber()) : row.serialNos,
			});
			slot.free = slot.free.minus(stockQty);
			pending = pending.minus(stockQty);
		}
		if (pending.gt(0)) {
			throw new BusinessRuleException(
				`Putaway rules for ${item.name} can hold only ${asked.minus(pending).toString()}; ${pending.toString()} cannot be placed`,
			);
		}
	}
	return out;
}
