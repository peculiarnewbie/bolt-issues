import { ISSUE_KEY } from "@bolt-issues/core/wire";
import { t } from "elysia";

export const TeamKey = t.String({
	pattern: "^[A-Za-z][A-Za-z0-9]{0,9}$",
	description: "A team key, like WEB.",
});

export const IssueKey = t.String({
	pattern: ISSUE_KEY.source,
	description: "An issue key, like WEB-12.",
});

export const Day = t.String({
	pattern: "^\\d{4}-\\d{2}-\\d{2}$",
	description: "A date, YYYY-MM-DD.",
});

export const Priority = t.Integer({
	minimum: 0,
	maximum: 4,
	description: "0 none, 1 urgent, 2 high, 3 medium, 4 low.",
});

export const Id = t.String({ minLength: 1, maxLength: 64 });

export const Color = t.String({
	pattern: "^#[0-9a-fA-F]{6}$",
	description: "A color as #rrggbb, like #d33f33.",
});

export const VersionField = t.Integer({
	description:
		"The team's version after this write. Your synced copy is current " +
		"once a pull reaches it.",
});

export const Version = t.Object({ version: VersionField });
