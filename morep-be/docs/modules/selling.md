# Selling

Quotation, Sales Order and Sales Invoice (with credit notes), price-discount Pricing Rules, Currency Exchange rates,
the customer fields selling needs, and the company's preferences for order approval, exchange rates and credit limits.
Delivery notes come in `stock`; payments in `accounts`.

Reference: `erpnext/selling/doctype/{quotation,sales_order,customer,selling_settings}`,
`erpnext/accounts/doctype/{sales_invoice,pricing_rule}` (and `sales_invoice/services/gl_composer.py`),
`erpnext/setup/doctype/{customer_group,currency_exchange}`, `erpnext/controllers/selling_controller.py`,
`erpnext/accounts/doctype/pricing_rule/utils.py`, `erpnext/selling/doctype/customer/customer.py` (credit limits).

User decisions (2026-11-12): sales order approval, exchange-rate source and credit-limit enforcement are company
preferences an admin or manager sets (defaults: no approval, manual rates, credit limits enforced). Pricing rules give
price discounts only. Credit notes are in scope.

## Model

As in buying: each document is a row in `documents` plus a typed header with the same id, item and tax child tables,
and every link a foreign key. The totals engine is the shared `computeTotals`. Selling taxes have no category and do
not deduct.

| Doctype       | Header table     | Children                                     | Series                                              |
| ------------- | ---------------- | -------------------------------------------- | --------------------------------------------------- |
| Quotation     | `quotations`     | `quotation_items`, `quotation_taxes`         | `SAL-QTN-YYYY-#####`                                |
| Sales Order   | `sales_orders`   | `sales_order_items`, `sales_order_taxes`     | `SAL-ORD-YYYY-#####`                                |
| Sales Invoice | `sales_invoices` | `sales_invoice_items`, `sales_invoice_taxes` | `ACC-SINV-YYYY-#####` (credit note `ACC-SINV-RET-`) |

Common header: `customerId`, the date (`transactionDate`; `postingDate` and `dueDate` on an invoice), `currency`,
`conversionRate`, `sellingPriceListId`, `setWarehouseId`, `taxesAndChargesTemplateId` (a Sales Taxes and Charges
Template), `ignorePricingRule`, `disableRoundedTotal`, `remarks`, and the stored totals (as in buying, without
added/deducted).

Item rows: `itemId`, `qty`, `uomId`, `conversionFactor`, `priceListRate`, `discountPercentage`, `discountAmount`,
`rate`, `pricingRuleId`, `itemTaxTemplateId`, `warehouseId`, `costCenterId`, `description`, and the computed amounts.

- **Quotation:** `validTill`; status Draft, Open, Ordered, Partially Ordered, Expired, Cancelled.
- **Sales Order:** `deliveryDate` (header and rows), `approvalState`, `onHold`, `closed`, `perDelivered`, `perBilled`;
  rows link `quotationItemId` and keep `deliveredQty` (stock units) and `billedAmount`.
- **Sales Invoice:** `updateStock`, `isReturn`, `returnAgainstId`, `debitToId` (the receivable account),
  `outstandingAmount`; rows have `incomeAccountId`, `expenseAccountId` (Cost of Goods Sold, when stock is delivered),
  link `salesOrderItemId` and `returnAgainstItemId`, and keep `returnedQty` and `incomingRate` (what stock cost when
  this invoice delivered it, for credit notes).

Masters:

- **Customer** gains `customerGroupId`, `receivableAccountId`, `creditLimit`, `bypassCreditLimitCheck`.
- **Customer Group** (tree, `selling`), with `creditLimit`; seeded as ERPNext does: All Customer Groups with
  Commercial, Government, Individual, Non Profit.
- **Pricing Rule** (`selling`): `title` (the name), `applyOn` (Item Code or Item Group) with a child table of items or
  item groups, `applicableFor` (anyone, a Customer, a Customer Group) with `customerId` / `customerGroupId`, `minQty`,
  `maxQty` (0 = no limit), `validFrom`, `validUpto`, `priority`, `rateOrDiscount` (Rate, Discount Percentage, Discount
  Amount) with `rate`, `discountPercentage` or `discountAmount`, `disabled`.
- **Currency Exchange** (`accounts`): `date`, `fromCurrency`, `toCurrency`, `exchangeRate`, `forBuying`,
  `forSelling`; named `date-from-to`.
- **Preferences** (one per company): `salesOrderApproval` (`None`, `Always`, `Above Amount`) and
  `salesOrderApprovalAmount`, `exchangeRateSource` (`Manual`, `Currency Exchange`), `enforceCreditLimit`.

