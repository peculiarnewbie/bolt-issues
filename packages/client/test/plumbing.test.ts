import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultUi, selectUi, webAppDir } from "../../../apps/selection";

const clientSrc = join(import.meta.dir, "../src");

describe("UI selection plumbing", () => {
	test("selectUi defaults to solid, accepts solid/react, and rejects typos", () => {
		expect(defaultUi).toBe("solid");
		expect(selectUi(undefined)).toBe("solid");
		expect(selectUi("solid")).toBe("solid");
		expect(selectUi(" react ")).toBe("react");
		expect(() => selectUi("svelte")).toThrow("KUAU_UI");
	});

	test("webAppDir maps solid and react to sibling app directories", () => {
		expect(webAppDir("solid")).toBe("apps/web");
		expect(webAppDir("react")).toBe("apps/web-react");
	});
});

describe("framework-agnostic client subpaths", () => {
	const agnosticFiles = [
		"api.ts",
		"apply.ts",
		"cache.ts",
		"dates.ts",
		"persist.ts",
		"source.ts",
		"store.ts",
		"views.ts",
	];

	test("have zero solid-js imports and do not import Solid adapter modules", () => {
		const forbidden =
			/\bfrom\s+["'](?:solid-js|@solidjs\/|\.\/team-cache|\.\/registry)/;
		for (const file of agnosticFiles) {
			const source = readFileSync(join(clientSrc, file), "utf8");
			expect(source, `${file} must stay Solid-free`).not.toMatch(
				forbidden,
			);
		}
	});
});
