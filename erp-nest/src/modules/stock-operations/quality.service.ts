import { Injectable } from "@nestjs/common";
import { inspectionType, qualityInspectionSchema, readingStatus } from "../../shared";
import { DataSource, EntityManager, In } from "typeorm";
import { BusinessRuleException, validationError } from "../../common/errors";
import { DocumentHandler, DocumentStore } from "../platform/document-lifecycle.service";
import { Document } from "../platform/entities/document.entity";
import { Item, QualityInspectionTemplateParameter } from "../setup/entities/masters.entity";
import {
	bodyOf,
	copyDocument,
	dec,
	DoctypeTables,
	documentRows,
	Row,
	writeDocument,
} from "../transactions/document-tables";
import { QualityInspection, QualityInspectionReading } from "./entities/stock-operations.entity";

const invalid = (message: string) => new BusinessRuleException(message);

export const QUALITY_TABLES: DoctypeTables = {
	header: QualityInspection,
	children: { readings: QualityInspectionReading },
	series: "MAT-QA",
};

// The item rows of each document an inspection can name.
const ROW_TABLES: Record<string, string> = {
	"Purchase Receipt": "purchase_receipt_items",
	"Purchase Invoice": "purchase_invoice_items",
	"Delivery Note": "delivery_note_items",
	"Sales Invoice": "sales_invoice_items",
	"Stock Entry": "stock_entry_items",
};
const BATCHED = new Set(["Purchase Receipt", "Delivery Note", "Stock Entry"]);

// Which item flag makes a document's rows need an inspection.
export type InspectionKind = "purchase" | "delivery" | "process";
const FLAG = {
	purchase: "inspectionRequiredBeforePurchase",
	delivery: "inspectionRequiredBeforeDelivery",
} as const;
const kindOf = (referenceType: string): InspectionKind =>
	referenceType.startsWith("Purchase")
		? "purchase"
		: referenceType === "Stock Entry"
			? "process"
			: "delivery";

// Quality inspections (restated from ERPNext's quality_inspection.py and quality_inspection_service.py) and the check
// the stock documents run on submit.
@Injectable()
export class QualityService {
	constructor(private readonly dataSource: DataSource) {}

	store(): DocumentStore {
		return {
			save: (m, doc, body) => this.save(m, doc, body),
			load: (m, doc) => this.load(m, doc),
			copy: (m, from, to) => copyDocument(m, "Quality Inspection", QUALITY_TABLES, from, to),
		};
	}

	handler(): DocumentHandler {
		return {
			onSubmit: async (m, doc) => {
				const { header, children } = await documentRows(
					m,
					"Quality Inspection",
					QUALITY_TABLES,
					doc.id,
					true,
				);
				if (!dec(header.sampleSize).gt(0)) throw invalid("Sample Size must be greater than zero");
				for (const [index, reading] of children.readings.entries()) {
					if (!reading.status) throw invalid(`Row #${index + 1}: Status is mandatory`);
				}
			},
			onCancel: async (m, doc) => {
				const header = await m.findOneByOrFail(QualityInspection, { id: doc.id });
				const reference = await m.findOneByOrFail(Document, { id: header.referenceId });
				if (reference.docstatus === 1) {
					throw invalid(
						`Quality Inspection ${doc.name} is used by ${reference.doctype} ${reference.name}. Cancel ${reference.name} first.`,
					);
				}
			},
		};
	}

	status(docstatus: number, header?: Row) {
		return docstatus === 2 ? "Cancelled" : docstatus === 0 ? "Draft" : (header?.status ?? "Draft");
	}

	async summaries(docs: Document[]): Promise<Row[]> {
		const ids = docs.map((doc) => doc.id);
		const headers = ids.length
			? await this.dataSource.manager.find(QualityInspection, { where: { id: In(ids) } })
			: [];
		const byId = new Map(headers.map((row) => [row.id, row]));
		return docs.map((doc) => {
			const header = byId.get(doc.id);
			return {
				...doc,
				status: this.status(doc.docstatus, header),
				result: header?.status ?? null,
				referenceType: header?.referenceType ?? null,
				date: header?.reportDate ?? null,
			};
		});
	}

	async load(m: EntityManager, doc: Document): Promise<Row | null> {
		const header = await m.findOne(QualityInspection, { where: { id: doc.id } });
		if (!header) return null;
		const { children } = await documentRows(m, "Quality Inspection", QUALITY_TABLES, doc.id);
		return {
			...bodyOf(header, children),
			result: header.status,
			status: this.status(doc.docstatus, header),
			inspectionType: inspectionType(header.referenceType),
		};
	}

