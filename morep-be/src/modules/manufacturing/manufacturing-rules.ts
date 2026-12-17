import Decimal from "decimal.js";
import { BusinessRuleException } from "../../common/errors";
import type { MasterRule } from "../setup/master-rules";
import {
	DowntimeEntry,
	Item,
	ItemAlternative,
	PlantFloor,
	WorkstationType,
} from "../setup/entities/masters.entity";

// Workstation types, item alternatives, plant floors and downtime entries (ERPNext's workstation_type.py,
// item_alternative.py, plant_floor.py and downtime_entry.py).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const invalid = (message: string) => new BusinessRuleException(message);
const RATES = ["hourRateElectricity", "hourRateConsumable", "hourRateRent", "hourRateLabour"];

// A downtime's minutes: to its end, or (still down) to now.
export const downtimeMinutes = (from: Date, to: Date | null) =>
	new Decimal((to ?? new Date()).getTime() - from.getTime()).div(60000).toDecimalPlaces(2);

export const manufacturingRules: Record<
	"Workstation Type" | "Item Alternative" | "Plant Floor" | "Downtime Entry",
	MasterRule
> = {
	"Workstation Type": {
		entity: WorkstationType,
		name: (input) => input.workstationType,
		nameField: "workstationType",
		async validate(_ctx, input) {
			for (const part of RATES) input[part] ??= "0";
			input.hourRate = RATES.reduce((sum, part) => sum.plus(input[part]), new Decimal(0)).toString();
		},
	},

	"Item Alternative": {
		entity: ItemAlternative,
		series: "ITEM-ALT",
		name: (_input, existing) => existing?.name ?? "",
		links: { itemId: "Item", alternativeItemId: "Item" },
		async validate({ m, company, existing }, input) {
			if (input.itemId === input.alternativeItemId)
				throw invalid("Alternative item must not be same as item code");
			const [taken] = await m.query(
				`SELECT 1 FROM item_alternatives WHERE "companyId" = $1 AND "itemId" = $2 AND "alternativeItemId" = $3
				 AND id IS DISTINCT FROM $4 LIMIT 1`,
				[company.id, input.itemId, input.alternativeItemId, existing?.id ?? null],
			);
			if (taken) throw invalid("Already record exists for the item and its alternative");
			const [item, alternative] = await Promise.all([
				m.findOneByOrFail(Item, { id: input.itemId }),
				m.findOneByOrFail(Item, { id: input.alternativeItemId }),
			]);
			if (item.isStockItem !== alternative.isStockItem) {
				throw invalid(`Item ${item.name} and its alternative must both be (or both not be) stock items`);
			}
		},
	},

	"Plant Floor": {
		entity: PlantFloor,
		name: (input) => input.floorName,
		nameField: "floorName",
		links: { warehouseId: "Warehouse" },
		// Each workstation on the floor and what it is doing now.
		async computed(m, rows) {
			for (const row of rows) {
				const stations: Row[] = await m.query(
					`SELECT w.id, w.name,
						EXISTS (SELECT 1 FROM downtime_entries e WHERE e."workstationId" = w.id
							AND e."fromTime" <= now() AND (e."toTime" IS NULL OR e."toTime" > now())) AS down,
						EXISTS (SELECT 1 FROM job_cards c JOIN documents d ON d.id = c.id JOIN job_card_time_logs l ON l."parentId" = c.id
							WHERE c."workstationId" = w.id AND d.docstatus = 0 AND l."toTime"::date = CURRENT_DATE) AS busy
					 FROM workstations w WHERE w."plantFloorId" = $1 ORDER BY w.name`,
					[row.id],
				);
				row.workstations = stations.map((station) => ({
					workstationId: station.id,
					workstation: station.name,
					status: station.down ? "Off" : station.busy ? "Production" : "Idle",
				}));
			}
		},
	},

	"Downtime Entry": {
		entity: DowntimeEntry,
		series: "DT",
		name: (_input, existing) => existing?.name ?? "",
		links: { workstationId: "Workstation", operatorId: "Employee" },
		async validate({ m, company, existing }, input) {
			const from = new Date(input.fromTime);
			const to = input.toTime ? new Date(input.toTime) : null;
			if (to && !(to > from)) throw invalid("To Time must be after From Time");
			const [overlap] = await m.query(
				`SELECT name FROM downtime_entries WHERE "companyId" = $1 AND "workstationId" = $2 AND id IS DISTINCT FROM $3
				 AND "fromTime" < COALESCE($5::timestamptz, 'infinity') AND COALESCE("toTime", 'infinity') > $4 LIMIT 1`,
				[company.id, input.workstationId, existing?.id ?? null, from, to],
			);
			if (overlap) throw invalid(`Downtime overlaps ${overlap.name} on the same workstation`);
			Object.assign(input, { fromTime: from, toTime: to, downtime: downtimeMinutes(from, to) });
		},
		async computed(_m, rows) {
			for (const row of rows) if (!row.toTime) row.downtime = downtimeMinutes(new Date(row.fromTime), null);
		},
	},
};
