import type {
	LinkRole,
	StateCategory,
	SyncedIssue,
} from "@bolt-issues/core/wire";
import type { IssueEdit } from "./cache";

export type ApiError = { value: unknown } | null;

export type ApiResult<T> = {
	data: T | null;
	error: ApiError;
	status: number;
};

/** A failed call's problem detail, for showing to the person. */
export const detailOf = (error: ApiError | undefined): string =>
	(error?.value as { detail?: string } | undefined)?.detail ??
	"That didn't work. Try again.";

export function saved<T>(response: { data: T | null; error: ApiError }): T {
	if (response.error || response.data === null) {
		throw new Error(detailOf(response.error));
	}
	return response.data;
}

export type MutationHeaders = {
	headers: { "mutation-id": string };
};

export type MutationSnapshot = {
	readonly pending: boolean;
	readonly error: string;
};

export type MutationController = {
	run(
		input: unknown,
		send: (options: MutationHeaders) => Promise<void>,
	): Promise<void>;
	getSnapshot(): MutationSnapshot;
	subscribe(listener: () => void): () => void;
	clearError(): void;
};

/**
 * Idempotent mutation runner that keeps the same `Mutation-Id` when a lost
 * response leaves the outcome unknown. Compatible with React's
 * `useSyncExternalStore` and Solid signals alike.
 */
export function createMutationController(): MutationController {
	const listeners = new Set<() => void>();
	let snapshot: MutationSnapshot = { pending: false, error: "" };
	let previous: { input: string; id: string } | undefined;

	const emit = (next: MutationSnapshot) => {
		if (
			next.pending === snapshot.pending &&
			next.error === snapshot.error
		) {
			return;
		}
		snapshot = next;
		for (const listener of listeners) listener();
	};

	return {
		getSnapshot: () => snapshot,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		clearError() {
			if (snapshot.error) emit({ pending: snapshot.pending, error: "" });
		},
		async run(input, send) {
			if (snapshot.pending) return;
			const json = JSON.stringify(input);
			if (previous?.input !== json) {
				previous = { input: json, id: crypto.randomUUID() };
			}
			emit({ pending: true, error: "" });
			try {
				await send({ headers: { "mutation-id": previous.id } });
				previous = undefined;
				emit({ pending: false, error: "" });
			} catch (cause) {
				emit({
					pending: false,
					error:
						cause instanceof Error
							? cause.message
							: "Couldn't save. Try again.",
				});
			}
		},
	};
}

export type Role = "viewer" | "member" | "admin";

export type Person = {
	id: string;
	name: string;
	email: string;
	avatarUrl: string | null;
	role: Role;
	disabled: boolean;
};

export type Me = Person & {
	via: string;
	permissions: string[];
};

export type AccessToken = {
	id: string;
	name: string;
	scopes: string[];
	createdAt: string;
	expiresAt: string;
	lastUsedAt: string | null;
};

export type AccessTokens = {
	tokens: AccessToken[];
	/** The permissions this person can give a token. */
	grantable: { name: string; description: string }[];
	/** Why tokens are off here, when they are. */
	unavailable?: string;
};

/** What the tokens page offers for how long a token lasts. */
export const TOKEN_LIFETIMES = [
	{ days: 7, label: "7 days" },
	{ days: 30, label: "30 days" },
	{ days: 90, label: "90 days" },
	{ days: 365, label: "1 year" },
] as const;
export const DEFAULT_TOKEN_DAYS = 90;

export type Meta = {
	name: string;
	modules: string[];
	signIn: string[];
	/** The application people sign in with, when it isn't this one. */
	signInName?: string;
	versionId?: string;
};

/** The page to open first, and what to call it, when Issues isn't on. */
export function homeWithoutIssues(
	meta: Meta | null,
): { to: "/repos" | "/media"; title: string } | null {
	if (!meta || meta.modules.includes("issues")) return null;
	if (meta.modules.includes("git"))
		return { to: "/repos", title: "Repositories" };
	if (meta.modules.includes("media")) return { to: "/media", title: "Media" };
	return null;
}

export type TeamOverview = {
	key: string;
	name: string;
	open?: number;
	inProgress?: number;
	inReview?: number;
	agentReady?: number;
	yours?: number;
};

