import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn } from "typeorm";
import { Company } from "../../company/entities/company.entity";

// The company's preferences (user decision, 2026-11-12). A company without a row has the defaults.
@Entity("company_preferences")
export class CompanyPreferences {
	@PrimaryColumn({ type: "uuid" })
	companyId!: string;

	@OneToOne(() => Company, { onDelete: "CASCADE" })
	@JoinColumn({ name: "companyId" })
	company?: Company;

	// Manual or Currency Exchange.
	@Column({ default: "Manual" })
	exchangeRateSource!: string;

	@Column({ default: true })
	enforceCreditLimit!: boolean;
}
