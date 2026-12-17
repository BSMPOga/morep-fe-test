import { Module } from "@nestjs/common";
import { SetupModule } from "../setup/setup.module";
import { TransactionsService } from "./transactions.service";

// What buying and selling documents share: checks, storage helpers and GL line composition.
@Module({
	imports: [SetupModule],
	providers: [TransactionsService],
	exports: [TransactionsService],
})
export class TransactionsModule {}