export type IssueSummary = {
	key: string;
	title: string;
	stateId: string;
	priority: number;
	assigneeId: string | null;
	labelIds: string[];
	agentReady: boolean;
	updatedAt: string;
	category: StateCategory;
	lease: { label: string | null; expiresAt: string } | null;
};

export type IssueCriterion = {
	id: string;
	issueId: string;
	text: string;
	done: boolean;
	doneBy: string | null;
	doneAt: string | null;
	position: number;
};

export type IssueEvent = {
	id: string;
	issueId: string;
	kind: string;
	actorId: string | null;
	via: string;
	label: string | null;
	detail: Record<string, unknown>;
	createdAt: string;
};

export type IssueHistoryPage = {
	events: IssueEvent[];
	nextBefore?: string;
};

export type IssueDetail = Omit<SyncedIssue, "subIssues"> &
	IssueHistoryPage & {
		key: string;
		team: string;
		body: string;
		criteria: IssueCriterion[];
		incoming: { key: string; issueId: string; role: LinkRole }[];
		parent: { key: string; title: string } | null;
		subIssues: { key: string; title: string; stateId: string }[];
	};

export type IssueComment = {
	id: string;
	body: string;
	authorId: string;
	via: string;
	label: string | null;
	createdAt: string;
	editedAt: string | null;
};

export type TeamViewRecord = {
	view: Record<string, unknown> | null;
};

export type CreateIssueInput = {
	team: string;
	title: string;
	body?: string;
	priority?: number;
	agentReady?: boolean;
	criteria?: string[];
	parentKey?: string;
	assigneeId?: string;
	stateId?: string;
	startDate?: string;
	dueDate?: string;
};

export type IssuePatchInput = Partial<
	Pick<
		IssueEdit,
		| "title"
		| "priority"
		| "stateId"
		| "assigneeId"
		| "startDate"
		| "dueDate"
		| "agentReady"
		| "labelIds"
	>
> & { body?: string };

export async function requestJson<T>(
	path: string,
	options: {
		origin?: string;
		method?: string;
		query?: Record<string, string | number | boolean | undefined>;
		body?: unknown;
		headers?: Record<string, string>;
		fetchImpl?: typeof fetch;
	} = {},
): Promise<ApiResult<T>> {
	const base =
		options.origin ??
		(typeof location !== "undefined"
			? location.origin
			: "http://localhost");
	const url = new URL(path, base);
	if (options.query) {
		for (const [key, value] of Object.entries(options.query)) {
			if (value !== undefined) url.searchParams.set(key, String(value));
		}
	}
	const headers = new Headers(options.headers);
	if (options.body !== undefined && !headers.has("content-type")) {
		headers.set("content-type", "application/json");
	}
	const fetcher = options.fetchImpl ?? fetch;
	const response = await fetcher(url, {
		method: options.method ?? "GET",
		credentials: "same-origin",
		headers,
		...(options.body !== undefined && {
			body: JSON.stringify(options.body),
		}),
	});
	const text = await response.text();
	let parsed: unknown = null;
	if (text) {
		try {
			parsed = JSON.parse(text);
		} catch {
			parsed = { detail: text };
		}
	}
	if (!response.ok) {
		return {
			data: null,
			error: { value: parsed },
			status: response.status,
		};
	}
	return { data: parsed as T, error: null, status: response.status };
}

/**
 * Typed HTTP client over `/api/v1` and `/api/auth` with zero framework or
 * Elysia runtime dependencies.
 */
