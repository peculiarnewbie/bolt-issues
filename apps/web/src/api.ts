import { treaty } from "@elysia/eden";
import type { App } from "@bolt-issues/worker";
export { detailOf } from "@bolt-issues/client/api";

const client = treaty<App>(window.location.origin).api;

/** The typed API client. Same origin: Vite proxies /api in development. */
export const api = client.v1;

/** Signing in and out: pages only, outside the API proper. */
export const signIn = client.auth;
