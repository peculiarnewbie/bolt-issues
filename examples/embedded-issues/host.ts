import { createIssues } from "@bolt-issues/core/issues";
import { issueMigrations, migrate } from "@bolt-issues/core/issues/d1";

// A session already verified by the host. Never take these grants from a request.
type Session = {
	person: string;
	grant: string;
	client: "browser" | "agent";
	label: string;
	role: "viewer" | "editor" | "owner";
};

// The host decides when to upgrade its dedicated Issues binding.
export const install = (db: D1Database) => migrate(db, issueMigrations);

export function issuesFor(db: D1Database, session: Session) {
	const issues = createIssues({
		db,
		authorize: (_, permission) => {
			switch (permission) {
				case "issues.read":
					return true;
				case "issues.write":
					return session.role !== "viewer";
				case "teams.admin":
					return session.role === "owner";
			}
		},
	});

	return issues.forActor({
		userId: session.person,
		credentialId: session.grant,
		via: session.client,
		label: session.label,
	});
}
