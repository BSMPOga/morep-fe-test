import { BusinessRuleException } from "../../common/errors";
import { Injectable } from "@nestjs/common";
import { addDays } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager } from "typeorm";
import { roundMoney } from "../../core/money";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { Batch, Item, SerialNo } from "../setup/entities/masters.entity";
import { StockLedgerEntry } from "./entities/stock-ledger-entry.entity";

// FIFO valuation. Each receipt adds a layer with its exact value. An issue takes qty from the oldest layers.
// A receipt's cancellation removes that receipt's own layer, which must be untouched.
export interface Layer {
	sourceId: string;
	qty: Decimal;
	value: Decimal;
}

export interface StockLine {
	itemId: string;
	warehouseId: string;
	// Signed: positive for a receipt, negative for an issue.
	qty: Decimal;
	// Required for receipts, unless `value` gives the receipt's exact value (a transfer arriving at what left).
	rate?: Decimal;
	value?: Decimal;
	// A batch item's batch; a serial item's serial numbers (as many as units).
	batchId?: string | null;
	serialNos?: string[] | null;
}

// A charge on a receipt's ledger row (landed cost): the share of the units still in that row's FIFO layer goes onto
// the layer's value; the rest belongs to units already used.
export interface Revaluation {
	itemId: string;
	warehouseId: string;
	// The receipt's ledger row.
	sourceId: string;
	charge: Decimal;
}

// Serial numbers that leave on these vouchers are Delivered; on any other, Consumed.
const DELIVERIES = new Set(["Delivery Note", "Sales Invoice"]);

export interface StockPostInput {
	companyId: string;
	voucherNo: string;
	voucherType: string;
	postingDate: string;
	lines: StockLine[];
}

interface Base {
	companyId: string;
	voucherNo: string;
	voucherType: string;
	postingDate: string;
	isReversal: boolean;
	reversesId: string | null;
}

// Takes qty from the front of the layers and returns the value taken. Mutates the layers.
// ponytail: layers are rebuilt from every ledger row on each post. Fine for a company's item-warehouse history,
// upgrade to a stored layer table if a single item-warehouse gets very long.
export function consumeFifo(layers: Layer[], qty: Decimal): Decimal {
	let remaining = qty;
	let value = new Decimal(0);
	while (remaining.gt(0)) {
		const head = layers[0];
		const take = Decimal.min(head.qty, remaining);
		// The last piece of a layer takes its exact remainder, so rounding never leaves value behind.
		const taken = take.eq(head.qty) ? head.value : roundMoney(head.value.mul(take).div(head.qty));
		value = value.plus(taken);
		head.value = head.value.minus(taken);
		head.qty = head.qty.minus(take);
		remaining = remaining.minus(take);
		if (head.qty.isZero()) {
			layers.shift();
		}
	}
	return value;
}

// Rebuilds the valuation layers from the ledger rows, in posting order. A value-only row (a landed cost, or its
// reversal) changes the value of the receipt layer it names, if any of that layer is left.
export function replayLayers(rows: StockLedgerEntry[]): Layer[] {
	const layers: Layer[] = [];
	for (const row of rows) {
		if (row.actualQty.isZero()) {
			const layer = layers.find((candidate) => candidate.sourceId === row.adjustsId);
			if (layer) layer.value = layer.value.plus(row.stockValueDifference);
		} else if (row.actualQty.gt(0)) {
			layers.push({ sourceId: row.id, qty: row.actualQty, value: row.stockValueDifference });
		} else if (row.reversesId) {
			const index = layers.findIndex((layer) => layer.sourceId === row.reversesId);
			if (index < 0) {
				throw new Error(`Stock ledger row ${row.id} reverses a receipt that has no layer`);
			}
			layers.splice(index, 1);
		} else {
			consumeFifo(layers, row.actualQty.neg());
		}
	}
	return layers;
}

