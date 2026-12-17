import Decimal from "decimal.js";
import { EntityManager, In } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { Company } from "../company/entities/company.entity";
import { GlLine } from "../platform/gl-ledger.service";
import { Account } from "../setup/entities/masters.entity";

const ZERO = new Decimal(0);
const invalid = (message: string) => new BusinessRuleException(message);
// Currency conversion can leave a few cents between debits and credits; ERPNext books up to this much to Round Off.
const ROUND_OFF_ALLOWANCE = new Decimal("0.05");

type Party = Pick<
	GlLine,
	"supplierId" | "customerId" | "againstVoucherType" | "againstVoucherNo" | "projectId"
>;

// GL lines for one voucher, merged by account, cost center, party and invoice, and netted: a positive amount is a
// debit, a negative one a credit (so a return's negative amounts land on the other side).
export class GlLines {
	private readonly lines = new Map<string, GlLine & { net: Decimal }>();

	// A document's project goes on every line that names none (ERPNext applies a document's dimensions to its GL).
	constructor(private readonly projectId: string | null = null) {}

	add(
		accountId: string | null,
		amount: Decimal,
		costCenterId: string | null,
		party: Party = {},
		missing = "account",
	) {
		if (amount.isZero()) return;
		if (!accountId) throw invalid(`Set the company's ${missing}`);
		const projectId = party.projectId ?? this.projectId;
		const key = [
			accountId,
			costCenterId,
			party.supplierId,
			party.customerId,
			party.againstVoucherNo,
			projectId,
		].join("|");
		const line = this.lines.get(key) ?? {
			accountId,
			costCenterId,
			...party,
			projectId,
			debit: ZERO,
			credit: ZERO,
			net: ZERO,
		};
		line.net = line.net.plus(amount);
		this.lines.set(key, line);
	}

	// Books a conversion rounding difference to Round Off, or refuses an unbalanced voucher.
	balance(company: Company) {
		const difference = [...this.lines.values()].reduce((sum, line) => sum.plus(line.net), ZERO);
		if (difference.isZero()) return;
		if (difference.abs().gt(ROUND_OFF_ALLOWANCE)) {
			throw invalid(`Debit and credit differ by ${difference.toFixed(2)}`);
		}
		this.add(
			company.roundOffAccountId,
			difference.neg(),
			company.roundOffCostCenterId,
			{},
			"round off account",
		);
	}

	// The lines, ready to post: Profit and Loss lines get the default cost center when they have none, and every
	// account must still be an enabled, unfrozen ledger.
	async toGl(m: EntityManager, company: Company): Promise<GlLine[]> {
		const lines = [...this.lines.values()]
			.filter((line) => !line.net.isZero())
			.map(({ net, ...line }) => ({
				...line,
				debit: net.gt(0) ? net : ZERO,
				credit: net.lt(0) ? net.neg() : ZERO,
			}));
		const accounts = await m.find(Account, { where: { id: In(lines.map((line) => line.accountId)) } });
		const byId = new Map(accounts.map((account) => [account.id, account]));
		return lines.map((line) => {
			const account = byId.get(line.accountId)!;
			if (account.isGroup || account.disabled)
				throw invalid(`Account ${account.name} must be an enabled ledger account`);
			if (account.frozen) throw invalid(`Account ${account.name} is frozen`);
			if (account.reportType === "Profit and Loss" && !line.costCenterId) {
				if (!company.costCenterId)
					throw invalid(`Cost Center is required for 'Profit and Loss' account ${account.name}`);
				return { ...line, costCenterId: company.costCenterId };
			}
			return line;
		});
	}
}