export function createApiClient(origin?: string, fetchImpl?: typeof fetch) {
	const call = <T>(
		path: string,
		options?: Omit<
			Parameters<typeof requestJson<T>>[1],
			"origin" | "fetchImpl"
		>,
	) =>
		requestJson<T>(path, {
			...options,
			...(origin !== undefined && { origin }),
			...(fetchImpl !== undefined && { fetchImpl }),
		});

	const enc = (part: string) => encodeURIComponent(part);

	return {
		getMeta: () => call<Meta>("/api/v1/meta"),
		getMe: () => call<Me>("/api/v1/me"),
		getPeople: () => call<{ people: Person[] }>("/api/v1/people"),
		listTokens: () => call<AccessTokens>("/api/v1/me/tokens"),
		/**
		 * Makes a token and returns it, this once. A retry after a lost
		 * answer can't show it again.
		 */
		createToken: async (
			input: { name: string; scopes: string[]; expiresInDays: number },
			options?: MutationHeaders,
		): Promise<{ name: string; token: string }> => {
			const { name, token } = saved(
				await call<AccessToken & { token: string | null }>(
					"/api/v1/me/tokens",
					{
						method: "POST",
						body: input,
						...(options && { headers: options.headers }),
					},
				),
			);
			if (token === null)
				throw new Error(
					`The token ${name} was made, but the answer was lost. ` +
						"Reload, revoke it and make another.",
				);
			return { name, token };
		},
		revokeToken: (id: string, options?: MutationHeaders) =>
			call<{ ok: boolean }>(`/api/v1/me/tokens/${enc(id)}`, {
				method: "DELETE",
				...(options && { headers: options.headers }),
			}),
		listTeams: (overview?: boolean) =>
			call<TeamOverview[]>("/api/v1/teams", {
				query: overview !== undefined ? { overview } : {},
			}),
		createTeam: (
			input: { key: string; name: string },
			options?: MutationHeaders,
		) =>
			call<{ key: string; version: number }>("/api/v1/teams", {
				method: "POST",
				body: input,
				...(options && { headers: options.headers }),
			}),
		getTeamView: (team: string) =>
			call<TeamViewRecord>(`/api/v1/teams/${enc(team)}/view`),
		putTeamView: (
			team: string,
			view: Record<string, unknown>,
			options?: MutationHeaders,
		) =>
			call<TeamViewRecord>(`/api/v1/teams/${enc(team)}/view`, {
				method: "PUT",
				body: { view },
				...(options && { headers: options.headers }),
			}),
		createLabel: (
			team: string,
			input: { name: string; description: string; color: string },
			options?: MutationHeaders,
		) =>
			call<{ id: string; version: number }>(
				`/api/v1/teams/${enc(team)}/labels`,
				{
					method: "POST",
					body: input,
					...(options && { headers: options.headers }),
				},
			),
		updateLabel: (
			labelId: string,
			input: { name: string; description: string; color: string },
			options?: MutationHeaders,
		) =>
			call<{ id: string; version: number }>(
				`/api/v1/labels/${enc(labelId)}`,
				{
					method: "PATCH",
					body: input,
					...(options && { headers: options.headers }),
				},
			),
		searchIssues: (query: {
			search: string;
			closed?: boolean;
			limit?: number;
			offset?: number;
		}) => call<IssueSummary[]>("/api/v1/issues", { query }),
		createIssue: (input: CreateIssueInput, options?: MutationHeaders) =>
			call<{ key: string; version: number }>("/api/v1/issues", {
				method: "POST",
				body: input,
				...(options && { headers: options.headers }),
			}),
		getIssue: (key: string) =>
			call<IssueDetail>(`/api/v1/issues/${enc(key)}`),
		patchIssue: (
			key: string,
			patch: IssuePatchInput,
			options?: MutationHeaders,
		) =>
			call<{ version: number }>(`/api/v1/issues/${enc(key)}`, {
				method: "PATCH",
				body: patch,
				...(options && { headers: options.headers }),
			}),
		getIssueComments: (key: string) =>
			call<IssueComment[]>(`/api/v1/issues/${enc(key)}/comments`),
		addIssueComment: (
			key: string,
			body: string,
			options?: MutationHeaders,
		) =>
			call<{ version: number }>(`/api/v1/issues/${enc(key)}/comments`, {
				method: "POST",
				body: { body },
				...(options && { headers: options.headers }),
			}),
		addIssueCriterion: (
			key: string,
			text: string,
			options?: MutationHeaders,
		) =>
			call<{ version: number }>(`/api/v1/issues/${enc(key)}/criteria`, {
				method: "POST",
				body: { text },
				...(options && { headers: options.headers }),
			}),
		updateCriterion: (
			criterionId: string,
			done: boolean,
			options?: MutationHeaders,
		) =>
			call<{ version: number }>(`/api/v1/criteria/${enc(criterionId)}`, {
				method: "PATCH",
				body: { done },
				...(options && { headers: options.headers }),
			}),
		getIssueHistory: (key: string, before?: string) =>
			call<IssueHistoryPage>(`/api/v1/issues/${enc(key)}/history`, {
				query: before !== undefined ? { before } : {},
			}),
		signInEmailStart: (email: string) =>
			call<{ message: string }>("/api/auth/email/start", {
				method: "POST",
				body: { email },
			}),
		signInEmailVerify: (email: string, code: string) =>
			call<{ ok: boolean }>("/api/auth/email/verify", {
				method: "POST",
				body: { email, code },
			}),
		signInLocal: (input: { email: string; name?: string }) =>
			call<{ ok: boolean }>("/api/auth/local", {
				method: "POST",
				body: input,
			}),
		signOut: () =>
			call<{ ok: boolean; url?: string }>("/api/auth/sign-out", {
				method: "POST",
			}),
	};
}

