import {
	createApiClient,
	createDirectoryStore,
	createMutationController,
	createSessionStore,
	detailOf,
	resolveWorkspaceOrigin,
	saved,
	type DirectorySnapshot,
	type Me,
	type Meta,
	type MutationController,
	type MutationHeaders,
	type MutationSnapshot,
	type Person,
	type SiteConfig,
} from "@bolt-issues/client/api";
import {
	emptyTeamStore,
	forgetTeamStores,
	teamStore,
	type IssueEdit,
	type TeamSnapshot,
	type TeamStoreController,
} from "@bolt-issues/client/store";
import {
	useCallback,
	useEffect,
	useMemo,
	useState,
	useSyncExternalStore,
} from "react";

export { detailOf, saved };
export type { Me, Meta, Person, MutationHeaders, MutationSnapshot };

declare const __ISSUES_SITE__: SiteConfig | undefined;

const siteConfig: SiteConfig =
	typeof __ISSUES_SITE__ !== "undefined" ? __ISSUES_SITE__ : null;

export const workspaceOrigin = resolveWorkspaceOrigin(siteConfig);

/** Framework-agnostic typed HTTP client over `/api/v1` and `/api/auth`. */
export const api = createApiClient();

export const sessionStore = createSessionStore({
	workspaceOrigin,
	fetchMe: () => api.getMe(),
	postSignOut: () => api.signOut(),
	forgetCaches: forgetTeamStores,
});

export const directoryStore = createDirectoryStore({
	getMe: () => sessionStore.getSnapshot(),
	fetchTeams: () => api.listTeams(true),
	fetchPeople: () => api.getPeople(),
});

// Cached deployment metadata (`/api/v1/meta`) so sidebar, sign-in and module
// routes read enabled modules and auth methods without redundant fetches.
export type MetaSnapshot = {
	readonly meta: Meta | null;
	readonly loaded: boolean;
	readonly error: string | null;
};

export function createMetaStore(
	fetchMeta: () => Promise<{
		data: Meta | null;
		error: { value: unknown } | null;
	}>,
) {
	const listeners = new Set<() => void>();
	let snapshot: MetaSnapshot = { meta: null, loaded: false, error: null };
	let inflight: Promise<Meta | null> | null = null;

	const emit = (next: MetaSnapshot) => {
		snapshot = next;
		for (const listener of listeners) listener();
	};

	const load = (force = false): Promise<Meta | null> => {
		if (!force && snapshot.loaded && snapshot.meta) {
			return Promise.resolve(snapshot.meta);
		}
		if (!force && inflight) return inflight;
		const task = fetchMeta()
			.then(({ data, error }) => {
				emit({
					meta: data,
					loaded: true,
					error: data ? null : detailOf(error),
				});
				return data;
			})
			.catch(() => {
				emit({
					meta: snapshot.meta,
					loaded: true,
					error: "Could not load deployment metadata.",
				});
				return snapshot.meta;
			})
			.finally(() => {
				if (inflight === task) inflight = null;
			});
		inflight = task;
		return task;
	};

	return {
		getSnapshot: () => snapshot,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		load,
	};
}

export const metaStore = createMetaStore(() => api.getMeta());

export function useMeta(): MetaSnapshot & {
	reload: () => Promise<Meta | null>;
} {
	const snapshot = useSyncExternalStore(
		metaStore.subscribe,
		metaStore.getSnapshot,
		metaStore.getSnapshot,
	);
	useEffect(() => {
		if (!snapshot.loaded) void metaStore.load();
	}, [snapshot.loaded]);
	const reload = useCallback(() => metaStore.load(true), []);
	return { ...snapshot, reload };
}

let sessionCheckStarted = false;
const sessionReadyListeners = new Set<() => void>();
let sessionChecked = sessionStore.getSnapshot() !== null;

function notifySessionChecked() {
	if (sessionChecked) return;
	sessionChecked = true;
	for (const listener of sessionReadyListeners) listener();
}

