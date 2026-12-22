import type { PrCredential, PrStatus, TreeItem } from "../../git-api";

export const REPO_NAME_RE = /^[a-z][a-z0-9-]{0,62}$/;
export const NEW_REPO_NAME_RE = /^[a-z](?:[a-z0-9-]{0,38}[a-z0-9])$/;
export const COMMIT_SHA_RE = /^[0-9a-f]{40}$/;

export function isRepoName(value: string): boolean {
	return REPO_NAME_RE.test(value);
}

export function shortSha(sha: string | null | undefined, length = 10): string {
	return sha ? sha.slice(0, length) : "—";
}

export function commitSubject(message: string): string {
	const trimmed = message.trim();
	const lineEnd = trimmed.indexOf("\n");
	return lineEnd === -1 ? trimmed : trimmed.slice(0, lineEnd);
}

export function commitBody(message: string): string {
	const trimmed = message.trim();
	const lineEnd = trimmed.indexOf("\n");
	return lineEnd === -1 ? "" : trimmed.slice(lineEnd + 1).trim();
}

const relativeFormatter = new Intl.RelativeTimeFormat(undefined, {
	numeric: "auto",
});
const dayHeadingFormatter = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
});
const shortDateFormatter = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
});
const fullDateFormatter = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

export function formatFullDate(at: string | Date): string {
	const date = typeof at === "string" ? new Date(at) : at;
	return Number.isNaN(date.getTime()) ? "" : fullDateFormatter.format(date);
}

export function formatRelativeTime(
	at: string | Date,
	now: Date = new Date(),
): string {
	const date = typeof at === "string" ? new Date(at) : at;
	if (Number.isNaN(date.getTime())) return "";
	const diffSeconds = Math.round((date.getTime() - now.getTime()) / 1000);
	const abs = Math.abs(diffSeconds);
	if (abs < 45) return "just now";
	if (abs < 3600) {
		return relativeFormatter.format(Math.round(diffSeconds / 60), "minute");
	}
	if (abs < 86_400) {
		return relativeFormatter.format(Math.round(diffSeconds / 3600), "hour");
	}
	if (abs < 86_400 * 30) {
		return relativeFormatter.format(
			Math.round(diffSeconds / 86_400),
			"day",
		);
	}
	return shortDateFormatter.format(date);
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type BreadcrumbPart = {
	name: string;
	path: string;
};

export function pathBreadcrumbs(path: string): BreadcrumbPart[] {
	const cleaned = path.replace(/^\/+|\/+$/g, "");
	if (!cleaned) return [];
	const segments = cleaned.split("/").filter(Boolean);
	const parts: BreadcrumbPart[] = [];
	let acc = "";
	for (const segment of segments) {
		acc = acc ? `${acc}/${segment}` : segment;
		parts.push({ name: segment, path: acc });
	}
	return parts;
}

export function parentPath(path: string): string {
	const cleaned = path.replace(/^\/+|\/+$/g, "");
	const slash = cleaned.lastIndexOf("/");
	return slash === -1 ? "" : cleaned.slice(0, slash);
}

export function findReadme(items: readonly TreeItem[]): TreeItem | undefined {
	return (
		items.find(
			(item) =>
				item.kind === "file" &&
				/^readme(?:\.md|\.markdown|\.txt)?$/i.test(item.name),
		) ?? undefined
	);
}

export type DayGroup<T> = {
	dayKey: string;
	label: string;
	items: T[];
};

export function groupCommitsByDay<T>(
	items: readonly T[],
	getDate: (item: T) => string,
): DayGroup<T>[] {
	const groups: DayGroup<T>[] = [];
	const byKey = new Map<string, DayGroup<T>>();
	for (const item of items) {
		const parsed = new Date(getDate(item));
		const valid = !Number.isNaN(parsed.getTime());
		const dayKey = valid
			? `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`
			: "unknown";
		let group = byKey.get(dayKey);
		if (!group) {
			group = {
				dayKey,
				label: valid ? dayHeadingFormatter.format(parsed) : "Unknown",
				items: [],
			};
			byKey.set(dayKey, group);
			groups.push(group);
		}
		group.items.push(item);
	}
	return groups;
}

export function formatPushCommands(cred: PrCredential): string {
	if (cred.mode === "write") {
		return [
			`git -c "http.extraHeader=Authorization: Bearer ${cred.token}" \\`,
			`  push ${cred.remote} HEAD:${cred.ref}`,
		].join("\n");
	}
	return [
		`git -c "http.extraHeader=Authorization: Bearer ${cred.token}" \\`,
		`  fetch ${cred.remote} ${cred.ref}`,
		"git checkout FETCH_HEAD",
	].join("\n");
}

// --- Tiny dependency-free route search validators ---

export type CodeSearch = {
	ref?: string | undefined;
	path?: string | undefined;
	file?: string | undefined;
	blame?: boolean | undefined;
};

export function validateCodeSearch(
	search: Record<string, unknown>,
): CodeSearch {
	const result: CodeSearch = {};
	if (typeof search.ref === "string" && search.ref.trim()) {
		result.ref = search.ref.trim();
	}
	if (typeof search.path === "string" && search.path.trim()) {
		result.path = search.path.trim().replace(/^\/+|\/+$/g, "");
	}
	if (typeof search.file === "string" && search.file.trim()) {
		result.file = search.file.trim().replace(/^\/+|\/+$/g, "");
	}
	if (
		search.blame === true ||
		search.blame === "true" ||
		search.blame === "1"
	) {
		result.blame = true;
	}
	return result;
}

export type CommitsSearch = {
	ref?: string | undefined;
	author?: string | undefined;
	path?: string | undefined;
	kind?: "file" | "folder" | undefined;
};

export function validateCommitsSearch(
	search: Record<string, unknown>,
): CommitsSearch {
	const result: CommitsSearch = {};
	if (typeof search.ref === "string" && search.ref.trim()) {
		result.ref = search.ref.trim();
	}
	if (typeof search.author === "string" && search.author.trim()) {
		result.author = search.author.trim();
	}
	if (typeof search.path === "string" && search.path.trim()) {
		result.path = search.path.trim().replace(/^\/+|\/+$/g, "");
	}
	if (search.kind === "file" || search.kind === "folder") {
		result.kind = search.kind;
	}
	return result;
}

export type PullsSearch = {
	status?: PrStatus | "all" | undefined;
	draft?: "only" | "ready" | undefined;
};

export function validatePullsSearch(
	search: Record<string, unknown>,
): PullsSearch {
	const result: PullsSearch = {};
	if (
		search.status === "open" ||
		search.status === "merged" ||
		search.status === "closed" ||
		search.status === "all"
	) {
		result.status = search.status;
	}
	if (search.draft === "only" || search.draft === "ready") {
		result.draft = search.draft;
	}
	return result;
}
