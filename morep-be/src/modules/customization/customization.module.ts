import { Global, Module } from "@nestjs/common";
import { CustomizationController } from "./customization.controller";
import { CustomizationService } from "./customization.service";

// Custom fields, Customize Form and custom DocTypes (docs/modules/customization.md). Global: the masters and the
// document routes clean custom values through it.
@Global()
@Module({
	controllers: [CustomizationController],
	providers: [CustomizationService],
	exports: [CustomizationService],
})
export class CustomizationModule {}
