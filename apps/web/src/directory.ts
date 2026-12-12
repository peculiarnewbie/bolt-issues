import { createSignal } from "solid-js";
import { api, detailOf } from "./api";
import { me } from "./session";

const overview = () => api.teams.get({ query: { overview: true } });
type Team = NonNullable<Awaited<ReturnType<typeof overview>>["data"]>[number];
const getPeople = () => api.people.get();
type Person = NonNullable<
	Awaited<ReturnType<typeof getPeople>>["data"]
>["people"][number];

const [directory, setDirectory] = createSignal<{
	owner: string;
	teams?: Team[];
	error?: string;
}>();
const [people, setPeople] = createSignal<{ owner: string; rows: Person[] }>();
export const teams = () =>
	directory()?.owner === me()?.id ? directory()?.teams : undefined;
export const teamError = () =>
	directory()?.owner === me()?.id ? directory()?.error : undefined;
export const members = () =>
	people()?.owner === me()?.id ? (people()?.rows ?? []) : [];
export function person(id: string | null) {
	if (!id) return undefined;
	return (
		members().find((p) => p.id === id) ??
		(me()?.id === id ? me() : undefined)
	);
}
export const nameOf = (id: string | null) =>
	person(id)?.name ?? (id ? "Unknown user" : "Unassigned");

let loading: { owner: string; task: Promise<void> } | undefined;
/** Share the first request between overview and navigation, including deep links. */
export function loadTeams(owner: string, force = false) {
	if (!force && loading?.owner === owner) return loading.task;
	const task = overview()
		.then(({ data, error }) => {
			if (loading?.task !== task) return;
			setDirectory(
				data
					? { owner, teams: data }
					: { owner, error: detailOf(error) },
			);
		})
		.catch(() => {
			if (loading?.task === task)
				setDirectory({
					owner,
					error: "Could not load teams. Try again.",
				});
		})
		.finally(() => {
			if (loading?.task === task) loading = undefined;
		});
	loading = { owner, task };
	return task;
}

export function loadDirectory(owner: string) {
	void loadTeams(owner);
	void getPeople()
		.then(({ data }) => {
			if (data && owner === me()?.id)
				setPeople({ owner, rows: data.people });
		})
		.catch(() => {}); // A directory outage must not block cached issues.
}
