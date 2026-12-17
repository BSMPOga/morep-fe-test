import { Body, Controller, Get, Param, Put, UseGuards } from "@nestjs/common";
import { ClsService } from "nestjs-cls";
import { AuthGuard } from "../../common/auth.guard";
import { PermissionsGuard } from "../../common/permissions.guard";
import { RequirePermission } from "../../common/require-permission.decorator";
import { ZodPipe } from "../../pipes/zod-validation.pipe";
import { formCustomizationSchema, type FormCustomization } from "../../shared";
import { CUSTOMIZABLE } from "./customization-rules";
import { CustomizationService } from "./customization.service";

// What forms need to show custom fields and custom DocTypes (any signed-in user), and Customize Form (core). Custom
// fields and custom DocTypes themselves are the masters "Custom Field" and "Custom DocType".
@Controller("customization")
@UseGuards(AuthGuard, PermissionsGuard)
export class CustomizationController {
	constructor(
		private readonly cls: ClsService,
		private readonly customization: CustomizationService,
	) {}

	@Get("customizable")
	customizable() {
		return CUSTOMIZABLE;
	}

	@Get("doctypes")
	doctypes() {
		return this.customization.doctypes(this.companyId());
	}

	@Get("meta/:doctype")
	meta(@Param("doctype") doctype: string) {
		return this.customization.meta(this.companyId(), doctype);
	}

	@Put("forms/:doctype")
	@RequirePermission("core", "write")
	setForm(
		@Param("doctype") doctype: string,
		@Body(new ZodPipe(formCustomizationSchema)) body: FormCustomization,
	) {
		return this.customization.setForm(this.companyId(), doctype, body);
	}

	private companyId() {
		return this.cls.get<string>("companyId");
	}
}
