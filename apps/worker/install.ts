import { readFileSync } from "node:fs";
import { accessPolicy, type AccessPolicy } from "./src/access-policy.ts";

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
			"Check the Worker name, account ID and D1 ID in KUAU_INSTALL.",
		);
	const access =
		value.access === undefined ? undefined : accessPolicy(value.access);
	if (
		access &&
		(!access.hostname.startsWith(value.name + ".") ||
			!access.hostname.endsWith(".workers.dev"))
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
	// Access protects exactly one address, so there is no second one to serve.
	if (access && publicHostname !== undefined)
		throw new Error(
			"Remove publicHostname: with Access, people use access.hostname. The public site is its own Worker now, see apps/site/README.md.",
		);
	return {
		...signIn(value, access),
		name: value.name,
		accountId: value.accountId,
		databaseId: value.databaseId,
		publicHostname,
	};
}

/**
 * Cloudflare Access when `access` is there, otherwise the built-in sign-in
 * with `ownerEmail`. Its secrets are set on the Worker, never written here.
 */
function signIn(value: Record<string, unknown>, access?: AccessPolicy) {
	const { ownerEmail, allowedDomains = [] } = value;
	if (access) {
		if (ownerEmail !== undefined || value.allowedDomains !== undefined)
			throw new Error(
				"With Access, set access.ownerEmail. ownerEmail and allowedDomains belong to the built-in sign-in.",
			);
		return { access };
	}
	if (
		typeof ownerEmail !== "string" ||
		!/^[^@\s]+@[^@\s]+$/.test(ownerEmail) ||
		!Array.isArray(allowedDomains) ||
		!allowedDomains.every(
			(domain): domain is string =>
				typeof domain === "string" &&
				/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(domain),
		)
	)
		throw new Error(
			"Set ownerEmail to the owner's address, and allowedDomains to a list like example.com.",
		);
	return { access, ownerEmail: ownerEmail.toLowerCase(), allowedDomains };
}