`gl_entries` gains `customerId`.

## Rules

Shared with buying (now one implementation in `src/modules/transactions/`): the party exists and is enabled; items
exist, are enabled and are sales items (purchase items in buying); quantities are not zero (negative only on a
return); the UOM is one of the item's; a stock item needs a warehouse on a sales order and on an invoice that updates
stock; currency and exchange rate; tax rows; links to the previous document (same customer, currency, item, submitted,
order not on hold or closed); the same rate as the order; no billing or delivery beyond the order.

- **Exchange rate.** With the `Currency Exchange` preference, a foreign-currency document without a rate takes the
  latest Currency Exchange rate for that pair on or before its date (for buying or selling); none found is refused.
  With `Manual`, the rate must be typed. Both sides use it.
- **Price list rate.** A row without a list rate takes the item's price in the document's price list (in that UOM,
  else its stock UOM price × the UOM's factor).
- **Pricing rules** (unless `ignorePricingRule`): for each row, the enabled rules for its item (or one of its item
  group's ancestors) whose customer condition matches, whose dates include the document date and whose quantity range
  includes the row's stock quantity. The highest priority wins; two at the same priority are refused ("Multiple
  pricing rules apply"). The rule sets the rate (Rate), or the discount percentage or amount off the list rate. The
  row records the rule. Without a rule, a typed rate stays.
- **Rate.** `rate = priceListRate × (1 − discount%) − discountAmount` when not typed.
- **Accounts on an invoice.** The receivable is the customer's, else the company default (a Receivable ledger).
  Income: the row's, else the company default income account. Cost of Goods Sold: the company default expense
  account, used when the invoice updates stock.
- **Credit limit** (when enforced): the customer's limit, else its group's. On submitting a sales order (unless the
  customer bypasses the check) or an invoice not made from an order, the customer's receivable balance in the GL, plus
  the unbilled part of their submitted orders, plus this document, must not exceed it: "Credit limit crossed for
  customer X: outstanding Y, limit Z".
- **Sales order approval.** `None`: submit directly. `Always`: request approval, a manager approves (submits) or
  rejects. `Above Amount`: as Always when the base grand total is above the amount, else submit directly.
- **Credit note:** as buying's debit note: negative quantities, against a submitted invoice of the same customer, not
  more than is left to return per row; reduces the original's outstanding.

## States

- Quotation: Draft; Open; Ordered (all rows on submitted orders) / Partially Ordered; Expired (past `validTill`);
  Cancelled.
- Sales Order: Draft / Pending Approval / Rejected; On Hold; Closed; Completed; To Deliver and Bill; To Bill
  (delivered); To Deliver (billed); Cancelled. Delivered % counts stock items only.
- Sales Invoice: Draft; Return; Credit Note Issued; Paid; Overdue; Unpaid; Cancelled.

Mappings: Quotation → Sales Order; Sales Order → Sales Invoice (what is left to bill); Sales Invoice → Credit Note.

## Ledger effects (Sales Invoice)

| Line                            | Account                               | Side   | Amount                        |
| ------------------------------- | ------------------------------------- | ------ | ----------------------------- |
| Customer                        | receivable, with customer and invoice | Debit  | base rounded (or grand) total |
| Item                            | income account                        | Credit | base net amount               |
| Tax                             | tax account head                      | Credit | base tax amount               |
| Rounding                        | Round Off                             | Credit | rounding adjustment           |
| Stock delivered (updates stock) | Cost of Goods Sold / inventory        | Dr/Cr  | the stock ledger value (FIFO) |

Worked example: 2 × 600 of PEN from Stores (bought earlier at 400 each), VAT 5% On Net Total, updating stock:

| Account            | Debit | Credit |
| ------------------ | ----- | ------ |
| Debtors            | 1260  |        |
| Sales              |       | 1200   |
| VAT                |       | 60     |
| Cost of Goods Sold | 800   |        |
| Stock In Hand      |       | 800    |

A credit note returning stock receives it at the cost the invoice delivered it (`incomingRate`).

## API

The document routes as in buying, plus `request-approval`, `approve`, `reject`, `hold`, `resume`, `close`, `reopen`
for Sales Order, and `POST /documents/:target/from/:source/:name` for the mappings. Also:

| Method  | Path                      | Permission                                                                                         |
| ------- | ------------------------- | -------------------------------------------------------------------------------------------------- |
| GET/PUT | `/preferences`            | read: signed in; change: `approve` on selling (approval, credit limit) or accounts (exchange rate) |
| GET     | `/currency-exchange/rate` | signed in (`from`, `to`, `date`, `side`)                                                           |
| GET     | `/selling/item-details`   | selling or accounts read                                                                           |

Masters: Customer Group, Pricing Rule, Currency Exchange through `/masters`. Permissions: Quotation and Sales Order are
`selling`, Sales Invoice `accounts`. Default roles: Sales User gets selling read/create/write/submit/cancel/delete and
accounts read; Sales Manager and Accounts Manager get `approve`.

## Screens

Selling in the module rail: Quotation, Sales Order, Sales Invoice (also under Accounts), Customer, Customer Group,
Pricing Rule. A Preferences page under Setup. Currency Exchange under Accounts. Document forms as in buying.

## Acceptance scenarios

Status codes follow the API error standard: a refused business rule is 400, a malformed request 422, success 200.

1. **Quotation to order.** A quotation for 10 × 50 is submitted (Open); an order made from it for all 10 is
   submitted; the quotation is Ordered. A quotation past its valid-till date is Expired.
2. **Approval preference.** With `None` an order submits directly. With `Always`, submit is refused, request approval
   then a Sales Manager approves; a Sales User cannot approve. With `Above Amount` 1,000: an order of 500 submits
   directly, one of 1,500 needs approval. A Sales User cannot change preferences (403); a Sales Manager can.
3. **Invoice from an order.** An invoice for 4 of an order of 10 × 50: GL Debtors debit 200 (customer, invoice),
   Sales credit 200 (cost center Main); the order is 40% billed; over-billing and a different rate are refused;
   cancelling restores it.
4. **Invoice updating stock.** The worked example's GL rows and a stock issue of 2 at FIFO; the order's delivered
   quantity follows; cancel reverses both ledgers.
5. **Credit note.** Against a 5 × 100 invoice that updated stock, returning 2: GL Debtors credit 200, Sales debit 200,
   Stock In Hand debit and Cost of Goods Sold credit at the delivered cost; stock comes back; the original's
   outstanding is 300; returning 4 more is refused.
6. **Pricing rules.** List rate 50. A 10% rule on the item's group for everyone (priority 1, minimum quantity 5)
   and a fixed rate 42 for one customer (priority 2): that customer's 10 units get rate 42 and that rule; another
   customer's 10 units get discount 10% and rate 45; 2 units (below the minimum) get the list rate 50 and no rule; a
   second rule at the same priority is refused; `ignorePricingRule` keeps a typed rate.
7. **Exchange rates.** With `Manual`, a USD invoice without a rate is refused. With `Currency Exchange` and a rate
   1,500 for USD→NGN dated before the invoice, the invoice fills 1,500; a later-dated rate is not used; no rate is
   refused. A purchase invoice fills its rate the same way.
8. **Credit limit.** A customer with limit 1,000: an invoice of 800 submits; another of 300 is refused; with the
   preference off it submits. A sales order counts the unbilled part of earlier orders; bypass on the customer skips
   the order check. A group limit applies when the customer has none.
9. **Rounding and currency.** A service at 10.33 posts Debtors 10, Sales 10.33, Round Off debit 0.33 (rounding
   adjustment −0.33).
10. **Validations.** A non-sales item, a stock item without a warehouse on an order, a delivery date before the order
    date, a disabled customer, and a group customer group are refused (400); a malformed body is 422.
11. **Hold and close.** As in buying for sales orders.
12. **Permissions.** A Sales User cannot create a sales invoice (403); an Accounts User can.
13. **Isolation.** Company B gets 404 for A's quotations, orders and invoices, cannot use A's customer, item, pricing
    rule or exchange rate, and A's pricing rules never apply to B.
14. **Seeds.** Registration seeds the customer groups.

## Deviations

- **Preferences instead of Selling Settings and Accounts Settings,** limited to the three the user asked for
  (approval, exchange rate source, credit limits). Other ERPNext settings use their defaults.
- **Approval is built in,** as in buying, configured by the preference.
- **Pricing rules give price discounts only** (no product/free-item rules, margins, price-list or territory
  conditions, buying-side rules, coupon codes); same-priority ties are refused.
- **No territory or sales partner** on customers and documents; no Lead/Opportunity (CRM deferred).
- **One inventory account** as in buying; a credit note receives stock at the cost the invoice delivered it.
- **Deferred:** delivery notes (stock), payments and payment terms (accounts), quotation "Lost", blanket orders,
  drop shipping, POS, loyalty, commissions, discount accounting, inter-company invoices.
