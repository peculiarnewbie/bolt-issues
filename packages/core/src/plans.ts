import { migrations as legacy } from "./migrations.generated";
import { migrations as shared } from "./shared-migrations.generated";
import { migrations as issues } from "./issues-migrations.generated";
import { migrations as receipts } from "./receipts-migrations.generated";
import type { Migration } from "./migrate";

// The original combined baseline already created both sets of tables.
// Match only the two initial snapshots. Future migrations must always run.
const initial = "core/20261211072737_init";
const split = (plan: readonly Migration[]) =>
	plan.map((step, i) => (i === 0 ? { ...step, includedIn: initial } : step));

export const sharedMigrations = [...split(shared), ...receipts];
export const issueTables = /* @__PURE__ */ split(issues);
export const issueMigrations = /* @__PURE__ */ issueTables.concat(receipts);
/** Compatibility for callers still installing the original combined core. */
function combined() {
	return [...legacy, ...receipts, ...shared.slice(1), ...issues.slice(1)];
}
export const coreMigrations = /* @__PURE__ */ combined();
