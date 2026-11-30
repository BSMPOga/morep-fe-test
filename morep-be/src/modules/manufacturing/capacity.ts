import { EntityManager } from "typeorm";
import { BusinessRuleException } from "../../common/errors";
import { Operation, Workstation, WorkstationWorkingHour } from "../setup/entities/masters.entity";
import { WorkOrderOperation } from "./entities/manufacturing.entity";

// Capacity planning (ERPNext's work order scheduling): each operation of a submitted work order is planned after the
// one before it, from the order's planned start date, within its workstation's working hours (all day when it has
// none), and never with more operations at once on the workstation than its production capacity. Times are in UTC.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const PLANNING_DAYS = 30;

type Window = { start: number; end: number };

const midnight = (t: number) => Math.floor(t / DAY) * DAY;
const clock = (time: string) => {
	const [h, m] = time.split(":").map(Number);
	return (h * 60 + m) * MINUTE;
};

// The working windows of the day containing `t`.
function windows(t: number, hours: WorkstationWorkingHour[]): Window[] {
	const day = midnight(t);
	if (!hours.length) return [{ start: day, end: day + DAY }];
	return hours.map((row) => ({ start: day + clock(row.startTime), end: day + clock(row.endTime) }));
}

// The first working moment at or after `t`.
export function nextWorking(t: number, hours: WorkstationWorkingHour[]): number {
	for (let day = 0; day <= PLANNING_DAYS + 1; day++) {
		for (const window of windows(t + day * DAY, hours)) {
			const from = Math.max(window.start, day === 0 ? t : window.start);
			if (from < window.end) return from;
		}
	}
	return t;
}

// When `minutes` of working time starting at `start` end (running across windows and days).
export function addWorking(start: number, minutes: number, hours: WorkstationWorkingHour[]): number {
	let left = minutes * MINUTE;
	let t = start;
	while (left > 0) {
		t = nextWorking(t, hours);
		const window = windows(t, hours).find((row) => row.start <= t && t < row.end)!;
		const take = Math.min(left, window.end - t);
		left -= take;
		t += take;
		if (t - start > (PLANNING_DAYS + 1) * DAY) break;
	}
	return t;
}

// Plans the operations in place (their planned start and end), refusing one with no slot in the next 30 days.
export async function planOperations(
	m: EntityManager,
	orderId: string,
	operations: WorkOrderOperation[],
	startDate: string,
) {
	let cursor = Date.parse(`${startDate}T00:00:00Z`);
	const planned: { workstationId: string; start: number; end: number }[] = [];
	for (const operation of operations) {
		const workstation = await m.findOneByOrFail(Workstation, { id: operation.workstationId });
		const hours = await m.find(WorkstationWorkingHour, {
			where: { parentId: workstation.id },
			order: { startTime: "ASC" },
		});
		const taken: { start: number; end: number }[] = [
			...(
				await m.query(
					`SELECT o."plannedStartTime" AS start, o."plannedEndTime" AS "end"
					 FROM work_order_operations o JOIN work_orders w ON w.id = o."parentId" JOIN documents d ON d.id = w.id
					 WHERE o."workstationId" = $1 AND d.docstatus = 1 AND NOT w.closed AND w."producedQty" < w.qty
						AND o."plannedStartTime" IS NOT NULL AND w.id <> $2`,
					[workstation.id, orderId],
				)
			).map((row: { start: Date; end: Date }) => ({
				start: new Date(row.start).getTime(),
				end: new Date(row.end).getTime(),
			})),
			...planned.filter((row) => row.workstationId === workstation.id),
		];
		const limit = cursor + PLANNING_DAYS * DAY;
		let start = nextWorking(cursor, hours);
		let end = addWorking(start, operation.timeInMins.toNumber(), hours);
		for (;;) {
			const busy = taken.filter((row) => row.start < end && row.end > start);
			if (end > limit) {
				const name = (await m.findOneByOrFail(Operation, { id: operation.operationId })).name;
				throw new BusinessRuleException(
					`Unable to find the time slot in the next ${PLANNING_DAYS} days for operation ${name} on workstation ${workstation.name}`,
				);
			}
			if (busy.length < workstation.productionCapacity) break;
			start = nextWorking(Math.min(...busy.map((row) => row.end)), hours);
			end = addWorking(start, operation.timeInMins.toNumber(), hours);
		}
		operation.plannedStartTime = new Date(start);
		operation.plannedEndTime = new Date(end);
		planned.push({ workstationId: workstation.id, start, end });
		cursor = end;
	}
}
