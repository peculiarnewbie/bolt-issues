export const repository = "https://github.com/peculiarnewbie/bolt-issues";

/** The guides, in reading order. The public site renders them; every
 * deployment serves their Markdown for agents (web/guide-files.ts). */
export const chapters = [
	{
		source: "docs/quickstart.md",
		key: "start",
		name: "Get started",
		icon: "book",
		section: "Essentials",
	},
	{
		source: "docs/deploy.md",
		key: "deploy",
		name: "Deploy to Cloudflare",
		icon: "cloud",
		section: "Essentials",
	},
	{
		source: "docs/sign-in.md",
		key: "auth",
		name: "Sign-in",
		icon: "guide",
		section: "Essentials",
	},
	{
		source: "docs/workspace.md",
		key: "workspace",
		name: "Issues",
		icon: "list",
		section: "Tools",
	},
	{
		source: "docs/git.md",
		key: "git",
		name: "Git hosting",
		icon: "branch",
		section: "Tools",
	},
	{
		source: "docs/media.md",
		key: "media",
		name: "Media",
		icon: "image",
		section: "Tools",
	},
	{
		source: "docs/apps.md",
		key: "apps",
		name: "Apps",
		icon: "app",
		section: "Tools",
	},
	{
		source: "docs/agents.md",
		key: "agents",
		name: "Agents",
		icon: "agent",
		section: "Agents and scripts",
	},
	{
		source: "docs/api.md",
		key: "api",
		name: "HTTP API",
		icon: "code",
		section: "Agents and scripts",
	},
	{
		source: "examples/embedded-issues/README.md",
		key: "embedding",
		name: "Embed Issues",
		icon: "terminal",
		section: "Libraries",
	},
	{
		source: "packages/ui/README.md",
		key: "ui",
		name: "Component library",
		icon: "guide",
		section: "Libraries",
	},
] as const;

export type Topic = (typeof chapters)[number]["key"];

/** Where the app sends people to read a guide. */
export function guideLink(topic: Topic) {
	const { source } = chapters.find(({ key }) => key === topic)!;
	return repository + "/blob/main/" + source;
}
