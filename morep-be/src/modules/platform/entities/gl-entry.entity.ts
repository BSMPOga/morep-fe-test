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
import { Account, CostCenter, Customer, Supplier } from "../../setup/entities/masters.entity";

// Append-only. A database trigger rejects UPDATE and DELETE (see migrations).
@Entity("gl_entries")
export class GlEntry {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Index("IDX_gl_entries_companyId")
	@Column({ type: "uuid" })
	companyId!: string;

	@Index("IDX_gl_entries_voucherNo")
	@Column()
	voucherNo!: string;

	@Column()
	voucherType!: string;

	@Column({ type: "uuid" })
	accountId!: string;

	@ManyToOne(() => Account, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "accountId" })
	account?: Account;

	@Column({ type: "uuid", nullable: true })
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	// The party of a payable row, so supplier balances can be read from the ledger.
	@Column({ type: "uuid", nullable: true })
	supplierId!: string | null;

	@ManyToOne(() => Supplier, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "supplierId" })
	supplier?: Supplier;

	// The party of a receivable row.
	@Column({ type: "uuid", nullable: true })
	customerId!: string | null;

	@ManyToOne(() => Customer, { onDelete: "RESTRICT" })
	@JoinColumn({ name: "customerId" })
	customer?: Customer;

	// The invoice a payable row belongs to: the invoice itself, or the original one for a debit note.
	// The project this row is for (an accounting dimension).
	@Column({ type: "uuid", nullable: true })
	projectId!: string | null;

	@Column({ type: "varchar", nullable: true })
	againstVoucherType!: string | null;

	@Column({ type: "varchar", nullable: true })
	againstVoucherNo!: string | null;

	@Column({ type: "date" })
	postingDate!: string;

	@Column({ ...moneyColumn })
	debit!: Decimal;

	@Column({ ...moneyColumn })
	credit!: Decimal;

	@Column({ length: 3 })
	currency!: string;

	@Column({ default: false })
	isReversal!: boolean;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