export const SESSION_STORAGE_KEY = "bolt-issues:me";

export type SiteConfig = { site: string; workspace: string } | null;

/**
 * When served on the optional public site origin, returns the authenticated
 * workspace origin; otherwise null.
 */
export function resolveWorkspaceOrigin(
	siteConfig: SiteConfig | undefined,
	currentOrigin: string = typeof window !== "undefined"
		? window.location.origin
		: "",
): string | null {
	return siteConfig?.site === currentOrigin ? siteConfig.workspace : null;
}

/** Only allow same-origin relative paths for post-sign-in redirects. */
export function safeReturnPath(path: string | undefined): string {
	return path && path.startsWith("/") && !path.startsWith("//") ? path : "/";
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type SessionStore = {
	getSnapshot(): Me | null;
	subscribe(listener: () => void): () => void;
	session(): Promise<Me | null>;
	signOut(): Promise<void>;
	clear(): void;
};

/**
 * Framework-agnostic session cache backed by localStorage. Reloads answer from
 * the last known value at once and refresh in the background.
 */
export function createSessionStore(options: {
	workspaceOrigin?: string | null;
	fetchMe: () => Promise<{ data: Me | null; status: number }>;
	/** Its `url`, if any, is where the host finishes signing out. */
	postSignOut: () => Promise<{
		data: { ok?: boolean; url?: string } | null;
	} | void>;
	forgetCaches: (owner: string) => Promise<void>;
	storage?: StorageLike | null;
	onUnauthorized?: () => void;
	onNavigate?: (url: string) => void;
}): SessionStore {
	const workspaceOrigin = options.workspaceOrigin ?? null;
	const storage: StorageLike | null =
		options.storage !== undefined
			? options.storage
			: typeof localStorage !== "undefined"
				? localStorage
				: null;

	const read = (): Me | null => {
		if (workspaceOrigin || !storage) return null;
		try {
			return JSON.parse(
				storage.getItem(SESSION_STORAGE_KEY) ?? "null",
			) as Me | null;
		} catch {
			return null;
		}
	};

	const listeners = new Set<() => void>();
	let current: Me | null = read();
	let refreshing: Promise<Me | null> | null = null;

	const setCurrent = (next: Me | null) => {
		current = next;
		for (const listener of listeners) listener();
	};

	const forget = () => {
		storage?.removeItem(SESSION_STORAGE_KEY);
		setCurrent(null);
	};

	const navigate =
		options.onNavigate ??
		((url: string) => {
			if (typeof window !== "undefined") window.location.assign(url);
		});

	const onUnauthorized =
		options.onUnauthorized ??
		(() => {
			if (
				typeof window !== "undefined" &&
				window.location.pathname !== "/sign-in"
			) {
				const back = window.location.pathname + window.location.search;
				navigate(`/sign-in?return=${encodeURIComponent(back)}`);
			}
		});

	async function refresh(): Promise<Me | null> {
		const { data, status } = await options.fetchMe();
		if (status === 401) {
			const wasSignedIn = read() !== null;
			forget();
			if (wasSignedIn) onUnauthorized();
		} else if (data) {
			storage?.setItem(SESSION_STORAGE_KEY, JSON.stringify(data));
			setCurrent(data);
		}
		return read();
	}

	return {
		getSnapshot: () => current,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		async session() {
			if (workspaceOrigin) return null;
			const fresh = (refreshing ??= refresh());
			return read() ?? fresh;
		},
		async signOut() {
			const person = read() ?? current;
			const access = person?.via === "access";
			const done = access ? undefined : await options.postSignOut();
			forget();
			if (person) await options.forgetCaches(person.id);
			navigate(
				access
					? "/cdn-cgi/access/logout"
					: (done?.data?.url ?? "/sign-in"),
			);
		},
		clear() {
			refreshing = null;
			forget();
		},
	};
}

export type DirectorySnapshot = {
	readonly teams: readonly TeamOverview[] | undefined;
	readonly teamError: string | undefined;
	readonly members: readonly Person[];
};

const EMPTY_MEMBERS: readonly Person[] = [];

export function initialsOf(name: string): string {
	return name
		.split(/\s+/)
		.slice(0, 2)
		.map((word) => word[0] ?? "")
		.join("")
		.toUpperCase();
}

export type DirectoryStore = {
	getSnapshot(): DirectorySnapshot;
	subscribe(listener: () => void): () => void;
	loadTeams(owner: string, force?: boolean): Promise<void>;
	loadDirectory(owner: string): void;
	person(id: string | null): Person | Me | undefined;
	nameOf(id: string | null): string;
};

/**
 * Framework-agnostic teams + people directory store, scoped to the current
 * signed-in person. Compatible with `useSyncExternalStore` and Solid signals.
 */
export function createDirectoryStore(options: {
	getMe: () => Me | null;
	fetchTeams: () => Promise<{
		data: TeamOverview[] | null;
		error: ApiError;
	}>;
	fetchPeople: () => Promise<{ data: { people: Person[] } | null }>;
}): DirectoryStore {
	const listeners = new Set<() => void>();
	let directory:
		{ owner: string; teams?: TeamOverview[]; error?: string } | undefined;
	let people: { owner: string; rows: Person[] } | undefined;
	let loading: { owner: string; task: Promise<void> } | undefined;

	let cachedOwner: string | undefined;
	let snapshot: DirectorySnapshot = {
		teams: undefined,
		teamError: undefined,
		members: EMPTY_MEMBERS,
	};

	const compute = (): DirectorySnapshot => {
		const owner = options.getMe()?.id;
		const nextTeams =
			owner !== undefined && directory?.owner === owner
				? directory.teams
				: undefined;
		const nextError =
			owner !== undefined && directory?.owner === owner
				? directory.error
				: undefined;
		const nextMembers =
			owner !== undefined && people?.owner === owner
				? people.rows
				: EMPTY_MEMBERS;
		if (
			owner === cachedOwner &&
			nextTeams === snapshot.teams &&
			nextError === snapshot.teamError &&
			nextMembers === snapshot.members
		) {
			return snapshot;
		}
		cachedOwner = owner;
		snapshot = {
			teams: nextTeams,
			teamError: nextError,
			members: nextMembers,
		};
		return snapshot;
	};

	const notify = () => {
		compute();
		for (const listener of listeners) listener();
	};

	function loadTeams(owner: string, force = false): Promise<void> {
		if (!force && loading?.owner === owner) return loading.task;
		const task = options
			.fetchTeams()
			.then(({ data, error }) => {
				if (loading?.task !== task) return;
				directory = data
					? { owner, teams: data }
					: { owner, error: detailOf(error) };
				notify();
			})
			.catch(() => {
				if (loading?.task === task) {
					directory = {
						owner,
						error: "Could not load teams. Try again.",
					};
					notify();
				}
			})
			.finally(() => {
				if (loading?.task === task) loading = undefined;
			});
		loading = { owner, task };
		return task;
	}

	function loadDirectory(owner: string): void {
		void loadTeams(owner);
		void options
			.fetchPeople()
			.then(({ data }) => {
				if (data && owner === options.getMe()?.id) {
					people = { owner, rows: data.people };
					notify();
				}
			})
			.catch(() => {}); // A directory outage must not block cached issues.
	}

	function person(id: string | null): Person | Me | undefined {
		if (!id) return undefined;
		const me = options.getMe();
		const rows = compute().members;
		return (
			rows.find((entry) => entry.id === id) ??
			(me?.id === id ? me : undefined)
		);
	}

	const nameOf = (id: string | null) =>
		person(id)?.name ?? (id ? "Unknown user" : "Unassigned");

	return {
		getSnapshot: compute,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		loadTeams,
		loadDirectory,
		person,
		nameOf,
	};
}
