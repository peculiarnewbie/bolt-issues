import { Elysia, t } from "elysia";
import {
	mutationHeaders,
	operations,
	type Actor,
	type ModuleContext,
	type Services,
} from "@bolt-issues/api";
import {
	Problem,
	withMutation,
	type CodeStore,
	type Receipt,
} from "@bolt-issues/core";
import type { AppRunnerStub } from "./runner-types";
import { AppService, type AppActor } from "./service";

export interface AppsEnv {
	DB: D1Database;
	APPS?: R2Bucket;
	LOADER?: WorkerLoader;
	/** Typed by what the routes call: the class itself needs workerd. */
	APP_RUNNER?: {
		idFromName(name: string): DurableObjectId;
		get(id: DurableObjectId): unknown;
	};
}

export const runnerOf =
	(env: AppsEnv) =>
	(appId: string): AppRunnerStub => {
		const runners = env.APP_RUNNER!;
		return runners.get(runners.idFromName(appId)) as AppRunnerStub;
	};

export function appServiceFor<Env extends AppsEnv>(
	{ db, env }: Services<Env>,
	code: CodeStore,
): AppService {
	const bucket = env.APPS;
	if (!bucket || !env.APP_RUNNER || !env.LOADER)
		throw new Problem(
			404,
			"Apps are disabled. Ask the operator to check the APPS, APP_RUNNER and LOADER bindings.",
		);
	return new AppService({ db, bucket, code, runner: runnerOf(env) });
}

const op = operations("apps");
const Name = t.String({
	pattern: "^[a-z][a-z0-9-]{0,62}$",
	description: "The app's name, which is its repository's name too.",
});
const At = t.String({
	pattern: "^[\\w][\\w./-]{0,199}$",
	description:
		"A branch, or a full commit id. Leave it out for the live version.",
});
const Pinned = t.Union(
	[
		t.Object({ commit: t.String(), by: t.String(), at: t.String() }),
		t.Null(),
	],
	{
		description:
			"The commit held live and who held it. Null while live follows " +
			"the default branch.",
	},
);
const app = {
	name: t.String(),
	title: t.String(),
	pinned: Pinned,
	createdBy: t.String(),
	createdAt: t.String(),
};
const commit = {
	hash: t.String(),
	message: t.String(),
	authorName: t.String(),
	authoredAt: t.String(),
};
const Problems = t.Array(t.String(), {
	description:
		"What stops it from opening, and what to change. Empty when it opens.",
});
const cloneUrl = t.String({
	description:
		"Push here with an access token that has repos.write as the password.",
});