export function ensureSession(): Promise<Me | null> {
	if (!sessionCheckStarted) {
		sessionCheckStarted = true;
	}
	return sessionStore.session().finally(notifySessionChecked);
}

export function useSession() {
	const me = useSyncExternalStore(
		sessionStore.subscribe,
		sessionStore.getSnapshot,
		sessionStore.getSnapshot,
	);
	const [checked, setChecked] = useState(() => sessionChecked || me !== null);

	useEffect(() => {
		if (checked) return;
		const listener = () => setChecked(true);
		sessionReadyListeners.add(listener);
		void ensureSession();
		return () => {
			sessionReadyListeners.delete(listener);
		};
	}, [checked]);

	return {
		me,
		checked,
		loading: !checked && me === null,
		session: ensureSession,
		signOut: sessionStore.signOut,
		clear: sessionStore.clear,
	};
}

export function useDirectory(): DirectorySnapshot & {
	loadTeams: (owner: string, force?: boolean) => Promise<void>;
	loadDirectory: (owner: string) => void;
	person: (id: string | null) => Person | Me | undefined;
	nameOf: (id: string | null) => string;
} {
	// Also subscribe to session so directory snapshot stays scoped to current user.
	useSyncExternalStore(
		sessionStore.subscribe,
		sessionStore.getSnapshot,
		sessionStore.getSnapshot,
	);
	const snapshot = useSyncExternalStore(
		directoryStore.subscribe,
		directoryStore.getSnapshot,
		directoryStore.getSnapshot,
	);
	return {
		...snapshot,
		loadTeams: directoryStore.loadTeams,
		loadDirectory: directoryStore.loadDirectory,
		person: directoryStore.person,
		nameOf: directoryStore.nameOf,
	};
}

export function useMutation(
	externalController?: MutationController,
): MutationSnapshot & {
	run: MutationController["run"];
	clearError: MutationController["clearError"];
} {
	const [localController] = useState(
		() => externalController ?? createMutationController(),
	);
	const controller = externalController ?? localController;
	const snapshot = useSyncExternalStore(
		controller.subscribe,
		controller.getSnapshot,
		controller.getSnapshot,
	);
	return {
		...snapshot,
		run: controller.run,
		clearError: controller.clearError,
	};
}

const EMPTY_TEAM_SNAPSHOT: TeamSnapshot = {
	team: "",
	store: emptyTeamStore(),
	status: "connecting",
	synced: false,
	error: null,
	version: null,
};

const noopSubscribe = () => () => {};
const emptySnapshot = () => EMPTY_TEAM_SNAPSHOT;

/**
 * Subscribe to any `TeamStoreController` via React's `useSyncExternalStore`.
 * Useful both internally and in tests with `openTeamStore` + `memoryPersister`.
 */
export function useTeamStoreController(controller: TeamStoreController | null) {
	const subscribe = useCallback(
		(listener: () => void) =>
			controller ? controller.subscribe(listener) : noopSubscribe(),
		[controller],
	);
	const getSnapshot = useCallback(
		() => (controller ? controller.getSnapshot() : emptySnapshot()),
		[controller],
	);
	const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

	const pull = useCallback(
		() => (controller ? controller.pull() : Promise.resolve()),
		[controller],
	);
	const edit = useCallback(
		<T extends { version: number }>(
			id: string,
			patch: IssueEdit,
			send: () => Promise<T>,
		): Promise<T> => {
			if (!controller) return send();
			return controller.edit(id, patch, send);
		},
		[controller],
	);

	return {
		...snapshot,
		snapshot,
		controller,
		pull,
		edit,
	};
}

/**
 * React hook backed by the shared `@bolt-issues/client/store` LRU team cache.
 * Keeps up to `WARM_TEAMS` synced in memory and IndexedDB so switching teams
 * paints immediately without waiting on the network.
 */
export function useTeamStore(owner: string | null, team: string | null) {
	const controller = useMemo(
		() => (owner && team ? teamStore(owner, team.toUpperCase()) : null),
		[owner, team],
	);
	return useTeamStoreController(controller);
}
