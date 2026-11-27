import {
	Body,
	Controller,
	Delete,
	Get,
	HttpCode,
	NotFoundException,
	Param,
	ParseUUIDPipe,
	Post,
	Put,
	UseGuards,
} from "@nestjs/common";
import { MASTER_DOCTYPES, type Action, type MasterDoctype } from "../../shared";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsService } from "../roles/permissions.service";
import { isMasterDoctype, MastersService } from "./masters.service";

// Fields a link picker may need besides the id and name, for filtering (groups, disabled rows, account types).
const OPTION_FIELDS = [
	"isGroup",
	"disabled",
	"enabled",
	"rootType",
	"accountType",
	"buying",
	"selling",
	"stockUomId",
	"isFixedAsset",
	"isStockItem",
	"hasBatchNo",
	"hasSerialNo",
	"itemId",
	"expiryDate",
];

// Every setup master under one route shape. The permission is the doctype's module: an Item needs stock, a Customer
// selling, an Account accounts. A row of another company is a 404.
@Controller("masters")
@UseGuards(AuthGuard)
export class MastersController {
	constructor(
		private readonly cls: ClsService,
		private readonly masters: MastersService,
		private readonly permissions: PermissionsService,
	) {}

	// Ids and names for link pickers. Any signed-in user may list them, like ERPNext's link search, since forms in one
	// module link to masters of another (an Item links to an Item Tax Template).
	@Get(":doctype/options")
	async options(@Param("doctype") doctype: string) {
		const rows = await this.masters.list(this.companyId(), this.doctype(doctype));
		return rows.map((row) =>
			Object.fromEntries(
				Object.entries(row).filter(([key]) => key === "id" || key === "name" || OPTION_FIELDS.includes(key)),
			),
		);
	}

	@Get(":doctype")
	async list(@Param("doctype") doctype: string) {
		return this.masters.list(this.companyId(), await this.authorize(doctype, "read"));
	}

	@Get(":doctype/:id")
	async find(@Param("doctype") doctype: string, @Param("id", ParseUUIDPipe) id: string) {
		return this.masters.find(this.companyId(), await this.authorize(doctype, "read"), id);
	}

	@Post(":doctype")
	@HttpCode(200)
	async create(@Param("doctype") doctype: string, @Body() body: unknown) {
		return this.masters.create(
			this.companyId(),
			await this.authorize(doctype, "create"),
			body,
			this.actorId(),
		);
	}

	@Put(":doctype/:id")
	async update(
		@Param("doctype") doctype: string,
		@Param("id", ParseUUIDPipe) id: string,
		@Body() body: unknown,
	) {
		return this.masters.update(
			this.companyId(),
			await this.authorize(doctype, "write"),
			id,
			body,
			this.actorId(),
		);
	}

	@Delete(":doctype/:id")
	@HttpCode(200)
	async remove(@Param("doctype") doctype: string, @Param("id", ParseUUIDPipe) id: string) {
		await this.masters.remove(this.companyId(), await this.authorize(doctype, "delete"), id, this.actorId());
	}

	private doctype(doctype: string): MasterDoctype {
		if (!isMasterDoctype(doctype)) throw new NotFoundException(`Unknown doctype ${doctype}`);
		return doctype;
	}

	private async authorize(doctype: string, action: Action): Promise<MasterDoctype> {
		const known = this.doctype(doctype);
		await this.permissions.assert(this.companyId(), this.actorId(), MASTER_DOCTYPES[known].resource, action);
		return known;
	}

	private companyId(): string {
		return this.cls.get<string>("companyId");
	}

	private actorId(): string {
		return this.cls.get<string>("userId");
	}
}
