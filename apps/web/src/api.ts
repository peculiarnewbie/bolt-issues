import { treaty } from "@elysia/eden";
import type { App } from "@bolt-issues/worker";

const client = treaty<App>(window.location.origin).api;

/** The typed API client. Same origin: Vite proxies /api in development. */
export const api = client.v1;

/** Signing in and out: pages only, outside the API proper. */
export const signIn = client.auth;

/** A failed call's problem detail, for showing to the person. */
export const detailOf = (error: { value: unknown } | null): string =>
	(error?.value as { detail?: string } | undefined)?.detail ??
	"That didn't work. Try again.";
