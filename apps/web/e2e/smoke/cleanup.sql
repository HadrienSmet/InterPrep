-- Deletes the throwaway accounts of the staging smoke suite (e2e/smoke) and everything they own, including the
-- leftovers of runs that failed before deleting their workspace. Run by .github/workflows/smoke-staging.yml:
--   psql "$MIGRATE_DATABASE_URL" -v ON_ERROR_STOP=1 -f apps/web/e2e/smoke/cleanup.sql
-- Double guard: refuses any database but staging's, and only touches users whose email matches the smoke pattern.
-- S3 objects are not deleted here (plan ops-automation §10 follow-up).

BEGIN;

DO $$
DECLARE
	deleted_terms integer;
	deleted_users integer;
BEGIN
	IF current_database() <> 'leonor-app-api_dev' THEN
		RAISE EXCEPTION 'smoke cleanup refused: database "%" is not the staging database', current_database();
	END IF;

	-- Terms are shared through join tables (no cascade from the user): delete those reachable from smoke workspaces
	-- only, never one still linked to a workspace, preparation or file of another user
	WITH smoke_workspaces AS (
		SELECT workspace."id"
		FROM "Workspace" workspace
		JOIN "User" owner ON owner."id" = workspace."userId"
		WHERE owner."email" LIKE 'smoke-%@smoke.interpreter-app.eu'
	),
	smoke_terms AS (
		SELECT link."termId" AS "id"
		FROM "WorkspaceVocabularyTerm" link
		WHERE link."workspaceId" IN (SELECT "id" FROM smoke_workspaces)
		UNION
		SELECT link."termId"
		FROM "PreparationVocabularyTerm" link
		JOIN "Preparation" preparation ON preparation."id" = link."preparationId"
		WHERE preparation."workspaceId" IN (SELECT "id" FROM smoke_workspaces)
	)
	DELETE FROM "VocabularyTerm" term
	WHERE term."id" IN (SELECT "id" FROM smoke_terms)
		AND NOT EXISTS (
			SELECT 1
			FROM "WorkspaceVocabularyTerm" link
			WHERE link."termId" = term."id"
				AND link."workspaceId" NOT IN (SELECT "id" FROM smoke_workspaces)
		)
		AND NOT EXISTS (
			SELECT 1
			FROM "PreparationVocabularyTerm" link
			JOIN "Preparation" preparation ON preparation."id" = link."preparationId"
			WHERE link."termId" = term."id"
				AND preparation."workspaceId" NOT IN (SELECT "id" FROM smoke_workspaces)
		)
		AND NOT EXISTS (
			SELECT 1
			FROM "VocabularyOccurrence" occurrence
			JOIN "PdfFile" file ON file."id" = occurrence."pdfFileId"
			JOIN "Preparation" preparation ON preparation."id" = file."preparationId"
			WHERE occurrence."termId" = term."id"
				AND preparation."workspaceId" NOT IN (SELECT "id" FROM smoke_workspaces)
		);
	GET DIAGNOSTICS deleted_terms = ROW_COUNT;

	-- Cascades to workspaces, preparations, files, occurrences, join rows and colour panels
	DELETE FROM "User" WHERE "email" LIKE 'smoke-%@smoke.interpreter-app.eu';
	GET DIAGNOSTICS deleted_users = ROW_COUNT;

	RAISE NOTICE 'smoke cleanup: % user(s) and % vocabulary term(s) deleted', deleted_users, deleted_terms;
END
$$;

COMMIT;
