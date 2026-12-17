// @ts-check
import eslint from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
	{
		ignores: ["eslint.config.mjs"],
	},
	eslint.configs.recommended,
	...tseslint.configs.recommendedTypeChecked,
	{
		languageOptions: {
		globals: {
			...globals.node,
			...globals.jest,
		},
		ecmaVersion: 5,
		sourceType: "module",
		parserOptions: {
			projectService: true,
			tsconfigRootDir: import.meta.dirname,
		},
		},
	},
	{
		rules: {
		"@typescript-eslint/no-explicit-any": "off",
		"@typescript-eslint/no-floating-promises": "warn",
		"@typescript-eslint/no-unsafe-argument": "error",
		"@typescript-eslint/no-unused-vars": [
			"error",
				{
					argsIgnorePattern: "^_",
					varsIgnorePattern: "^_",
					caughtErrorsIgnorePattern: "^_",
				},
			],
		},
	},
	{
		// Tests only (unit specs, e2e specs, shared test doubles). Production code keeps every rule.
		files: ["src/**/*.spec.ts", "src/test-utils/**/*.ts", "test/**/*.ts"],
		rules: {
			// supertest's `res.body`, Nest's `app.getHttpServer()`, `jest.fn()` mocks and `mock.calls` are typed `any`
			// by their libraries: specs assert on them directly, typing every access would only add casts
			"@typescript-eslint/no-unsafe-argument": "off",
			"@typescript-eslint/no-unsafe-assignment": "off",
			"@typescript-eslint/no-unsafe-call": "off",
			"@typescript-eslint/no-unsafe-member-access": "off",
			"@typescript-eslint/no-unsafe-return": "off",
			// Fakes and mocks implement Promise-returning APIs (Prisma, Redis, fetch) with `async () => value`
			"@typescript-eslint/require-await": "off",
			// `expect(service.method).toHaveBeenCalled()` references jest mocks, never calls them unbound
			"@typescript-eslint/unbound-method": "off",
		},
	},
);
