import { BankingService } from "./banking.service";
import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { DataSource } from "typeorm";
import { AuthGuard } from "../../common/auth.guard";
import { validationError } from "../../common/errors";
import { PartyLedgerService } from "../platform/party-ledger.service";
import { PermissionsService } from "../roles/permissions.service";
import { AccountsFilters, AccountsReportsService } from "./accounts-reports.service";

// The financial reports and the outstanding vouchers a payment or a reconciliation allocates. Each needs accounts
// read rights.
@Controller("accounts")
@UseGuards(AuthGuard)
export class AccountsController {
	constructor(
		private readonly cls: ClsService,
		private readonly reports: AccountsReportsService,
		private readonly ledger: PartyLedgerService,
		private readonly permissions: PermissionsService,
		private readonly dataSource: DataSource,
		private readonly banking: BankingService,
	) {}

	// Banking: match suggestions for a bank transaction, the statement import, Bank Clearance and the Bank
	// Reconciliation Statement.
	@Get("bank-transactions/:name/matches")
	async matches(@Param("name") name: string) {
		return this.banking.matches(await this.reader(), name);
	}

	@Post("bank-statement-import")
	@HttpCode(200)
	async importStatement(@Body() body: unknown) {
		const companyId = this.cls.get<string>("companyId");
		await this.permissions.assert(companyId, this.cls.get<string>("userId"), "accounts", "submit");
		return this.banking.importStatement(companyId, this.cls.get<string>("userId"), body);
	}

	@Get("bank-clearance")
	async clearance(@Query() filters: { bankAccountId?: string; fromDate?: string; toDate?: string }) {
		return this.banking.clearance(await this.reader(), filters);
	}

	@Post("bank-clearance")
	@HttpCode(200)
	async setClearance(@Body() body: unknown) {
		const companyId = this.cls.get<string>("companyId");
		await this.permissions.assert(companyId, this.cls.get<string>("userId"), "accounts", "write");
		return this.banking.setClearance(companyId, this.cls.get<string>("userId"), body);
	}

	@Get("bank-reconciliation-statement")
	async bankStatement(@Query() filters: { bankAccountId?: string; asOf?: string }) {
		return this.banking.statement(await this.reader(), filters);
	}

	@Get("general-ledger")
	async generalLedger(@Query() filters: AccountsFilters) {
		return this.reports.generalLedger(await this.reader(), filters);
	}

	@Get("trial-balance")
	async trialBalance(@Query() filters: AccountsFilters) {
		return this.reports.trialBalance(await this.reader(), filters);
	}

	@Get("profit-and-loss")
	async profitAndLoss(@Query() filters: AccountsFilters) {
		return this.reports.profitAndLoss(await this.reader(), filters);
	}

	@Get("balance-sheet")
	async balanceSheet(@Query() filters: AccountsFilters) {
		return this.reports.balanceSheet(await this.reader(), filters);
	}

	@Get("receivable")
	async receivable(@Query() filters: AccountsFilters) {
		return this.reports.ageing(await this.reader(), "Customer", filters);
	}

	@Get("payable")
	async payable(@Query() filters: AccountsFilters) {
		return this.reports.ageing(await this.reader(), "Supplier", filters);
	}

	@Get("outstanding")
	async outstanding(@Query() filters: AccountsFilters) {
		const companyId = await this.reader();
		if (filters.partyType !== "Customer" && filters.partyType !== "Supplier") {
			throw validationError([
				{ path: ["partyType"], message: "Choose Customer or Supplier", code: "custom" },
			]);
		}
		if (!filters.partyId || !/^[0-9a-f-]{36}$/i.test(filters.partyId)) {
			throw validationError([{ path: ["partyId"], message: "Choose a party", code: "custom" }]);
		}
		return this.ledger.vouchers(this.dataSource.manager, companyId, filters.partyType, filters.partyId);
	}

	// The company, once the user is known to read accounts there.
	private async reader() {
		const companyId = this.cls.get<string>("companyId");
		await this.permissions.assert(companyId, this.cls.get<string>("userId"), "accounts", "read");
		return companyId;
	}
}
