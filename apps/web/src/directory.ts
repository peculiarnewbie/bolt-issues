import { createSignal } from "solid-js";
import { createDirectoryStore, type Person } from "@bolt-issues/client/api";
import { api } from "./api";
import { me } from "./session";

const store = createDirectoryStore({
	getMe: me,
	fetchTeams: () => api.teams.get({ query: { overview: true } }),
	fetchPeople: () => api.people.get(),
});

const [tick, setTick] = createSignal(0);
store.subscribe(() => setTick((n) => n + 1));

// Fallback people cache for deployments where Issues (/api/v1/teams) is off.
const [extraPeople, setExtraPeople] = createSignal<{
	owner: string;
	rows: Person[];
} | null>(null);
let loadingPeopleFor: string | null = null;

const snapshot = () => {
	tick();
	me();
	return store.getSnapshot();
};

export const teams = () => snapshot().teams;
export const teamError = () => snapshot().teamError;
export const members = (): readonly Person[] => {
	const fromStore = snapshot().members;
	if (fromStore.length > 0) return fromStore;
	const extra = extraPeople();
	return extra && extra.owner === me()?.id ? extra.rows : fromStore;
};

export function person(id: string | null) {
	if (!id) return undefined;
	tick();
	const current = me();
	const found = store.person(id);
	if (found) return found;
	const extra = extraPeople();
	if (extra && extra.owner === current?.id) {
		return extra.rows.find((entry) => entry.id === id);
	}
	return undefined;
}

export const nameOf = (id: string | null) =>
	person(id)?.name ?? (id ? "Unknown user" : "Unassigned");

/** Loads `/api/v1/people` without touching `/api/v1/teams`. */
export function loadPeople(owner: string): void {
	if (loadingPeopleFor === owner || extraPeople()?.owner === owner) return;
	loadingPeopleFor = owner;
	void api.people
		.get()
		.then(({ data }) => {
			if (data && owner === me()?.id) {
				setExtraPeople({ owner, rows: data.people });
			}
		})
		.catch(() => {})
		.finally(() => {
			if (loadingPeopleFor === owner) loadingPeopleFor = null;
		});
}

/** Share the first request between overview and navigation, including deep links. */
export const loadTeams = store.loadTeams;
export const loadDirectory = store.loadDirectory;
