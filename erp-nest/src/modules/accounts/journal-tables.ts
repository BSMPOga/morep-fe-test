import { EntityManager } from "typeorm";
import { Document } from "../platform/entities/document.entity";
import { GlLine } from "../platform/gl-ledger.service";
import { DoctypeTables, writeDocument, ZERO } from "../transactions/document-tables";
import { JournalEntry, JournalEntryLine } from "./entities/accounts.entity";

// Journal entries keep the name they always had ("Journal Entry-YYYY-#####").
export const JOURNAL_TABLES: DoctypeTables = {
	header: JournalEntry,
	children: { lines: JournalEntryLine },
	series: "Journal Entry",
};

// The rows of a journal entry that another document posts itself (an asset's depreciation, scrapping or value
// adjustment): its GL lines as they posted.
export async function writePostedJournal(
	m: EntityManager,
	doc: Document,
	entry: { postingDate: string; voucherType: string; userRemark: string },
	lines: GlLine[],
) {
	const total = lines.reduce((sum, line) => sum.plus(line.debit), ZERO);
	await writeDocument(
		m,
		JOURNAL_TABLES,
		doc,
		{ ...entry, chequeNo: null, chequeDate: null, isOpening: false, totalDebit: total, totalCredit: total },
		{
			lines: lines.map((line) => ({
				accountId: line.accountId,
				costCenterId: line.costCenterId ?? null,
				partyType: line.customerId ? "Customer" : line.supplierId ? "Supplier" : null,
				partyId: line.customerId ?? line.supplierId ?? null,
				debit: line.debit,
				credit: line.credit,
				referenceType: null,
				referenceId: null,
				projectId: line.projectId ?? null,
			})),
		},
	);
}
