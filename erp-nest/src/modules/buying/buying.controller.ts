import { Controller, Get, NotFoundException, ParseUUIDPipe, Query, UseGuards } from "@nestjs/common";
import { type Action, type BuyingDoctype, type Resource } from "../../shared";
import { ClsService } from "nestjs-cls";
import { DataSource } from "typeorm";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsService } from "../roles/permissions.service";
import { Item, ItemPrice, ItemUom } from "../setup/entities/masters.entity";

// Permissions follow ERPNext: the purchase invoice belongs to Accounts, the rest to Buying.
export const BUYING_MODULE: Record<BuyingDoctype, Resource> = {
	"Request for Quotation": "buying",
	"Supplier Quotation": "buying",
	"Purchase Order": "buying",
	"Purchase Invoice": "accounts",
};

// The item details a buying or selling form fills in when an item is picked. Order actions and documents made from
// others go through the generic document routes (DocumentHandlersService.spec).
@Controller()
@UseGuards(AuthGuard)
export class BuyingController {
	constructor(
		private readonly cls: ClsService,
		private readonly dataSource: DataSource,
		private readonly permissions: PermissionsService,
	) {}

	// What a buying or selling form fills in for a picked item: its UOM factor, list rate and defaults.
	@Get(["buying/item-details", "selling/item-details"])
	async itemDetails(
		@Query("itemId", ParseUUIDPipe) itemId: string,
		@Query("uomId") uomId?: string,
		@Query("priceListId") priceListId?: string,
	) {
		const companyId = this.companyId();
		const modules: Resource[] = ["buying", "selling", "accounts"];
		const allowed = await Promise.all(
			modules.map((resource) => this.permissions.can(companyId, this.actorId(), resource, "read")),
		);
		if (!allowed.some(Boolean)) await this.allow("buying", "read");
		const m = this.dataSource.manager;
		const item = await m.findOneBy(Item, { companyId, id: itemId });
		if (!item) throw new NotFoundException("Item not found");
		const uom = uomId || item.stockUomId;
		const factor = await m.findOneBy(ItemUom, { companyId, parentId: item.id, uomId: uom });
		let priceListRate: string | null = null;
		if (priceListId) {
			const price =
				(await m.findOneBy(ItemPrice, { companyId, itemId: item.id, priceListId, uomId: uom })) ??
				(await m.findOneBy(ItemPrice, { companyId, itemId: item.id, priceListId, uomId: item.stockUomId }));
			if (price) {
				// A stock-UOM price scales by the chosen UOM's factor.
				priceListRate = (
					price.uomId === uom ? price.rate : price.rate.mul(factor?.conversionFactor ?? 1)
				).toString();
			}
		}
		return {
			itemId: item.id,
			itemName: item.itemName,
			description: item.description,
			isStockItem: item.isStockItem,
			stockUomId: item.stockUomId,
			uomId: uom,
			conversionFactor: factor?.conversionFactor.toString() ?? null,
			priceListRate,
			itemTaxTemplateId: item.itemTaxTemplateId,
			warehouseId: item.defaultWarehouseId,
		};
	}

	private allow(resource: Resource, action: Action) {
		return this.permissions.assert(this.companyId(), this.actorId(), resource, action);
	}

	private companyId(): string {
		return this.cls.get<string>("companyId");
	}

	private actorId(): string {
		return this.cls.get<string>("userId");
	}
}
