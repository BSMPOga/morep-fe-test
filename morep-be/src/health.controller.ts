import { Controller, Get } from "@nestjs/common";
import { type Health, healthSchema } from "./shared";

@Controller("health")
export class HealthController {
	@Get()
	check(): Health {
		return healthSchema.parse({ status: "ok" });
	}
}
