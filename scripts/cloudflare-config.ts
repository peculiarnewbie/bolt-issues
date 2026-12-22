/**
 * Writes apps/worker/wrangler.jsonc from apps/worker/cloudflare.config.ts,
 * with the conversion `cf build` itself uses. `cf` reads the .ts file;
 * Wrangler (`wrangler types`) reads the generated copy.
 *
 *   bun scripts/cloudflare-config.ts          write it
 *   bun scripts/cloudflare-config.ts --check  fail if it's stale
 */
import { join } from "node:path";
import {
	convertToWranglerConfig,
	resolveAndParseConfig,
} from "@cloudflare/config";

// The checked-in copy has the default tools and no operator settings,
// whatever the shell that writes or checks it has set.
delete process.env.KUAU_INSTALL;
delete process.env.KUAU_TOOLS;
const worker = join(import.meta.dir, "../apps/worker");
const config = (await import(join(worker, "cloudflare.config.ts"))).default;
const parsed = await resolveAndParseConfig(config, {
	isPreview: false,
	mode: undefined,
});
if (!parsed.success) throw new Error(String(parsed.error));

const wrangler = convertToWranglerConfig(parsed.data) as Record<
	string,
	unknown
>;
const tooling = (await import(join(worker, "wrangler.config.ts"))).default;
wrangler.assets = {
	...(wrangler.assets as object),
	directory: tooling.assetsDirectory,
};

const source =
	"// Generated from cloudflare.config.ts by scripts/cloudflare-config.ts.\n" +
	"// Don't edit it: change cloudflare.config.ts and run that.\n" +
	`${JSON.stringify(wrangler, null, "\t")}\n`;
const target = join(worker, "wrangler.jsonc");
const current = await Bun.file(target)
	.text()
	.catch(() => "");
if (current !== source) {
	if (process.argv.includes("--check")) {
		console.error("wrangler.jsonc is stale: run bun run cf:config");
		process.exit(1);
	}
	await Bun.write(target, source);
	console.log("wrote apps/worker/wrangler.jsonc");
}
