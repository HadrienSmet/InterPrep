import type { BrowserContext, Request, Route } from "@playwright/test";

import {
	AAD,
	base64ToBytes,
	bytesToBase64,
	DEFAULT_KDF_PARAMS,
	deriveAccountSecrets,
	deriveRecoverySecrets,
	encryptField,
	encryptPdfBytes,
	generateDataKey,
	gunzip,
	isClientId,
	isEncryptedEnvelope,
	isEncryptedValue,
	type KdfParams,
	randomSaltBase64,
	SEED_KDF_PARAMS,
	sha256Base64,
	unwrapDataKey,
	WIRE_FORMATS,
	wrapDataKey,
} from "./crypto";

/**
 * In-memory fake of the REST API (apps/server) and of the S3 bucket, plugged into the browser with `context.route`.
 * It follows the contracts of docs/api.md closely enough for the web client: bearer access tokens, CSRF header,
 * refresh "cookie" (simulated by a session flag), chunked actions with checksum, presigned S3 URLs, vocabulary bulk
 * upsert. It stores exactly what the browser sends, so specs can assert that only encrypted content left the browser.
 * Like the API (plan ciphertext-binding §4.3 / §4.6), every create requires a client id (lowercase UUID v4) used as
 * the row id (collision: the caller's own row of the same parent is returned, otherwise 409 `id_conflict`), every
 * encrypted column only accepts `""` or an `enc:v2:` envelope (400 otherwise), and auth is v2 only.
 */

// 127.0.0.1 rather than localhost: on Windows another checkout's preview can listen on [::1] with the same port without
// any error, and "localhost" may then reach it. E2E_PORT comes from .worktree.env (pnpm wt:setup); 4179 in CI.
export const APP_ORIGIN = `http://127.0.0.1:${Number(process.env.E2E_PORT) || 4179}`;
export const API_ORIGIN = "http://api.leonor.test";
export const S3_ORIGIN = "http://s3.leonor.test";

const CSRF_HEADER = "x-requested-with";
const CSRF_VALUE = "leonor";

// ---------- Stored rows (shapes of the Prisma models the API returns) ----------
/** v2 key material, as the API stores it (the real API keeps argon2 hashes of `authKey` / `recoveryAuth`). */
export type FakeAccountKeys = {
	readonly authKey: string;
	readonly kdfParams: KdfParams;
	readonly kdfSalt: string;
	readonly recoveryAuth: string;
	readonly recoveryKeyCreatedAt: string;
	readonly wrappedDek: string;
	readonly wrappedDekRecovery: string;
};
export type FakeUser = {
	readonly email: string;
	readonly id: string;
	keys: FakeAccountKeys;
};
export type FakeWorkspace = {
	colorPanelId: string | null;
	readonly createdAt: string;
	readonly id: string;
	languages: Array<string>;
	name: string;
	nativeLanguage: string;
	updatedAt: string;
	readonly userId: string;
};
export type FakePreparation = {
	readonly createdAt: string;
	readonly id: string;
	title: string;
	updatedAt: string;
	readonly workspaceId: string;
};
export type FakePdfFile = {
	actions: string;
	readonly createdAt: string;
	filePath: string;
	readonly id: string;
	language: string | null;
	name: string;
	readonly preparationId: string;
	/** Mutable so specs can tamper with it (ciphertext-binding.spec.ts) */
	s3Key: string;
	updatedAt: string;
};
export type FakeOccurrence = {
	filePath: string;
	language: string;
	readonly pageIndex: number;
	readonly pdfFileId: string;
	readonly termId: string;
	text: string;
};
export type FakeTerm = {
	/** Equal to `id` (a new term is created with `id = clientId`) */
	readonly clientId: string;
	colorJson: unknown;
	readonly createdAt: string;
	readonly id: string;
	translations: Record<string, string>;
};
export type FakeColorPanel = {
	colors: Array<{ id: string; name: string; panelId: string; value: string; }>;
	readonly id: string;
	name: string;
	readonly userId: string;
};
type PendingUpload = {
	readonly checksum: string;
	readonly chunks: Map<number, string>;
	readonly fileId: string;
	readonly preparationId: string;
	readonly total: number;
};

/** Every request that reached the fake, kept for assertions (body as text; S3 bodies as bytes). */
export type RecordedRequest = {
	readonly body: string;
	readonly bytes?: Uint8Array;
	readonly method: string;
	readonly path: string;
	readonly target: "api" | "s3";
};

/** A fault injected for the next matching request(s): answers `status` instead of handling the request. */
type Fault = {
	readonly method: string;
	readonly path: RegExp;
	remaining: number;
	readonly status: number;
};

type Json = Record<string, unknown> | Array<unknown> | null;
type HandlerResult = { readonly json?: Json; readonly status?: number; };
type Context = {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- arbitrary JSON request body: each handler reads the fields of its own endpoint
	readonly body: Record<string, any>;
	readonly params: Array<string>;
	readonly query: URLSearchParams;
	readonly userId: string;
};
type Handler = (context: Context) => HandlerResult | Promise<HandlerResult>;
type RouteDefinition = {
	readonly auth: "access" | "refresh" | "none";
	readonly handler: Handler;
	readonly method: string;
	readonly pattern: RegExp;
};

class HttpError extends Error {
	constructor(readonly status: number, message: string) {
		super(message);
	}
}
const ID_CONFLICT_ERROR = "id_conflict";
const INVALID_ACTIONS_ERROR = "invalid_actions";
/** Gunzipped actions above this size are refused, like the API's capped gunzip */
const MAX_ACTIONS_BYTES = 50 * 1024 * 1024;

/** The API's `@IsClientId()`: 400 unless a lowercase UUID v4 */
const assertClientId = (value: unknown, field: string) => {
	if (!isClientId(value)) throw new HttpError(400, `${field} must be a UUID v4`);
};
/** The API's `@IsEncryptedValue()`: 400 unless `""` or an `enc:v2:` envelope (`optional`: undefined is accepted) */
const assertEncryptedValue = (value: unknown, field: string, { optional = false }: { optional?: boolean; } = {}) => {
	if (optional && value === undefined) return;
	if (!isEncryptedValue(value)) throw new HttpError(400, `${field} must be an enc:v2: envelope`);
};
/** The API's `@IsEncryptedValuesRecord()` */
const assertEncryptedRecord = (value: unknown, field: string) => {
	if (typeof value !== "object" || value === null || Array.isArray(value) || !Object.values(value).every(isEncryptedValue)) {
		throw new HttpError(400, `${field} must be an enc:v2: envelope`);
	}
};

const ERROR_NAMES: Record<number, string> = { 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 409: "Conflict", 500: "Internal Server Error" };

const uuid = () => globalThis.crypto.randomUUID();
const now = () => new Date().toISOString();

