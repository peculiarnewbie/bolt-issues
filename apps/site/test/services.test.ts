import { expect, test } from "bun:test";
import { join } from "node:path";
import { services, toggle, type Tool } from "../src/services";

const config = join(import.meta.dir, "../../worker/cloudflare.config.ts");
const names: Record<string, string> = {
	d1: "D1",
	"durable-object": "Durable Objects",
	artifacts: "Artifacts",
	r2: "R2",
	"worker-loader": "Dynamic Workers",
};

/** The services a real deployment of these tools would use. */
async function deployed(tools: Tool[]) {
	const before = { ...process.env };
	process.env.KUAU_TOOLS = tools.join(",") || "none";
	delete process.env.KUAU_INSTALL;
	try {
		const { default: value } = await import(`${config}?${tools}`);
		const { env, triggers } = value.worker;
		const used = new Set(["Workers"]);
		for (const binding of Object.values(env) as { type: string }[])
			used.add(names[binding.type] ?? binding.type);
		if (triggers) used.add("Cron Triggers");
		return [...used].sort();
	} finally {
		process.env.KUAU_TOOLS = before.KUAU_TOOLS;
		if (before.KUAU_TOOLS === undefined) delete process.env.KUAU_TOOLS;
		if (before.KUAU_INSTALL) process.env.KUAU_INSTALL = before.KUAU_INSTALL;
	}
}

test("the picker lists what each tool really deploys", async () => {
	const choices: Tool[][] = [
		[],
		["issues"],
		["git"],
		["media"],
		["git", "apps"],
		["issues", "git", "media", "apps"],
	];
	for (const tools of choices) {
		const shown = services
			.filter(
				({ use }) =>
					typeof use === "string" || tools.some((tool) => use[tool]),
			)
			.map(({ name }) => name)
			.sort();
		expect(shown).toEqual(await deployed(tools));
	}
});

test("apps bring Git, and leave with it", () => {
	expect(toggle([], "apps")).toEqual(["git", "apps"]);
	expect(toggle(["git", "apps"], "git")).toEqual([]);
	expect(toggle(["git"], "issues")).toEqual(["issues", "git"]);
});
