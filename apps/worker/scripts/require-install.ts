// Runs before a deploy. Without an install file the Worker gets the default
// name, which could replace another deployment in the same account.
import { readInstall } from "../install.ts";

const path = process.env.BOLT_INSTALL;
if (!path) {
	console.error(
		"Set BOLT_INSTALL to your install file before deploying. It names the " +
			"Worker and the account. See docs/deploy.md, section 2.",
	);
	process.exit(1);
}
const { name, accountId } = readInstall(path);
console.log(`Deploying ${name} to account ${accountId}.`);