const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 16 bytes → 26 Crockford base32 symbols in groups of 4 (plan key-management §4.7), as the browser shows a recovery key. */
const formatRecoveryKey = (bytes: Uint8Array): string => {
	const bits = Array.from(bytes, (byte) => byte.toString(2).padStart(8, "0")).join("").padEnd(130, "0");
	const symbols = Array.from({ length: 26 }, (_, index) => CROCKFORD_ALPHABET[parseInt(bits.slice(index * 5, index * 5 + 5), 2)]).join("");

	return (symbols.match(/.{1,4}/g)!.join("-"));
};

export type SeedAccountParams = {
	readonly email: string;
	readonly password: string;
	/** Omit to create an account without workspace (the app then opens the workspace creator) */
	readonly workspace?: {
		readonly languages: Array<string>;
		readonly name: string;
		readonly nativeLanguage: string;
	};
};
export type SeedFileParams = {
	readonly filePath: string;
	readonly language?: string;
	readonly name: string;
	readonly pdf: Uint8Array<ArrayBuffer>;
};
export type SeedTermParams = {
	readonly color: unknown;
	readonly occurrence: { readonly fileName: string; readonly language: string; readonly pageIndex: number; readonly text: string; };
	readonly translations: Record<string, string>;
};

export class FakeBackend {
	readonly users = new Map<string, FakeUser>();
	readonly workspaces: Array<FakeWorkspace> = [];
	readonly preparations: Array<FakePreparation> = [];
	readonly files: Array<FakePdfFile> = [];
	readonly terms: Array<FakeTerm> = [];
	readonly occurrences: Array<FakeOccurrence> = [];
	/** `${preparationId}:${termId}` links (PreparationVocabularyTerm) */
	readonly preparationTerms = new Set<string>();
	/** `${workspaceId}:${termId}` links (WorkspaceVocabularyTerm) */
	readonly workspaceTerms = new Set<string>();
	readonly colorPanels: Array<FakeColorPanel> = [];
	readonly s3Objects = new Map<string, Uint8Array>();
	readonly requests: Array<RecordedRequest> = [];
	/** Requests to any other origin, aborted: specs must never reach the real network */
	readonly blockedRequests: Array<string> = [];
	/** API requests no fake route matches (answered 404): the fake must follow the real API */
	readonly unhandledRequests: Array<string> = [];

	private readonly accessTokens = new Map<string, string>();
	private readonly faults: Array<Fault> = [];
	private readonly holds: Array<{ readonly method: string; readonly path: RegExp; readonly released: Promise<void>; }> = [];
	private readonly uploads = new Map<string, PendingUpload>();
	/** Simulates the httpOnly `refresh_token` cookie of the browser: set by signin/signup/refresh, cleared by logout */
	private refreshCookie: { readonly token: string; readonly userId: string; } | null = null;
	private readonly routes: Array<RouteDefinition>;
	private readonly keys = new Map<string, Promise<CryptoKey>>();

	constructor() {
		this.routes = this.defineRoutes();
	}

	// ======================================================================
	// Wiring
	// ======================================================================
	/** Routes the API and S3 origins to this fake and aborts every other non-local request. */
	async install(context: BrowserContext) {
		await context.route(`${API_ORIGIN}/**`, (route) => this.handleApi(route));
		await context.route(`${S3_ORIGIN}/**`, (route) => this.handleS3(route));
		await context.route((url) => (
			url.origin !== APP_ORIGIN &&
			url.origin !== API_ORIGIN &&
			url.origin !== S3_ORIGIN &&
			url.protocol !== "data:" &&
			url.protocol !== "blob:"
		), (route) => {
			this.blockedRequests.push(route.request().url());
			return (route.abort("blockedbyclient"));
		});
	}

	/**
	 * Makes the next `times` requests matching `method` + `path` fail with `status` (default 500), whatever their body.
	 * Returns a function that removes the fault early.
	 */
	failNext(method: string, path: RegExp, { status = 500, times = 1 }: { status?: number; times?: number; } = {}) {
		const fault: Fault = { method, path, remaining: times, status };
		this.faults.push(fault);

		return (() => {
			fault.remaining = 0;
		});
	}

	/**
	 * Holds every API request matching `method` + `path` (before it is handled) until the returned function is called:
	 * lets a test act while a save is in flight.
	 */
	holdNext(method: string, path: RegExp) {
		let release = () => undefined as void;
		const released = new Promise<void>((resolve) => {
			release = resolve;
		});
		const hold = { method, path, released };
		this.holds.push(hold);

		return (() => {
			this.holds.splice(this.holds.indexOf(hold), 1);
			release();
		});
	}

	/** Requests received by the API (optionally filtered by method and path). */
	apiRequests(method?: string, path?: RegExp) {
		return (this.requests.filter((request) => (
			request.target === "api" &&
			(method === undefined || request.method === method) &&
			(path === undefined || path.test(request.path))
		)));
	}

	/**
	 * The user's data key (cached): the seeded one, or for an account created by the browser the key unwrapped with
	 * `password`. Used to seed and to check encrypted data.
	 */
	keyOf(email: string, password?: string): Promise<CryptoKey> {
		if (!this.users.has(email)) throw new Error(`Unknown user ${email}`);

		if (!this.keys.has(email)) {
			if (password === undefined) throw new Error(`The password of ${email} is needed to open its data key`);
			this.keys.set(email, this.unwrapKeyOf(email, password));
		}

		return (this.keys.get(email)!);
	}

	/** Opens the stored `wrappedDek` of the account with `password`, like the browser does (never cached). */
	async unwrapKeyOf(email: string, password: string): Promise<CryptoKey> {
		const keys = this.users.get(email)?.keys;
		if (!keys) throw new Error(`Unknown user ${email}`);

		const { kek } = await deriveAccountSecrets(password, keys.kdfSalt, keys.kdfParams);

		return (unwrapDataKey(keys.wrappedDek, kek));
	}

	/** Simulates a browser that still holds a valid refresh cookie (e.g. a reload after signing in). */
	startSession(email: string) {
		const user = this.users.get(email);
		if (!user) throw new Error(`Unknown user ${email}`);

		this.refreshCookie = { token: uuid(), userId: user.id };
	}
	hasSession() {
		return (this.refreshCookie !== null);
	}

