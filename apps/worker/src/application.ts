import { accessPolicy } from "./access-policy";
import { Elysia, t, type AnyElysia } from "elysia";
import { openapi } from "@elysia/openapi";
import { createAuth, operations, createProblems } from "@bolt-issues/api";
import {
	getPerson,
	peopleRoutes,
	signInMethods,
	signInRoutes,
} from "@bolt-issues/auth";
import { authConfig, authenticate, authServices } from "./authenticate";
import { services } from "./services";

// No runtime `cloudflare:*` imports in this file or anything it imports:
// the ahead-of-time build runs it under Bun (scripts/build.mjs).

export const auth = createAuth((request) => authenticate(services(), request));
const people = authServices(services);

function directory() {
	const current = services();
	if (current.env.ACCESS_POLICY === undefined) return people();
	const { ownerEmail } = accessPolicy(JSON.parse(current.env.ACCESS_POLICY));
	return { db: current.db, config: { ownerEmail, now: () => new Date() } };
}
const op = operations("meta");

export function application<Routes extends AnyElysia>(
	routes: Routes,
	issues: boolean,
) {
	const v1 = new Elysia({ prefix: "/api/v1" })
		.use(auth)
		.use(routes)
		.use(peopleRoutes(auth, directory, issues))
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
					versionId: t.Optional(t.String()),
				}),
			},
			() => ({
				name: "bolt-issues",
				...(services().env.RELEASE && {
					versionId: services().env.RELEASE!.id,
				}),
				modules: issues && services().env.SYNC_ROOM ? ["issues"] : [],
				signIn:
					services().env.ACCESS_POLICY !== undefined
						? ["access"]
						: signInMethods(authConfig(services())),
			}),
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
