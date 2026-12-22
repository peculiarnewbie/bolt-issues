/**
 * What crosses the wire to browsers and clients: plain types with no
 * runtime dependencies, safe to import from the web app.
 */
import type { RefStatus } from "./ports";

export type { CheckSummary, Ref, RefStatus } from "./ports";

export const ISSUE_KEY = /^([A-Za-z][A-Za-z0-9]{0,9})-([1-9][0-9]*)$/;

/** Issue numbers are JSON numbers. Never round a key to a different issue. */
export function parseKey(key: string): { team: string; number: number } | null {
	const match = ISSUE_KEY.exec(key);
	if (!match) return null;
	const number = Number(match[2]);
	return Number.isSafeInteger(number)
		? { team: match[1]!.toUpperCase(), number }
		: null;
}

/** Every state belongs to one category; automation speaks categories. */
export const STATE_CATEGORIES = [
	"backlog",
	"unstarted",
	"started",
	"review",
	"done",
	"canceled",
] as const;
export type StateCategory = (typeof STATE_CATEGORIES)[number];

/** done and canceled close an issue; everything else is open. */
export const isClosed = (category: StateCategory) =>
	category === "done" || category === "canceled";

export const LINK_ROLES = [
	"fixes",
	"mentions",
	"blocks",
	"blocked_by",
	"related",
	"duplicate_of",
] as const;
export type LinkRole = (typeof LINK_ROLES)[number];

export type SyncedState = {
	id: string;
	name: string;
	category: StateCategory;
	position: number;
	wipLimit: number | null;
};

export type SyncedLabel = {
	id: string;
	name: string;
	color: string;
	description: string;
};

/**
 * An issue as lists need it. Bodies, comments and history aren't here: the
 * issue page loads those.
 */
export type SyncedIssue = {
	id: string;
	number: number;
	title: string;
	stateId: string;
	priority: number;
	assigneeId: string | null;
	creatorId: string;
	agentReady: boolean;
	parentId: string | null;
	projectId: string | null;
	startDate: string | null;
	dueDate: string | null;
	position: number | null;
	stateChangedAt: string;
	createdAt: string;
	updatedAt: string;
	closedAt: string | null;
	version: number;
	labelIds: string[];
	links: { target: string; role: LinkRole }[];
	lease: { holderId: string; label: string | null; expiresAt: string } | null;
	subIssues: { done: number; total: number };
};

export type TeamPull = {
	/** Only for opt-in pages. Follow this number before committing the snapshot. */
	nextAfter?: number;
	/** delta: apply over what you have. snapshot: replace your open issues. */
	mode: "delta" | "snapshot";
	version: number;
	team: { key: string; name: string };
	states: SyncedState[];
	labels: SyncedLabel[];
	issues: SyncedIssue[];
	/** Ids of deleted issues (delta only). */
	deletes: string[];
	/** Linked pull requests and commits, described by their modules. */
	refs: RefStatus[];
};

/**
 * The sandbox an app's page runs in, in the frame and in the header. Without
 * `allow-same-origin` its origin is nobody's, so it can't reach this site's
 * cookies, storage or API.
 */
export const APP_SANDBOX =
	"allow-scripts allow-forms allow-modals allow-downloads allow-pointer-lock " +
	"allow-popups allow-popups-to-escape-sandbox";
