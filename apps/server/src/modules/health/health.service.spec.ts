import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { HealthService } from "./health.service";

describe("HealthService", () => {
	let workingDirectory: string;

	const writeBuildInfo = (content: string) => {
		fs.writeFileSync(path.join(workingDirectory, "build-info.json"), content);
	};

	beforeEach(() => {
		workingDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "health-"));
		jest.spyOn(process, "cwd").mockReturnValue(workingDirectory);
	});

	afterEach(() => {
		jest.restoreAllMocks();
		fs.rmSync(workingDirectory, { recursive: true, force: true });
	});

	it("returns the sha of build-info.json in the working directory", () => {
		writeBuildInfo(JSON.stringify({ sha: "0123456789abcdef0123456789abcdef01234567", builtAt: "2026-12-23T10:00:00Z" }));

		expect(new HealthService().getHealth()).toEqual({ status: "ok", version: "0123456789abcdef0123456789abcdef01234567" });
	});

	it("returns exactly the status and version keys, never other build-info fields", () => {
		writeBuildInfo(JSON.stringify({ sha: "abc1234", builtAt: "2026-12-23T10:00:00Z", secret: "x" }));

		expect(Object.keys(new HealthService().getHealth()).sort()).toEqual(["status", "version"]);
	});

	it("returns unknown when the file is missing", () => {
		expect(new HealthService().getHealth()).toEqual({ status: "ok", version: "unknown" });
	});

	it("returns unknown when the file is not valid JSON", () => {
		writeBuildInfo("{ not json");

		expect(new HealthService().getHealth().version).toBe("unknown");
	});

	it.each([
		["not a string", JSON.stringify({ sha: 1234567 })],
		["empty", JSON.stringify({ sha: "" })],
		["missing", JSON.stringify({ builtAt: "x" })],
		["not a git sha", JSON.stringify({ sha: "<script>alert(1)</script>" })],
		["a JSON null", "null"],
	])("returns unknown when sha is %s", (_label, content) => {
		writeBuildInfo(content);

		expect(new HealthService().getHealth().version).toBe("unknown");
	});

	it("reads the file once, at construction", () => {
		writeBuildInfo(JSON.stringify({ sha: "abc1234" }));
		const readFileSyncSpy = jest.spyOn(fs, "readFileSync");

		const service = new HealthService();
		service.getHealth();
		service.getHealth();

		expect(readFileSyncSpy).toHaveBeenCalledTimes(1);
	});
});
