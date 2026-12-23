// Rotates the server secrets of the staging and production sites through the alwaysdata API
// (docs/deployment.md "Rotating secrets"). Started by rotate-secrets.sh, which reads the API token without echo.
// - JWT_SECRET / JWT_REFRESH_SECRET: new random values, one pair per site.
// - PostgreSQL user(s) of DATABASE_URL: new password (PATCH /database/user/<id>/), DATABASE_URL of every site using it
//   updated, then the GitHub environment secret MIGRATE_DATABASE_URL rewritten (gh, value on stdin).
// - Redis password (from REDIS_URL): replaced wherever it appears in the redis service (command, environment, health
//   check) and in the site environments; skipped with a warning when the service does not hold it (config file).
// Values are never printed: only names, counts and statuses. Nothing is written before the owner types "rotate".
// Env: ALWAYSDATA_API_TOKEN (required), REPO (default HadrienSmet/InterPrep), ALWAYSDATA_API_BASE and GH (tests only).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline/promises";

const ACCOUNT = "leonor-app-api";
const REPO = process.env.REPO ?? "HadrienSmet/InterPrep";
const API = process.env.ALWAYSDATA_API_BASE ?? "https://api.alwaysdata.com/v1";
const GH = process.env.GH ?? "gh";
const TUNNEL_PORT = "15432";
const ENVIRONMENTS = ["staging", "production"];
const DRY_RUN = process.argv.includes("--dry-run");

const token = process.env.ALWAYSDATA_API_TOKEN;
delete process.env.ALWAYSDATA_API_TOKEN;
if (!token) fail("ALWAYSDATA_API_TOKEN is not set");
const authorization = `Basic ${Buffer.from(`${token} account=${ACCOUNT}:`).toString("base64")}`;

function fail(message) {
	console.error(`error: ${message}`);
	process.exit(1);
}

async function api(method, path, body) {
	const response = await fetch(`${API}/${path}`, {
		method,
		headers: { authorization, ...(body ? { "content-type": "application/json" } : {}) },
		body: body ? JSON.stringify(body) : undefined,
	});
	// The body may echo submitted values: never print it
	if (!response.ok) throw new Error(`${method} ${path} → HTTP ${response.status}`);
	const text = await response.text();
	return text ? JSON.parse(text) : null;
}

// GH may be a .mjs stand-in (tests)
const gh = (args, input) => execFileSync(
	GH.endsWith(".mjs") ? process.execPath : GH,
	GH.endsWith(".mjs") ? [GH, ...args] : args,
	{ input, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] },
).trim();

/** "KEY=value" lines; other lines (comments, blanks) are kept as they are. */
const parseEnvironment = (text) => (text ?? "").split(/\r?\n/).map((line) => {
	const index = line.indexOf("=");
	return index > 0 && !line.trimStart().startsWith("#")
		? { key: line.slice(0, index).trim(), value: line.slice(index + 1), raw: null }
		: { key: null, value: null, raw: line };
});
const serializeEnvironment = (lines) => lines.map((l) => (l.key === null ? l.raw : `${l.key}=${l.value}`)).join("\n");
const getVar = (lines, key) => lines.find((l) => l.key === key)?.value?.trim().replace(/^"(.*)"$/, "$1");
const setVar = (lines, key, value) => {
	const line = lines.find((l) => l.key === key);
	if (line) line.value = value;
	else lines.push({ key, value, raw: null });
};
const replaceAll = (text, secret, next) => (text && secret ? text.split(secret).join(next) : text);
/** Replaces both the plain and the URL-encoded form of a secret. */
const replaceSecret = (text, secret, next) => replaceAll(replaceAll(text, secret, next), encodeURIComponent(secret), next);
const contains = (text, secret) => Boolean(text && secret && (text.includes(secret) || text.includes(encodeURIComponent(secret))));
const newSecret = (bytes) => randomBytes(bytes).toString("hex");

