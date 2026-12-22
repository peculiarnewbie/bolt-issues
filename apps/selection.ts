/** The build, Cloudflare configuration and web entry share this selection.
 * Set BOLT_TOOLS=none for the empty installation, or a comma-separated list
 * of tools (issues, git). An unset value keeps existing deployments on Issues.
 * Set BOLT_UI=solid (default) or BOLT_UI=react to choose the browser app.
 * Reject typos instead of silently disabling tools or switching UIs.
 */
export type Tool = "issues" | "git";
export const defaultTools: readonly Tool[] = ["issues"];

export function selectTools(value: string | undefined): readonly Tool[] {
	if (value === undefined) return defaultTools;
	const trimmed = value.trim();
	if (trimmed === "none") return [];
	const parts = trimmed.split(",").map((part) => part.trim());
	const selected: Tool[] = [];
	for (const part of parts) {
		if (part !== "issues" && part !== "git") {
			throw new Error(
				"Set BOLT_TOOLS to none, issues, git, or issues,git.",
			);
		}
		if (!selected.includes(part)) selected.push(part);
	}
	return selected;
}

export type Ui = "solid" | "react";
export const defaultUi: Ui = "solid";

export function selectUi(value: string | undefined): Ui {
	if (value === undefined) return defaultUi;
	const trimmed = value.trim();
	if (trimmed === "solid" || trimmed === "react") return trimmed;
	throw new Error("Set BOLT_UI to solid or react.");
}

export function webAppDir(ui: Ui = selectUi(process.env.BOLT_UI)): string {
	return ui === "react" ? "apps/web-react" : "apps/web";
}
