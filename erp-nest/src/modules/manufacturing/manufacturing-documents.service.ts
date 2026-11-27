import { Injectable, NotFoundException } from "@nestjs/common";
import { manufacturingSchemas } from "../../shared";
import Decimal from "decimal.js";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { MaterialRequest, MaterialRequestItem } from "../buying/entities/buying.entity";
import { Company } from "../company/entities/company.entity";
import { DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { SalesOrder, SalesOrderItem } from "../selling/entities/selling.entity";
import {
	Item,
	ItemPrice,
	Operation,
	OperationSubOperation,
	Routing,
	RoutingOperation,
	Workstation,
} from "../setup/entities/masters.entity";
import {
	bodyOf,
	copyDocument,
	dec,
	DoctypeTables,
	documentRows,
	HUNDRED_PERCENT,
	Row,
	today,
	writeDocument,
	ZERO,
} from "../transactions/document-tables";
import { BUYING_SIDE, TransactionsService } from "../transactions/transactions.service";
import {
	Bom,
	BomItem,
	BomOperation,
	BomScrapItem,
	JobCard,
	JobCardTimeLog,
	ProductionPlan,
	ProductionPlanItem,
	ProductionPlanMaterialItem,
	WorkOrder,
	WorkOrderItem,
	WorkOrderOperation,
} from "./entities/manufacturing.entity";

const invalid = (message: string) => new BusinessRuleException(message);
const money2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const qty4 = (value: Decimal) => value.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

export type ManufacturingDocType = "BOM" | "Work Order" | "Job Card" | "Production Plan" | "Material Request";

// The additional cost line that carries material consumed by separate entries into the finished goods.
export const CONSUMED_MATERIAL = "Material consumed by separate entries";

export const MANUFACTURING_TABLES: Record<ManufacturingDocType, DoctypeTables> = {
	BOM: {
		header: Bom,
		children: { items: BomItem, operations: BomOperation, scrapItems: BomScrapItem },
		series: "BOM",
	},
	"Work Order": {
		header: WorkOrder,
		children: { items: WorkOrderItem, operations: WorkOrderOperation },
		series: "MFG-WO",
	},
	"Job Card": { header: JobCard, children: { timeLogs: JobCardTimeLog }, series: "PO-JOB" },
	"Production Plan": {
		header: ProductionPlan,
		children: { items: ProductionPlanItem, materialItems: ProductionPlanMaterialItem },
		series: "MFG-PP",
	},
	"Material Request": {
		header: MaterialRequest,
		children: { items: MaterialRequestItem },
		series: "MAT-MR",
	},
};

// One raw material a BOM needs for a quantity: in stock units, with its rate per stock unit.
export interface Exploded {
	itemId: string;
	qty: Decimal;
	rate: Decimal;
	sourceWarehouseId: string | null;
}

// BOM, Work Order, Job Card, Production Plan and Material Request: validation, costing, storage, statuses and the
// documents made from them. Posting is in ManufacturingPostingService.
@Injectable()
export class ManufacturingDocumentsService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly transactions: TransactionsService,
	) {}

	store(doctype: ManufacturingDocType): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doctype, doc, body),
			load: (m, doc) => this.load(m, doctype, doc),
			copy: (m, from, to) => this.copy(m, doctype, from, to),
		};
	}

	rows(m: EntityManager, doctype: ManufacturingDocType, id: string, lock = false) {
		return documentRows(m, doctype, MANUFACTURING_TABLES[doctype], id, lock);
	}

	// Statuses

	async status(m: EntityManager, doctype: ManufacturingDocType, docstatus: number, header: Row | null) {
		if (docstatus === 2) return "Cancelled";
		if (!header) return "Draft";
		switch (doctype) {
			case "BOM":
				if (docstatus === 0) return "Draft";
				return !header.isActive ? "Inactive" : header.isDefault ? "Default" : "Submitted";
			case "Work Order": {
				if (docstatus === 0) return "Draft";
				if (header.closed) return "Closed";
				if (header.stopped) return "Stopped";
				if (dec(header.producedQty).gte(header.qty)) return "Completed";
				const started =
					dec(header.producedQty).gt(0) || dec(header.materialTransferredForManufacturing).gt(0);
				return started ? "In Process" : "Not Started";
			}
			case "Job Card":
				if (docstatus === 1) return "Completed";
				return dec(header.totalTimeInMins).gt(0) ? "Work In Progress" : "Open";
			case "Production Plan": {
				if (docstatus === 0) return "Draft";
				const [orders] = await m.query(
					`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE w."producedQty" < w.qty)::int AS open
					 FROM work_orders w JOIN documents d ON d.id = w.id JOIN production_plan_items p ON p.id = w."productionPlanItemId"
					 WHERE p."parentId" = $1 AND d.docstatus <> 2`,
					[header.id],
				);
				if (orders.n > 0) return orders.open === 0 ? "Completed" : "In Process";
				const [requested] = await m.query(
					`SELECT 1 FROM material_requests r JOIN documents d ON d.id = r.id
					 WHERE r."productionPlanId" = $1 AND d.docstatus <> 2 LIMIT 1`,
					[header.id],
				);
				return requested ? "Material Requested" : "Submitted";
			}
			case "Material Request": {
				if (docstatus === 0) return "Draft";
				const ordered = dec(header.perOrdered);
				return ordered.gte(100) ? "Ordered" : ordered.gt(0) ? "Partially Ordered" : "Pending";
			}
		}
	}

	async summaries(doctype: ManufacturingDocType, docs: Document[]): Promise<Row[]> {
		const m = this.dataSource.manager;
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await m.find(MANUFACTURING_TABLES[doctype].header, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		const itemIds = headers.map((row) => row.itemId ?? row.productionItemId).filter(Boolean);
		const items = itemIds.length ? await m.find(Item, { where: { id: In(itemIds) } }) : [];
		const itemName = new Map(items.map((item) => [item.id, item.name]));
		const out: Row[] = [];
		for (const doc of docs) {
			const header = byId.get(doc.id) ?? null;
			out.push({
				...doc,
				status: await this.status(m, doctype, doc.docstatus, header),
				item: header ? (itemName.get(header.itemId ?? header.productionItemId) ?? null) : null,
				qty: header?.qty ?? header?.quantity ?? header?.forQuantity ?? null,
				date: header?.postingDate ?? header?.transactionDate ?? header?.plannedStartDate ?? null,
				purpose: header?.materialRequestType ?? null,
			});
		}
		return out;
	}

	async load(m: EntityManager, doctype: ManufacturingDocType, doc: Document): Promise<Row | null> {
		const header = await m.findOne(MANUFACTURING_TABLES[doctype].header, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await this.rows(m, doctype, doc.id);
		return { ...bodyOf(header, children), status: await this.status(m, doctype, doc.docstatus, header) };
	}

	// An amendment starts again from what submitting changed.
	async copy(m: EntityManager, doctype: ManufacturingDocType, from: Document, to: Document) {
		await copyDocument(m, doctype, MANUFACTURING_TABLES[doctype], from, to, {
			header:
				doctype === "Work Order"
					? { producedQty: ZERO, materialTransferredForManufacturing: ZERO, stopped: false }
					: doctype === "Material Request"
						? { perOrdered: ZERO }
						: {},
			row: (row) => ({
				...(row.transferredQty !== undefined ? { transferredQty: ZERO, consumedQty: ZERO } : {}),
				...(row.actualTimeInMins !== undefined ? { completedQty: ZERO, actualTimeInMins: ZERO } : {}),
				...(row.orderedQty !== undefined ? { orderedQty: ZERO } : {}),
			}),
		});
	}

	async save(m: EntityManager, doctype: ManufacturingDocType, doc: Document, body: unknown) {
		const parsed = manufacturingSchemas[doctype].safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const company = await m.findOneByOrFail(Company, { id: doc.companyId });
		const tables = MANUFACTURING_TABLES[doctype];
		const prepared =
			doctype === "BOM"
				? await this.prepareBom(m, company, doc, input)
				: doctype === "Work Order"
					? await this.prepareWorkOrder(m, company, input)
					: doctype === "Job Card"
						? await this.prepareJobCard(m, doc, input)
						: doctype === "Production Plan"
							? await this.preparePlan(m, company, input)
							: await this.prepareRequest(m, company, input);
		await writeDocument(m, tables, doc, prepared.header, prepared.children);
	}

	// BOM

	private async prepareBom(m: EntityManager, company: Company, doc: Document, input: Row) {
		const item = await this.item(m, company, input.itemId, "Item");
		if (item.isFixedAsset) throw invalid(`Fixed Asset item ${item.name} cannot be used in BOMs.`);
		const quantity = dec(input.quantity);
		if (!quantity.gt(0)) throw invalid("Quantity should be greater than 0");
		if (!input.items.length) throw invalid("Raw Materials cannot be blank.");
		if (input.rmCostAsPer === "Price List" && !input.buyingPriceListId)
			throw invalid("Please select Price List");
		if (input.buyingPriceListId)
			await this.transactions.priceList(m, company, BUYING_SIDE, input.buyingPriceListId);

		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const raw = await this.item(m, company, row.itemId, label);
			if (raw.disabled) throw invalid(`Disabled Item ${raw.name} cannot be used in BOMs.`);
			if (raw.isFixedAsset) throw invalid(`Fixed Asset item ${raw.name} cannot be used in BOMs.`);
			const qty = dec(row.qty);
			if (!qty.gt(0)) throw invalid(`Quantity required for Item ${raw.name} in row ${index + 1}`);
			if (raw.id === item.id)
				throw invalid(`BOM recursion: ${item.name} cannot be parent or child of ${doc.name}`);
			const { uomId, conversionFactor } = await this.transactions.uom(m, company, raw, row.uomId, label);
			if (row.sourceWarehouseId) await this.transactions.warehouse(m, company, row.sourceWarehouseId, label);
			let rate: Decimal;
			if (row.bomId) {
				const child = await this.submittedBom(m, company, row.bomId);
				if (child.bom.itemId !== raw.id)
					throw invalid(`BOM ${child.doc.name} does not belong to Item ${raw.name}`);
				await this.checkRecursion(m, doc, item, child.bom);
				rate = child.bom.totalCost.div(child.bom.quantity).mul(conversionFactor);
			} else if (input.rmCostAsPer === "Manual") {
				rate = dec(row.rate);
			} else if (input.rmCostAsPer === "Price List") {
				rate = await this.listRate(m, company, raw, input.buyingPriceListId, uomId, conversionFactor);
			} else {
				rate = (await this.valuationRate(m, company.id, raw.id)).mul(conversionFactor);
			}
			rate = qty4(rate);
			items.push({
				itemId: raw.id,
				qty,
				uomId,
				conversionFactor,
				stockQty: qty.mul(conversionFactor),
				rate,
				amount: money2(qty.mul(rate)),
				bomId: row.bomId,
				sourceWarehouseId: row.sourceWarehouseId,
				allowAlternativeItem: row.allowAlternativeItem,
			});
		}

		const operations: Row[] = [];
		if (input.withOperations) {
			let source = input.operations as Row[];
			if (!source.length && input.routingId) {
				const routing = await m.findOneBy(Routing, { companyId: company.id, id: input.routingId });
				if (!routing) throw invalid("Routing does not exist");
				if (routing.disabled) throw invalid(`Routing ${routing.name} is disabled`);
				source = (
					await m.find(RoutingOperation, { where: { parentId: routing.id }, order: { idx: "ASC" } })
				).map((row) => ({
					operationId: row.operationId,
					workstationId: row.workstationId,
					timeInMins: row.timeInMins,
				}));
			}
			if (!source.length) throw invalid("Operations cannot be left blank");
			for (const [index, row] of source.entries()) {
				const operation = await m.findOneBy(Operation, { companyId: company.id, id: row.operationId });
				if (!operation) throw invalid(`Row ${index + 1}: Operation does not exist`);
				const workstationId = row.workstationId ?? operation.workstationId;
				const workstation = workstationId
					? await m.findOneBy(Workstation, { companyId: company.id, id: workstationId })
					: null;
				if (!workstation) {
					throw invalid(`Row ${index + 1}: Workstation is mandatory for an operation ${operation.name}`);
				}
				// A blank time takes the operation's sub-operations' time.
				const subTime = (await m.find(OperationSubOperation, { where: { parentId: operation.id } })).reduce(
					(sum, sub) => sum.plus(sub.timeInMins),
					ZERO,
				);
				const time = row.timeInMins != null && row.timeInMins !== "" ? dec(row.timeInMins) : subTime;
				if (!time.gt(0)) {
					throw invalid(
						`Row ${index + 1}: Operation time should be greater than 0 for operation ${operation.name}`,
					);
				}
				operations.push({
					operationId: operation.id,
					workstationId: workstation.id,
					timeInMins: time,
					hourRate: workstation.hourRate,
					operatingCost: money2(workstation.hourRate.mul(time).div(60)),
				});
			}
		}

		const scrapItems: Row[] = [];
		for (const [index, row] of (input.scrapItems as Row[]).entries()) {
			const scrap = await this.item(m, company, row.itemId, `Scrap row ${index + 1}`);
			const stockQty = dec(row.stockQty);
			if (!stockQty.gt(0)) throw invalid(`Scrap row ${index + 1}: Quantity should be greater than 0`);
			const rate = row.rate ? dec(row.rate) : qty4(await this.valuationRate(m, company.id, scrap.id));
			scrapItems.push({ itemId: scrap.id, stockQty, rate, amount: money2(stockQty.mul(rate)) });
		}

		const processLossPercentage = dec(input.processLossPercentage);
		if (processLossPercentage.gte(100)) throw invalid("Process Loss Percentage cannot be greater than 100");
		const sum = (rows: Row[], field: string) => rows.reduce((total, row) => total.plus(row[field]), ZERO);
		const rawMaterialCost = sum(items, "amount");
		const operatingCost = sum(operations, "operatingCost");
		const scrapMaterialCost = sum(scrapItems, "amount");
		return {
			header: {
				itemId: item.id,
				quantity,
				isActive: input.isActive,
				isDefault: input.isActive && input.isDefault,
				withOperations: input.withOperations,
				routingId: input.routingId,
				rmCostAsPer: input.rmCostAsPer,
				buyingPriceListId: input.buyingPriceListId,
				processLossPercentage,
				isPhantomBom: input.isPhantomBom,
				rawMaterialCost,
				operatingCost,
				scrapMaterialCost,
				totalCost: rawMaterialCost.plus(operatingCost).minus(scrapMaterialCost),
			},
			children: { items, operations, scrapItems },
		};
	}

	// No BOM may reach the one being saved, or its item, through its sub-assemblies.
	private async checkRecursion(m: EntityManager, doc: Document, item: Item, child: Bom) {
		const seen = new Set<string>();
		const queue = [child.id];
		while (queue.length) {
			const id = queue.shift()!;
			if (seen.has(id)) continue;
			seen.add(id);
			if (id === doc.id) throw invalid(`BOM recursion: ${doc.name} cannot be parent or child of ${doc.name}`);
			for (const row of await m.find(BomItem, { where: { parentId: id } })) {
				if (row.itemId === item.id) {
					const childDoc = await m.findOneByOrFail(Document, { id: child.id });
					throw invalid(`BOM recursion: ${childDoc.name} cannot be parent or child of ${doc.name}`);
				}
				if (row.bomId) queue.push(row.bomId);
			}
		}
	}

	// A submitted, active BOM of the company.
	async submittedBom(m: EntityManager, company: Company, id: string) {
		const bom = await m.findOneBy(Bom, { companyId: company.id, id });
		const doc = bom ? await m.findOneByOrFail(Document, { id }) : null;
		if (!bom || !doc) throw invalid("BOM does not exist");
		if (doc.docstatus !== 1) throw invalid(`BOM ${doc.name} must be submitted`);
		if (!bom.isActive) throw invalid(`BOM ${doc.name} must be active`);
		return { bom, doc };
	}

	// The item's default BOM: submitted, active, flagged default.
	async defaultBom(m: EntityManager, companyId: string, itemId: string) {
		const [row] = await m.query(
			`SELECT b.id FROM boms b JOIN documents d ON d.id = b.id
			 WHERE b."companyId" = $1 AND b."itemId" = $2 AND d.docstatus = 1 AND b."isActive" AND b."isDefault" LIMIT 1`,
			[companyId, itemId],
		);
		return (row?.id as string | undefined) ?? null;
	}

	// The item's value per stock unit across the company's warehouses (zero without stock).
	async valuationRate(m: EntityManager, companyId: string, itemId: string) {
		const [row] = await m.query(
			`SELECT COALESCE(SUM("stockValueDifference"), 0)::text AS value, COALESCE(SUM("actualQty"), 0)::text AS qty
			 FROM stock_ledger_entries WHERE "companyId" = $1 AND "itemId" = $2`,
			[companyId, itemId],
		);
		const qty = new Decimal(row.qty);
		return qty.gt(0) ? new Decimal(row.value).div(qty) : ZERO;
	}

	private async listRate(
		m: EntityManager,
		company: Company,
		item: Item,
		priceListId: string,
		uomId: string,
		conversionFactor: Decimal,
	) {
		const exact = await m.findOneBy(ItemPrice, {
			companyId: company.id,
			itemId: item.id,
			priceListId,
			uomId,
		});
		if (exact) return exact.rate;
		const stock = await m.findOneBy(ItemPrice, {
			companyId: company.id,
			itemId: item.id,
			priceListId,
			uomId: item.stockUomId,
		});
		return stock ? stock.rate.mul(conversionFactor) : ZERO;
	}

	// What a BOM needs to make a quantity of its item, in stock units. Multi-level: sub-assemblies with a BOM are
	// replaced by what their own BOM needs.
	async explode(m: EntityManager, bomId: string, qty: Decimal, multiLevel: boolean): Promise<Exploded[]> {
		const bom = await m.findOneByOrFail(Bom, { id: bomId });
		const out: Exploded[] = [];
		for (const row of await m.find(BomItem, { where: { parentId: bomId }, order: { idx: "ASC" } })) {
			const needed = row.stockQty.div(bom.quantity).mul(qty);
			// A phantom sub-assembly (its row's BOM, else its item's default) is always exploded through.
			const phantom = await this.phantomBom(m, bom.companyId, row);
			if (phantom) {
				out.push(...(await this.explode(m, phantom, needed, multiLevel)));
			} else if (multiLevel && row.bomId) {
				out.push(...(await this.explode(m, row.bomId, needed, true)));
			} else {
				out.push({
					itemId: row.itemId,
					qty: needed,
					rate: row.rate.div(row.conversionFactor),
					sourceWarehouseId: row.sourceWarehouseId,
				});
			}
		}
		// The same item twice (two sub-assemblies) is one row.
		const merged = new Map<string, Exploded>();
		for (const row of out) {
			const known = merged.get(row.itemId);
			if (known) known.qty = known.qty.plus(row.qty);
			else merged.set(row.itemId, { ...row });
		}
		return [...merged.values()].map((row) => ({ ...row, qty: qty4(row.qty), rate: qty4(row.rate) }));
	}

	private async phantomBom(m: EntityManager, companyId: string, row: BomItem) {
		const bom = row.bomId
			? await m.findOneBy(Bom, { id: row.bomId })
			: await m.findOneBy(Bom, { companyId, itemId: row.itemId, isDefault: true, isActive: true });
		return bom?.isPhantomBom ? bom.id : null;
	}

	// Work Order

	private async prepareWorkOrder(m: EntityManager, company: Company, input: Row) {
		const item = await this.item(m, company, input.productionItemId, "Production Item");
		if (item.disabled) throw invalid(`Item ${item.name} is disabled`);
		const qty = dec(input.qty);
		if (!qty.gt(0)) throw invalid("Quantity to Manufacture must be greater than 0.");
		const { bom, doc: bomDoc } = await this.submittedBom(m, company, input.bomId);
		if (bom.itemId !== item.id) throw invalid(`BOM ${bomDoc.name} does not belong to Item ${item.name}`);
		if (bom.isPhantomBom) throw invalid(`BOM ${bomDoc.name} is a phantom BOM; a Work Order cannot use it`);
		if (input.materialRequestItemId) {
			const requested = await m.findOneBy(MaterialRequestItem, {
				companyId: company.id,
				id: input.materialRequestItemId,
			});
			if (!requested || requested.itemId !== item.id)
				throw invalid("The Material Request row is not for this item");
		}
		for (const field of ["sourceWarehouseId", "wipWarehouseId", "fgWarehouseId", "scrapWarehouseId"]) {
			if (input[field]) await this.transactions.warehouse(m, company, input[field], field);
		}
		if (input.salesOrderItemId) {
			const ordered = await m.findOneBy(SalesOrderItem, {
				companyId: company.id,
				id: input.salesOrderItemId,
			});
			if (!ordered || ordered.itemId !== item.id) throw invalid("The Sales Order row is not for this item");
		}
		if (input.productionPlanItemId) {
			const planned = await m.findOneBy(ProductionPlanItem, {
				companyId: company.id,
				id: input.productionPlanItemId,
			});
			if (!planned || planned.itemId !== item.id)
				throw invalid("The Production Plan row is not for this item");
		}
		const chosen = new Map((input.items as Row[]).map((row) => [row.itemId, row.sourceWarehouseId]));
		const items: Row[] = [];
		for (const row of await this.explode(m, bom.id, qty, input.useMultiLevelBom)) {
			const sourceWarehouseId = chosen.get(row.itemId) ?? row.sourceWarehouseId ?? input.sourceWarehouseId;
			if (chosen.get(row.itemId))
				await this.transactions.warehouse(m, company, sourceWarehouseId, "Source Warehouse");
			items.push({
				itemId: row.itemId,
				sourceWarehouseId,
				requiredQty: row.qty,
				transferredQty: ZERO,
				consumedQty: ZERO,
				rate: row.rate,
			});
		}
		const operations = (
			await m.find(BomOperation, { where: { parentId: bom.id }, order: { idx: "ASC" } })
		).map((row) => {
			const time = qty4(row.timeInMins.div(bom.quantity).mul(qty));
			return {
				operationId: row.operationId,
				workstationId: row.workstationId,
				timeInMins: time,
				hourRate: row.hourRate,
				plannedOperatingCost: money2(row.hourRate.mul(time).div(60)),
				completedQty: ZERO,
				actualTimeInMins: ZERO,
				actualOperatingCost: ZERO,
				plannedStartTime: null,
				plannedEndTime: null,
			};
		});
		return {
			header: {
				productionItemId: item.id,
				bomId: bom.id,
				qty,
				useMultiLevelBom: input.useMultiLevelBom,
				sourceWarehouseId: input.sourceWarehouseId,
				wipWarehouseId: input.wipWarehouseId,
				fgWarehouseId: input.fgWarehouseId,
				scrapWarehouseId: input.scrapWarehouseId,
				plannedStartDate: input.plannedStartDate,
				salesOrderItemId: input.salesOrderItemId,
				productionPlanItemId: input.productionPlanItemId,
				projectId: await this.transactions.project(m, company, input.projectId),
				producedQty: ZERO,
				materialTransferredForManufacturing: ZERO,
				processLossQty: qty4(qty.mul(bom.processLossPercentage).div(100)),
				consumedMaterialCost: ZERO,
				capitalizedMaterialCost: ZERO,
				closed: false,
				materialRequestItemId: input.materialRequestItemId,
				plannedOperatingCost: operations.reduce((sum, row) => sum.plus(row.plannedOperatingCost), ZERO),
				stopped: false,
			},
			children: { items, operations },
		};
	}

	// Job Card

	private async prepareJobCard(m: EntityManager, doc: Document, input: Row) {
		const card = await m.findOneBy(JobCard, { id: doc.id });
		if (!card) throw invalid("Job Cards are made by Work Orders");
		const workstation = await m.findOneByOrFail(Workstation, { id: card.workstationId });
		const logs: Row[] = [];
		for (const [index, row] of (input.timeLogs as Row[]).entries()) {
			const fromTime = new Date(row.fromTime);
			const toTime = new Date(row.toTime);
			if (!(toTime > fromTime)) throw invalid(`Row ${index + 1}: From Time must be before To Time`);
			// Other cards' logs on the workstation at that time, beyond what it can run at once.
			const [overlap] = await m.query(
				`SELECT d.name FROM job_card_time_logs l JOIN job_cards c ON c.id = l."parentId" JOIN documents d ON d.id = c.id
				 WHERE c."workstationId" = $1 AND c.id <> $2 AND d.docstatus <> 2 AND l."fromTime" < $4 AND l."toTime" > $3
				 OFFSET $5 LIMIT 1`,
				[card.workstationId, card.id, fromTime, toTime, workstation.productionCapacity - 1],
			);
			if (overlap) {
				throw invalid(
					`Row ${index + 1}: overlaps with Job Card ${overlap.name} on workstation ${workstation.name}`,
				);
			}
			logs.push({
				fromTime,
				toTime,
				timeInMins: money2(new Decimal(toTime.getTime() - fromTime.getTime()).div(60000)),
				completedQty: dec(row.completedQty),
			});
		}
		return {
			header: {
				totalCompletedQty: logs.reduce((sum, row) => sum.plus(row.completedQty), ZERO),
				totalTimeInMins: logs.reduce((sum, row) => sum.plus(row.timeInMins), ZERO),
			},
			children: { timeLogs: logs },
		};
	}

	// Production Plan

	private async preparePlan(m: EntityManager, company: Company, input: Row) {
		if (input.forWarehouseId)
			await this.transactions.warehouse(m, company, input.forWarehouseId, "For Warehouse");
		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const item = await this.item(m, company, row.itemId, label);
			const bomId = row.bomId ?? (await this.defaultBom(m, company.id, item.id));
			if (!bomId) throw invalid(`${label}: No default BOM found for item ${item.name}`);
			const { bom, doc } = await this.submittedBom(m, company, bomId);
			if (bom.itemId !== item.id)
				throw invalid(`${label}: BOM ${doc.name} does not belong to Item ${item.name}`);
			const plannedQty = dec(row.plannedQty);
			if (!plannedQty.gt(0)) throw invalid(`${label}: Planned Qty must be greater than 0`);
			if (row.warehouseId) await this.transactions.warehouse(m, company, row.warehouseId, label);
			items.push({
				itemId: item.id,
				bomId,
				plannedQty,
				warehouseId: row.warehouseId,
				plannedStartDate: row.plannedStartDate ?? input.postingDate,
				salesOrderItemId: row.salesOrderItemId,
			});
		}
		// What the plan needs, exploded to items without a BOM, against what is projected where it is counted.
		const needed = new Map<string, Decimal>();
		for (const row of items) {
			for (const raw of await this.explode(m, row.bomId, row.plannedQty, true)) {
				needed.set(raw.itemId, (needed.get(raw.itemId) ?? ZERO).plus(raw.qty));
			}
		}
		const materialItems: Row[] = [];
		for (const [itemId, requiredQty] of needed) {
			const projectedQty = await this.projected(m, company.id, itemId, input.forWarehouseId);
			materialItems.push({
				itemId,
				warehouseId: input.forWarehouseId,
				requiredQty,
				projectedQty,
				quantity: Decimal.max(requiredQty.minus(Decimal.max(projectedQty, 0)), 0),
			});
		}
		return {
			header: { postingDate: input.postingDate, forWarehouseId: input.forWarehouseId },
			children: { items, materialItems },
		};
	}

	// Actual + ordered (purchase orders not yet received) − reserved (sales orders not yet delivered), in one
	// warehouse or all of them.
	async projected(m: EntityManager, companyId: string, itemId: string, warehouseId: string | null) {
		const [row] = await m.query(
			`SELECT
				(SELECT COALESCE(SUM("actualQty"), 0) FROM stock_ledger_entries
				 WHERE "companyId" = $1 AND "itemId" = $2 AND ($3::uuid IS NULL OR "warehouseId" = $3))
				+ (SELECT COALESCE(SUM(GREATEST(r."stockQty" - r."receivedQty", 0)), 0)
				 FROM purchase_order_items r JOIN purchase_orders o ON o.id = r."parentId" JOIN documents d ON d.id = o.id
				 WHERE o."companyId" = $1 AND r."itemId" = $2 AND d.docstatus = 1 AND NOT o.closed
				 AND ($3::uuid IS NULL OR r."warehouseId" = $3))
				- (SELECT COALESCE(SUM(GREATEST(r."stockQty" - r."deliveredQty", 0)), 0)
				 FROM sales_order_items r JOIN sales_orders o ON o.id = r."parentId" JOIN documents d ON d.id = o.id
				 WHERE o."companyId" = $1 AND r."itemId" = $2 AND d.docstatus = 1 AND NOT o.closed
				 AND ($3::uuid IS NULL OR r."warehouseId" = $3)) AS qty`,
			[companyId, itemId, warehouseId],
		);
		return new Decimal(row.qty);
	}

	// Material Request

	private async prepareRequest(m: EntityManager, company: Company, input: Row) {
		if (input.scheduleDate && input.scheduleDate < input.transactionDate) {
			throw invalid("Required By date cannot be before the transaction date");
		}
		if (input.setWarehouseId)
			await this.transactions.warehouse(m, company, input.setWarehouseId, "Set Warehouse");
		const items: Row[] = [];
		for (const [index, row] of (input.items as Row[]).entries()) {
			const label = `Row ${index + 1}`;
			const item = await this.item(m, company, row.itemId, label);
			if (item.disabled) throw invalid(`${label}: Item ${item.name} is disabled`);
			if (input.materialRequestType === "Purchase" && !item.isPurchaseItem) {
				throw invalid(`${label}: Item ${item.name} is not a purchase item`);
			}
			const qty = dec(row.qty);
			if (!qty.gt(0)) throw invalid(`${label}: Quantity must be greater than zero`);
			const { uomId, conversionFactor } = await this.transactions.uom(m, company, item, row.uomId, label);
			const warehouseId = row.warehouseId ?? input.setWarehouseId ?? item.defaultWarehouseId;
			if (item.isStockItem && !warehouseId)
				throw invalid(`${label}: Warehouse is required for stock item ${item.name}`);
			if (warehouseId) await this.transactions.warehouse(m, company, warehouseId, label);
			const scheduleDate = row.scheduleDate ?? input.scheduleDate ?? input.transactionDate;
			if (scheduleDate < input.transactionDate) {
				throw invalid(`${label}: Required By date cannot be before the transaction date`);
			}
			items.push({
				itemId: item.id,
				qty,
				uomId,
				conversionFactor,
				stockQty: qty.mul(conversionFactor),
				warehouseId,
				scheduleDate,
				orderedQty: ZERO,
			});
		}
		return {
			header: {
				materialRequestType: input.materialRequestType,
				transactionDate: input.transactionDate,
				scheduleDate: input.scheduleDate,
				setWarehouseId: input.setWarehouseId,
				perOrdered: ZERO,
			},
			children: { items },
		};
	}

	// A request's ordered percentage, from its rows.
	async refreshRequest(m: EntityManager, requestId: string) {
		const request = await m.findOneByOrFail(MaterialRequest, { id: requestId });
		const rows = await m.find(MaterialRequestItem, { where: { parentId: requestId } });
		const total = rows.reduce((sum, row) => sum.plus(row.stockQty), ZERO);
		const ordered = rows.reduce(
			(sum, row) => sum.plus(Decimal.min(Decimal.max(row.orderedQty, 0), row.stockQty)),
			ZERO,
		);
		request.perOrdered = total.isZero()
			? HUNDRED_PERCENT
			: ordered.div(total).mul(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
		await m.save(MaterialRequest, request);
	}

	private async item(m: EntityManager, company: Company, id: string, label: string) {
		const item = await m.findOneBy(Item, { companyId: company.id, id });
		if (!item) throw invalid(`${label}: Item does not exist`);
		return item;
	}

	// Mappings

	// A stock entry for a work order: Material Transfer for Manufacture (what is still to transfer, to work in
	// progress) or Manufacture (raw materials from work in progress in the BOM's proportion, the finished item and its
	// scrap, and the planned operating cost).
	async stockEntryFromWorkOrder(
		m: EntityManager,
		source: Document,
		options: { purpose?: string; qty?: string },
	): Promise<{ body: Row }> {
		if (source.docstatus !== 1) throw invalid(`Work Order ${source.name} is not submitted`);
		const { header, children } = await this.rows(m, "Work Order", source.id);
		const order = header as WorkOrder;
		if (order.stopped) throw invalid(`Transaction not allowed against stopped Work Order ${source.name}`);
		if (order.closed) throw invalid(`Transaction not allowed against closed Work Order ${source.name}`);
		const purpose = options.purpose ?? "Material Transfer for Manufacture";
		const items = children.items as WorkOrderItem[];
		// Separate consumption: what was transferred and not yet consumed, from work in progress.
		if (purpose === "Material Consumption for Manufacture") {
			const rows = items
				.map((row) => ({ row, qty: qty4(row.transferredQty.minus(row.consumedQty)) }))
				.filter(({ qty }) => qty.gt(0))
				.map(({ row, qty }) => ({
					itemId: row.itemId,
					sWarehouseId: order.wipWarehouseId,
					qty: qty.toString(),
				}));
			if (!rows.length)
				throw invalid(`Work Order ${source.name} has no transferred material left to consume`);
			return {
				body: {
					purpose,
					postingDate: today(),
					workOrderId: source.id,
					projectId: order.projectId,
					items: rows,
				},
			};
		}
		if (purpose === "Material Transfer for Manufacture") {
			if (!order.wipWarehouseId) throw invalid("Work-in-Progress Warehouse is required before Submit");
			const qty = options.qty ? dec(options.qty) : order.qty.minus(order.materialTransferredForManufacturing);
			if (!qty.gt(0)) throw invalid(`Work Order ${source.name} has all its material transferred`);
			const rows = items
				.map((row) => ({
					row,
					qty: qty4(
						Decimal.min(row.requiredQty.div(order.qty).mul(qty), row.requiredQty.minus(row.transferredQty)),
					),
				}))
				.filter(({ qty }) => qty.gt(0))
				.map(({ row, qty }) => ({
					itemId: row.itemId,
					sWarehouseId: row.sourceWarehouseId ?? order.sourceWarehouseId,
					tWarehouseId: order.wipWarehouseId,
					qty: qty.toString(),
				}));
			return {
				body: {
					purpose,
					postingDate: today(),
					workOrderId: source.id,
					fgCompletedQty: qty.toString(),
					projectId: order.projectId,
					items: rows,
				},
			};
		}
		if (purpose !== "Manufacture") throw invalid(`A ${purpose} cannot be made from a Work Order`);
		if (!order.fgWarehouseId) throw invalid("Target Warehouse is required before Submit");
		const qty = options.qty ? dec(options.qty) : order.qty.minus(order.producedQty);
		if (!qty.gt(0)) throw invalid(`Work Order ${source.name} is fully produced`);
		const bom = await m.findOneByOrFail(Bom, { id: order.bomId });
		const company = await m.findOneByOrFail(Company, { id: source.companyId });
		// What is left to consume of each item (separate consumption entries may have taken some).
		const raw = items
			.map((row) => ({
				row,
				qty: qty4(
					Decimal.min(row.requiredQty.div(order.qty).mul(qty), row.requiredQty.minus(row.consumedQty)),
				),
			}))
			.filter(({ qty }) => qty.gt(0))
			.map(({ row, qty }) => ({
				itemId: row.itemId,
				sWarehouseId: order.wipWarehouseId,
				qty: qty.toString(),
			}));
		const scrap = (await m.find(BomScrapItem, { where: { parentId: bom.id }, order: { idx: "ASC" } })).map(
			(row) => ({
				itemId: row.itemId,
				tWarehouseId: order.scrapWarehouseId ?? order.fgWarehouseId,
				qty: qty4(row.stockQty.div(bom.quantity).mul(qty)).toString(),
				basicRate: row.rate.toString(),
				allowZeroValuationRate: row.rate.isZero(),
				isScrapItem: true,
			}),
		);
		// The operating cost: what job cards logged (actual), else what was planned; and the share of material
		// consumed earlier by separate entries, credited back to Stock Adjustment.
		const operations = children.operations as WorkOrderOperation[];
		const actual = operations.reduce((sum, row) => sum.plus(row.actualOperatingCost), ZERO);
		const operatingCost = money2(
			(actual.gt(0) ? actual : order.plannedOperatingCost).div(order.qty).mul(qty),
		);
		const left = order.qty.minus(order.producedQty);
		const pool = order.consumedMaterialCost.minus(order.capitalizedMaterialCost);
		const consumedShare = pool.gt(0) ? money2(left.lte(qty) ? pool : pool.mul(qty).div(left)) : ZERO;
		const finishedQty = qty4(qty.minus(order.processLossQty.mul(qty).div(order.qty)));
		return {
			body: {
				purpose,
				postingDate: today(),
				workOrderId: source.id,
				fgCompletedQty: qty.toString(),
				projectId: order.projectId,
				items: [
					...raw,
					{
						itemId: order.productionItemId,
						tWarehouseId: order.fgWarehouseId,
						qty: finishedQty.toString(),
						isFinishedItem: true,
					},
					...scrap,
				],
				additionalCosts: [
					...(operatingCost.gt(0)
						? [
								{
									expenseAccountId: company.defaultOperatingCostAccountId,
									description: actual.gt(0)
										? "Operating Cost as per Job Cards"
										: "Operating Cost as per Work Order / BOM",
									amount: operatingCost.toFixed(2),
								},
							]
						: []),
					...(consumedShare.gt(0)
						? [
								{
									expenseAccountId: company.stockAdjustmentAccountId,
									description: CONSUMED_MATERIAL,
									amount: consumedShare.toFixed(2),
								},
							]
						: []),
				],
			},
		};
	}

	// A production plan for a sales order's rows that have a default BOM, for what is left to deliver.
	async planFromSalesOrder(m: EntityManager, source: Document): Promise<{ body: Row }> {
		if (source.docstatus !== 1) throw invalid(`Sales Order ${source.name} is not submitted`);
		const order = await m.findOneByOrFail(SalesOrder, { id: source.id });
		const rows = await m.find(SalesOrderItem, { where: { parentId: order.id }, order: { idx: "ASC" } });
		const items: Row[] = [];
		for (const row of rows) {
			const bomId = await this.defaultBom(m, source.companyId, row.itemId);
			const left = row.stockQty.minus(row.deliveredQty);
			if (!bomId || !left.gt(0)) continue;
			items.push({
				itemId: row.itemId,
				bomId,
				plannedQty: left.toString(),
				warehouseId: row.warehouseId,
				salesOrderItemId: row.id,
			});
		}
		if (!items.length)
			throw invalid(`No items with a default BOM are left to make on Sales Order ${source.name}`);
		return { body: { postingDate: today(), items } };
	}

	async findWorkOrder(m: EntityManager, companyId: string, name: string) {
		const doc = await m.findOne(Document, {
			where: { companyId, doctype: "Work Order", name },
			lock: { mode: "pessimistic_write" },
		});
		if (!doc) throw new NotFoundException(`Work Order ${name} not found`);
		return doc;
	}
}
