import { readFileSync } from "node:fs";
import { accessPolicy } from "./src/access-policy.ts";

// Keep account-specific settings out of the published checkout. The same
// input drives dry runs, initial provisioning and upgrades.
export function readInstall(path: string) {
	return parseInstall(JSON.parse(readFileSync(path, "utf8")));
}

export function parseInstall(value: Record<string, unknown>) {
	if (
		typeof value.name !== "string" ||
		!/^[a-z0-9][a-z0-9-]{0,62}$/.test(value.name) ||
		typeof value.accountId !== "string" ||
		!/^[a-f0-9]{32}$/.test(value.accountId) ||
		(value.databaseId !== undefined &&
			(typeof value.databaseId !== "string" ||
				!/^[a-f0-9-]{36}$/.test(value.databaseId)))
	)
		throw new Error(
			"Check the Worker name, account ID and D1 ID in BOLT_INSTALL.",
		);
	const access = accessPolicy(value.access);
	if (
		!access.hostname.startsWith(value.name + ".") ||
		!access.hostname.endsWith(".workers.dev")
	)
		throw new Error(
			"Use the selected Worker's exact workers.dev hostname.",
		);
	const { publicHostname } = value;
	if (
		publicHostname !== undefined &&
		(typeof publicHostname !== "string" ||
			publicHostname.length > 253 ||
			!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(
				publicHostname,
			) ||
			publicHostname.endsWith(".workers.dev"))
	)
		throw new Error(
			"Use an exact custom domain for publicHostname, without a scheme or path.",
		);
	return {
		name: value.name,
		accountId: value.accountId,
		databaseId: value.databaseId,
		publicHostname,
		access,
	};
}
