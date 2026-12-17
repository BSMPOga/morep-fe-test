import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AppModule } from "../src/app.module";
import { MailService } from "../src/modules/mail/mail.service";
import { Api, auth, uniq } from "./support/api";

// Company isolation at the database level. There is no row-level security (the project chose company_id scoping
// without RLS), so a raw query is exactly as isolated as its "companyId" filter. This suite checks every
// company-owned table: the column cannot be null, an index leads with it, company B's activity lands only under B,
// and a raw query scoped to company A returns none of B's rows.
const today = () => new Date().toISOString().slice(0, 10);

describe("company isolation, raw queries (e2e)", () => {
	let app: INestApplication;
	let api: Api;
	let db: DataSource;
	let tables: string[];
	let companyA: string;
	let companyB: string;

	// Gives a company some of everything: a submitted journal entry and stock entry, a custom role, an invited user.
	async function seed() {
		const admin = await api.admin();
		const companyId = (await api.http().get("/company").set(auth(admin.token)).expect(200)).body.id as string;
		const account = await api.ids(admin.token, "Account");
		const warehouse = await api.ids(admin.token, "Warehouse");
		const priceList = await api.ids(admin.token, "Price List");

		const journal = await api.http().post("/documents/Journal Entry").set(auth(admin.token)).expect(200);
		await api
			.http()
			.put(`/documents/Journal Entry/${journal.body.name}`)
			.set(auth(admin.token))
			.send({
				postingDate: today(),
				currency: "NGN",
				lines: [
					{ accountId: account("Cash"), debit: "50.00", credit: "0" },
					{ accountId: account("Sales"), debit: "0", credit: "50.00" },
				],
			})
			.expect(200);
		await api
			.http()
			.post(`/documents/Journal Entry/${journal.body.name}/submit`)
			.set(auth(admin.token))
			.expect(200);

		const item = await api.stockItem(admin.token);
		const stock = await api.http().post("/documents/Stock Entry").set(auth(admin.token)).expect(200);
		await api
			.http()
			.put(`/documents/Stock Entry/${stock.body.name}`)
			.set(auth(admin.token))
			.send({
				purpose: "Material Receipt",
				postingDate: today(),
				items: [{ itemId: item.id, tWarehouseId: warehouse("Stores"), qty: "5", basicRate: "2" }],
			})
			.expect(200);
		await api
			.http()
			.post(`/documents/Stock Entry/${stock.body.name}/submit`)
			.set(auth(admin.token))
			.expect(200);

		await api
			.http()
			.post("/roles")
			.set(auth(admin.token))
			.send({ name: `Clerk ${uniq()}`, grants: [{ resource: "accounts", actions: ["read"] }] })
			.expect(200);
		await api.invite(admin.token, [admin.roleId("Sales User")]);
		await api
			.http()
			.post("/masters/Item Price")
			.set(auth(admin.token))
			.send({ itemId: item.id, priceListId: priceList("Standard Selling"), rate: "9.50" })
			.expect(200);
		await api
			.http()
			.post("/masters/Customer")
			.set(auth(admin.token))
			.send({ customerName: "Shared Name" })
			.expect(200);
		await api
			.http()
			.post("/masters/Supplier")
			.set(auth(admin.token))
			.send({ supplierName: "Shared Name" })
			.expect(200);

		// An asset with a depreciation schedule, received at a location, and an employee.
		const location = await api.ids(admin.token, "Location");
		const group = await api.ids(admin.token, "Item Group");
		const uom = await api.ids(admin.token, "UOM");
		const post = async (path: string, body: object) =>
			(await api.http().post(path).set(auth(admin.token)).send(body).expect(200)).body;
		const office = await post("/masters/Location", {
			locationName: "Office",
			parentLocationId: location("All Locations"),
		});
		const category = await post("/masters/Asset Category", {
			assetCategoryName: "Computers",
			fixedAssetAccountId: account("Office Equipment"),
		});
		const laptop = await post("/masters/Item", {
			itemCode: "LAPTOP",
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
			isStockItem: false,
			isFixedAsset: true,
			assetCategoryId: category.id,
		});
		await post("/masters/Employee", { firstName: "Shared", lastName: "Name" });
		const asset = await post("/documents/Asset", {});
		await api
			.http()
			.put(`/documents/Asset/${asset.name}`)
			.set(auth(admin.token))
			.send({
				itemId: laptop.id,
				locationId: office.id,
				purchaseDate: today(),
				availableForUseDate: today(),
				netPurchaseAmount: "1200",
				calculateDepreciation: true,
				depreciationMethod: "Straight Line",
				totalNumberOfDepreciations: 12,
				frequencyOfDepreciation: 1,
			})
			.expect(200);
		await post(`/documents/Asset/${asset.name}/submit`, {});

		// Stock: a batch received on a purchase receipt, serial numbers on a stock entry, a delivery note and a
		// reconciliation.
		const document = async (doctype: string, body: object) => {
			const made = await post(`/documents/${doctype}`, {});
			await api
				.http()
				.put(`/documents/${doctype}/${made.name}`)
				.set(auth(admin.token))
				.send(body)
				.expect(200);
			return post(`/documents/${doctype}/${made.name}/submit`, {});
		};
		const batched = await post("/masters/Item", {
			itemCode: "BATCHED",
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
			hasBatchNo: true,
		});
		const serial = await post("/masters/Item", {
			itemCode: "SERIAL",
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
			hasSerialNo: true,
		});
		const batch = await post("/masters/Batch", { batchId: "Shared Name", itemId: batched.id });
		const supplier = (await api.ids(admin.token, "Supplier"))("Shared Name");
		const customer = (await api.ids(admin.token, "Customer"))("Shared Name");
		await document("Purchase Receipt", {
			supplierId: supplier,
			postingDate: today(),
			items: [
				{ itemId: batched.id, qty: "4", rate: "3", warehouseId: warehouse("Stores"), batchId: batch.id },
			],
		});
		await document("Stock Entry", {
			purpose: "Material Receipt",
			postingDate: today(),
			items: [
				{
					itemId: serial.id,
					tWarehouseId: warehouse("Stores"),
					qty: "1",
					basicRate: "9",
					serialNos: ["Shared Name"],
				},
			],
		});
		const delivered = await document("Delivery Note", {
			customerId: customer,
			postingDate: today(),
			items: [{ itemId: item.id, qty: "1", rate: "9.50", warehouseId: warehouse("Stores") }],
		});
		await document("Stock Reconciliation", {
			postingDate: today(),
			items: [{ itemId: item.id, warehouseId: warehouse("Stores"), qty: "3", valuationRate: "2" }],
		});
		// Manufacturing: a routed BOM, a work order (with its job card), a material request and a production plan.
		const workstation = await post("/masters/Workstation", {
			workstationName: "Shared Name",
			hourRateLabour: "10",
		});
		const operation = await post("/masters/Operation", {
			operationName: "Shared Name",
			workstationId: workstation.id,
		});
		await post("/masters/Routing", {
			routingName: "Shared Name",
			operations: [{ operationId: operation.id, timeInMins: "10" }],
		});
		const made = await post("/masters/Item", {
			itemCode: "MADE",
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
		});
		const bom = await post("/documents/BOM", {});
		const bomBody = {
			itemId: made.id,
			quantity: "1",
			withOperations: true,
			items: [{ itemId: item.id, qty: "1" }],
			operations: [{ operationId: operation.id, timeInMins: "10" }],
			scrapItems: [{ itemId: serial.id, stockQty: "1", rate: "1" }],
		};
		await api.http().put(`/documents/BOM/${bom.name}`).set(auth(admin.token)).send(bomBody).expect(200);
		await post(`/documents/BOM/${bom.name}/submit`, {});
		await document("Work Order", {
			productionItemId: made.id,
			bomId: bom.id,
			qty: "1",
			wipWarehouseId: warehouse("Work In Progress"),
			fgWarehouseId: warehouse("Finished Goods"),
			plannedStartDate: today(),
		});
		await document("Material Request", {
			transactionDate: today(),
			items: [{ itemId: item.id, qty: "1", warehouseId: warehouse("Stores") }],
		});
		await document("Production Plan", {
			postingDate: today(),
			items: [{ itemId: made.id, plannedQty: "1" }],
		});
		// Manufacturing (extended): a typed workstation on a plant floor with working hours and a downtime, an operation
		// with sub-operations, an item alternative, a subcontracted order sent and received, a blanket order, a forecast
		// and a master production schedule.
		const floor = await post("/masters/Plant Floor", { floorName: "Shared Name" });
		const type = await post("/masters/Workstation Type", {
			workstationType: "Shared Name",
			hourRateLabour: "5",
		});
		const floorStation = await post("/masters/Workstation", {
			workstationName: "Shared Floor",
			workstationTypeId: type.id,
			plantFloorId: floor.id,
			workingHours: [{ startTime: "00:00", endTime: "23:59" }],
		});
		await post("/masters/Downtime Entry", {
			workstationId: floorStation.id,
			fromTime: new Date(Date.now() - 60000).toISOString(),
			toTime: new Date().toISOString(),
		});
		await post("/masters/Operation", {
			operationName: "Shared Sub",
			workstationId: workstation.id,
			subOperations: [{ operationId: operation.id, timeInMins: "5" }],
		});
		await post("/masters/Item Alternative", { itemId: item.id, alternativeItemId: serial.id });
		const atMaker = await post("/masters/Warehouse", {
			warehouseName: "Shared Name",
			parentWarehouseId: warehouse("All Warehouses"),
		});
		const subcontracted = await document("Subcontracting Order", {
			supplierId: supplier,
			transactionDate: today(),
			supplierWarehouseId: atMaker.id,
			items: [{ itemId: made.id, qty: "1", rate: "2", warehouseId: warehouse("Stores") }],
			suppliedItems: [{ itemId: item.id, sourceWarehouseId: warehouse("Stores") }],
		});
		const fromOrder = async (doctype: string) => {
			const made = await post(`/documents/${doctype}/from/Subcontracting Order/${subcontracted.name}`, {});
			return document(doctype, made.payload);
		};
		await fromOrder("Stock Entry");
		await fromOrder("Subcontracting Receipt");
		await document("Blanket Order", {
			blanketOrderType: "Selling",
			customerId: customer,
			fromDate: today(),
			toDate: today(),
			items: [{ itemId: item.id, qty: "1", rate: "1" }],
		});
		await document("Sales Forecast", {
			fromDate: today(),
			toDate: today(),
			items: [{ itemId: made.id, deliveryDate: today(), forecastQty: "1" }],
		});
		await document("Master Production Schedule", { fromDate: today(), toDate: today() });

		// Projects: a project with a dependent task, an activity with its cost, and a timesheet on the project.
		const project = await post("/masters/Project", { projectName: "Shared Name" });
		const first = await post("/masters/Task", { projectId: project.id, subject: "Shared Name" });
		const task = await post("/masters/Task", {
			projectId: project.id,
			subject: "Shared Name",
			dependsOn: [{ taskId: first.id }],
		});
		const activity = await post("/masters/Activity Type", { activityType: "Shared Name", costingRate: "5" });
		await post("/masters/Activity Cost", { activityTypeId: activity.id, costingRate: "6" });
		const person = (await api.ids(admin.token, "Employee"))("Shared Name");
		await document("Timesheet", {
			employeeId: person,
			timeLogs: [
				{
					activityTypeId: activity.id,
					fromTime: `${today()}T09:00`,
					toTime: `${today()}T10:00`,
					projectId: project.id,
					taskId: task.id,
				},
			],
		});

		// Stock operations: an inspected receipt with a landed cost, a putaway rule, a pick list, a packing slip on a
		// draft delivery note, and a shipment.
		const parameter = await post("/masters/Quality Inspection Parameter", { parameter: "Shared Name" });
		const template = await post("/masters/Quality Inspection Template", {
			templateName: "Shared Name",
			parameters: [{ parameterId: parameter.id, numeric: true, minValue: "1", maxValue: "2" }],
		});
		const inspected = await post("/masters/Item", {
			itemCode: "INSPECTED",
			itemGroupId: group("Products"),
			stockUomId: uom("Nos"),
			inspectionRequiredBeforePurchase: true,
			qualityInspectionTemplateId: template.id,
		});
		const receipt = await post("/documents/Purchase Receipt", {});
		await api
			.http()
			.put(`/documents/Purchase Receipt/${receipt.name}`)
			.set(auth(admin.token))
			.send({
				supplierId: supplier,
				postingDate: today(),
				items: [{ itemId: inspected.id, qty: "2", rate: "5", warehouseId: warehouse("Stores") }],
			})
			.expect(200);
		await document("Quality Inspection", {
			referenceType: "Purchase Receipt",
			referenceId: receipt.id,
			itemId: inspected.id,
			reportDate: today(),
			sampleSize: "1",
			readings: [{ parameterId: parameter.id, numeric: true, minValue: "1", maxValue: "2", reading: "1.5" }],
		});
		await post(`/documents/Purchase Receipt/${receipt.name}/submit`, {});
		await document("Landed Cost Voucher", {
			postingDate: today(),
			receipts: [{ receiptDocumentType: "Purchase Receipt", receiptDocumentId: receipt.id }],
			taxes: [{ expenseAccountId: account("Expenses Included In Valuation"), amount: "1" }],
		});
		await post("/masters/Putaway Rule", {
			itemId: inspected.id,
			warehouseId: warehouse("Finished Goods"),
			capacity: "100",
		});
		await document("Pick List", { purpose: "Material Transfer", items: [{ itemId: item.id, qty: "1" }] });
		const packed = await post("/documents/Delivery Note", {});
		await api
			.http()
			.put(`/documents/Delivery Note/${packed.name}`)
			.set(auth(admin.token))
			.send({
				customerId: customer,
				postingDate: today(),
				items: [{ itemId: item.id, qty: "1", rate: "9.50", warehouseId: warehouse("Stores") }],
			})
			.expect(200);
		await document("Packing Slip", { deliveryNoteId: packed.id });
		await document("Shipment", {
			pickupAddress: "Shared Name",
			pickupContactName: "Shared Name",
			deliveryToType: "Customer",
			deliveryPartyId: customer,
			deliveryAddress: "Shared Name",
			deliveryContactName: "Shared Name",
			descriptionOfContent: "Shared Name",
			pickupDate: today(),
			deliveryNotes: [{ deliveryNoteId: delivered.id }],
			parcels: [{ length: "1", width: "1", height: "1", weight: "1" }],
		});

		// Payment terms: a template on a sales invoice.
		const term = await post("/masters/Payment Term", {
			paymentTermName: "Shared Name",
			invoicePortion: "100",
		});
		const terms = await post("/masters/Payment Terms Template", {
			templateName: "Shared Name",
			terms: [{ paymentTermId: term.id }],
		});
		await document("Sales Invoice", {
			customerId: customer,
			postingDate: today(),
			paymentTermsTemplateId: terms.id,
			items: [{ itemId: item.id, qty: "1", rate: "9.50" }],
		});

		// Banking: a bank account and a deposit matched with a payment.
		const ledger = await post("/masters/Account", {
			accountName: "Shared Name",
			parentAccountId: account("Bank Accounts"),
			accountType: "Bank",
		});
		const bank = await post("/masters/Bank", { bankName: "Shared Name" });
		const bankAccount = await post("/masters/Bank Account", {
			accountName: "Shared Name",
			bankId: bank.id,
			accountId: ledger.id,
		});
		const deposited = await document("Payment Entry", {
			paymentType: "Receive",
			postingDate: today(),
			partyType: "Customer",
			partyId: customer,
			paidToId: ledger.id,
			paidAmount: "5",
			referenceNo: "Shared Name",
			referenceDate: today(),
		});
		await document("Bank Transaction", {
			date: today(),
			bankAccountId: bankAccount.id,
			deposit: "5",
			payments: [{ paymentDocument: "Payment Entry", paymentEntryId: deposited.id }],
		});

		// Projects (extended): a templated project with a user and an update, an expense claim, a salary slip on a
		// timesheet, and an invoice billing a timesheet row.
		const projectType = await post("/masters/Project Type", { projectType: "Shared Name" });
		const taskType = await post("/masters/Task Type", { taskType: "Shared Name", weight: "1" });
		const projectTemplate = await post("/masters/Project Template", {
			templateName: "Shared Name",
			projectTypeId: projectType.id,
			tasks: [{ subject: "Shared Name", taskTypeId: taskType.id }],
		});
		const users = (await api.http().get("/users").set(auth(admin.token)).expect(200)).body as {
			id: string;
		}[];
		const teamed = await post("/masters/Project", {
			projectName: "Templated",
			projectTemplateId: projectTemplate.id,
			users: [{ userId: users[0].id }],
		});
		await post(`/projects/${teamed.id}/request-update`, {});
		const claimType = await post("/masters/Expense Claim Type", {
			expenseType: "Shared Name",
			defaultAccountId: account("Travel Expenses"),
		});
		await document("Expense Claim", {
			employeeId: person,
			postingDate: today(),
			approvalStatus: "Approved",
			expenses: [{ expenseDate: today(), expenseTypeId: claimType.id, amount: "3" }],
		});
		const worked = await document("Timesheet", {
			employeeId: person,
			timeLogs: [
				{
					activityTypeId: activity.id,
					fromTime: `${today()}T13:00`,
					toTime: `${today()}T14:00`,
					projectId: project.id,
					isBillable: true,
					billingRate: "4",
				},
			],
		});
		await document("Salary Slip", {
			employeeId: person,
			postingDate: today(),
			startDate: today(),
			endDate: today(),
			hourRate: "2",
			salaryAccountId: account("Salary"),
			payableAccountId: account("Payroll Payable"),
			deductions: [{ amount: "1" }],
		});
		await document("Sales Invoice", {
			customerId: customer,
			postingDate: today(),
			items: [{ itemId: item.id, qty: "1", rate: "4" }],
			timesheets: [{ timesheetLogId: worked.payload.timeLogs[0].id }],
		});

		// Accounts: a customer's opening balance, a payment against it with a deduction, a reconciliation of what the
		// payment left over, and (last, as it closes the books) the year's closing.
		const owed = await document("Journal Entry", {
			postingDate: today(),
			voucherType: "Opening Entry",
			lines: [
				{ accountId: account("Debtors"), debit: "30", partyType: "Customer", partyId: customer },
				{ accountId: account("Temporary Opening"), credit: "30" },
			],
		});
		const paid = await document("Payment Entry", {
			paymentType: "Receive",
			postingDate: today(),
			partyType: "Customer",
			partyId: customer,
			paidAmount: "20",
			references: [{ referenceType: "Journal Entry", referenceId: owed.id, allocatedAmount: "10" }],
			deductions: [{ accountId: account("Write Off"), amount: "1" }],
		});
		await document("Payment Reconciliation", {
			partyType: "Customer",
			partyId: customer,
			postingDate: today(),
			allocations: [
				{
					referenceType: "Payment Entry",
					referenceId: paid.id,
					invoiceType: "Journal Entry",
					invoiceId: owed.id,
					allocatedAmount: "11",
				},
			],
		});
		await document("Period Closing Voucher", {
			fiscalYearId: (await api.ids(admin.token, "Fiscal Year"))(today().slice(0, 4)),
			closingAccountHeadId: account("Retained Earnings"),
		});
		return companyId;
	}

	beforeAll(async () => {
		const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
		app = moduleRef.createNestApplication();
		await app.init();
		api = new Api(app, app.get(MailService));
		db = app.get(DataSource);

		tables = (
			await db.query(
				`SELECT table_name FROM information_schema.columns
				 WHERE table_schema = 'public' AND column_name = 'companyId' ORDER BY table_name`,
			)
		).map((row: { table_name: string }) => row.table_name);

		companyA = await seed();
		companyB = await seed();
	});

	afterAll(async () => {
		await app.close();
	});

	it("finds the company-owned tables", () => {
		expect(tables).toEqual(
			expect.arrayContaining([
				"audit_logs",
				"documents",
				"files",
				"accounts",
				"cost_centers",
				"customers",
				"fiscal_years",
				"item_groups",
				"item_prices",
				"item_tax_template_details",
				"item_tax_templates",
				"item_uoms",
				"items",
				"price_lists",
				"purchase_taxes_and_charges",
				"purchase_tax_templates",
				"sales_taxes_and_charges",
				"sales_tax_templates",
				"suppliers",
				"uoms",
				"warehouses",
				"gl_entries",
				"naming_series",
				"refresh_tokens",
				"role_permissions",
				"roles",
				"stock_ledger_entries",
				"user_roles",
				"users",
				"assets",
				"asset_categories",
				"asset_depreciation_schedules",
				"asset_maintenance_logs",
				"asset_maintenance_tasks",
				"asset_maintenance_team_members",
				"asset_maintenance_teams",
				"asset_maintenances",
				"asset_movement_items",
				"asset_movements",
				"asset_repair_invoices",
				"asset_repairs",
				"employees",
				"locations",
				"purchase_receipts",
				"purchase_receipt_items",
				"purchase_receipt_taxes",
				"delivery_notes",
				"delivery_note_items",
				"delivery_note_taxes",
				"stock_entries",
				"stock_entry_items",
				"stock_entry_additional_costs",
				"stock_reconciliations",
				"stock_reconciliation_items",
				"batches",
				"serial_nos",
				"asset_capitalizations",
				"asset_capitalization_stock_items",
				"asset_capitalization_asset_items",
				"asset_capitalization_service_items",
				"asset_repair_stock_items",
				"workstations",
				"operations",
				"routings",
				"routing_operations",
				"boms",
				"bom_items",
				"bom_operations",
				"bom_scrap_items",
				"work_orders",
				"workflow_states",
				"workflow_action_masters",
				"workflows",
				"workflow_document_states",
				"workflow_transitions",
				"workflow_actions",
				"user_permissions",
				"custom_fields",
				"custom_doctypes",
				"custom_doctype_fields",
				"property_setters",
				"data_imports",
				"notifications",
				"notification_recipients",
				"notification_logs",
				"saved_reports",
				"work_order_items",
				"work_order_operations",
				"job_cards",
				"job_card_time_logs",
				"production_plans",
				"production_plan_items",
				"production_plan_material_items",
				"material_requests",
				"material_request_items",
				"projects",
				"tasks",
				"task_dependencies",
				"activity_types",
				"activity_costs",
				"timesheets",
				"timesheet_logs",
				"journal_entries",
				"journal_entry_lines",
				"payment_entries",
				"payment_entry_references",
				"payment_entry_deductions",
				"payment_reconciliations",
				"payment_reconciliation_allocations",
				"period_closing_vouchers",
				"quality_inspection_parameters",
				"quality_inspection_templates",
				"quality_inspection_template_parameters",
				"quality_inspections",
				"quality_inspection_readings",
				"landed_cost_vouchers",
				"landed_cost_receipts",
				"landed_cost_items",
				"landed_cost_taxes",
				"putaway_rules",
				"pick_lists",
				"pick_list_items",
				"packing_slips",
				"packing_slip_items",
				"shipments",
				"shipment_delivery_notes",
				"shipment_parcels",
				"payment_terms",
				"payment_terms_templates",
				"payment_terms_template_details",
				"quotation_payment_schedules",
				"sales_order_payment_schedules",
				"sales_invoice_payment_schedules",
				"purchase_order_payment_schedules",
				"purchase_invoice_payment_schedules",
				"banks",
				"bank_accounts",
				"bank_transactions",
				"bank_transaction_payments",
				"project_types",
				"task_types",
				"project_templates",
				"project_template_tasks",
				"project_users",
				"project_updates",
				"project_update_users",
				"expense_claim_types",
				"expense_claims",
				"expense_claim_details",
				"salary_slips",
				"salary_slip_timesheets",
				"salary_slip_deductions",
				"sales_invoice_timesheets",
				"workstation_types",
				"plant_floors",
				"workstation_working_hours",
				"operation_sub_operations",
				"item_alternatives",
				"downtime_entries",
				"subcontracting_orders",
				"subcontracting_order_items",
				"subcontracting_order_supplied_items",
				"subcontracting_receipts",
				"subcontracting_receipt_items",
				"subcontracting_receipt_supplied_items",
				"blanket_orders",
				"blanket_order_items",
				"sales_forecasts",
				"sales_forecast_items",
				"master_production_schedules",
				"master_production_schedule_items",
			]),
		);
	});

	it("every company-owned table has a non-null companyId with an index that leads with it", async () => {
		for (const table of tables) {
			const [column] = await db.query(
				`SELECT is_nullable FROM information_schema.columns
				 WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'companyId'`,
				[table],
			);
			expect({ table, nullable: column.is_nullable }).toEqual({ table, nullable: "NO" });

			const [indexed] = await db.query(
				`SELECT COUNT(*)::int AS n FROM pg_index i
				 JOIN pg_class t ON t.oid = i.indrelid
				 JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
				 WHERE t.relname = $1 AND a.attname = 'companyId'`,
				[table],
			);
			expect({ table, indexed: indexed.n > 0 }).toEqual({ table, indexed: true });
		}
	});

	it("company B's activity is stored under B in every table it touched", async () => {
		const touched = [
			"accounts",
			"cost_centers",
			"customers",
			"fiscal_years",
			"item_groups",
			"item_prices",
			"item_tax_template_details",
			"item_tax_templates",
			"item_uoms",
			"items",
			"price_lists",
			"purchase_taxes_and_charges",
			"purchase_tax_templates",
			"sales_taxes_and_charges",
			"sales_tax_templates",
			"suppliers",
			"uoms",
			"warehouses",
			"audit_logs",
			"documents",
			"gl_entries",
			"naming_series",
			"refresh_tokens",
			"role_permissions",
			"roles",
			"stock_ledger_entries",
			"user_roles",
			"users",
			"assets",
			"asset_categories",
			"asset_depreciation_schedules",
			"asset_movement_items",
			"asset_movements",
			"employees",
			"locations",
			"purchase_receipts",
			"purchase_receipt_items",
			"delivery_notes",
			"delivery_note_items",
			"stock_entries",
			"stock_entry_items",
			"stock_reconciliations",
			"stock_reconciliation_items",
			"batches",
			"serial_nos",
			"workstations",
			"operations",
			"routings",
			"routing_operations",
			"boms",
			"bom_items",
			"bom_operations",
			"bom_scrap_items",
			"work_orders",
			"workflow_states",
			"workflow_action_masters",
			"workflows",
			"workflow_document_states",
			"workflow_transitions",
			"work_order_items",
			"work_order_operations",
			"job_cards",
			"production_plans",
			"production_plan_items",
			"production_plan_material_items",
			"material_requests",
			"material_request_items",
			"projects",
			"tasks",
			"task_dependencies",
			"activity_types",
			"activity_costs",
			"timesheets",
			"timesheet_logs",
			"journal_entries",
			"journal_entry_lines",
			"payment_entries",
			"payment_entry_references",
			"payment_entry_deductions",
			"payment_reconciliations",
			"payment_reconciliation_allocations",
			"period_closing_vouchers",
			"quality_inspection_parameters",
			"quality_inspection_templates",
			"quality_inspection_template_parameters",
			"quality_inspections",
			"quality_inspection_readings",
			"landed_cost_vouchers",
			"landed_cost_receipts",
			"landed_cost_items",
			"landed_cost_taxes",
			"putaway_rules",
			"pick_lists",
			"pick_list_items",
			"packing_slips",
			"packing_slip_items",
			"shipments",
			"shipment_delivery_notes",
			"shipment_parcels",
			"payment_terms",
			"payment_terms_templates",
			"payment_terms_template_details",
			"sales_invoice_payment_schedules",
			"banks",
			"bank_accounts",
			"bank_transactions",
			"bank_transaction_payments",
			"project_types",
			"task_types",
			"project_templates",
			"project_template_tasks",
			"project_users",
			"project_updates",
			"project_update_users",
			"expense_claim_types",
			"expense_claims",
			"expense_claim_details",
			"salary_slips",
			"salary_slip_timesheets",
			"salary_slip_deductions",
			"sales_invoice_timesheets",
			"workstation_types",
			"plant_floors",
			"workstation_working_hours",
			"operation_sub_operations",
			"item_alternatives",
			"downtime_entries",
			"subcontracting_orders",
			"subcontracting_order_items",
			"subcontracting_order_supplied_items",
			"subcontracting_receipts",
			"subcontracting_receipt_items",
			"subcontracting_receipt_supplied_items",
			"blanket_orders",
			"blanket_order_items",
			"sales_forecasts",
			"sales_forecast_items",
			"master_production_schedules",
			"master_production_schedule_items",
		];
		for (const table of touched) {
			const [row] = await db.query(`SELECT COUNT(*)::int AS n FROM "${table}" WHERE "companyId" = $1`, [
				companyB,
			]);
			expect({ table, hasRows: row.n > 0 }).toEqual({ table, hasRows: true });
		}
	});

	it("a raw query scoped to company A returns none of company B's rows, in any table", async () => {
		for (const table of tables) {
			// A one-row-per-company table (preferences) is keyed by companyId itself.
			const [hasId] = await db.query(
				`SELECT COUNT(*)::int AS n FROM information_schema.columns
				 WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'id'`,
				[table],
			);
			const key = hasId.n ? "id" : `"companyId"`;
			const rowsOfB: { id: string }[] = await db.query(
				`SELECT ${key}::text AS id FROM "${table}" WHERE "companyId" = $1`,
				[companyB],
			);
			const ids = rowsOfB.map((row) => row.id);
			const [leak] = await db.query(
				`SELECT COUNT(*)::int AS n FROM "${table}" WHERE "companyId" = $1 AND ${key}::text = ANY($2::text[])`,
				[companyA, ids],
			);
			expect({ table, leaked: leak.n }).toEqual({ table, leaked: 0 });
		}
	});

	it("masters with the same name in both companies stay apart", async () => {
		for (const table of [
			"customers",
			"batches",
			"serial_nos",
			"workstations",
			"operations",
			"routings",
			"projects",
			"activity_types",
			"quality_inspection_parameters",
			"quality_inspection_templates",
		]) {
			const [counts] = await db.query(
				`SELECT
					COUNT(*) FILTER (WHERE "companyId" = $1)::int AS a,
					COUNT(*) FILTER (WHERE "companyId" = $2)::int AS b
				 FROM "${table}" WHERE name = 'Shared Name'`,
				[companyA, companyB],
			);
			expect({ table, ...counts }).toEqual({ table, a: 1, b: 1 });
		}
	});

	it("documents with the same name in both companies stay apart", async () => {
		// Naming series are per company, so both companies have a JE numbered 00001 this year.
		const [counts] = await db.query(
			`SELECT
				COUNT(*) FILTER (WHERE "companyId" = $1)::int AS a,
				COUNT(*) FILTER (WHERE "companyId" = $2)::int AS b
			 FROM documents WHERE doctype = 'Journal Entry' AND name LIKE 'Journal Entry-%-00001'`,
			[companyA, companyB],
		);
		expect(counts).toEqual({ a: 1, b: 1 });
	});
});
