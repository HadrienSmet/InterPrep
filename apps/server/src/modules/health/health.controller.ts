import { Controller, Get } from "@nestjs/common";

import { HealthResponse, HealthService } from "./health.service";

// Unauthenticated on purpose (deploy and smoke workflows): no guard, no CSRF header, no DB access.
@Controller("health")
export class HealthController {
	constructor(private readonly healthService: HealthService) {}

	@Get()
	getHealth(): HealthResponse {
		return this.healthService.getHealth();
	}
}
