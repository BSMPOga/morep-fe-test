import { Body, Seed, year } from "./client";

// Eleven earlier years of the Abuja branch's trading (from twelve years ago to two years ago), so reports, trends and
// year-on-year comparisons have history. Every month: furniture bought from Ikeja Woodworks and lamps from a local
// distributor, received into the Abuja Showroom and paid; sales orders delivered, invoiced and paid; salaries,
// utilities and rent. Each year ends with a Period Closing Voucher. Volumes grow year on year and peak in November and
// December, and prices rise with inflation.
//
// It adds to an existing Serenity without a reset:
// - Stock cannot be backdated in a warehouse, so its stock goes through the Abuja Showroom, which nothing else uses.
// - Closed books refuse postings, so it cancels the closing vouchers that close any year it must post into, posts
//   the history, closes each history year, then submits those closing vouchers again (latest closes last), even when
//   the run fails.
// - A month is done once its salary journal (its last document) is submitted; a rerun carries on after the last one.
//   ponytail: a run that stops mid-month leaves that month's first documents; cancel them before running again.
const FIRST = year - 12;
const LAST = year - 2;
const INFLATION = 0.15;
const SEASON = [0.7, 0.75, 0.9, 0.95, 1, 1, 0.9, 0.9, 1, 1.1, 1.3, 1.6];
const WAREHOUSE = "Abuja Showroom";
const PCV = "Period Closing Voucher";

// Today's prices; earlier years are deflated from them.
const PRODUCTS = [
	{ code: "FG-DINTABLE", sell: 850000, cost: 560000, perMonth: 3, supplier: "Ikeja Woodworks" },
	{ code: "FG-SOFA3", sell: 1200000, cost: 780000, perMonth: 2, supplier: "Ikeja Woodworks" },
	{ code: "FG-COFTABLE", sell: 320000, cost: 190000, perMonth: 5, supplier: "Ikeja Woodworks" },
	{ code: "TR-LAMP", sell: 95000, cost: 52000, perMonth: 8, supplier: "Wuse Lighting Distributors" },
];

// Fictional Abuja customers with no credit limit, plus two existing customers whose limits these orders never reach.
const NEW_CUSTOMERS = [
	"Maitama Residences Ltd",
	"Garki Office Solutions",
	"Asokoro Suites",
	"Wuse Courts Apartments",
	"Gwarinpa Family Homes",
];
const CUSTOMERS = [...NEW_CUSTOMERS, "Eko Hotels & Suites", "Hope Foundation"];

// The same data on every run, year by year, so a resumed run makes what a full run would.
function random(seed: number) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const pad = (n: number) => String(n).padStart(2, "0");
const day = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const plus = (date: string, days: number) =>
	new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);
const round = (amount: number, to = 1000) => String(Math.round(amount / to) * to);

export async function seedHistory(s: Seed): Promise<void> {
	const years = Array.from({ length: LAST - FIRST + 1 }, (_, n) => FIRST + n);
	for (const y of years) {
		await s.master("Fiscal Year", String(y), {
			year: String(y),
			startDate: `${y}-01-01`,
			endDate: `${y}-12-31`,
		});
	}
	const fiscalYear = new Map<string, number>();
	for (const y of years) fiscalYear.set(await s.id("Fiscal Year", String(y)), y);

	// Submitted closing vouchers, and which history years they already close.
	const closings: Body[] = [];
	for (const doc of await s.get<{ name: string; docstatus: number }[]>(
		`/documents/${encodeURIComponent(PCV)}?limit=500`,
	)) {
		if (doc.docstatus === 1) closings.push({ name: doc.name, ...(await s.find(PCV, doc.name)).payload });
	}
	const closed = new Set(closings.map((c) => fiscalYear.get(c.fiscalYearId)));
	const todo = years.filter((y) => !closed.has(y));
	if (!todo.length) return console.log("  Already seeded");
	const from = `${todo[0]}-01-01`;

	// The last month already posted, from the newest salary journal ("SAL-YYYYMM").
	let done = "";
	const journals = await s.get<{ rows: { name: string }[] }>(
		"/documents/Journal%20Entry/page?limit=100&order=newest&docstatus=1",
	);
	for (const { name } of journals.rows) {
		const ref: string = (await s.find("Journal Entry", name)).payload.chequeNo ?? "";
		if (/^SAL-\d{6}$/.test(ref)) {
			done = ref.slice(4);
			console.log(`  Carrying on after ${done}`);
			break;
		}
	}

	// Reopen the books from the first year to post: latest closing first, as the closing rules ask.
	const reopened = closings
		.filter((c) => c.periodEndDate >= from)
		.sort((a, b) => (a.periodEndDate < b.periodEndDate ? 1 : -1));
	for (const c of reopened) {
		console.log(`  Reopening the books closed by ${c.name} (to ${c.periodEndDate})`);
		await s.cancel(PCV, c.name);
	}
	try {
		await post(s, todo, done);
	} finally {
		// Close the later books again, earliest first.
		for (const c of reopened.reverse()) {
			console.log(`  Closing again to ${c.periodEndDate}`);
			await s.submit(PCV, {
				fiscalYearId: c.fiscalYearId,
				periodEndDate: c.periodEndDate,
				closingAccountHeadId: c.closingAccountHeadId,
				remarks: c.remarks,
			});
		}
	}
}

