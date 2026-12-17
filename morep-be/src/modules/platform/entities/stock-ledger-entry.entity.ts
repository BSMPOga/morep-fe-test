import Decimal from "decimal.js";
import {
	Column,
	CreateDateColumn,
	Entity,
	Index,
	JoinColumn,
	ManyToOne,
	PrimaryGeneratedColumn,
} from "typeorm";
import { moneyColumn } from "../../../core/money";
import { Batch, Item, Warehouse } from "../../setup/entities/masters.entity";

// Append-only. A database trigger rejects UPDATE and DELETE (see migrations).
// actualQty is signed: positive for receipts, negative for issues.
@Entity("stock_ledger_entries")
@Index("IDX_stock_ledger_companyId", ["companyId"])
@Index("IDX_stock_ledger_company_item_warehouse", ["companyId", "itemId", "warehouseId"])
@Index("IDX_stock_ledger_voucherNo", ["voucherNo"])
export class StockLedgerEntry {
	@PrimaryGeneratedColumn("increment", { type: "bigint" })
	id!: string;

	@Column({ type: "uuid" })
	companyId!: string;

	@Column({ type: "uuid" })
	itemId!: string;

	@ManyToOne(() => Item, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "itemId" })
	item?: Item;

	@Column({ type: "uuid" })
	warehouseId!: string;

	@ManyToOne(() => Warehouse, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "warehouseId" })
	warehouse?: Warehouse;

	@Column()
	voucherNo!: string;

	@Column()
	voucherType!: string;

	@Column({ type: "date" })
	postingDate!: string;

	@Column({ ...moneyColumn })
	actualQty!: Decimal;

	@Column({ ...moneyColumn })
	incomingRate!: Decimal;

	@Column({ ...moneyColumn })
	valuationRate!: Decimal;

	@Column({ ...moneyColumn })
	stockValueDifference!: Decimal;

	@Column({ ...moneyColumn })
	qtyAfter!: Decimal;

	@Column({ ...moneyColumn })
	valueAfter!: Decimal;

	@Column({ default: false })
	isReversal!: boolean;

	@Column({ type: "uuid", nullable: true })
	batchId!: string | null;

	@ManyToOne(() => Batch, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "batchId" })
	batch?: Batch;

	// The serial numbers this row moved (names).
	@Column({ type: "text", array: true, nullable: true })
	serialNos!: string[] | null;

	// For a reversal row: the id of the row it cancels.
	@Column({ type: "bigint", nullable: true })
	reversesId!: string | null;

	// A value-only row (no quantity, a landed cost): the receipt row whose FIFO layer it revalues.
	@Column({ type: "bigint", nullable: true })
	adjustsId!: string | null;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
