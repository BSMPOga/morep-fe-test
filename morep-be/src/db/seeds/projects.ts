import { ago, at, Seed } from "./client";
import { TEAM } from "./setup";

// Projects: a fit-out made from a template, a manually tracked show apartment and a completed supply job, with
// tasks, timesheets billed to the customer, expense claims, a salary slip and a progress update request.
export async function seedProjects(s: Seed): Promise<void> {
	if (await s.hasDocuments("Timesheet")) return;
	const customer = (name: string) => s.id("Customer", name);
	const employee = (name: string) => s.id("Employee", name);
	const users = await s.get<{ id: string; email: string }[]>("/users");
	const userId = (email: string) => users.find((user) => user.email === email)!.id;
	const showroom = await s.id("Cost Center", "Lagos Showroom");

	const lobbyId = await s.master("Project", "Eko Hotels Lobby Refurbishment", {
		projectName: "Eko Hotels Lobby Refurbishment",
		customerId: await customer("Eko Hotels & Suites"),
		projectTypeId: await s.id("Project Type", "Interior Fit-out"),
		projectTemplateId: await s.id("Project Template", "Hotel Lobby Fit-out"),
		priority: "High",
		expectedStartDate: ago(70),
		expectedEndDate: ago(-10),
		costCenterId: showroom,
		estimatedCosting: "8000000",
		users: [{ userId: userId(TEAM[2].email) }, { userId: userId(TEAM[1].email) }],
		collectProgress: true,
		frequency: "Weekly",
		message: "What did you finish on the Eko lobby this week?",
	});
	const apartmentId = await s.master("Project", "Habitat Show Apartment", {
		projectName: "Habitat Show Apartment",
		customerId: await customer("Habitat Homes Ltd"),
		projectTypeId: await s.id("Project Type", "Interior Fit-out"),
		percentCompleteMethod: "Manual",
		percentComplete: "65",
		expectedStartDate: ago(45),
		expectedEndDate: ago(-15),
		notes: "Three-bedroom show flat; client supplies the kitchen.",
	});
	const ministryId = await s.master("Project", "Ministry Staff Room Furniture", {
		projectName: "Ministry Staff Room Furniture",
		customerId: await customer("Lagos State Ministry of Education"),
		projectTypeId: await s.id("Project Type", "Bulk Supply"),
		status: "Completed",
		percentCompleteMethod: "Manual",
		percentComplete: "100",
		expectedStartDate: ago(195),
		expectedEndDate: ago(170),
	});

	// The template made the lobby's tasks; the first two are done and the third is under way.
	const tasks = (await s.get<{ id: string; projectId: string; subject: string }[]>("/masters/Task")).filter(
		(task) => task.projectId === lobbyId,
	);
	const progress: Record<string, object> = {
		"Site survey": { status: "Completed", progress: "100", completedOn: ago(66) },
		"Concept design": { status: "Completed", progress: "100", completedOn: ago(60) },
		"Furniture production": { status: "Working", progress: "40" },
	};
	for (const task of tasks) {
		const change = progress[task.subject];
		if (!change) continue;
		const full = await s.getMaster("Task", task.id);
		await s.updateMaster("Task", task.id, { ...full, ...change });
	}
	// The show apartment's tasks, typed by hand: a group with its steps, one overdue.
	if (
		!(await s.get<{ projectId: string }[]>("/masters/Task")).some((task) => task.projectId === apartmentId)
	) {
		const group = await s.createMaster("Task", {
			subject: "Furnish living areas",
			projectId: apartmentId,
			isGroup: true,
			expStartDate: ago(40),
			expEndDate: ago(-10),
		});
		const living = await s.createMaster("Task", {
			subject: "Living room layout",
			projectId: apartmentId,
			parentTaskId: group.id,
			status: "Completed",
			progress: "100",
			completedOn: ago(30),
			expStartDate: ago(40),
			expEndDate: ago(32),
		});
		await s.createMaster("Task", {
			subject: "Dining room set-up",
			projectId: apartmentId,
			parentTaskId: group.id,
			status: "Working",
			priority: "High",
			expStartDate: ago(30),
			expEndDate: ago(5),
			dependsOn: [{ taskId: living.id }],
		});
		await s.createMaster("Task", {
			subject: "Snag list walkthrough",
			projectId: apartmentId,
			status: "Open",
			priority: "Urgent",
			expStartDate: ago(4),
			expEndDate: ago(-5),
		});
		await s.createMaster("Task", {
			subject: "Final delivery",
			projectId: ministryId,
			status: "Completed",
			progress: "100",
			completedOn: ago(172),
		});
	}

	// ---- time ----
	const consulting = await s.id("Activity Type", "Design Consultation");
	const installation = await s.id("Activity Type", "Site Installation");
	const designer = await employee("Funmi Adeyemi");
	const carpenter = await employee("Kelechi Nwankwo");
	const log = (
		activityTypeId: string,
		daysAgo: number,
		from: string,
		to: string,
		projectId: string,
		isBillable = true,
	) => ({
		activityTypeId,
		fromTime: at(daysAgo, from),
		toTime: at(daysAgo, to),
		projectId,
		isBillable,
	});
	const design = await s.submit("Timesheet", {
		employeeId: designer,
		note: "Lobby concept and client reviews",
		timeLogs: [
			log(consulting, 62, "09:00", "13:00", lobbyId),
			log(consulting, 61, "10:00", "15:00", lobbyId),
			log(consulting, 60, "09:00", "12:00", lobbyId),
		],
	});
	await s.submit("Timesheet", {
		employeeId: carpenter,
		note: "Installation on site",
		timeLogs: [
			log(installation, 32, "08:00", "16:00", lobbyId),
			log(installation, 31, "08:00", "14:00", lobbyId),
			log(installation, 30, "09:00", "12:00", apartmentId, false),
		],
	});
	await s.draft("Timesheet", {
		employeeId: designer,
		timeLogs: [log(consulting, 3, "09:00", "11:30", apartmentId)],
	});
	// The designer's hours billed to Eko Hotels.
	await s.fromSubmitted(
		"Sales Invoice",
		"Timesheet",
		design.name,
		{ itemId: await s.id("Item", "SVC-DESIGN") },
		(p) => ({ ...p, postingDate: ago(58) }),
	);
	// The carpenter's billable installation hours, billed through the invoice's timesheet rows.
	const eko = await customer("Eko Hotels & Suites");
	const logs = await s.get<{ timesheetLogId: string; billingAmount: string }[]>(
		`/projects/billable-timesheets?customerId=${eko}&projectId=${lobbyId}`,
	);
	if (logs.length) {
		await s.submit("Sales Invoice", {
			customerId: eko,
			postingDate: ago(27),
			projectId: lobbyId,
			items: [
				{
					itemId: await s.id("Item", "SVC-DELIVERY"),
					qty: "1",
					rate: String(logs.reduce((sum, row) => sum + Number(row.billingAmount), 0)),
					description: "On-site installation, lobby furniture",
				},
			],
			timesheets: logs.map((row) => ({ timesheetLogId: row.timesheetLogId })),
		});
	}
	// The carpenter's pay for the period, from the timesheet hours.
	await s.submit("Salary Slip", {
		employeeId: carpenter,
		postingDate: ago(28),
		startDate: ago(35),
		endDate: ago(29),
		hourRate: "2500",
		salaryAccountId: await s.id("Account", "Salary"),
		payableAccountId: await s.id("Account", "Payroll Payable"),
		deductions: [{ description: "PAYE", amount: "3400" }],
	});

	// ---- expenses ----
	const travel = await s.id("Expense Claim Type", "Travel");
	const entertainment = await s.id("Expense Claim Type", "Client Entertainment");
	const claim = (approvalStatus: string, daysAgo: number, expenses: object[]) => ({
		employeeId: designer,
		postingDate: ago(daysAgo),
		approvalStatus,
		projectId: lobbyId,
		costCenterId: showroom,
		expenses,
	});
	const trip = await s.submit(
		"Expense Claim",
		claim("Approved", 55, [
			{
				expenseDate: ago(57),
				expenseTypeId: travel,
				description: "Flight Lagos-Abuja for supplier visit",
				amount: "185000",
				sanctionedAmount: "185000",
			},
			{
				expenseDate: ago(56),
				expenseTypeId: travel,
				description: "Hotel, one night",
				amount: "95000",
				sanctionedAmount: "80000",
			},
		]),
	);
	await s.action("Expense Claim", trip.name, "pay", {
		postingDate: ago(50),
		paidFromId: await s.id("Account", "Zenith Bank Current"),
	});
	await s.submit(
		"Expense Claim",
		claim("Approved", 40, [
			{
				expenseDate: ago(41),
				expenseTypeId: travel,
				description: "Fuel for site visits",
				amount: "42000",
				sanctionedAmount: "42000",
			},
		]),
	);
	await s.submit(
		"Expense Claim",
		claim("Rejected", 38, [
			{ expenseDate: ago(39), expenseTypeId: entertainment, description: "Team dinner", amount: "120000" },
		]),
	);
	await s.draft(
		"Expense Claim",
		claim("Draft", 2, [
			{
				expenseDate: ago(3),
				expenseTypeId: entertainment,
				description: "Client lunch with Eko procurement",
				amount: "38000",
			},
		]),
	);

	// Ask the lobby team for this week's progress (a Project Update they each fill in).
	await s.post(`/projects/${lobbyId}/request-update`);
}
