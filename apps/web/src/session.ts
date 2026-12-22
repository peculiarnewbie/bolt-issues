import { redirect } from "@tanstack/solid-router";
import { createSignal } from "solid-js";
import { forgetTeamCaches } from "@bolt-issues/client";
import {
	createSessionStore,
	resolveWorkspaceOrigin,
	type Me,
} from "@bolt-issues/client/api";
import { api, signIn } from "./api";

export type { Me };

declare const __ISSUES_SITE__: { site: string; workspace: string } | null;
// The optional public domain serves static pages. Sessions and all API
// requests stay on the authenticated workspace origin.
export const workspaceOrigin = resolveWorkspaceOrigin(__ISSUES_SITE__);

const store = createSessionStore({
	workspaceOrigin,
	fetchMe: () => api.me.get(),
	postSignOut: () => signIn["sign-out"].post(),
	forgetCaches: forgetTeamCaches,
});

const [me, setMe] = createSignal<Me | null>(store.getSnapshot());
store.subscribe(() => setMe(store.getSnapshot()));

/** The signed-in person as last known, for drawing. */
export { me };

/**
 * Who is signed in. Reloads answer from the last known value at once and
 * refresh it in the background; only a first visit waits for the network.
 * If the refresh finds the session gone, the page goes to sign-in.
 */
export const session = store.session;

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
export const signOut = store.signOut;