// A naming series as typed on an item ("LOT-", "SN-.#####") without its trailing marks: numbers follow a dash.
const seriesPrefix = (series: string) => series.replace(/[-.#]+$/, "") || "BATCH";

// A batch's expiry: its manufacturing date plus the item's shelf life. An item with expiry dates needs one.
export function batchExpiry(item: Item, manufacturingDate: string): string | null {
	if (item.shelfLifeInDays) return addDays(manufacturingDate, item.shelfLifeInDays);
	if (item.hasExpiryDate) {
		throw new BusinessRuleException(
			`Set Shelf Life in Days for item ${item.name}, which sets the expiry date of its batches`,
		);
	}
	return null;
}

const sumQty = (layers: Layer[]) => layers.reduce((total, layer) => total.plus(layer.qty), new Decimal(0));
const sumValue = (layers: Layer[]) =>
	layers.reduce((total, layer) => total.plus(layer.value), new Decimal(0));

@Injectable()
export class StockLedgerService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly naming: NamingSeriesService,
	) {}

	// An inward line of an item that numbers its own batches or serial numbers gets them now (a new batch made on
	// the posting date, or as many serial numbers as units). Other lines come back as they are.
	async autoTrack(
		m: EntityManager,
		companyId: string,
		line: { itemId: string; stockQty: Decimal; batchId: string | null; serialNos: string[] | null },
		postingDate: string,
	): Promise<{ batchId: string | null; serialNos: string[] | null }> {
		let { batchId, serialNos } = line;
		if (line.stockQty.lte(0)) return { batchId, serialNos };
		const item = await m.findOneByOrFail(Item, { id: line.itemId });
		if (item.hasBatchNo && item.createNewBatch && !batchId) {
			batchId = (await this.newBatch(m, companyId, item, postingDate)).id;
		}
		if (item.hasSerialNo && item.serialNoSeries && !serialNos?.length) {
			if (!line.stockQty.isInteger()) {
				throw new BusinessRuleException(`Item ${item.name} has serial numbers and needs whole units`);
			}
			serialNos = [];
			for (let n = 0; n < line.stockQty.toNumber(); n++) {
				serialNos.push(await this.naming.next(m, companyId, seriesPrefix(item.serialNoSeries)));
			}
		}
		return { batchId, serialNos };
	}

	// A batch made for a receipt: named from the item's series, expiring after its shelf life.
	async newBatch(m: EntityManager, companyId: string, item: Item, manufacturingDate: string) {
		const name = await this.naming.next(m, companyId, seriesPrefix(item.batchNumberSeries ?? "BATCH"));
		return m.save(
			Batch,
			m.create(Batch, {
				companyId,
				name,
				itemId: item.id,
				manufacturingDate,
				expiryDate: batchExpiry(item, manufacturingDate),
				description: null,
				disabled: false,
			}),
		);
	}

	// Posts receipts and issues and returns the rows written, in line order (their stock value differences are what
	// the GL posts). Pass a manager to post inside the caller's transaction.
	async post(input: StockPostInput, manager?: EntityManager): Promise<StockLedgerEntry[]> {
		const run = async (m: EntityManager) => {
			const entries: StockLedgerEntry[] = [];
			for (const line of input.lines) {
				const entry = await this.applyLine(m, line, {
					companyId: input.companyId,
					voucherNo: input.voucherNo,
					voucherType: input.voucherType,
					postingDate: input.postingDate,
					isReversal: false,
					reversesId: null,
				});
				entries.push(entry);
			}
			return entries;
		};
		return manager ? run(manager) : this.dataSource.transaction(run);
	}

	// Revalues receipt layers by a charge each, on the voucher's posting date, and returns how much of each charge
	// went onto stock still on hand (the rest is for units already used). Pass the caller's transaction.
	async revalue(
		input: Omit<StockPostInput, "lines"> & { lines: Revaluation[] },
		m: EntityManager,
	): Promise<Decimal[]> {
		const onHand: Decimal[] = [];
		for (const line of input.lines) {
			await this.lock(m, input.companyId, line.itemId, line.warehouseId);
			const rows = await m.find(StockLedgerEntry, {
				where: { companyId: input.companyId, itemId: line.itemId, warehouseId: line.warehouseId },
				order: { id: "ASC" },
			});
			const source = rows.find((row) => row.id === line.sourceId);
			if (!source || !source.actualQty.gt(0))
				throw new Error(`Stock ledger row ${line.sourceId} is not a receipt`);
			const last = rows.reduce((latest, row) => (row.postingDate > latest ? row.postingDate : latest), "");
			if (input.postingDate < last) {
				const { item, warehouse } = await this.names(m, line);
				throw new BusinessRuleException(
					`Posting date ${input.postingDate} is before the last stock transaction of ${item} in ${warehouse} on ${last}`,
				);
			}
			const layers = replayLayers(rows);
			const layer = layers.find((candidate) => candidate.sourceId === line.sourceId);
			const share = layer ? roundMoney(line.charge.mul(layer.qty).div(source.actualQty)) : new Decimal(0);
			onHand.push(share);
			if (share.isZero()) continue;
			const qty = sumQty(layers);
			const value = sumValue(layers).plus(share);
			await m.save(
				StockLedgerEntry,
				m.create(StockLedgerEntry, {
					companyId: input.companyId,
					itemId: line.itemId,
					warehouseId: line.warehouseId,
					voucherNo: input.voucherNo,
					voucherType: input.voucherType,
					postingDate: input.postingDate,
					actualQty: new Decimal(0),
					incomingRate: new Decimal(0),
					valuationRate: qty.gt(0) ? roundMoney(value.div(qty)) : new Decimal(0),
					stockValueDifference: share,
					qtyAfter: qty,
					valueAfter: value,
					isReversal: false,
					reversesId: null,
					adjustsId: line.sourceId,
					batchId: null,
					serialNos: null,
				}),
			);
		}
		return onHand;
	}

	// The balance after the latest row. Zero when the item has never been in the warehouse.
	async balance(
		companyId: string,
		itemId: string,
		warehouseId: string,
		manager?: EntityManager,
	): Promise<{ qty: Decimal; value: Decimal }> {
		const last = await (manager ?? this.dataSource.manager).findOne(StockLedgerEntry, {
			where: { companyId, itemId, warehouseId },
			order: { id: "DESC" },
		});
		return last
			? { qty: last.qtyAfter, value: last.valueAfter }
			: { qty: new Decimal(0), value: new Decimal(0) };
	}

	// A batch's quantity in a warehouse: the sum of its ledger rows.
	async batchBalance(
		m: EntityManager,
		companyId: string,
		itemId: string,
		warehouseId: string,
		batchId: string,
	) {
		const [row] = await m.query(
			`SELECT COALESCE(SUM("actualQty"), 0)::text AS qty FROM stock_ledger_entries
			 WHERE "companyId" = $1 AND "itemId" = $2 AND "warehouseId" = $3 AND "batchId" = $4`,
			[companyId, itemId, warehouseId, batchId],
		);
		return new Decimal(row.qty);
	}

	// Cancels a voucher's stock rows by posting their opposites, last row first. A receipt is removed at its
	// own value. An issue is restored as a receipt at the value it consumed.
	async reverse(companyId: string, voucherNo: string, manager: EntityManager): Promise<void> {
		const originals = await manager.find(StockLedgerEntry, {
			where: { companyId, voucherNo, isReversal: false },
			order: { id: "DESC" },
		});
		for (const row of originals) {
			if (row.actualQty.isZero()) {
				await this.unrevalue(manager, row);
				continue;
			}
			const base: Base = {
				companyId,
				voucherNo,
				voucherType: row.voucherType,
				postingDate: row.postingDate,
				isReversal: true,
				reversesId: row.id,
			};
			await this.applyLine(
				manager,
				{
					itemId: row.itemId,
					warehouseId: row.warehouseId,
					qty: row.actualQty.neg(),
					batchId: row.batchId,
					serialNos: row.serialNos,
				},
				base,
				row,
			);
		}
	}

	// Cancels a value-only row: refused once its layer has moved since, else its value comes off the layer again.
	private async unrevalue(m: EntityManager, original: StockLedgerEntry) {
		await this.lock(m, original.companyId, original.itemId, original.warehouseId);
		const rows = await m.find(StockLedgerEntry, {
			where: { companyId: original.companyId, itemId: original.itemId, warehouseId: original.warehouseId },
			order: { id: "ASC" },
		});
		const layerOf = (layers: Layer[]) => layers.find((layer) => layer.sourceId === original.adjustsId);
		const then = layerOf(replayLayers(rows.filter((row) => BigInt(row.id) <= BigInt(original.id))));
		const layers = replayLayers(rows);
		const now = layerOf(layers);
		if (!then || !now || !now.qty.eq(then.qty)) {
			const { item } = await this.names(m, original);
			throw new BusinessRuleException(
				`Cannot cancel: part of the stock revalued by ${original.voucherNo} for ${item} has been used`,
			);
		}
		const qty = sumQty(layers);
		const value = sumValue(layers).minus(original.stockValueDifference);
		await m.save(
			StockLedgerEntry,
			m.create(StockLedgerEntry, {
				...original,
				id: undefined,
				createdAt: undefined,
				postingDate: original.postingDate,
				valuationRate: qty.gt(0) ? roundMoney(value.div(qty)) : new Decimal(0),
				stockValueDifference: original.stockValueDifference.neg(),
				qtyAfter: qty,
				valueAfter: value,
				isReversal: true,
				reversesId: original.id,
			}),
		);
	}

	private async applyLine(
		manager: EntityManager,
		line: StockLine,
		base: Base,
		original?: StockLedgerEntry,
	): Promise<StockLedgerEntry> {
		if (line.qty.isZero()) {
			throw new BusinessRuleException("Stock quantity must not be zero");
		}
		await this.lock(manager, base.companyId, line.itemId, line.warehouseId);
		const rows = await manager.find(StockLedgerEntry, {
			where: { companyId: base.companyId, itemId: line.itemId, warehouseId: line.warehouseId },
			order: { id: "ASC" },
		});
		const layers = replayLayers(rows);
		const balanceQty = sumQty(layers);
		const balanceValue = sumValue(layers);
		const item = await manager.findOneByOrFail(Item, { id: line.itemId });
		if (original) {
			await this.reverseTracking(manager, original, base);
		} else {
			// No backdating: the stock of an item in a warehouse is valued in posting order.
			const last = rows.reduce((latest, row) => (row.postingDate > latest ? row.postingDate : latest), "");
			if (last && base.postingDate < last) {
				const { warehouse } = await this.names(manager, line);
				throw new BusinessRuleException(
					`Posting date ${base.postingDate} is before the last stock transaction of ${item.name} in ${warehouse} on ${last}`,
				);
			}
			await this.checkTracking(manager, item, line, base);
		}

		const entry = manager.create(StockLedgerEntry, {
			companyId: base.companyId,
			itemId: line.itemId,
			warehouseId: line.warehouseId,
			voucherNo: base.voucherNo,
			voucherType: base.voucherType,
			postingDate: base.postingDate,
			actualQty: line.qty,
			isReversal: base.isReversal,
			reversesId: base.reversesId,
			batchId: line.batchId ?? null,
			serialNos: line.serialNos?.length ? line.serialNos : null,
		});

		if (line.qty.gt(0)) {
			// A receipt of a reversed issue carries the issue's exact value, as does one given its value (a transfer).
			// Any other receipt is qty * rate.
			const exact = original ? original.stockValueDifference.neg() : line.value;
			const value = exact ? roundMoney(exact) : roundMoney(line.qty.mul(this.rate(line)));
			entry.incomingRate = exact ? roundMoney(value.div(line.qty)) : this.rate(line);
			entry.valuationRate = entry.incomingRate;
			entry.stockValueDifference = value;
		} else if (original) {
			// Cancelling a receipt: its own layer must still hold exactly what was received.
			const layer = layers.find((candidate) => candidate.sourceId === original.id);
			if (!layer || !layer.qty.eq(original.actualQty)) {
				const { item } = await this.names(manager, line);
				throw new BusinessRuleException(
					`Cannot cancel: part of the stock received on ${base.voucherNo} for ${item} has been used`,
				);
			}
			entry.incomingRate = new Decimal(0);
			entry.valuationRate = roundMoney(layer.value.div(layer.qty));
			entry.stockValueDifference = layer.value.neg();
		} else {
			if (balanceQty.lt(line.qty.neg())) {
				const { item, warehouse } = await this.names(manager, line);
				throw new BusinessRuleException(
					`Insufficient stock for ${item} in ${warehouse}: available ${balanceQty}, requested ${line.qty.neg()}`,
				);
			}
			const consumed = consumeFifo(layers, line.qty.neg());
			entry.incomingRate = new Decimal(0);
			entry.valuationRate = roundMoney(consumed.div(line.qty.neg()));
			entry.stockValueDifference = consumed.neg();
		}

		entry.qtyAfter = balanceQty.plus(line.qty);
		entry.valueAfter = balanceValue.plus(entry.stockValueDifference);
		return manager.save(StockLedgerEntry, entry);
	}

	// A posting's batch and serial numbers: checked, and the serial numbers moved.
	private async checkTracking(m: EntityManager, item: Item, line: StockLine, base: Base) {
		const serials = line.serialNos ?? [];
		const receipt = line.qty.gt(0);
		const { warehouse } = await this.names(m, line);
		if (item.hasBatchNo) {
			if (!line.batchId) throw new BusinessRuleException(`Batch No is mandatory for item ${item.name}`);
			const batch = await m.findOneBy(Batch, { companyId: base.companyId, id: line.batchId });
			if (!batch || batch.itemId !== item.id) {
				throw new BusinessRuleException(`Batch ${batch?.name ?? ""} does not belong to item ${item.name}`);
			}
			if (receipt) {
				if (batch.disabled) throw new BusinessRuleException(`Batch ${batch.name} is disabled`);
			} else {
				if (batch.expiryDate && batch.expiryDate < base.postingDate) {
					throw new BusinessRuleException(`Batch ${batch.name} of item ${item.name} has expired`);
				}
				const available = await this.batchBalance(m, base.companyId, item.id, line.warehouseId, batch.id);
				if (available.lt(line.qty.neg())) {
					throw new BusinessRuleException(
						`Batch ${batch.name} has only ${available.toString()} of ${item.name} in ${warehouse}`,
					);
				}
			}
		} else if (line.batchId) {
			throw new BusinessRuleException(`Item ${item.name} does not have batches`);
		}
		if (!item.hasSerialNo) {
			if (serials.length) throw new BusinessRuleException(`Item ${item.name} does not have serial numbers`);
			return;
		}
		const units = line.qty.abs();
		if (!units.isInteger() || !units.eq(serials.length)) {
			throw new BusinessRuleException(
				`Item ${item.name} needs ${units.toString()} serial numbers, ${serials.length} given`,
			);
		}
		if (new Set(serials).size !== serials.length) {
			throw new BusinessRuleException(`A serial number of item ${item.name} is listed twice`);
		}
		for (const name of serials) {
			let serial = await m.findOne(SerialNo, {
				where: { companyId: base.companyId, name },
				lock: { mode: "pessimistic_write" },
			});
			if (receipt) {
				if (serial && serial.itemId !== item.id) {
					throw new BusinessRuleException(`Serial No ${name} belongs to another item`);
				}
				if (serial?.warehouseId) {
					const where = await this.names(m, { ...line, warehouseId: serial.warehouseId });
					throw new BusinessRuleException(`Serial No ${name} is already in warehouse ${where.warehouse}`);
				}
				serial ??= m.create(SerialNo, {
					companyId: base.companyId,
					name,
					itemId: item.id,
					description: null,
				});
				serial.warehouseId = line.warehouseId;
				serial.batchId = line.batchId ?? null;
				serial.status = "Active";
			} else {
				if (!serial || serial.itemId !== item.id || serial.warehouseId !== line.warehouseId) {
					throw new BusinessRuleException(`Serial No ${name} of item ${item.name} is not in ${warehouse}`);
				}
				serial.warehouseId = null;
				serial.status = DELIVERIES.has(base.voucherType) ? "Delivered" : "Consumed";
			}
			await m.save(SerialNo, serial);
		}
	}

	// Cancelling a row: its serial numbers go back, and a receipt's batch quantity must still be there.
	private async reverseTracking(m: EntityManager, original: StockLedgerEntry, base: Base) {
		const receipt = original.actualQty.gt(0);
		if (receipt && original.batchId) {
			const available = await this.batchBalance(
				m,
				base.companyId,
				original.itemId,
				original.warehouseId,
				original.batchId,
			);
			if (available.lt(original.actualQty)) {
				const batch = await m.findOneByOrFail(Batch, { id: original.batchId });
				throw new BusinessRuleException(
					`Cannot cancel: part of batch ${batch.name} received on ${base.voucherNo} has been used`,
				);
			}
		}
		for (const name of original.serialNos ?? []) {
			const serial = await m.findOneOrFail(SerialNo, {
				where: { companyId: base.companyId, name },
				lock: { mode: "pessimistic_write" },
			});
			if (receipt) {
				if (serial.warehouseId !== original.warehouseId) {
					throw new BusinessRuleException(
						`Cannot cancel: Serial No ${name} received on ${base.voucherNo} is no longer in that warehouse`,
					);
				}
				serial.warehouseId = null;
				serial.status = "Inactive";
			} else {
				if (serial.warehouseId) {
					throw new BusinessRuleException(`Cannot cancel: Serial No ${name} is in stock again`);
				}
				serial.warehouseId = original.warehouseId;
				serial.status = "Active";
			}
			await m.save(SerialNo, serial);
		}
	}

	private rate(line: StockLine): Decimal {
		if (!line.rate || line.rate.isNegative()) {
			throw new BusinessRuleException("A receipt needs a rate");
		}
		return line.rate;
	}

	// The item's and warehouse's current names, for messages.
	private async names(
		manager: EntityManager,
		line: { itemId: string; warehouseId: string },
	): Promise<{ item: string; warehouse: string }> {
		const [row] = await manager.query(
			`SELECT (SELECT name FROM items WHERE id = $1) AS item, (SELECT name FROM warehouses WHERE id = $2) AS warehouse`,
			[line.itemId, line.warehouseId],
		);
		return { item: row?.item ?? line.itemId, warehouse: row?.warehouse ?? line.warehouseId };
	}

	// Serialises postings to one item in one warehouse, so two transactions cannot both see the same balance.
	private async lock(manager: EntityManager, companyId: string, itemId: string, warehouseId: string) {
		await manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
			`stock:${companyId}:${itemId}:${warehouseId}`,
		]);
	}
}
