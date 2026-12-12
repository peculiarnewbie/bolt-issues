/** The build, Cloudflare configuration and web entry share this selection.
 * Set BOLT_TOOLS=none for the empty installation. An unset value keeps
 * existing deployments on Issues. Reject typos instead of disabling tools.
 */
export type Tool = "issues";
export const defaultTools: readonly Tool[] = ["issues"];

export function selectTools(value: string | undefined): readonly Tool[] {
	if (value === undefined) return defaultTools;
	if (value === "none") return [];
	if (value === "issues") return ["issues"];
	throw new Error("Set BOLT_TOOLS to issues or none.");
}
