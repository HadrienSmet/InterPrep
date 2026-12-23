import { Injectable } from "@nestjs/common";
import * as fs from "fs";
import * as path from "path";

export type HealthResponse = {
	readonly status: "ok";
	readonly version: string;
};

const UNKNOWN_VERSION = "unknown";
const GIT_SHA_PATTERN = /^[0-9a-f]{7,40}$/;

// build-info.json is written by the deploy workflow at the bundle root, which is the site's working directory.
// Resolved from process.cwd() and not __dirname, whose depth differs between dist/ and dist/src/.
const readBuildVersion = (): string => {
	try {
		const content = fs.readFileSync(path.join(process.cwd(), "build-info.json"), "utf8");
		const buildInfo: unknown = JSON.parse(content);
		if (typeof buildInfo !== "object" || buildInfo === null || !("sha" in buildInfo)) return UNKNOWN_VERSION;

		const { sha } = buildInfo;
		// Only a git SHA is ever exposed by this public route, never arbitrary file content.
		return typeof sha === "string" && GIT_SHA_PATTERN.test(sha) ? sha : UNKNOWN_VERSION;
	} catch {
		return UNKNOWN_VERSION;
	}
};

@Injectable()
export class HealthService {
	private readonly version: string = readBuildVersion();

	getHealth(): HealthResponse {
		return { status: "ok", version: this.version };
	}
}
