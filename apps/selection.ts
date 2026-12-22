/** The build, Cloudflare configuration and web entry share this selection.
 * Set BOLT_TOOLS=none for the empty installation, or a comma-separated list
 * of tools (issues, git, media, apps). An unset value keeps existing deployments on Issues.
 * Set BOLT_UI=solid (default) or BOLT_UI=react to choose the browser app.
 * Reject typos instead of silently disabling tools or switching UIs.
 */
export type Tool = "issues" | "git" | "media" | "apps";
const allTools: readonly Tool[] = ["issues", "git", "media", "apps"];
export const defaultTools: readonly Tool[] = ["issues"];

export function selectTools(value: string | undefined): readonly Tool[] {
	if (value === undefined) return defaultTools;
	const trimmed = value.trim();
	if (trimmed === "none") return [];
	const parts = trimmed.split(",").map((part) => part.trim());
	const selected: Tool[] = [];
	for (const part of parts) {
		const tool = allTools.find((name) => name === part);
		if (!tool)
			throw new Error(
				"Set BOLT_TOOLS to none, or to any of issues, git, media and apps " +
					"with commas between them.",
			);
		if (!selected.includes(tool)) selected.push(tool);
	}
	// Apps live in repositories.
	if (selected.includes("apps") && !selected.includes("git"))
		throw new Error("Add git to BOLT_TOOLS: apps live in repositories.");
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
