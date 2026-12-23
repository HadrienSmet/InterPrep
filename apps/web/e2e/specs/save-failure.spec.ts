import { decodeStoredActions } from "../fixtures/crypto";
import { makePdf } from "../fixtures/pdf";
import { SEEDED_FILE, seedPreparation } from "../fixtures/seeds";
import { expect, test } from "../fixtures/test";

const CHUNK_ROUTE = /^\/preparations\/[^/]+\/files\/[^/]+\/actions\/chunk$/;
const FILE_NAME = "plenary-session.pdf";

test.describe("Saving failures", () => {
	test("a failed save shows an error, keeps the changes, and retrying does not duplicate anything", async ({ backend, preparation, shell, signIn }) => {
		await signIn();
		await shell.goTo("preparations");
		// Every actions upload fails until the "network" comes back (the client already retries an upload once)
		const restoreNetwork = backend.failNext("POST", CHUNK_ROUTE, { times: Number.POSITIVE_INFINITY });

		await preparation.createNew();
		await preparation.title.fill("Plenary session");
		await preparation.drop([{ bytes: await makePdf(), path: FILE_NAME }]);
		await preparation.assignLanguage("English", [FILE_NAME]);
		await preparation.openFile(FILE_NAME);
		await preparation.annotate("highlight", "renewable energy");
		await preparation.addVocabularyTerm("carbon neutrality");

		await preparation.save();

		await expect(preparation.saveError).toBeVisible();
		await expect(preparation.saveButton).toBeEnabled();
		await expect(preparation.saveButton).toHaveAccessibleName(/could not be fully saved/);
		// The local changes are kept
		expect(await preparation.annotatedPixelsOver("renewable energy")).toBeGreaterThan(0);
		// Partially saved: the preparation and the file exist server-side, without annotations or terms
		expect(backend.preparations).toHaveLength(1);
		expect(backend.files).toHaveLength(1);
		expect(backend.files[0].actions).toBe("");
		expect(backend.terms).toHaveLength(0);

		restoreNetwork();
		await preparation.saveNew();

		await expect(preparation.saveError).toBeHidden();
		// Resumed, not restarted: same preparation, same file, a single encrypted PDF in S3, one term
		expect(backend.preparations).toHaveLength(1);
		expect(backend.files).toHaveLength(1);
		expect(backend.s3Objects.size).toBe(1);
		expect(backend.apiRequests("POST", /\/preparations$/)).toHaveLength(1);
		expect(backend.apiRequests("POST", /\/files$/)).toHaveLength(1);
		expect(backend.terms).toHaveLength(1);
		expect(backend.files[0].actions).not.toBe("");
	});

	test("a transient chunk failure is retried transparently", async ({ backend, preparation, shell, signIn, user }) => {
		await seedPreparation(backend, user, { title: "Retry me" });
		await signIn();
		await shell.goTo("preparations");
		await preparation.open("Retry me");
		await preparation.openFile(SEEDED_FILE);
		await preparation.enableEditing();
		await preparation.annotate("underline", "renewable energy");

		backend.failNext("POST", CHUNK_ROUTE, { times: 1 });
		await preparation.saveAndWait();

		await expect(preparation.saveError).toBeHidden();
		expect(backend.apiRequests("POST", CHUNK_ROUTE).length).toBeGreaterThanOrEqual(2);
		const actions = await decodeStoredActions(await backend.keyOf(user.email), backend.files[0].actions, backend.files[0].id) as Record<string, { elements: Array<{ element: { tool?: string; }; }>; }>;
		expect(actions["1"].elements.map(({ element }) => element.tool)).toEqual(["underline"]);
	});
});
