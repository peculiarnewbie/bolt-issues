import { expect, test } from "bun:test";
import { bill, usageOf, type Team, type Usage } from "../src/estimate";

const nothing: Usage = {
	requests: 0,
	cpuMs: 0,
	rowsRead: 0,
	rowsWritten: 0,
	objectRequests: 0,
	objectGbs: 0,
	gitOperations: 0,
	gitGb: 0,
	fileGb: 0,
	fileReads: 0,
	dynamicWorkers: 0,
};
const small: Team = {
	people: 10,
	changes: 200,
	git: 50,
	code: 0.05,
	files: 5,
	views: 1000,
	apps: 5,
	calls: 1000,
};

test("matches the worked examples on Cloudflare's Workers pricing page", () => {
	const workers = (requests: number) =>
		bill({ ...nothing, requests, cpuMs: requests * 7 }).total;
	expect(workers(15e6)).toBeCloseTo(8);
	expect(workers(100e6)).toBeCloseTo(45.4);
});

test("rounds up where Cloudflare does", () => {
	// 1.1 GB past the allowance is billed as 2.
	expect(bill({ ...nothing, fileGb: 11.1 }).total).toBeCloseTo(0.037);
	expect(
		bill({ ...nothing, objectGbs: 900_000, dynamicWorkers: 1 }).total,
	).toBeCloseTo(17.5);
});

test("a small team pays nothing until it needs Workers Paid", () => {
	const all = ["issues", "git", "media"] as const;
	expect(bill(usageOf(all, small))).toMatchObject({ paid: false, total: 0 });
	const apps = bill(usageOf(["git", "apps"], small));
	expect(apps).toMatchObject({ paid: true, total: 5 });
	expect(apps.reasons).toEqual(["Apps"]);
	const code = bill(usageOf(["git"], { ...small, code: 0.5 }));
	expect(code.reasons).toEqual(["more than 100 MB of repositories"]);
	// Stored files cost the same on either plan.
	const files = bill(usageOf(["media"], { ...small, files: 100 }));
	expect(files.paid).toBe(false);
	expect(files.total).toBeCloseTo(90 * 0.0185);
});

test("a tool that is off adds nothing", () => {
	const services = (tools: Parameters<typeof usageOf>[0]) =>
		bill(usageOf(tools, small)).lines.map(({ service }) => service);
	expect(services(["git"])).toEqual(["Workers", "D1", "Artifacts"]);
	expect(services(["media"])).toEqual(["Workers", "D1", "R2"]);
});
