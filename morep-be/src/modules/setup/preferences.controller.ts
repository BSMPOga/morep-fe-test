import { Body, Controller, Get, HttpCode, Put, Query, UseGuards } from "@nestjs/common";
import { type PreferencesInput } from "../../shared";
import { ClsService } from "nestjs-cls";
import { DataSource } from "typeorm";
import { AuthGuard } from "../../common/auth.guard";
import { validationError } from "../../common/errors";
import { PermissionsService } from "../roles/permissions.service";
import { PreferencesService } from "./preferences.service";
import { z } from "zod";

// Who may change which preference: a manager of the module it governs (the approve permission; System Manager has
// every permission). Reading them only needs a sign-in, since forms follow them.
const GOVERNS: Record<keyof PreferencesInput, "selling" | "accounts"> = {
	salesOrderApproval: "selling",
	salesOrderApprovalAmount: "selling",
	enforceCreditLimit: "selling",
	exchangeRateSource: "accounts",
};

const rateQuery = z.object({
	from: z.string().regex(/^[A-Z]{3}$/),
	to: z.string().regex(/^[A-Z]{3}$/),
	date: z.iso.date(),
	side: z.enum(["buying", "selling"]),
});

@Controller()
@UseGuards(AuthGuard)
export class PreferencesController {
	constructor(
		private readonly cls: ClsService,
		private readonly dataSource: DataSource,
		private readonly preferences: PreferencesService,
		private readonly permissions: PermissionsService,
	) {}

	@Get("preferences")
	get() {
		return this.preferences.get(this.companyId());
	}

	@Put("preferences")
	async update(@Body() body: Record<string, unknown>) {
		for (const key of Object.keys(body ?? {})) {
			const resource = GOVERNS[key as keyof PreferencesInput];
			if (resource)
				await this.permissions.assert(this.companyId(), this.cls.get<string>("userId"), resource, "approve");
		}
		return this.preferences.update(this.companyId(), body);
	}

	// The rate a foreign-currency document would take from the Currency Exchange table. Null when there is none.
	@Get("currency-exchange/rate")
	@HttpCode(200)
	async rate(@Query() query: Record<string, string>) {
		const parsed = rateQuery.safeParse(query);
		if (!parsed.success) throw validationError(parsed.error.issues);
		const { from, to, date, side } = parsed.data;
		const rate = await this.preferences.exchangeRate(
			this.dataSource.manager,
			this.companyId(),
			from,
			to,
			date,
			side,
		);
		return { rate: rate?.toString() ?? null };
	}

	private companyId(): string {
		return this.cls.get<string>("companyId");
	}
}