async function post(s: Seed, todo: number[], done: string): Promise<void> {
	const account = (name: string) => s.id("Account", name);
	const zenith = await account("Zenith Bank Current");
	const branch = await s.id("Cost Center", "Abuja Branch");
	const vat = await s.id("Sales Taxes and Charges Template", "VAT 7.5%");
	const commercial = await s.id("Customer Group", "Commercial");
	const retained = await account("Retained Earnings");
	const showroom = await s.master("Warehouse", WAREHOUSE, {
		warehouseName: WAREHOUSE,
		parentWarehouseId: await s.id("Warehouse", "All Warehouses"),
	});
	for (const name of NEW_CUSTOMERS) {
		await s.master("Customer", name, { customerName: name, customerGroupId: commercial });
	}
	await s.master("Supplier", "Wuse Lighting Distributors", {
		supplierName: "Wuse Lighting Distributors",
		supplierGroupId: await s.id("Supplier Group", "Distributor"),
		country: "Nigeria",
	});
	const items = await Promise.all(PRODUCTS.map(async (p) => ({ ...p, id: await s.id("Item", p.code) })));
	const customers = await Promise.all(
		CUSTOMERS.map(async (name) => ({ name, id: await s.id("Customer", name) })),
	);
	const suppliers = new Map<string, string>();
	for (const name of new Set(PRODUCTS.map((p) => p.supplier)))
		suppliers.set(name, await s.id("Supplier", name));

	const bank = (date: string, ref: string, remark: string, lines: Body[]) =>
		s.submit("Journal Entry", {
			postingDate: date,
			voucherType: "Bank Entry",
			chequeNo: ref,
			chequeDate: date,
			userRemark: remark,
			lines,
		});
	const expense = async (date: string, ref: string, remark: string, name: string, amount: string) =>
		bank(date, ref, remark, [
			{ accountId: await account(name), debit: amount, costCenterId: branch },
			{ accountId: zenith, credit: amount },
		]);

	for (const y of todo) {
		console.log(`  ${y}`);
		const rnd = random(y);
		const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
		const price = 1 / (1 + INFLATION) ** (year - y);
		const volume = 0.4 + (0.7 * (y - FIRST)) / (LAST - FIRST);
		if (y === FIRST && !done) {
			await bank(day(y, 1, 2), "TRF-ABJ-0001", "Share capital paid in to open the Abuja branch", [
				{ accountId: zenith, debit: "8000000" },
				{ accountId: await account("Capital Stock"), credit: "8000000" },
			]);
		}

		for (let m = 1; m <= 12; m++) {
			const tag = `${y}${pad(m)}`;
			if (tag <= done) continue;
			const demand = items.map((p) => ({
				...p,
				qty: Math.max(1, Math.round(p.perMonth * volume * SEASON[m - 1] * (0.7 + 0.6 * rnd()))),
				sell: Number(round(p.sell * price, 500)),
				cost: round(p.cost * price, 500),
			}));

			// Buying: one order per supplier, received, billed and paid on 30-day terms.
			for (const [supplier, supplierId] of suppliers) {
				const lines = demand.filter((p) => p.supplier === supplier);
				const order = await s.draft("Purchase Order", {
					supplierId,
					transactionDate: day(y, m, 2),
					scheduleDate: day(y, m, 6),
					setWarehouseId: showroom,
					items: lines.map((p) => ({
						itemId: p.id,
						qty: String(p.qty),
						rate: p.cost,
						warehouseId: showroom,
					})),
				});
				await s.submitOrApprove("Purchase Order", order.name);
				const receipt = await s.fromSubmitted("Purchase Receipt", "Purchase Order", order.name, {}, (p) => ({
					...p,
					postingDate: day(y, m, 6),
				}));
				const billNo = `${supplier.slice(0, 3).toUpperCase()}-${tag}`;
				const bill = await s.fromSubmitted("Purchase Invoice", "Purchase Receipt", receipt.name, {}, (p) => ({
					...p,
					postingDate: day(y, m, 7),
					billNo,
					billDate: day(y, m, 6),
				}));
				const paid = plus(day(y, m, 7), 25 + Math.floor(rnd() * 10));
				await s.fromSubmitted("Payment Entry", "Purchase Invoice", bill.name, {}, (p) => ({
					...p,
					postingDate: paid,
					referenceNo: `ZEN-PAY-${billNo}`,
					referenceDate: paid,
				}));
			}

			// Selling: the month's stock spread over three orders, delivered, invoiced and paid.
			const orders: Body[][] = [[], [], []];
			for (const p of demand) {
				const split = [0, 0, 0];
				for (let unit = 0; unit < p.qty; unit++) split[Math.floor(rnd() * 3)]++;
				split.forEach((qty, i) => qty && orders[i].push({ ...p, qty }));
			}
			for (const [i, lines] of orders.entries()) {
				if (!lines.length) continue;
				const ordered = day(y, m, 8 + i * 6);
				const order = await s.draft("Sales Order", {
					customerId: pick(customers).id,
					transactionDate: ordered,
					deliveryDate: plus(ordered, 3),
					taxesAndChargesTemplateId: vat,
					items: lines.map((p) => ({
						itemId: p.id,
						qty: String(p.qty),
						rate: String(p.sell),
						warehouseId: showroom,
					})),
				});
				await s.submitOrApprove("Sales Order", order.name);
				const note = await s.fromSubmitted("Delivery Note", "Sales Order", order.name, {}, (p) => ({
					...p,
					postingDate: plus(ordered, 2),
				}));
				const invoice = await s.fromSubmitted("Sales Invoice", "Delivery Note", note.name, {}, (p) => ({
					...p,
					postingDate: plus(ordered, 2),
				}));
				const paid = plus(ordered, 15 + Math.floor(rnd() * 30));
				await s.fromSubmitted("Payment Entry", "Sales Invoice", invoice.name, {}, (p) => ({
					...p,
					postingDate: paid,
					referenceNo: `ABJ-RCPT-${tag}-${i + 1}`,
					referenceDate: paid,
				}));
			}

			// Running costs of the branch; the salary journal comes last, as the month's done marker.
			const monthEnd = day(y, m, 28);
			const power = round((180000 + 80000 * rnd()) * price);
			await expense(monthEnd, `UTL-${tag}`, `Power and water, ${tag}`, "Utility Expenses", power);
			const phones = round(45000 * price);
			await expense(monthEnd, `TEL-${tag}`, `Phones and internet, ${tag}`, "Telephone Expenses", phones);
			if (m % 3 === 1) {
				const rent = round(1500000 * price);
				await expense(
					day(y, m, 1),
					`RNT-${tag}`,
					`Abuja showroom rent, quarter from ${tag}`,
					"Office Rent",
					rent,
				);
			}
			const salary = round(2400000 * volume * price);
			await expense(monthEnd, `SAL-${tag}`, `Abuja branch salaries, ${tag}`, "Salary", salary);
		}

		await s.submit(PCV, {
			fiscalYearId: await s.id("Fiscal Year", String(y)),
			closingAccountHeadId: retained,
			remarks: `Year-end closing ${y}`,
		});
	}
}
