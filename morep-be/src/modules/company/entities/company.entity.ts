import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { Account, CostCenter } from "../../setup/entities/masters.entity";

const nullable = { type: "varchar", nullable: true } as const;
const linkId = { type: "uuid", nullable: true } as const;
const restrict = { onDelete: "RESTRICT" } as const;

@Entity("companies")
export class Company {
	@PrimaryGeneratedColumn("uuid")
	id!: string;

	@Column({ unique: true })
	name!: string;

	@Column({ length: 2 })
	country!: string;

	@Column({ length: 3 })
	currency!: string;

	@Column({ default: "free" })
	plan!: string;

	// The parent company, or null for a top-level company (docs/modules/multi-company.md).
	@Column(linkId)
	parentCompanyId!: string | null;

	@ManyToOne(() => Company, restrict)
	@JoinColumn({ name: "parentCompanyId" })
	parentCompany?: Company;

	// Resources switched off for this company. Permission checks refuse them.
	@Column({ type: "text", array: true, default: () => "'{}'" })
	disabledModules!: string[];

	// Initials of the company name, as ERPNext keeps them. Shown on the company form.
	@Column({ length: 10, default: "" })
	abbr!: string;

	@Column(nullable)
	taxId!: string | null;

	@Column(nullable)
	phone!: string | null;

	@Column(nullable)
	email!: string | null;

	@Column(nullable)
	website!: string | null;

	@Column(linkId)
	costCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "costCenterId" })
	costCenter?: CostCenter;

	@Column(linkId)
	roundOffCostCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "roundOffCostCenterId" })
	roundOffCostCenter?: CostCenter;

	@Column(linkId)
	defaultBankAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultBankAccountId" })
	defaultBankAccount?: Account;

	@Column(linkId)
	defaultCashAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultCashAccountId" })
	defaultCashAccount?: Account;

	@Column(linkId)
	defaultReceivableAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultReceivableAccountId" })
	defaultReceivableAccount?: Account;

	@Column(linkId)
	defaultPayableAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultPayableAccountId" })
	defaultPayableAccount?: Account;

	@Column(linkId)
	defaultIncomeAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultIncomeAccountId" })
	defaultIncomeAccount?: Account;

	@Column(linkId)
	defaultExpenseAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultExpenseAccountId" })
	defaultExpenseAccount?: Account;

	@Column(linkId)
	defaultInventoryAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultInventoryAccountId" })
	defaultInventoryAccount?: Account;

	@Column(linkId)
	stockAdjustmentAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "stockAdjustmentAccountId" })
	stockAdjustmentAccount?: Account;

	@Column(linkId)
	stockReceivedButNotBilledId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "stockReceivedButNotBilledId" })
	stockReceivedButNotBilled?: Account;

	@Column(linkId)
	roundOffAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "roundOffAccountId" })
	roundOffAccount?: Account;

	@Column(linkId)
	writeOffAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "writeOffAccountId" })
	writeOffAccount?: Account;

	@Column(linkId)
	exchangeGainLossAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "exchangeGainLossAccountId" })
	exchangeGainLossAccount?: Account;

	@Column(linkId)
	accumulatedDepreciationAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "accumulatedDepreciationAccountId" })
	accumulatedDepreciationAccount?: Account;

	@Column(linkId)
	depreciationExpenseAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "depreciationExpenseAccountId" })
	depreciationExpenseAccount?: Account;

	// Gain/Loss on Asset Disposal.
	@Column(linkId)
	disposalAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "disposalAccountId" })
	disposalAccount?: Account;

	@Column(linkId)
	depreciationCostCenterId!: string | null;

	@ManyToOne(() => CostCenter, restrict)
	@JoinColumn({ name: "depreciationCostCenterId" })
	depreciationCostCenter?: CostCenter;

	// Capital Work in Progress, for asset categories that use it.
	@Column(linkId)
	capitalWorkInProgressAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "capitalWorkInProgressAccountId" })
	capitalWorkInProgressAccount?: Account;

	// Credited by purchase receipts of fixed assets until they are invoiced.
	@Column(linkId)
	assetReceivedButNotBilledId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "assetReceivedButNotBilledId" })
	assetReceivedButNotBilled?: Account;

	// Credited with a manufacture's operating cost.
	@Column(linkId)
	defaultOperatingCostAccountId!: string | null;

	@ManyToOne(() => Account, restrict)
	@JoinColumn({ name: "defaultOperatingCostAccountId" })
	defaultOperatingCostAccount?: Account;

	@CreateDateColumn({ type: "timestamptz" })
	createdAt!: Date;
}