	private async save(m: EntityManager, doc: Document, body: unknown) {
		const parsed = qualityInspectionSchema.safeParse(body);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const input = parsed.data as Row;
		const reference = await m.findOneBy(Document, {
			companyId: doc.companyId,
			id: input.referenceId,
			doctype: input.referenceType,
		});
		if (!reference) throw invalid(`${input.referenceType} does not exist`);
		if (reference.docstatus === 2) throw invalid(`${input.referenceType} ${reference.name} is cancelled`);
		const item = await m.findOneBy(Item, { companyId: doc.companyId, id: input.itemId });
		if (!item) throw invalid("Item does not exist");
		const batch = BATCHED.has(input.referenceType) && input.batchId ? input.batchId : null;
		const [onReference] = await m.query(
			`SELECT 1 FROM ${ROW_TABLES[input.referenceType]} WHERE "parentId" = $1 AND "itemId" = $2
			 ${batch ? `AND "batchId" = $3` : ""} LIMIT 1`,
			batch ? [reference.id, item.id, batch] : [reference.id, item.id],
		);
		if (!onReference) {
			throw invalid(
				`Item ${item.name}${batch ? " of that batch" : ""} is not on ${reference.doctype} ${reference.name}`,
			);
		}
		const kind = kindOf(input.referenceType);
		if (kind === "process") {
			const [entry] = await m.query(`SELECT "inspectionRequired" FROM stock_entries WHERE id = $1`, [
				reference.id,
			]);
			if (!entry?.inspectionRequired) {
				throw invalid(`Tick Inspection Required on Stock Entry ${reference.name} to inspect its items`);
			}
		} else if (!item[FLAG[kind]]) {
			throw invalid(
				`'Inspection Required before ${kind === "purchase" ? "Purchase" : "Delivery"}' is disabled for the item ${item.name}, no need to create the QI`,
			);
		}
		const [taken] = await m.query(
			`SELECT d.name FROM quality_inspections q JOIN documents d ON d.id = q.id
			 WHERE q."referenceId" = $1 AND q."itemId" = $2 AND q."batchId" IS NOT DISTINCT FROM $3 AND d.docstatus < 2
			 AND q.id <> $4 LIMIT 1`,
			[reference.id, item.id, input.batchId, doc.id],
		);
		if (taken) {
			throw invalid(
				`Item ${item.name} on ${reference.doctype} ${reference.name} already has a Quality Inspection (${taken.name})`,
			);
		}

		// Blank readings start from the template: the one given, else the item's.
		const templateId: string | null = input.templateId ?? item.qualityInspectionTemplateId;
		let readings = input.readings as Row[];
		if (!readings.length && templateId) {
			const parameters = await m.find(QualityInspectionTemplateParameter, {
				where: { companyId: doc.companyId, parentId: templateId },
				order: { idx: "ASC" },
			});
			readings = parameters.map((row) => ({
				parameterId: row.parameterId,
				numeric: row.numeric,
				minValue: row.minValue?.toString() ?? null,
				maxValue: row.maxValue?.toString() ?? null,
				value: row.value,
				reading: null,
				manualInspection: false,
				status: null,
			}));
		}
		const rows = readings.map((row) => ({
			parameterId: row.parameterId,
			numeric: row.numeric,
			minValue: row.numeric && row.minValue != null ? dec(row.minValue) : null,
			maxValue: row.numeric && row.maxValue != null ? dec(row.maxValue) : null,
			value: row.numeric ? null : row.value,
			reading: row.reading,
			manualInspection: row.manualInspection,
			status: row.manualInspection ? row.status : readingStatus(row as never),
		}));
		const status = input.manualInspection
			? input.status
			: rows.some((row) => row.status === "Rejected")
				? "Rejected"
				: "Accepted";
		await writeDocument(
			m,
			QUALITY_TABLES,
			doc,
			{
				referenceType: input.referenceType,
				referenceId: reference.id,
				itemId: item.id,
				batchId: input.batchId,
				reportDate: input.reportDate,
				sampleSize: dec(input.sampleSize),
				inspectedBy: input.inspectedBy,
				templateId,
				manualInspection: input.manualInspection,
				status,
				remarks: input.remarks,
			},
			{ readings: rows },
		);
	}

	// Each row whose item needs inspection (purchase or delivery flag, or every row passed for a stock entry) needs a
	// submitted, accepted inspection of the document, item and batch (an inspection without a batch covers them all).
	async assertInspected(
		m: EntityManager,
		doc: Document,
		rows: { itemId: string; batchId?: string | null; idx?: number }[],
		kind: InspectionKind,
	) {
		if (!rows.length) return;
		const items = new Map(
			(await m.find(Item, { where: { id: In(rows.map((row) => row.itemId)) } })).map((item) => [
				item.id,
				item,
			]),
		);
		for (const [index, row] of rows.entries()) {
			const item = items.get(row.itemId)!;
			if (kind !== "process" && !item[FLAG[kind]]) continue;
			const label = `Row #${row.idx ?? index + 1}`;
			const [inspection] = await m.query(
				`SELECT d.name, d.docstatus, q.status FROM quality_inspections q JOIN documents d ON d.id = q.id
				 WHERE q."referenceId" = $1 AND q."itemId" = $2 AND (q."batchId" IS NULL OR q."batchId" = $3)
				 AND d.docstatus < 2 ORDER BY d.docstatus DESC LIMIT 1`,
				[doc.id, row.itemId, row.batchId ?? null],
			);
			if (!inspection) throw invalid(`${label}: Quality Inspection is required for Item ${item.name}`);
			if (inspection.docstatus !== 1) {
				throw invalid(
					`${label}: Quality Inspection ${inspection.name} is not submitted for the item: ${item.name}`,
				);
			}
			if (inspection.status !== "Accepted") {
				throw invalid(`${label}: Quality Inspection ${inspection.name} was rejected for item ${item.name}`);
			}
		}
	}
}
