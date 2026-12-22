import {
	detailOf,
	requestJson,
	saved,
	type ApiResult,
	type MutationHeaders,
} from "./api";

export { APP_SANDBOX } from "@bolt-issues/core/wire";

export type App = {
	/** Its repository's name too. */
	name: string;
	title: string;
	/** The commit held live. Null while live follows the default branch. */
	pinned: { commit: string; by: string; at: string } | null;
	createdBy: string;
	createdAt: string;
};

export type AppCommit = {
	hash: string;
	message: string;
	authorName: string;
	authoredAt: string;
};
export type AppVersion = AppCommit & { live: boolean };

export type AppDetail = App & {
	/** Null until the first push. */
	live: AppCommit | null;
	/** What stops the live version from opening. */
	problems: string[];
	canManage: boolean;
	cloneUrl: string;
};

export type OpenedApp = {
	/** For the frame. Null when it can't open, and `problems` says why. */
	url: string | null;
	expiresAt: string | null;
	commit: string | null;
	problems: string[];
};

export type AppLogLine = { at: string; level: string; message: string };

export const APP_NAME = /^[a-z][a-z0-9-]{0,38}[a-z0-9]$/;
/** What the frame may ask the browser for. */
export const APP_ALLOW =
	"fullscreen; clipboard-write; gamepad; autoplay; screen-wake-lock";
export const shortCommit = (hash: string) => hash.slice(0, 7);
export const subjectOf = (message: string) =>
	message.split("\n", 1)[0] || "No message";
/** `Team lunch!` suggests `team-lunch`. */
export const appNameFrom = (title: string) =>
	title
		.normalize("NFKD")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^[^a-z]+/, "")
		.slice(0, 40)
		.replace(/-+$/, "");

/** From nothing to a live app, to paste into a terminal. */
export const startCommands = ({ name, cloneUrl }: AppDetail) =>
	`git clone ${cloneUrl}
cd ${name}
mkdir public
echo '<h1>Hello</h1>' > public/index.html
git add .
git commit -m "First version"
git push origin HEAD:main`;

type Options = { fetchImpl?: typeof fetch };

function base(options: Options) {
	return <T>(
		path: string,
		request: Parameters<typeof requestJson<T>>[1] = {},
	) =>
		requestJson<T>("/api/v1/apps" + path, {
			...request,
			...(options.fetchImpl && { fetchImpl: options.fetchImpl }),
		}).catch((): ApiResult<T> => ({
			data: null,
			error: {
				value: { detail: "Couldn't reach the server. Try again." },
			},
			status: 0,
		}));
}

function observable<S extends object>(initial: S) {
	const listeners = new Set<() => void>();
	let snapshot = initial;
	return {
		emit(patch: Partial<S>) {
			snapshot = { ...snapshot, ...patch };
			for (const listener of listeners) listener();
		},
		getSnapshot: () => snapshot,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

export type AppsSnapshot = {
	readonly apps: readonly App[] | null;
	readonly error: string | null;
};

/** The list of apps, for `useSyncExternalStore` and Solid signals alike. */
export function createAppsStore(options: Options = {}) {
	const call = base(options);
	const { emit, getSnapshot, subscribe } = observable<AppsSnapshot>({
		apps: null,
		error: null,
	});
	return {
		getSnapshot,
		subscribe,
		async refresh() {
			const { data, error } = await call<{ apps: App[] }>("");
			emit(
				data
					? { apps: data.apps, error: null }
					: { error: detailOf(error) },
			);
		},
		create: async (
			input: { name: string; title?: string; existingRepo?: boolean },
			mutation: MutationHeaders,
		) =>
			saved(
				await call<App>("", {
					method: "POST",
					body: input,
					...mutation,
				}),
			),
	};
}

export type AppSnapshot = {
	readonly app: AppDetail | null;
	readonly opened: OpenedApp | null;
	readonly versions: readonly AppVersion[] | null;
	readonly next: string | null;
	readonly lines: readonly AppLogLine[] | null;
	readonly error: string | null;
};

/** One app: opening it, and its versions and logs. */
export function createAppStore(name: string, options: Options = {}) {
	const request = base(options);
	const call = <T>(path: string, input?: Parameters<typeof request<T>>[1]) =>
		request<T>(`/${encodeURIComponent(name)}${path}`, input);
	const { emit, getSnapshot, subscribe } = observable<AppSnapshot>({
		app: null,
		opened: null,
		versions: null,
		next: null,
		lines: null,
		error: null,
	});
	let asked = 0;
	let version: string | null = null;

	async function load() {
		const { data, error } = await call<AppDetail>("");
		emit(data ? { app: data, error: null } : { error: detailOf(error) });
	}

	/** Shows the live app, or `at` on data of its own. */
	async function open(at: string | null) {
		const turn = ++asked;
		version = at;
		emit({ opened: null });
		const { data, error } = await call<OpenedApp>("/open", {
			method: "POST",
			body: at === null ? {} : { version: at },
		});
		// Another version was opened meanwhile.
		if (turn !== asked) return;
		// The path alone: behind a development proxy the origins differ.
		const url = data?.url && new URL(data.url).pathname;
		emit(
			data
				? { opened: { ...data, url: url || null }, error: null }
				: { error: detailOf(error) },
		);
	}

	async function loadLogs() {
		const { data, error } = await call<{ lines: AppLogLine[] }>("/logs");
		emit(data ? { lines: data.lines } : { error: detailOf(error) });
	}

	async function loadVersions(from?: string) {
		const { data, error } = await call<{
			versions: AppVersion[];
			next: string | null;
		}>("/versions", { query: { from } });
		if (!data) return emit({ error: detailOf(error) });
		emit({
			versions: from
				? [...(getSnapshot().versions ?? []), ...data.versions]
				: data.versions,
			next: data.next,
		});
	}

	const manage = async () => {
		await Promise.all([load(), loadVersions(), loadLogs()]);
	};

	return {
		getSnapshot,
		subscribe,
		load,
		open,
		loadLogs,
		/** Loads what the versions page shows. */
		manage,
		moreVersions: async () => {
			const { next } = getSnapshot();
			if (next) await loadVersions(next);
		},
		update: async (
			patch: { title?: string; pinnedCommit?: string | null },
			mutation: MutationHeaders,
		) => {
			saved(
				await call("", { method: "PATCH", body: patch, ...mutation }),
			);
			await manage();
		},
		remove: async (mutation: MutationHeaders) => {
			saved(await call("", { method: "DELETE", ...mutation }));
		},
		/**
		 * Opens it again when someone comes back to a tab whose address has
		 * ended. Returns what stops watching.
		 */
		keepOpen() {
			const check = () => {
				const { opened } = getSnapshot();
				if (
					document.visibilityState === "visible" &&
					opened?.expiresAt &&
					Date.parse(opened.expiresAt) <= Date.now()
				)
					void open(version);
			};
			document.addEventListener("visibilitychange", check);
			return () =>
				document.removeEventListener("visibilitychange", check);
		},
	};
}
export type AppStore = ReturnType<typeof createAppStore>;