	// ======================================================================
	// Seeding (data encrypted exactly like the web client stores it)
	// ======================================================================
	/**
	 * Seeds a v2 account (random data key wrapped with the password and with a random recovery key; fast KDF params).
	 * Also returns the recovery key, formatted as the browser showed it to the user.
	 */
	async seedAccount({ email, password, workspace }: SeedAccountParams) {
		const dek = await generateDataKey();
		const kdfSalt = randomSaltBase64();
		const { authKey, kek } = await deriveAccountSecrets(password, kdfSalt, SEED_KDF_PARAMS);
		const recoveryBytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
		const { recoveryAuth, recoveryKek } = await deriveRecoverySecrets(recoveryBytes);
		const user: FakeUser = {
			email,
			id: uuid(),
			keys: {
				authKey,
				kdfParams: SEED_KDF_PARAMS,
				kdfSalt,
				recoveryAuth,
				recoveryKeyCreatedAt: now(),
				wrappedDek: await wrapDataKey(dek, kek),
				wrappedDekRecovery: await wrapDataKey(dek, recoveryKek),
			},
		};
		this.users.set(email, user);
		this.keys.set(email, Promise.resolve(dek));

		return ({ ...await this.seedWorkspace(user, workspace), recoveryKey: formatRecoveryKey(recoveryBytes) });
	}

	private async seedWorkspace(user: FakeUser, workspace: SeedAccountParams["workspace"]) {
		const { email } = user;
		if (!workspace) return ({ user, workspace: undefined });

		const key = await this.keyOf(email);
		const id = uuid();
		const seeded: FakeWorkspace = {
			colorPanelId: null,
			createdAt: now(),
			id,
			languages: [...workspace.languages],
			name: await encryptField(key, workspace.name, AAD.workspaceName(id)),
			nativeLanguage: workspace.nativeLanguage,
			updatedAt: now(),
			userId: user.id,
		};
		this.workspaces.push(seeded);

		return ({ user, workspace: seeded });
	}

	/** Seeds a saved preparation with PDF files (no annotations) and optional vocabulary terms, bound to their row ids. */
	async seedPreparation(email: string, workspaceId: string, { files = [], terms = [], title }: { files?: Array<SeedFileParams>; terms?: Array<SeedTermParams>; title: string; }) {
		const key = await this.keyOf(email);
		const user = this.users.get(email)!;
		const preparationId = uuid();
		const preparation: FakePreparation = {
			createdAt: now(),
			id: preparationId,
			title: await encryptField(key, title, AAD.preparationTitle(preparationId)),
			updatedAt: now(),
			workspaceId,
		};
		this.preparations.push(preparation);

		const fileIds = new Map<string, string>();
		for (const file of files) {
			const id = uuid();
			const s3Key = `pdf/${now().slice(0, 10)}/${user.id}/${uuid()}.pdf`;
			this.s3Objects.set(s3Key, await encryptPdfBytes(key, file.pdf, id));

			const row: FakePdfFile = {
				actions: "",
				createdAt: now(),
				filePath: await encryptField(key, file.filePath, AAD.filePath(id)),
				id,
				language: file.language ?? null,
				name: await encryptField(key, file.name, AAD.fileName(id)),
				preparationId: preparation.id,
				s3Key,
				updatedAt: now(),
			};
			this.files.push(row);
			fileIds.set(file.name, row.id);
		}

		for (const term of terms) {
			const id = uuid();
			const translations: Record<string, string> = {};
			for (const [locale, text] of Object.entries(term.translations)) {
				translations[locale] = await encryptField(key, text, AAD.translation(id, locale));
			}
			const row: FakeTerm = { clientId: id, colorJson: term.color, createdAt: now(), id, translations };
			this.terms.push(row);
			this.preparationTerms.add(`${preparation.id}:${row.id}`);
			this.workspaceTerms.add(`${workspaceId}:${row.id}`);

			const file = files.find((item) => item.name === term.occurrence.fileName);
			const pdfFileId = fileIds.get(term.occurrence.fileName);
			if (!file || !pdfFileId) throw new Error(`Seeded term: unknown file ${term.occurrence.fileName}`);
			const { pageIndex } = term.occurrence;
			this.occurrences.push({
				filePath: await encryptField(key, file.filePath, AAD.occurrenceFilePath(id, pdfFileId, pageIndex)),
				language: term.occurrence.language,
				pageIndex,
				pdfFileId,
				termId: row.id,
				text: await encryptField(key, term.occurrence.text, AAD.occurrenceText(id, pdfFileId, pageIndex)),
			});
		}

		return (preparation);
	}

	// ======================================================================
	// Request handling
	// ======================================================================
	private corsHeaders(request: Request): Record<string, string> {
		return ({
			"access-control-allow-credentials": "true",
			"access-control-allow-headers": request.headers()["access-control-request-headers"] ?? "content-type,authorization,x-requested-with",
			"access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
			"access-control-allow-origin": APP_ORIGIN,
		});
	}

	private takeFault(method: string, path: string) {
		const fault = this.faults.find((item) => item.remaining > 0 && item.method === method && item.path.test(path));
		if (fault) fault.remaining -= 1;

		return (fault);
	}

	private async handleApi(route: Route) {
		const request = route.request();
		const headers = this.corsHeaders(request);
		const method = request.method();

		if (method === "OPTIONS") {
			return (route.fulfill({ headers, status: 204 }));
		}

		const url = new URL(request.url());
		const path = url.pathname;
		const rawBody = request.postData() ?? "";
		this.requests.push({ body: rawBody, method, path, target: "api" });

		const respond = (status: number, json?: Json) => route.fulfill({
			body: json === undefined ? "" : JSON.stringify(json),
			contentType: "application/json",
			headers,
			status,
		});
		const respondError = (status: number, message: string) => respond(status, { error: ERROR_NAMES[status] ?? "Error", message, statusCode: status });

		const hold = this.holds.find((item) => item.method === method && item.path.test(path));
		if (hold) {
			await hold.released;
		}

		const fault = this.takeFault(method, path);
		if (fault) {
			return (respondError(fault.status, "Injected failure"));
		}

		const definition = this.routes.find((item) => item.method === method && item.pattern.test(path));
		if (!definition) {
			this.unhandledRequests.push(`${method} ${path}`);
			return (respondError(404, `Cannot ${method} ${path}`));
		}

		try {
			let userId = "";
			if (definition.auth === "access") {
				const token = (request.headers()["authorization"] ?? "").replace(/^Bearer /, "");
				const owner = this.accessTokens.get(token);
				if (!owner) throw new HttpError(401, "Unauthorized");
				userId = owner;
			} else {
				// Cookie routes (/auth/*) are protected by the CSRF guard
				if (request.headers()[CSRF_HEADER] !== CSRF_VALUE) throw new HttpError(403, "csrf_header_missing");
				if (definition.auth === "refresh") {
					if (!this.refreshCookie) throw new HttpError(401, "Unauthorized");
					userId = this.refreshCookie.userId;
				}
			}

			const result = await definition.handler({
				body: rawBody ? JSON.parse(rawBody) : {},
				params: definition.pattern.exec(path)!.slice(1),
				query: url.searchParams,
				userId,
			});

			return (respond(result.status ?? 200, result.json));
		} catch (error) {
			if (error instanceof HttpError) {
				return (respondError(error.status, error.message));
			}

			return (respondError(500, String(error)));
		}
	}

