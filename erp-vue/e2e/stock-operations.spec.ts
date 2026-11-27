import { expect, test, type Page } from "@playwright/test";
import { newAdmin } from "./support/ui";

// Frappe UI selects are listboxes: open the combobox, then choose the option.
async function choose(page: Page, label: string, option: string, scope = page.locator("body")) {
	await scope.getByRole("combobox", { name: label }).first().click();
	await page.getByRole("option", { name: option, exact: true }).click();
}

async function createMaster(page: Page, path: string, field: string, value: string) {
	await page.goto(path);
	await page.getByRole("button", { name: "Create" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/new$`));
	await page.getByLabel(field, { exact: true }).fill(value);
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}/[0-9a-f-]{36}$`));
}

async function itemRow(page: Page, qty: string, rate: string) {
	await page.getByRole("button", { name: "Add Row" }).first().click();
	const items = page.getByRole("table", { name: "Items" });
	await choose(page, "Item", "WIDGET-1", items);
	await choose(page, "Warehouse", "Stores", items);
	await items.getByLabel("Quantity").fill(qty);
	await items.getByLabel("Rate").fill(rate);
}

async function saveAndSubmit(page: Page) {
	await page.getByRole("button", { name: "Save" }).click();
	await expect(page.getByRole("status")).toContainText("Saved");
	await page.getByRole("button", { name: "Submit" }).click();
}

test("a receipt takes a landed cost; a sales order is picked, delivered and shipped", async ({
	page,
	request,
}) => {
	await newAdmin(page, request);
	await createMaster(page, "/desk/supplier", "Supplier Name", "Acme Supplies");
	await createMaster(page, "/desk/customer", "Customer Name", "Ada Retail");
	await createMaster(page, "/desk/item", "Item Code", "WIDGET-1");

	// Receive 10 at 50, then add 20 of freight to them.
	await page.goto("/desk/purchase-receipt");
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/purchase-receipt\/MAT-PRE-\d{4}-00001$/);
	await choose(page, "Supplier", "Acme Supplies");
	await itemRow(page, "10", "50");
	await saveAndSubmit(page);
	await expect(page.getByText("To Bill", { exact: true }).first()).toBeVisible();
	await page.getByRole("button", { name: "Create Landed Cost Voucher" }).click();
	await expect(page).toHaveURL(/\/desk\/landed-cost-voucher\/MAT-LCV-\d{4}-00001$/);
	await page.getByRole("button", { name: "Add Row" }).nth(2).click();
	const charges = page.getByRole("table", { name: "Taxes and Charges" });
	await choose(page, "Expense Account", "Expenses Included In Valuation", charges);
	await charges.getByLabel("Amount").fill("20");
	await saveAndSubmit(page);
	await expect(page.getByText("Submitted", { exact: true }).first()).toBeVisible();
	// Submitted rows are read-only text: all 20 went onto the 10 still in stock.
	await expect(page.getByRole("table", { name: "Purchase Receipt Items" })).toContainText("20");

	// A sales order of 4, picked from Stores, delivered from the pick list and shipped.
	await page.goto("/desk/sales-order");
	await page.getByRole("button", { name: "Create", exact: true }).click();
	await expect(page).toHaveURL(/\/desk\/sales-order\/SAL-ORD-\d{4}-00001$/);
	await choose(page, "Customer", "Ada Retail");
	await itemRow(page, "4", "100");
	await saveAndSubmit(page);
	await page.getByRole("button", { name: "Create Pick List" }).click();
	await expect(page).toHaveURL(/\/desk\/pick-list\/STO-PICK-\d{4}-00001$/);
	await expect(
		page.getByRole("table", { name: "Item Locations" }).getByLabel("Qty", { exact: true }),
	).toHaveValue("4");
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("Open", { exact: true }).first()).toBeVisible();
	const pickList = page.url();

	await page.getByRole("button", { name: "Create Delivery Note" }).click();
	await expect(page).toHaveURL(/\/desk\/delivery-note\/MAT-DN-\d{4}-00001$/);
	await page.getByRole("button", { name: "Submit" }).click();
	await expect(page.getByText("To Bill", { exact: true }).first()).toBeVisible();
	const note = page.url();
	await page.goto(pickList);
	await expect(page.getByText("Completed", { exact: true }).first()).toBeVisible();

	await page.goto(note);
	await page.getByRole("button", { name: "Create Shipment" }).click();
	await expect(page).toHaveURL(/\/desk\/shipment\/SHIPMENT-\d{4}-00001$/);
	await expect(page.getByLabel("Value of Goods", { exact: true })).toHaveValue("400");
	await page.getByLabel("Pickup Address", { exact: true }).fill("1 Dock Road");
	await page.getByLabel("Pickup Contact", { exact: true }).fill("Dock Office");
	await page.getByLabel("Delivery Address", { exact: true }).fill("2 Market Street");
	await page.getByLabel("Description of Content", { exact: true }).fill("Widgets");
	await page.getByRole("button", { name: "Add Row" }).nth(1).click();
	const parcels = page.getByRole("table", { name: "Shipment Parcels" });
	await parcels.getByLabel("Length (cm)").fill("30");
	await parcels.getByLabel("Width (cm)").fill("20");
	await parcels.getByLabel("Height (cm)").fill("10");
	await parcels.getByLabel("Weight (kg)").fill("4");
	await saveAndSubmit(page);
	await page.getByRole("button", { name: "Book", exact: true }).click();
	await page.getByPlaceholder("AWB Number").fill("AWB-1");
	await page.getByRole("button", { name: "Book Shipment" }).click();
	await expect(page.getByText("Booked", { exact: true }).first()).toBeVisible();
	await expect(page.getByLabel("AWB Number", { exact: true })).toHaveValue("AWB-1");
});
