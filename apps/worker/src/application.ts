import { Elysia, t, type AnyElysia } from "elysia";
import { openapi } from "@elysia/openapi";
import { createAuth, operations, createProblems } from "@bolt-issues/api";
import {
	getPerson,
	peopleRoutes,
	signInRoutes,
	tokenRoutes,
} from "@bolt-issues/auth";
import { authServices } from "./auth-config";
import { authenticate, signIn, tokenContext } from "./sign-in";
import { services } from "./services";

// No runtime `cloudflare:*` imports in this file or anything it imports:
// the ahead-of-time build runs it under Bun (scripts/build.mjs).

export const auth = createAuth((request) => authenticate(services(), request));
const people = authServices(services);

function directory() {
	const current = services();
	return { db: current.db, config: signIn(current).people };
}
function tokenServices() {
	const current = services();
	return { db: current.db, config: tokenContext(current) };
}
const op = operations("meta");

export type ApplicationOptions = {
	issues: boolean;
	git: boolean;
};

export function application<Routes extends AnyElysia>(
	routes: Routes,
	options: boolean | ApplicationOptions,
) {
	const { issues, git } =
		typeof options === "boolean"
			? { issues: options, git: false }
			: options;
	const v1 = new Elysia({ prefix: "/api/v1" })
		.use(auth)
		.use(routes)
		.use(peopleRoutes(auth, directory, issues))
		.use(tokenRoutes(auth, tokenServices))
		.get(
			"/meta",
			{
				...op({
					id: "getMeta",
					summary: "About this deployment",
					description:
						"The product name, the optional modules this deployment has " +
						"turned on, and the ways to sign in. Needs no credential.",
					permission: "public",
					agent: "read",
				}),
				response: t.Object({
					name: t.String(),
					modules: t.Array(t.String()),
					signIn: t.Array(t.String()),
					signInName: t.Optional(t.String()),
					versionId: t.Optional(t.String()),
				}),
			},
			() => {
				const { methods, name: host } = signIn(services());
				return {
					name: "bolt-issues",
					...(services().env.RELEASE && {
						versionId: services().env.RELEASE!.id,
					}),
					modules: [
						...(issues && services().env.SYNC_ROOM
							? ["issues"]
							: []),
						...(git && services().env.ARTIFACTS ? ["git"] : []),
					],
					signIn: [...methods],
					...(host && { signInName: host }),
				};
			},
		);

	return new Elysia({ normalize: false })
		.use(
			openapi({
				path: "/api/docs",
				specPath: "/openapi.json",
				documentation: { info: { title: "bolt-issues", version: "1" } },
			}),
		)
		.use(
			createProblems(
				async (id) => (await getPerson(services().db, id)).name,
			),
		)
		.use(signInRoutes(people))
		.use(v1);
}