	private async handleS3(route: Route) {
		const request = route.request();
		const headers = this.corsHeaders(request);
		const method = request.method();

		if (method === "OPTIONS") {
			return (route.fulfill({ headers, status: 204 }));
		}

		const key = decodeURIComponent(new URL(request.url()).pathname.replace(/^\/bucket\//, ""));
		const fault = this.takeFault(method, `/s3/${key}`);
		if (fault) {
			return (route.fulfill({ body: "<Error>Injected</Error>", headers, status: fault.status }));
		}

		if (method === "PUT") {
			const buffer = request.postDataBuffer();
			const bytes = buffer ? new Uint8Array(buffer) : new Uint8Array();
			this.requests.push({ body: "", bytes, method, path: key, target: "s3" });
			this.s3Objects.set(key, bytes);

			return (route.fulfill({ headers, status: 200 }));
		}

		this.requests.push({ body: "", method, path: key, target: "s3" });
		const object = this.s3Objects.get(key);
		if (!object) {
			return (route.fulfill({ body: "<Error>NoSuchKey</Error>", headers, status: 404 }));
		}

		return (route.fulfill({ body: Buffer.from(object), contentType: "application/octet-stream", headers, status: 200 }));
	}

	// ======================================================================
	// Routes (docs/api.md)
	// ======================================================================
	/** Session answer of signup / signin / refresh; `wrappedDek` only for signup / signin (docs/api.md, "Session user"). */
	private issueTokens(user: FakeUser, { withWrappedDek }: { withWrappedDek: boolean; }) {
		const accessToken = `access-${uuid()}`;
		this.accessTokens.set(accessToken, user.id);
		this.refreshCookie = { token: `refresh-${uuid()}`, userId: user.id };

		const sessionUser = {
			email: user.email,
			id: user.id,
			kdfParams: user.keys.kdfParams,
			kdfSalt: user.keys.kdfSalt,
			kdfVersion: 2,
			recoveryKeyCreatedAt: user.keys.recoveryKeyCreatedAt,
			...(withWrappedDek ? { wrappedDek: user.keys.wrappedDek } : {}),
		};

		return ({ access_token: accessToken, user: sessionUser });
	}
	/** Like the API's DTO validation: v2 key material in the expected formats, nothing else (forbidNonWhitelisted). */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- request body
	private readAccountKeys(body: Record<string, any>, allowedFields: Array<string>): FakeAccountKeys {
		const unknownFields = Object.keys(body).filter((field) => ![...allowedFields, "authKey", "kdfParams", "kdfSalt", "recoveryAuth", "wrappedDek", "wrappedDekRecovery"].includes(field));
		const params = body.kdfParams as KdfParams | undefined;
		const isValid = (
			unknownFields.length === 0 &&
			WIRE_FORMATS.secret.test(body.authKey ?? "") &&
			WIRE_FORMATS.secret.test(body.recoveryAuth ?? "") &&
			WIRE_FORMATS.kdfSalt.test(body.kdfSalt ?? "") &&
			WIRE_FORMATS.wrappedDek.test(body.wrappedDek ?? "") &&
			WIRE_FORMATS.wrappedDek.test(body.wrappedDekRecovery ?? "") &&
			params?.algo === "argon2id" &&
			Object.keys(params).length === 4 &&
			Number.isInteger(params.memoryKiB) && params.memoryKiB >= 19456 && params.memoryKiB <= 1048576 &&
			Number.isInteger(params.iterations) && params.iterations >= 2 && params.iterations <= 10 &&
			Number.isInteger(params.parallelism) && params.parallelism >= 1 && params.parallelism <= 4
		);
		if (!isValid) throw new HttpError(400, "Invalid account keys");

		return ({
			authKey: body.authKey,
			kdfParams: params!,
			kdfSalt: body.kdfSalt,
			recoveryAuth: body.recoveryAuth,
			recoveryKeyCreatedAt: now(),
			wrappedDek: body.wrappedDek,
			wrappedDekRecovery: body.wrappedDekRecovery,
		});
	}
	/** Like the API's DTO validation for the password / recovery routes: exactly these fields, in their wire formats. */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any -- request body
	private assertWireBody(body: Record<string, any>, formats: Record<string, RegExp | "email" | "kdfParams">) {
		const isValid = (
			Object.keys(body).every((field) => field in formats) &&
			Object.entries(formats).every(([field, format]) => {
				const value = body[field];
				if (format === "email") return (typeof value === "string" && value !== "");
				if (format === "kdfParams") {
					return (
						value?.algo === "argon2id" &&
						Object.keys(value).length === 4 &&
						Number.isInteger(value.memoryKiB) && value.memoryKiB >= 19456 && value.memoryKiB <= 1048576 &&
						Number.isInteger(value.iterations) && value.iterations >= 2 && value.iterations <= 10 &&
						Number.isInteger(value.parallelism) && value.parallelism >= 1 && value.parallelism <= 4
					);
				}

				return (typeof value === "string" && format.test(value));
			})
		);
		if (!isValid) throw new HttpError(400, "Invalid body");
	}
	private userById(userId: string) {
		const user = [...this.users.values()].find((item) => item.id === userId);
		if (!user) throw new HttpError(403, "user_not_found");

		return (user);
	}
	private ownedWorkspace(userId: string, workspaceId: string) {
		const workspace = this.workspaces.find((item) => item.id === workspaceId && item.userId === userId);
		if (!workspace) throw new HttpError(404, "Workspace not found");

		return (workspace);
	}
	private ownedPreparation(userId: string, preparationId: string, workspaceId?: string) {
		const preparation = this.preparations.find((item) => item.id === preparationId);
		if (!preparation || (workspaceId !== undefined && preparation.workspaceId !== workspaceId)) {
			throw new HttpError(404, "Preparation not found");
		}
		this.ownedWorkspace(userId, preparation.workspaceId);

		return (preparation);
	}
	private ownedColorPanel(userId: string, panelId: string) {
		const panel = this.colorPanels.find((item) => item.id === panelId && item.userId === userId);
		if (!panel) throw new HttpError(404, "Color panel not found");

		return (panel);
	}
	private fileOf(preparationId: string, fileId: string) {
		const file = this.files.find((item) => item.id === fileId && item.preparationId === preparationId);
		if (!file) throw new HttpError(404, "PdfFile not found");

		return (file);
	}
	private assertNoDuplicateColorIds(colors: Array<{ id: string; }>) {
		if (new Set(colors.map((color) => color.id)).size !== colors.length) throw new HttpError(400, "duplicate_color_id");
	}
	private formatTerm(term: FakeTerm) {
		const occurrences = this.occurrences
			.filter((item) => item.termId === term.id)
			.map(({ termId: _termId, ...occurrence }) => occurrence);

		return ({ color: term.colorJson, id: term.id, occurrence: occurrences[0], occurrences, translations: term.translations });
	}
	private toFileResponse({ actions: _actions, ...file }: FakePdfFile) {
		return (file);
	}

	private defineRoutes(): Array<RouteDefinition> {
		const route = (method: string, pattern: RegExp, handler: Handler, auth: RouteDefinition["auth"] = "access"): RouteDefinition => (
			{ auth, handler, method, pattern }
		);

		return ([
			// ---------- Auth ----------
			route("POST", /^\/auth\/prelogin$/, async ({ body }) => {
				const user = this.users.get(body.email);
				if (user) return ({ json: { kdfParams: user.keys.kdfParams, kdfSalt: user.keys.kdfSalt, kdfVersion: 2 }, status: 201 });

				// Unknown email: a stable fake v2 answer, so prelogin is not an enumeration oracle
				const fakeSalt = bytesToBase64(base64ToBytes(await sha256Base64(new TextEncoder().encode(`prelogin:${body.email}`))).slice(0, 16));
				return ({ json: { kdfParams: DEFAULT_KDF_PARAMS, kdfSalt: fakeSalt, kdfVersion: 2 }, status: 201 });
			}, "none"),
			route("POST", /^\/auth\/signup$/, ({ body }) => {
				const keys = this.readAccountKeys(body, ["email"]);
				if (this.users.has(body.email)) throw new HttpError(403, "already_exists");

				const user: FakeUser = { email: body.email, id: uuid(), keys };
				this.users.set(user.email, user);

				return ({ json: this.issueTokens(user, { withWrappedDek: true }), status: 201 });
			}, "none"),
			route("POST", /^\/auth\/signin$/, ({ body }) => {
				// v2 only: `{ email, authKey }`, anything else (a `password` included) is refused by the pipe
				this.assertWireBody(body, { authKey: WIRE_FORMATS.secret, email: "email" });
				const user = this.users.get(body.email);
				if (!user || body.authKey !== user.keys.authKey) throw new HttpError(403, "wrong_credentials");

				return ({ json: this.issueTokens(user, { withWrappedDek: true }), status: 201 });
			}, "none"),
			route("POST", /^\/auth\/refresh$/, ({ userId }) => ({ json: this.issueTokens(this.userById(userId), { withWrappedDek: false }), status: 201 }), "refresh"),
			route("POST", /^\/auth\/logout$/, () => {
				this.refreshCookie = null;

				return ({ status: 204 });
			}, "none"),
			route("POST", /^\/auth\/unlock$/, ({ body, userId }) => {
				// v2 only: `{ authKey, userId? }`, anything else (a `password` included) is refused by the pipe
				const { userId: _userId, ...rest } = body;
				this.assertWireBody(rest, { authKey: WIRE_FORMATS.secret });
				const user = this.userById(userId);
				if (body.authKey !== user.keys.authKey) throw new HttpError(400, "wrong_credentials");

				return ({ json: { wrappedDek: user.keys.wrappedDek }, status: 201 });
			}),
			route("POST", /^\/auth\/password$/, ({ body, userId }) => {
				this.assertWireBody(body, {
					authKey: WIRE_FORMATS.secret,
					currentAuthKey: WIRE_FORMATS.secret,
					kdfParams: "kdfParams",
					kdfSalt: WIRE_FORMATS.kdfSalt,
					wrappedDek: WIRE_FORMATS.wrappedDek,
				});
				const user = this.userById(userId);
				if (body.currentAuthKey !== user.keys.authKey) throw new HttpError(400, "wrong_credentials");
				// Recovery columns unchanged
				user.keys = { ...user.keys, authKey: body.authKey, kdfParams: body.kdfParams, kdfSalt: body.kdfSalt, wrappedDek: body.wrappedDek };

				return ({ json: this.issueTokens(user, { withWrappedDek: false }), status: 201 });
			}),
			route("PUT", /^\/auth\/recovery-key$/, ({ body, userId }) => {
				this.assertWireBody(body, { authKey: WIRE_FORMATS.secret, recoveryAuth: WIRE_FORMATS.secret, wrappedDekRecovery: WIRE_FORMATS.wrappedDek });
				const user = this.userById(userId);
				if (body.authKey !== user.keys.authKey) throw new HttpError(400, "wrong_credentials");
				const recoveryKeyCreatedAt = now();
				user.keys = { ...user.keys, recoveryAuth: body.recoveryAuth, recoveryKeyCreatedAt, wrappedDekRecovery: body.wrappedDekRecovery };

				return ({ json: { recoveryKeyCreatedAt } });
			}),
			route("POST", /^\/auth\/recovery\/start$/, ({ body }) => {
				this.assertWireBody(body, { email: "email", recoveryAuth: WIRE_FORMATS.secret });
				const keys = this.users.get(body.email)?.keys;
				// Unknown email or wrong key: the same 403
				if (!keys || body.recoveryAuth !== keys.recoveryAuth) throw new HttpError(403, "recovery_failed");

				return ({ json: { wrappedDekRecovery: keys.wrappedDekRecovery }, status: 201 });
			}, "none"),
			route("POST", /^\/auth\/recovery\/complete$/, ({ body }) => {
				this.assertWireBody(body, {
					authKey: WIRE_FORMATS.secret,
					email: "email",
					kdfParams: "kdfParams",
					kdfSalt: WIRE_FORMATS.kdfSalt,
					newRecoveryAuth: WIRE_FORMATS.secret,
					newWrappedDekRecovery: WIRE_FORMATS.wrappedDek,
					recoveryAuth: WIRE_FORMATS.secret,
					wrappedDek: WIRE_FORMATS.wrappedDek,
				});
				const user = this.users.get(body.email);
				// The used recovery key must be replaced, not registered again
				if (!user || body.recoveryAuth !== user.keys.recoveryAuth || body.newRecoveryAuth === body.recoveryAuth) {
					throw new HttpError(403, "recovery_failed");
				}
				user.keys = {
					authKey: body.authKey,
					kdfParams: body.kdfParams,
					kdfSalt: body.kdfSalt,
					recoveryAuth: body.newRecoveryAuth,
					recoveryKeyCreatedAt: now(),
					wrappedDek: body.wrappedDek,
					wrappedDekRecovery: body.newWrappedDekRecovery,
				};

				return ({ json: this.issueTokens(user, { withWrappedDek: true }), status: 201 });
			}, "none"),
			route("GET", /^\/auth\/verify$/, ({ userId }) => ({ json: { email: this.userById(userId).email, userId } })),

			// ---------- Workspaces ----------
			route("GET", /^\/workspaces$/, ({ userId }) => ({
				json: this.workspaces
					.filter((item) => item.userId === userId)
					.map((item) => ({
						...item,
						_count: {
							preparations: this.preparations.filter((preparation) => preparation.workspaceId === item.id).length,
							vocabularyTerms: [...this.workspaceTerms].filter((link) => link.startsWith(`${item.id}:`)).length,
						},
					})),
			})),
			route("POST", /^\/workspaces$/, ({ body, userId }) => {
				assertClientId(body.id, "id");
				assertEncryptedValue(body.name, "name");
				// Retry of a create whose response was lost: the caller's row, unchanged; anyone else's: 409
				const existing = this.workspaces.find((item) => item.id === body.id);
				if (existing) {
					if (existing.userId !== userId) throw new HttpError(409, ID_CONFLICT_ERROR);

					return ({ json: existing, status: 201 });
				}
				if (body.colorPanelId) this.ownedColorPanel(userId, body.colorPanelId);
				const workspace: FakeWorkspace = {
					colorPanelId: body.colorPanelId ?? null,
					createdAt: now(),
					id: body.id,
					languages: body.languages,
					name: body.name,
					nativeLanguage: body.nativeLanguage,
					updatedAt: now(),
					userId,
				};
				this.workspaces.push(workspace);

				return ({ json: workspace, status: 201 });
			}),
			route("GET", /^\/workspaces\/([^/]+)$/, ({ params, userId }) => ({ json: this.ownedWorkspace(userId, params[0]) })),
			route("PATCH", /^\/workspaces\/([^/]+)$/, ({ body, params, userId }) => {
				const workspace = this.ownedWorkspace(userId, params[0]);
				if (body._count !== undefined) throw new HttpError(400, "property _count should not exist");
				assertEncryptedValue(body.name, "name", { optional: true });
				if (body.colorPanelId) this.ownedColorPanel(userId, body.colorPanelId);
				// Like the API: the translations of languages the workspace no longer uses are dropped (terms of this workspace only)
				const before = new Set([...workspace.languages, workspace.nativeLanguage]);
				if (body.name !== undefined) workspace.name = body.name;
				if (body.languages !== undefined) workspace.languages = body.languages;
				if (body.nativeLanguage !== undefined) workspace.nativeLanguage = body.nativeLanguage;
				if (body.colorPanelId !== undefined) workspace.colorPanelId = body.colorPanelId;
				const after = new Set([...workspace.languages, workspace.nativeLanguage]);
				const removed = [...before].filter((lang) => !after.has(lang));
				if (removed.length > 0) {
					for (const term of this.terms) {
						const links = [...this.workspaceTerms].filter((link) => link.endsWith(`:${term.id}`));
						if (links.length !== 1 || links[0] !== `${workspace.id}:${term.id}`) continue;
						term.translations = Object.fromEntries(Object.entries(term.translations).filter(([lang]) => !removed.includes(lang)));
					}
				}
				workspace.updatedAt = now();

				return ({ json: workspace });
			}),

			route("DELETE", /^\/workspaces\/([^/]+)$/, ({ params, userId }) => {
				const workspace = this.ownedWorkspace(userId, params[0]);
				this.workspaces.splice(this.workspaces.indexOf(workspace), 1);

				return ({ json: workspace });
			}),

			// ---------- Preparations ----------
			route("GET", /^\/workspaces\/([^/]+)\/preparations$/, ({ params, userId }) => {
				this.ownedWorkspace(userId, params[0]);

				return ({
					json: this.preparations
						.filter((item) => item.workspaceId === params[0])
						.map((item) => ({
							...item,
							_count: {
								pdfFiles: this.files.filter((file) => file.preparationId === item.id).length,
								vocabularyTerms: [...this.preparationTerms].filter((link) => link.startsWith(`${item.id}:`)).length,
							},
						}))
						.reverse(),
				});
			}),
			route("POST", /^\/workspaces\/([^/]+)\/preparations$/, ({ body, params, userId }) => {
				this.ownedWorkspace(userId, params[0]);
				assertClientId(body.id, "id");
				assertEncryptedValue(body.title, "title");
				// Retry: same (owned) workspace → the row, unchanged; a preparation of any other workspace → 409
				const existing = this.preparations.find((item) => item.id === body.id);
				if (existing) {
					if (existing.workspaceId !== params[0]) throw new HttpError(409, ID_CONFLICT_ERROR);

					return ({ json: existing, status: 201 });
				}
				const preparation: FakePreparation = { createdAt: now(), id: body.id, title: body.title, updatedAt: now(), workspaceId: params[0] };
				this.preparations.push(preparation);

				return ({ json: preparation, status: 201 });
			}),
			route("PATCH", /^\/workspaces\/([^/]+)\/preparations\/([^/]+)$/, ({ body, params, userId }) => {
				const preparation = this.ownedPreparation(userId, params[1], params[0]);
				assertEncryptedValue(body.title, "title");
				preparation.title = body.title;
				preparation.updatedAt = now();

				return ({ json: preparation });
			}),

			// ---------- Storage (presigned URLs) ----------
			route("POST", /^\/uploads\/presign-put-pdf$/, ({ body, userId }) => {
				if (body.contentType !== "application/pdf") throw new HttpError(400, "Only application/pdf is allowed");

				const key = `pdf/${now().slice(0, 10)}/${userId}/${uuid()}.pdf`;

				return ({
					json: {
						headers: { "Content-Type": "application/pdf" },
						key,
						s3Uri: `s3://bucket/${key}`,
						url: `${S3_ORIGIN}/bucket/${key}?X-Amz-Signature=fake`,
					},
					status: 201,
				});
			}),
			route("GET", /^\/uploads\/presign-get$/, ({ query, userId }) => {
				const key = query.get("key") ?? "";
				if (key.split("/")[2] !== userId) throw new HttpError(403, "Forbidden");

				return ({ json: { url: `${S3_ORIGIN}/bucket/${key}?X-Amz-Signature=fake` } });
			}),
			// B25: deletes an uploaded object no file row points to (own prefix only)
			route("DELETE", /^\/uploads\/object$/, ({ query, userId }) => {
				const key = query.get("key") ?? "";
				if (!key) throw new HttpError(400, "key is required");
				if (key.split("/")[2] !== userId) throw new HttpError(403, "Forbidden");
				if (this.files.some((item) => item.s3Key === key)) throw new HttpError(409, "still_referenced");

				this.s3Objects.delete(key);

				return ({ json: { deleted: true } });
			}),

			// ---------- Files ----------
			route("GET", /^\/preparations\/([^/]+)\/files$/, ({ params, userId }) => {
				this.ownedPreparation(userId, params[0]);

				return ({ json: this.files.filter((item) => item.preparationId === params[0]).map((item) => this.toFileResponse(item)) });
			}),
			route("POST", /^\/preparations\/([^/]+)\/files$/, ({ body, params, userId }) => {
				this.ownedPreparation(userId, params[0]);
				assertClientId(body.id, "id");
				assertEncryptedValue(body.name, "name");
				assertEncryptedValue(body.filePath, "filePath");
				if (!body.name || !body.s3Key) throw new HttpError(400, "Missing required fields");
				// Retry: already in this (owned) preparation → the row, unchanged; anywhere else → 409
				const existing = this.files.find((item) => item.id === body.id);
				if (existing) {
					if (existing.preparationId !== params[0]) throw new HttpError(409, ID_CONFLICT_ERROR);

					return ({ json: existing, status: 201 });
				}
				const file: FakePdfFile = {
					actions: "",
					createdAt: now(),
					filePath: body.filePath,
					id: body.id,
					language: body.language ?? null,
					name: body.name,
					preparationId: params[0],
					s3Key: body.s3Key,
					updatedAt: now(),
				};
				this.files.push(file);

				return ({ json: file, status: 201 });
			}),
			route("PATCH", /^\/preparations\/([^/]+)\/files$/, ({ body, params, userId }) => {
				this.ownedPreparation(userId, params[0]);
				const patches = body.files as Array<Record<string, string>>;
				for (const patch of patches) {
					assertEncryptedValue(patch.name, "name", { optional: true });
					assertEncryptedValue(patch.filePath, "filePath", { optional: true });
				}
				const updated = patches.map((patch) => {
					// The real DTO accepts `actions` but would store them in clear: the client must never send them here
					if ("actions" in patch) throw new HttpError(400, "actions must be uploaded in encrypted chunks");

					const file = this.fileOf(params[0], patch.id);
					if (patch.name !== undefined) file.name = patch.name;
					if (patch.filePath !== undefined) file.filePath = patch.filePath;
					if (patch.language !== undefined) file.language = patch.language;
					file.updatedAt = now();

					return (this.toFileResponse(file));
				});

				return ({ json: updated });
			}),
			route("POST", /^\/preparations\/([^/]+)\/files\/([^/]+)\/actions\/chunk$/, async ({ body, params, userId }) => {
				const [preparationId, fileId] = params;
				this.ownedPreparation(userId, preparationId);
				const file = this.fileOf(preparationId, fileId);

				const { checksum, chunkB64, index, total, uploadId } = body as { checksum: string; chunkB64: string; index: number; total: number; uploadId: string; };
				if (!Number.isInteger(index) || index < 0 || index >= total) throw new HttpError(400, "Chunk index out of range");

				let upload = this.uploads.get(uploadId);
				if (!upload) {
					upload = { checksum, chunks: new Map(), fileId, preparationId, total };
					this.uploads.set(uploadId, upload);
				}
				if (upload.fileId !== fileId || upload.preparationId !== preparationId) throw new HttpError(409, "Upload mismatch");
				if (upload.total !== total) throw new HttpError(400, "Chunk total does not match the upload");

				upload.chunks.set(index, chunkB64);
				if (upload.chunks.size < upload.total) {
					return ({ json: { received: upload.chunks.size, total }, status: 201 });
				}

				const parts = [...upload.chunks.entries()].sort(([a], [b]) => a - b).map(([, value]) => base64ToBytes(value));
				const full = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
				let offset = 0;
				for (const part of parts) {
					full.set(part, offset);
					offset += part.length;
				}
				this.uploads.delete(uploadId);

				if (await sha256Base64(full) !== upload.checksum) throw new HttpError(400, "Checksum mismatch");
				// Like the API: the reassembled bytes must gunzip (capped) to one `enc:v2:` envelope, otherwise nothing is stored
				let isValidActions = false;
				try {
					const unzipped = await gunzip(full);
					isValidActions = unzipped.length <= MAX_ACTIONS_BYTES && isEncryptedEnvelope(new TextDecoder().decode(unzipped));
				} catch {
					isValidActions = false;
				}
				if (!isValidActions) throw new HttpError(400, INVALID_ACTIONS_ERROR);

				file.actions = bytesToBase64(full);
				file.updatedAt = now();

				return ({ json: { completed: true }, status: 201 });
			}),
			route("GET", /^\/preparations\/([^/]+)\/files\/([^/]+)\/actions$/, ({ params, userId }) => {
				this.ownedPreparation(userId, params[0]);

				return ({ json: { actions: this.fileOf(params[0], params[1]).actions, fileId: params[1] } });
			}),

			// ---------- Vocabulary ----------
			route("GET", /^\/workspaces\/([^/]+)\/preparations\/([^/]+)\/vocabulary$/, ({ params, userId }) => {
				this.ownedPreparation(userId, params[1], params[0]);

				return ({ json: this.terms.filter((term) => this.preparationTerms.has(`${params[1]}:${term.id}`)).map((term) => this.formatTerm(term)) });
			}),
			route("POST", /^\/workspaces\/([^/]+)\/preparations\/([^/]+)\/vocabulary\/bulk$/, ({ body, params, userId }) => {
				const [workspaceId, preparationId] = params;
				this.ownedPreparation(userId, preparationId, workspaceId);

				type TermInput = { clientId?: string; colorJson: unknown; id?: string; occurrence?: Omit<FakeOccurrence, "termId">; translations: Record<string, string>; };
				const items = body.terms as Array<TermInput>;
				// DTO validation (the whole request is refused before anything is written)
				for (const item of items) {
					if (item.id !== undefined) assertClientId(item.id, "id");
					if (!item.id || (item.clientId !== undefined && item.clientId !== null)) assertClientId(item.clientId, "clientId");
					assertEncryptedRecord(item.translations, "translations");
					if (item.occurrence) {
						assertClientId(item.occurrence.pdfFileId, "occurrence.pdfFileId");
						assertEncryptedValue(item.occurrence.text, "occurrence.text");
						assertEncryptedValue(item.occurrence.filePath, "occurrence.filePath");
						if (!Number.isInteger(item.occurrence.pageIndex) || item.occurrence.pageIndex < 0) throw new HttpError(400, "occurrence.pageIndex must be an integer");
					}
				}
				for (const item of items) {
					if (item.occurrence && !this.files.some((file) => file.id === item.occurrence!.pdfFileId && file.preparationId === preparationId)) {
						throw new HttpError(404, "PdfFile not found");
					}
				}
				const isInWorkspace = (term: FakeTerm) => this.workspaceTerms.has(`${workspaceId}:${term.id}`);

				const results = items.map((item) => {
					let term: FakeTerm | undefined;
					if (item.id) {
						// Only terms already attached to this (owned) workspace can be updated
						term = this.terms.find((existing) => existing.id === item.id && isInWorkspace(existing));
						if (!term) throw new HttpError(404, `VocabularyTerm ${item.id} not found`);
					} else {
						// B22: a term created with this client id in this workspace by a lost attempt is updated
						term = this.terms.find((existing) => existing.clientId === item.clientId && isInWorkspace(existing));
					}
					if (term) {
						term.translations = item.translations;
						term.colorJson = item.colorJson;
					} else {
						// A new term is created with `id = clientId`; an id taken by a term of another workspace → 409
						if (this.terms.some((existing) => existing.id === item.clientId)) throw new HttpError(409, ID_CONFLICT_ERROR);
						term = { clientId: item.clientId!, colorJson: item.colorJson, createdAt: now(), id: item.clientId!, translations: item.translations };
						this.terms.push(term);
					}
					this.preparationTerms.add(`${preparationId}:${term.id}`);
					this.workspaceTerms.add(`${workspaceId}:${term.id}`);

					if (item.occurrence) {
						const { filePath, language, pageIndex, pdfFileId, text } = item.occurrence;
						const existing = this.occurrences.find((occurrence) => (
							occurrence.termId === term.id && occurrence.pdfFileId === pdfFileId && occurrence.pageIndex === pageIndex
						));
						if (existing) {
							Object.assign(existing, { filePath, language, text });
						} else {
							this.occurrences.push({ filePath, language, pageIndex, pdfFileId, termId: term.id, text });
						}
					}

					return ({ colorJson: term.colorJson, id: term.id, translations: term.translations });
				});

				return ({ json: results, status: 201 });
			}),
			route("DELETE", /^\/workspaces\/([^/]+)\/preparations\/([^/]+)\/vocabulary\/([^/]+)$/, ({ params, userId }) => {
				const [workspaceId, preparationId, termId] = params;
				this.ownedPreparation(userId, preparationId, workspaceId);
				if (!this.preparationTerms.delete(`${preparationId}:${termId}`)) throw new HttpError(404, "Term not linked to this preparation");

				return ({ json: { ok: true } });
			}),
			route("GET", /^\/workspaces\/([^/]+)\/vocabulary$/, ({ params, userId }) => {
				this.ownedWorkspace(userId, params[0]);

				return ({ json: this.terms.filter((term) => this.workspaceTerms.has(`${params[0]}:${term.id}`)).reverse().map((term) => this.formatTerm(term)) });
			}),
			route("PATCH", /^\/workspaces\/([^/]+)\/vocabulary\/translations$/, ({ body, params, userId }) => {
				const workspace = this.ownedWorkspace(userId, params[0]);
				const languages = new Set([...workspace.languages, workspace.nativeLanguage]);
				const items = body.terms as Array<{ id: string; translations: Record<string, string>; }>;
				for (const item of items) {
					for (const [lang, value] of Object.entries(item.translations)) {
						if (!languages.has(lang) || !isEncryptedEnvelope(value)) throw new HttpError(400, "invalid translation");
					}
				}
				const counts = { skipped: 0, updated: 0 };
				for (const item of items) {
					const term = this.terms.find((existing) => existing.id === item.id && this.workspaceTerms.has(`${workspace.id}:${existing.id}`));
					const added = term ? Object.entries(item.translations).filter(([lang]) => !term.translations[lang]) : [];
					if (!term || added.length === 0) {
						counts.skipped += 1;
						continue;
					}
					term.translations = { ...term.translations, ...Object.fromEntries(added) };
					counts.updated += 1;
				}

				return ({ json: counts });
			}),

			// ---------- Colour panels (names encrypted, colour values in clear) ----------
			route("GET", /^\/color-panels$/, ({ userId }) => ({ json: this.colorPanels.filter((panel) => panel.userId === userId) })),
			route("POST", /^\/color-panels$/, ({ body, userId }) => {
				const colors = body.colors as Array<{ id: string; name: string; value: string; }>;
				assertClientId(body.id, "id");
				assertEncryptedValue(body.name, "name");
				for (const color of colors) {
					assertClientId(color.id, "colors.id");
					assertEncryptedValue(color.name, "colors.name");
				}
				this.assertNoDuplicateColorIds(colors);
				const workspace = body.workspaceId ? this.ownedWorkspace(userId, body.workspaceId) : null;

				// Created atomically: the caller's panel with this id is a lost response (returned unchanged); a panel id
				// of another owner or a colour id of another panel → 409
				const existing = this.colorPanels.find((panel) => panel.id === body.id);
				if (existing?.userId === userId) return ({ json: existing, status: 201 });
				const takenColorIds = new Set(this.colorPanels.flatMap((panel) => panel.colors.map((color) => color.id)));
				if (existing || colors.some((color) => takenColorIds.has(color.id))) throw new HttpError(409, ID_CONFLICT_ERROR);

				const panel: FakeColorPanel = {
					colors: colors.map((color) => ({ id: color.id, name: color.name, panelId: body.id, value: color.value })),
					id: body.id,
					name: body.name,
					userId,
				};
				this.colorPanels.push(panel);
				if (workspace) workspace.colorPanelId = panel.id;

				return ({ json: panel, status: 201 });
			}),
			route("GET", /^\/color-panels\/([^/]+)$/, ({ params, userId }) => ({ json: this.ownedColorPanel(userId, params[0]) })),
			route("PATCH", /^\/color-panels\/([^/]+)$/, ({ body, params, userId }) => {
				const panel = this.ownedColorPanel(userId, params[0]);
				const colors = (body.colors ?? []) as Array<{ id: string; name: string; value: string; }>;
				assertEncryptedValue(body.name, "name", { optional: true });
				for (const color of colors) {
					assertClientId(color.id, "colors.id");
					assertEncryptedValue(color.name, "colors.name");
				}
				this.assertNoDuplicateColorIds(colors);
				// An id of this panel → update, an id that exists nowhere → create with it, an id of another panel → 400.
				// Colours not sent are kept (like the API)
				const otherPanelColorIds = new Set(this.colorPanels.filter((item) => item !== panel).flatMap((item) => item.colors.map((color) => color.id)));
				if (colors.some((color) => otherPanelColorIds.has(color.id))) throw new HttpError(400, "Some color ids do not belong to this panel");

				if (body.name !== undefined) panel.name = body.name;
				for (const color of colors) {
					const existing = panel.colors.find((item) => item.id === color.id);
					if (existing) {
						existing.name = color.name;
						existing.value = color.value;
					} else {
						panel.colors.push({ id: color.id, name: color.name, panelId: panel.id, value: color.value });
					}
				}

				return ({ json: panel });
			}),
			route("DELETE", /^\/color-panels\/([^/]+)$/, ({ params, userId }) => {
				const panel = this.ownedColorPanel(userId, params[0]);
				this.colorPanels.splice(this.colorPanels.indexOf(panel), 1);

				return ({ json: panel });
			}),

			// ---------- Translate (DeepL mocked: deterministic "<text> [<locale>]") ----------
			route("POST", /^\/translate$/, ({ body }) => ({
				json: Object.fromEntries((body.targets as Array<string>).map((target) => [target, `${body.text} [${target}]`])),
				status: 201,
			})),
		]);
	}
}