export const appRoutes = <Env extends AppsEnv>({
	auth,
	services,
	code,
}: ModuleContext<Env> & { code: () => CodeStore }) => {
	const service = () => appServiceFor(services(), code());
	const as = (actor: Actor): AppActor => ({
		userId: actor.userId,
		credentialId: actor.credential.id,
		via: actor.via,
		permissions: actor.permissions,
		kind: actor.credential.kind,
	});
	const write = <T>(
		actor: Actor,
		request: Request,
		operation: string,
		input: unknown,
		run: (receipt?: Receipt) => Promise<T>,
	) =>
		withMutation(
			services().db,
			{ userId: actor.userId, credentialId: actor.credential.id },
			request.headers.get("Mutation-Id"),
			operation,
			input,
			run,
		);
	const cloneable = <T extends { name: string }>(
		row: T,
		request: Request,
	) => ({
		...row,
		cloneUrl: `${new URL(request.url).origin}/api/git/${row.name}.git`,
	});

	return new Elysia({ prefix: "/apps" })
		.use(auth)
		.get(
			"",
			{
				...op({
					id: "listApps",
					summary: "List apps",
					description:
						"Every app in this deployment. Call getApp for what's " +
						"live in one, or openApp to use it.",
					permission: "apps.read",
					agent: "read",
				}),
				response: t.Object({ apps: t.Array(t.Object(app)) }),
			},
			async () => ({ apps: await service().list() }),
		)
		.post(
			"",
			{
				headers: mutationHeaders,
				...op({
					id: "createApp",
					summary: "Create an app",
					description:
						"Makes an app and the repository it lives in. There's no " +
						"build and no deploy: clone cloneUrl, commit " +
						"public/index.html and push to the default branch, and " +
						"that commit is live. Everything in public/ is served as " +
						"it is, so commit what a build makes and name its folder " +
						'in app.json ({"public": "dist"}). Use relative ' +
						"addresses (./main.js, not /main.js). For a server, add " +
						"server/index.js that exports `class App extends " +
						"DurableObject` with fetch(request): it gets every " +
						"request that isn't a public file, keeps data in " +
						"this.ctx.storage.sql and files in this.env.FILES, takes " +
						"WebSockets, and reads who's calling from the " +
						"x-user-id, x-user-name, x-user-email and x-user-role " +
						"headers. It has no network and no alarms. Try any " +
						"commit with openApp and read getAppLogs.",
					permission: "apps.write",
					agent: "write",
				}),
				body: t.Object({
					name: Name,
					title: t.Optional(
						t.String({
							maxLength: 80,
							description: "As people read it: Team lunch.",
						}),
					),
					existingRepo: t.Optional(
						t.Boolean({
							description:
								"Run the repository that already has this name " +
								"instead of making one. You have to maintain it.",
						}),
					),
				}),
				response: t.Object({ ...app, cloneUrl }),
			},
			async ({ actor, body, request }) =>
				cloneable(
					await write(actor, request, "createApp", body, (receipt) =>
						service().create(as(actor), body, receipt),
					),
					request,
				),
		)
		.get(
			"/:app",
			{
				...op({
					id: "getApp",
					summary: "Get an app",
					description:
						"The app, the commit that's live and anything wrong " +
						"with it. `live` is null until the first push.",
					permission: "apps.read",
					agent: "read",
				}),
				params: t.Object({ app: Name }),
				response: t.Object({
					...app,
					live: t.Union([t.Object(commit), t.Null()]),
					problems: Problems,
					canManage: t.Boolean(),
					cloneUrl,
				}),
			},
			async ({ actor, params, request }) =>
				cloneable(await service().get(as(actor), params.app), request),
		)
		.patch(
			"/:app",
			{
				headers: mutationHeaders,
				...op({
					id: "updateApp",
					summary: "Rename an app or choose its live version",
					description:
						"pinnedCommit holds one commit live whatever is pushed " +
						"after it, which is how to roll back. Null makes live " +
						"follow the default branch again. The app's data stays " +
						"as it is either way. Takes someone who maintains the " +
						"repository.",
					permission: "apps.write",
					agent: "destructive",
				}),
				params: t.Object({ app: Name }),
				body: t.Object({
					title: t.Optional(
						t.String({ minLength: 1, maxLength: 80 }),
					),
					pinnedCommit: t.Optional(
						t.Union([
							t.String({ pattern: "^[0-9a-f]{40}$" }),
							t.Null(),
						]),
					),
				}),
				response: t.Object(app),
			},
			({ actor, params, body, request }) =>
				write(
					actor,
					request,
					"updateApp",
					[params.app, body],
					(receipt) =>
						service().update(as(actor), params.app, body, receipt),
				),
		)
		.delete(
			"/:app",
			{
				headers: mutationHeaders,
				...op({
					id: "deleteApp",
					summary: "Delete an app and its data",
					description:
						"Deletes the app and everything it saved, live and in " +
						"every version. This can't be undone. Its repository " +
						"stays.",
					permission: "apps.write",
					agent: "destructive",
				}),
				params: t.Object({ app: Name }),
				response: t.Object({ deleted: t.String() }),
			},
			({ actor, params, request }) =>
				write(actor, request, "deleteApp", params.app, (receipt) =>
					service().delete(as(actor), params.app, receipt),
				),
		)
		.get(
			"/:app/versions",
			{
				...op({
					id: "listAppVersions",
					summary: "List an app's versions",
					description:
						"Its commits, newest first. Any of them opens with " +
						"openApp, on data of its own. For more, pass `next` as " +
						"`from`.",
					permission: "apps.read",
					agent: "read",
				}),
				params: t.Object({ app: Name }),
				query: t.Object({
					from: t.Optional(At),
					limit: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
				}),
				response: t.Object({
					versions: t.Array(
						t.Object({ ...commit, live: t.Boolean() }),
					),
					next: t.Union([t.String(), t.Null()]),
				}),
			},
			({ params, query }) =>
				service().versions(
					params.app,
					query.from ?? null,
					query.limit ?? 30,
				),
		)
		.post(
			"/:app/open",
			{
				headers: mutationHeaders,
				...op({
					id: "openApp",
					summary: "Open an app",
					description:
						"Gives an address that serves the app to you, with no " +
						"other credential, until expiresAt: an hour for a token, " +
						"12 for a person. Fetch it, or show it in a browser. " +
						"Without `version` this is the live app and its real " +
						"data. With one, it's that commit on data of its own, so " +
						"it's safe to try anything. When it can't open, url is " +
						"null and `problems` says why.",
					permission: "apps.read",
					agent: "write",
				}),
				params: t.Object({ app: Name }),
				body: t.Object({ version: t.Optional(At) }),
				response: t.Object({
					url: t.Union([t.String(), t.Null()]),
					expiresAt: t.Union([t.String(), t.Null()]),
					commit: t.Union([t.String(), t.Null()]),
					problems: Problems,
				}),
			},
			// A second address does no harm, so a retry just gets one and the
			// secret is never written to a receipt.
			({ actor, params, body, request }) =>
				service().open(
					new URL(request.url).origin,
					as(actor),
					params.app,
					body.version ?? null,
				),
		)
		.get(
			"/:app/logs",
			{
				...op({
					id: "getAppLogs",
					summary: "Read an app's logs",
					description:
						"The last 500 lines its server printed or threw, oldest " +
						"first, a moment after each request ends. Every version " +
						"has its own.",
					permission: "apps.read",
					agent: "read",
				}),
				params: t.Object({ app: Name }),
				query: t.Object({ version: t.Optional(At) }),
				response: t.Object({
					lines: t.Array(
						t.Object({
							at: t.String(),
							level: t.String(),
							message: t.String(),
						}),
					),
				}),
			},
			async ({ params, query }) => ({
				lines: await service().logs(params.app, query.version ?? null),
			}),
		);
};
