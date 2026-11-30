import { BusinessRuleException } from "../../common/errors";
import { Injectable } from "@nestjs/common";
import Decimal from "decimal.js";
import { DataSource, EntityManager } from "typeorm";
import { NamingSeriesService } from "../naming-series/naming-series.service";
import { GlEntry } from "./entities/gl-entry.entity";

export interface GlLine {
	accountId: string;
	costCenterId?: string | null;
	supplierId?: string | null;
	customerId?: string | null;
	againstVoucherType?: string | null;
	againstVoucherNo?: string | null;
	// The project the row is for (an accounting dimension).
	projectId?: string | null;
	debit: Decimal;
	credit: Decimal;
}

export interface PostVoucherInput {
	companyId: string;
	voucherType: string;
	// Documents pass their own name here. Without it, the next naming series number is used.
	voucherNo?: string;
	postingDate: string;
	currency: string;
	lines: GlLine[];
}

// Checks each line has exactly one non-zero side, and that the voucher balances.
export function validateLines(lines: GlLine[]): void {
	if (lines.length === 0) {
		throw new BusinessRuleException("A voucher needs at least one line");
	}
	let debit = new Decimal(0);
	let credit = new Decimal(0);
	for (const [index, line] of lines.entries()) {
		const hasDebit = line.debit.gt(0);
		const hasCredit = line.credit.gt(0);
		if (line.debit.isNegative() || line.credit.isNegative() || hasDebit === hasCredit) {
			throw new BusinessRuleException(`Row ${index + 1}: enter either a debit or a credit amount`);
		}
		debit = debit.plus(line.debit);
		credit = credit.plus(line.credit);
	}
	if (!debit.equals(credit)) {
		throw new BusinessRuleException(`Voucher does not balance: debit ${debit} vs credit ${credit}`);
	}
}

// After a submitted Period Closing Voucher nothing may post or be reversed on or before its period end (ERPNext v14's
// closed-books check), except the closing voucher itself.
export async function closedUntil(m: EntityManager, companyId: string): Promise<string | null> {
	const [row] = await m.query(
		`SELECT MAX(p."periodEndDate")::text AS until FROM period_closing_vouchers p
		 JOIN documents d ON d.id = p.id AND d.docstatus = 1 WHERE p."companyId" = $1`,
		[companyId],
	);
	return row?.until ?? null;
}

async function assertBooksOpen(
	m: EntityManager,
	companyId: string,
	voucherType: string,
	postingDate: string,
) {
	if (voucherType === "Period Closing Voucher") return;
	const until = await closedUntil(m, companyId);
	if (until && postingDate <= until) {
		throw new BusinessRuleException(
			`Books have been closed till the period ending on ${until}. You cannot create, amend or cancel accounting entries till this date.`,
		);
	}
}

@Injectable()
export class GlLedgerService {
	constructor(
		private readonly dataSource: DataSource,
		private readonly naming: NamingSeriesService,
	) {}

	// Posts a balanced voucher and returns its number. Pass a manager to post inside the caller's transaction.
	async post(input: PostVoucherInput, manager?: EntityManager): Promise<string> {
		validateLines(input.lines);
		const run = async (m: EntityManager) => {
			await assertBooksOpen(m, input.companyId, input.voucherType, input.postingDate);
			const voucherNo =
				input.voucherNo ??
				(await this.naming.next(m, input.companyId, `${input.voucherType}-${input.postingDate.slice(0, 4)}`));
			const rows = input.lines.map((line) =>
				m.create(GlEntry, {
					companyId: input.companyId,
					voucherNo,
					voucherType: input.voucherType,
					accountId: line.accountId,
					costCenterId: line.costCenterId ?? null,
					supplierId: line.supplierId ?? null,
					customerId: line.customerId ?? null,
					againstVoucherType: line.againstVoucherType ?? null,
					againstVoucherNo: line.againstVoucherNo ?? null,
					projectId: line.projectId ?? null,
					postingDate: input.postingDate,
					debit: line.debit,
					credit: line.credit,
					currency: input.currency,
					isReversal: false,
				}),
			);
			await m.save(GlEntry, rows);
			return voucherNo;
		};
		return manager ? run(manager) : this.dataSource.transaction(run);
	}

	// Cancels a voucher by posting reversing rows. Original rows are never changed. A voucher with no GL rows
	// (for example a stock-only document) has nothing to reverse.
	async reverse(companyId: string, voucherNo: string, manager?: EntityManager): Promise<void> {
		const run = async (m: EntityManager) => {
			const originals = await m.find(GlEntry, { where: { companyId, voucherNo, isReversal: false } });
			if (originals.length === 0) {
				return;
			}
			await assertBooksOpen(m, companyId, originals[0].voucherType, originals[0].postingDate);
			const already = await m.count(GlEntry, { where: { companyId, voucherNo, isReversal: true } });
			if (already > 0) {
				throw new BusinessRuleException(`Voucher ${voucherNo} is already cancelled`);
			}
			await m.save(
				GlEntry,
				originals.map((row) =>
					m.create(GlEntry, {
						companyId,
						voucherNo,
						voucherType: row.voucherType,
						accountId: row.accountId,
						costCenterId: row.costCenterId,
						supplierId: row.supplierId,
						customerId: row.customerId,
						againstVoucherType: row.againstVoucherType,
						againstVoucherNo: row.againstVoucherNo,
						projectId: row.projectId,
						postingDate: row.postingDate,
						debit: row.credit,
						credit: row.debit,
						currency: row.currency,
						isReversal: true,
					}),
				),
			);
		};
		return manager ? run(manager) : this.dataSource.transaction(run);
	}
}