async function main() {
	// 1. Read everything (no write)
	const sites = [];
	for (const environment of ENVIRONMENTS) {
		const id = gh(["variable", "get", "ALWAYSDATA_SITE_ID", "--env", environment, "-R", REPO]);
		const site = await api("GET", `site/${id}/`);
		const lines = parseEnvironment(site.environment);
		for (const key of ["DATABASE_URL", "JWT_SECRET", "JWT_REFRESH_SECRET"]) {
			if (!getVar(lines, key)) fail(`${key} is missing from the ${environment} site environment`);
		}
		let database;
		try {
			database = new URL(getVar(lines, "DATABASE_URL"));
		} catch {
			fail(`invalid DATABASE_URL in the ${environment} site environment`);
		}
		const redisUrl = getVar(lines, "REDIS_URL");
		let redisPassword = "";
		try {
			redisPassword = redisUrl ? decodeURIComponent(new URL(redisUrl).password) : "";
		} catch {
			fail(`invalid REDIS_URL in the ${environment} site environment`);
		}
		sites.push({
			environment, id, lines, database, redisPassword,
			dbUser: decodeURIComponent(database.username),
			dbPassword: decodeURIComponent(database.password),
		});
	}

	const dbUsers = await api("GET", "database/user/");
	const dbPlan = new Map();
	for (const site of sites) {
		const user = dbUsers.find((u) => u.name === site.dbUser && String(u.type).toUpperCase() === "POSTGRESQL");
		if (!user) fail(`PostgreSQL user ${site.dbUser} (DATABASE_URL of ${site.environment}) not found in the API`);
		if (!dbPlan.has(user.id)) dbPlan.set(user.id, { user, password: newSecret(24), sites: [] });
		dbPlan.get(user.id).sites.push(site.environment);
	}

	const redisPasswords = [...new Set(sites.map((s) => s.redisPassword).filter(Boolean))];
	const services = redisPasswords.length ? await api("GET", "service/") : [];
	const redisPlan = [];
	for (const oldPassword of redisPasswords) {
		const holders = services.filter((s) => ["command", "environment", "check_health_command"].some((f) => contains(s[f], oldPassword)));
		redisPlan.push({ oldPassword, newPassword: newSecret(24), services: holders });
	}

	// 2. Plan (names only)
	console.log("Plan:");
	for (const site of sites) console.log(`  site ${site.id} (${site.environment}): new JWT_SECRET, JWT_REFRESH_SECRET`);
	for (const { user, sites: users } of dbPlan.values()) {
		console.log(`  PostgreSQL user ${user.name}: new password; DATABASE_URL of ${users.join(", ")} and MIGRATE_DATABASE_URL updated`);
	}
	for (const [index, redis] of redisPlan.entries()) {
		if (redis.services.length) {
			console.log(`  Redis password #${index + 1}: new value in service(s) ${redis.services.map((s) => s.id).join(", ")} and in the sites that use it`);
		} else {
			console.log(`  Redis password #${index + 1}: NOT rotated (no alwaysdata service holds it: probably a redis.conf file; rotate it by hand)`);
		}
	}
	console.log("  then: restart the redis service(s) and both sites, check both APIs answer");
	if (DRY_RUN) return console.log("Dry run: nothing was written.");

	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const answer = await rl.question('Type "rotate" to apply (anything else aborts): ');
	rl.close();
	if (answer.trim() !== "rotate") return console.log("Aborted, nothing was written.");

	// 3. Apply. Order: database passwords, redis, site environments, restarts, GitHub secrets
	const done = [];
	try {
		for (const plan of dbPlan.values()) {
			await api("PATCH", `database/user/${plan.user.id}/`, { password: plan.password });
			done.push(`PostgreSQL user ${plan.user.name} password`);
		}
		for (const redis of redisPlan.filter((r) => r.services.length)) {
			for (const service of redis.services) {
				const patch = {};
				for (const field of ["command", "environment", "check_health_command"]) {
					if (contains(service[field], redis.oldPassword)) patch[field] = replaceSecret(service[field], redis.oldPassword, redis.newPassword);
				}
				await api("PATCH", `service/${service.id}/`, patch);
				await api("POST", `service/${service.id}/restart/`);
				done.push(`redis service ${service.id}`);
			}
		}
		for (const site of sites) {
			const plan = [...dbPlan.values()].find((p) => p.user.name === site.dbUser);
			site.database.password = plan.password;
			setVar(site.lines, "DATABASE_URL", site.database.toString());
			setVar(site.lines, "JWT_SECRET", newSecret(64));
			setVar(site.lines, "JWT_REFRESH_SECRET", newSecret(64));
			const redis = redisPlan.find((r) => r.oldPassword === site.redisPassword && r.services.length);
			if (redis) {
				for (const line of site.lines) {
					if (line.key !== null) line.value = replaceSecret(line.value, redis.oldPassword, redis.newPassword);
				}
			}
			const leftover = site.lines.some((l) => l.key !== null && l.key !== "DATABASE_URL" && contains(l.value, site.dbPassword));
			await api("PATCH", `site/${site.id}/`, { environment: serializeEnvironment(site.lines) });
			await api("POST", `site/${site.id}/restart/`);
			done.push(`site ${site.id} (${site.environment}) environment + restart`);
			if (leftover) console.warn(`warning: the old database password still appears in another variable of the ${site.environment} site`);
		}
		for (const site of sites) {
			const migrate = new URL(site.database.toString());
			migrate.hostname = "localhost";
			migrate.port = TUNNEL_PORT;
			gh(["secret", "set", "MIGRATE_DATABASE_URL", "--env", site.environment, "-R", REPO], migrate.toString());
			done.push(`GitHub ${site.environment} MIGRATE_DATABASE_URL`);
		}
	} catch (error) {
		console.error(`error: ${error.message}`);
		console.error(`Already applied: ${done.length ? done.join("; ") : "nothing"}. Fix the cause and re-run: values are regenerated, so the run completes the rotation.`);
		process.exit(1);
	}
	console.log(`Applied: ${done.join("; ")}`);

	// 4. Both APIs must answer again (any status below 500; the production code may not have /health yet)
	for (const site of sites) {
		const apiUrl = gh(["variable", "get", "API_URL", "--env", site.environment, "-R", REPO]);
		let status = 0;
		for (let attempt = 0; attempt < 24 && !(status > 0 && status < 500); attempt++) {
			if (attempt) await new Promise((r) => setTimeout(r, 5000));
			status = await fetch(`${apiUrl}/health`).then((r) => r.status, () => 0);
		}
		console.log(`${site.environment}: ${apiUrl}/health → ${status || "no answer"}${status > 0 && status < 500 ? "" : " (check the site logs)"}`);
	}
	console.log("Still to do by hand: Scaleway S3 keys (S3_ACCESS_KEY / S3_SECRET_KEY), DeepL / Google keys if any.");
}

main().catch((error) => fail(error.message));
