export type Tool = "issues" | "git" | "media" | "apps";

export const modules = [
	{ tool: "issues", name: "Issues", icon: "list" },
	{ tool: "git", name: "Git", icon: "branch" },
	{ tool: "media", name: "Media", icon: "image" },
	{ tool: "apps", name: "Apps", icon: "app" },
] as const;

/** What each tool adds to a deployment, as in apps/worker/cloudflare.config.ts. */
export const services: {
	name: string;
	use: string | Partial<Record<Tool, string>>;
}[] = [
	{ name: "Workers", use: "The app and its API" },
	{ name: "D1", use: "Accounts, tokens and records" },
	{
		name: "Durable Objects",
		use: { issues: "Live updates", apps: "Each app's server and data" },
	},
	{ name: "Cron Triggers", use: { issues: "Ends expired claims" } },
	{ name: "Artifacts", use: { git: "Repositories" } },
	{ name: "R2", use: { media: "Uploaded files", apps: "Published pages" } },
	{ name: "Dynamic Workers", use: { apps: "Runs each app's code" } },
];

/** Turns one tool on or off. Apps live in repositories, so they need Git. */
export function toggle(selected: readonly Tool[], tool: Tool): Tool[] {
	const order: Tool[] = ["issues", "git", "media", "apps"];
	const on = new Set(selected);
	if (on.delete(tool)) {
		if (tool === "git") on.delete("apps");
	} else {
		on.add(tool);
		if (tool === "apps") on.add("git");
	}
	return order.filter((item) => on.has(item));
}
