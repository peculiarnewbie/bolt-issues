/** A person's role in the deployment. Each role holds the ones before it. */
export const ROLES = ["viewer", "member", "admin"] as const;
export type Role = (typeof ROLES)[number];

/**
 * Every permission an operation can require. A module adds its own by
 * augmenting this interface and listing them in its `permissions`:
 *
 * ```ts
 * declare module "@bolt-issues/api" {
 * 	interface Permissions { "git.merge": true }
 * }
 * ```
 */
export interface Permissions {
	"issues.read": true;
	"issues.write": true;
	"teams.admin": true;
	"people.admin": true;
	"repos.read": true;
	"repos.write": true;
	"repos.admin": true;
	"media.read": true;
	"media.write": true;
	"media.admin": true;
	"apps.read": true;
	"apps.write": true;
}

export type Permission = keyof Permissions & string;

export type PermissionInfo = {
	/** The lowest role that holds it. */
	role: Role;
	/** One line, shown when a person creates a token or approves an app. */
	description: string;
	/**
	 * False when only a person in the browser may use it. A token (an
	 * agent, the CLI, an OAuth app) can never be granted it.
	 */
	tokens: boolean;
};

export type PermissionTable = { readonly [P in Permission]?: PermissionInfo };

export const CORE_PERMISSIONS = {
	"issues.read": {
		role: "viewer",
		tokens: true,
		description: "Read teams, issues, comments, projects and views.",
	},
	"issues.write": {
		role: "member",
		tokens: true,
		description:
			"Create and change issues, comments, criteria and links; claim work.",
	},
	"teams.admin": {
		role: "admin",
		tokens: true,
		description: "Create teams and change their states and labels.",
	},
	"people.admin": {
		role: "admin",
		tokens: false,
		description: "Invite people and change their roles.",
	},
} as const satisfies PermissionTable;

export const GIT_PERMISSIONS = {
	"repos.read": {
		role: "viewer",
		tokens: true,
		description:
			"Read repositories, code, commits, pull requests, comments and reviews.",
	},
	"repos.write": {
		role: "member",
		tokens: true,
		description:
			"Create and update pull requests, push to PR refs, comment and review.",
	},
	"repos.admin": {
		role: "admin",
		tokens: true,
		description:
			"Create repositories and change repository settings and contributors.",
	},
} as const satisfies PermissionTable;

export const MEDIA_PERMISSIONS = {
	"media.read": {
		role: "viewer",
		tokens: true,
		description: "See and download files in private media folders.",
	},
	"media.write": {
		role: "member",
		tokens: true,
		description: "Upload, replace and delete media files.",
	},
	"media.admin": {
		role: "admin",
		tokens: true,
		description: "Make a media folder public or private.",
	},
} as const satisfies PermissionTable;

export const APPS_PERMISSIONS = {
	"apps.read": {
		role: "viewer",
		tokens: true,
		description: "Open apps and read their versions and logs.",
	},
	"apps.write": {
		role: "member",
		tokens: true,
		description:
			"Create apps, and choose the live version of or delete those " +
			"whose repository you maintain.",
	},
} as const satisfies PermissionTable;

const rank = (role: Role) => ROLES.indexOf(role);

/**
 * What a caller may do: the permissions their role holds, narrowed to a
 * token's scopes when the call carries a token.
 */
export function permissionsFor(
	table: PermissionTable,
	role: Role,
	scopes?: readonly Permission[],
): ReadonlySet<Permission> {
	const granted = new Set<Permission>();
	for (const [name, info] of Object.entries(table) as [
		Permission,
		PermissionInfo,
	][]) {
		if (rank(role) < rank(info.role)) continue;
		if (scopes && (!info.tokens || !scopes.includes(name))) continue;
		granted.add(name);
	}
	return granted;
}
