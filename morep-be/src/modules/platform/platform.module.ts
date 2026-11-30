import { Module } from "@nestjs/common";
import { PartyLedgerService } from "./party-ledger.service";
import { TypeOrmModule } from "@nestjs/typeorm";
import { NamingSeriesModule } from "../naming-series/naming-series.module";
import { AuditService } from "./audit.service";
import { AuditLog } from "./entities/audit-log.entity";
import { Document } from "./entities/document.entity";
import { GlEntry } from "./entities/gl-entry.entity";
import { StockLedgerEntry } from "./entities/stock-ledger-entry.entity";
import { DocumentLifecycleService } from "./document-lifecycle.service";
import { GlLedgerService } from "./gl-ledger.service";
import { StockLedgerService } from "./stock-ledger.service";

// Shared engines: ledgers, document lifecycle and audit log. Business modules import this one.
@Module({
	imports: [TypeOrmModule.forFeature([GlEntry, StockLedgerEntry, AuditLog, Document]), NamingSeriesModule],
	providers: [
		GlLedgerService,
		StockLedgerService,
		AuditService,
		DocumentLifecycleService,
		PartyLedgerService,
	],
	exports: [GlLedgerService, StockLedgerService, AuditService, DocumentLifecycleService, PartyLedgerService],
})
export class PlatformModule {}
