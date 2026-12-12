import { redirect } from "@tanstack/solid-router";
import { createSignal } from "solid-js";
import { forgetTeamCaches } from "@bolt-issues/client";
import { api, signIn } from "./api";

export type Me = NonNullable<Awaited<ReturnType<typeof api.me.get>>["data"]>;

declare const __ISSUES_SITE__: { site: string; workspace: string } | null;
// The optional public domain serves static pages. Sessions and all API
// requests stay on the authenticated workspace origin.
export const workspaceOrigin =
	__ISSUES_SITE__?.site === window.location.origin
		? __ISSUES_SITE__.workspace
		: null;

const KEY = "bolt-issues:me";
const [me, setMe] = createSignal<Me | null>(read());
let refreshing: Promise<Me | null> | null = null;

/** The signed-in person as last known, for drawing. */
export { me };

/**
 * Who is signed in. Reloads answer from the last known value at once and
 * refresh it in the background; only a first visit waits for the network.
 * If the refresh finds the session gone, the page goes to sign-in.
 */
export async function session(): Promise<Me | null> {
	if (workspaceOrigin) return null;
	const fresh = (refreshing ??= refresh());
	return read() ?? fresh;
}

/** The signed-in person, or a redirect to sign-in. For route loaders. */
export async function requireSession(location: { href: string }) {
	if (workspaceOrigin) {
		const { pathname, search, hash } = new URL(
			location.href,
			workspaceOrigin,
		);
		throw redirect({ href: workspaceOrigin + pathname + search + hash });
	}
	const person = await session();
	if (!person) {
		throw redirect({ to: "/sign-in", search: { return: location.href } });
	}
	return person;
}

/** Signs out, deleting this person's cached issues from the browser. */
export async function signOut(): Promise<void> {
	const person = read();
	const access = person?.via === "access";
	if (!access) await signIn["sign-out"].post();
	forget();
	if (person) await forgetTeamCaches(person.id);
	window.location.assign(access ? "/cdn-cgi/access/logout" : "/sign-in");
}

async function refresh(): Promise<Me | null> {
	const { data, status } = await api.me.get();
	if (status === 401) {
		const wasSignedIn = read() !== null;
		forget();
		if (wasSignedIn && window.location.pathname !== "/sign-in") {
			const back = window.location.pathname + window.location.search;
			window.location.assign(
				`/sign-in?return=${encodeURIComponent(back)}`,
			);
		}
	} else if (data) {
		localStorage.setItem(KEY, JSON.stringify(data));
		setMe(data);
	}
	return read();
}

function forget() {
	localStorage.removeItem(KEY);
	setMe(null);
}

function read(): Me | null {
	if (workspaceOrigin) return null;
	try {
		return JSON.parse(localStorage.getItem(KEY) ?? "null") as Me | null;
	} catch {
		return null;
	}
}
