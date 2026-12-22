import { Controller, Get, Header, HttpStatus, Res } from "@nestjs/common";
import { Response } from "express";

import { HealthService } from "./health.service";

export type HealthResponse = {
	readonly status: "ok" | "error";
	readonly version: string;
};

// Public on purpose (CI smoke test, post-deploy check): no JwtAuthGuard, no CsrfGuard
@Controller("health")
export class HealthController {
	constructor(private readonly healthService: HealthService) {}

	@Get()
	@Header("Cache-Control", "no-store")
	async getHealth(@Res({ passthrough: true }) response: Response): Promise<HealthResponse> {
		const { ok } = await this.healthService.check();
		const version = this.healthService.version;

		if (!ok) {
			response.status(HttpStatus.SERVICE_UNAVAILABLE);

			return { status: "error", version };
		}

		return { status: "ok", version };
	}
}
