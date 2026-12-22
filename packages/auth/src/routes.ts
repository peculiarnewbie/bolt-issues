import { Elysia, t } from "elysia";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { mutationHeaders, operations, type Auth } from "@bolt-issues/api";
import { Problem, withMutation } from "@bolt-issues/core";
import { fromAnotherSite } from "./authenticate";
import {
	isLocalRequest,
	type AuthConfig,
	type OAuthProviderId,
} from "./config";
import { cookieName, readCookie, setCookie } from "./cookies";
import { pkceChallenge, randomToken } from "./crypto";
import { SENT, sendCode, verifyCode } from "./email-codes";
import {
	getPerson,
	invitePerson,
	listInvites,
	listPeople,
	removeInvite,
	updatePerson,
	type PeopleConfig,
} from "./people";
import { admit, SignInRefused, type Profile } from "./policy";
import { PROVIDERS } from "./providers";
import { endSession, startSession } from "./sessions";

/** What the routes need, read inside handlers (never at build time). */
export type AuthServices = () => { db: DrizzleD1Database; config: AuthConfig };

/** The OAuth round trip's state, in a short-lived signed cookie. */
type OAuthState = {
	/** Provider. */
	p: OAuthProviderId;
	/** State, echoed back by the provider. */
	s: string;
	/** PKCE verifier. */
	v: string;
	/** Where to go after. */
	r: string;
	/** Expiry, seconds since the epoch. */
	x: number;
};

const HIDDEN = { detail: { hide: true } } as const;
const STATE_SECONDS = 10 * 60;

/** Only paths on this site, never `//elsewhere` or the API. */
export const safeReturn = (path: string | null | undefined) =>
	path &&
	path.startsWith("/") &&
	!path.startsWith("//") &&
	!path.startsWith("/\\") &&
	!path.startsWith("/api/")
		? path
		: "/";

const redirect = (location: string, cookies: string[]) => {
	const headers = new Headers({ location, "cache-control": "no-store" });
	for (const cookie of cookies) headers.append("set-cookie", cookie);
	return new Response(null, { status: 302, headers });
};

const sameSite = (request: Request) => {
	if (fromAnotherSite(request)) {
		throw new Problem(403, "Sign in from this site's own pages.");
	}
};

/** Admits a profile and starts a session; a refusal becomes a 403. */
async function signIn(
	services: AuthServices,
	request: Request,
	profile: Profile,
): Promise<string> {
	const { db, config } = services();
	try {
		const who = await admit(db, config, profile);
		return await startSession(db, config, request, who, profile.method);
	} catch (error) {
		if (error instanceof SignInRefused) {
			throw new Problem(403, error.message);
		}
		throw error;
	}
}

const Provider = t.Union([t.Literal("github"), t.Literal("google")]);
const Email = t.String({ maxLength: 254 });

/**
 * Signing in and out, under /api/auth. Pages call these, not agents, so
 * they're left out of the API description.
 */
export const signInRoutes = (services: AuthServices) =>
	new Elysia({ prefix: "/api/auth" })
		.get(
			"/:provider/start",
			{
				...HIDDEN,
				params: t.Object({ provider: Provider }),
				query: t.Object({ return: t.Optional(t.String()) }),
			},
			async ({ params, query, request }) => {
				const { config } = services();
				const client = config.oauth[params.provider];
				if (!client) {
					throw new Problem(
						404,
						`Signing in with ${PROVIDERS[params.provider].name} ` +
							`isn't turned on here.`,
					);
				}
				const origin = config.publicUrl ?? new URL(request.url).origin;
				const state: OAuthState = {
					p: params.provider,
					s: randomToken(16),
					v: randomToken(32),
					r: safeReturn(query.return),
					x:
						Math.floor(config.now().getTime() / 1000) +
						STATE_SECONDS,
				};
				const signed = await config.keys.sign("oauth-state", state);
				return redirect(
					PROVIDERS[params.provider].authorizeUrl({
						clientId: client.clientId,
						redirectUri: `${origin}/api/auth/${params.provider}/callback`,
						state: state.s,
						challenge: await pkceChallenge(state.v),
					}),
					[setCookie(request, "oauth", signed, STATE_SECONDS)],
				);
			},
		)
		.get(
			// Providers add query fields of their own, so the query isn't
			// declared (it would refuse them) but read by hand.
			"/:provider/callback",
			{ ...HIDDEN, params: t.Object({ provider: Provider }) },
			async ({ params, request }) => {
				const { db, config } = services();
				const provider = PROVIDERS[params.provider];
				const search = new URL(request.url).searchParams;
				const raw = readCookie(request, cookieName(request, "oauth"));
				const state = raw
					? await config.keys.verify<OAuthState>("oauth-state", raw)
					: null;
				const clear = setCookie(request, "oauth", "", 0);
				const fail = (error: string) =>
					redirect(
						`/sign-in?${new URLSearchParams({
							error,
							return: state?.r ?? "/",
						})}`,
						[clear],
					);
				const client = config.oauth[params.provider];
				const now = Math.floor(config.now().getTime() / 1000);
				if (
					!client ||
					!state ||
					state.p !== params.provider ||
					state.x < now ||
					search.get("state") !== state.s
				) {
					return fail(
						"That sign-in took too long or was interrupted. Try again.",
					);
				}
				const code = search.get("code");
				if (!code) {
					return fail(
						`${provider.name} didn't sign you in. Try again.`,
					);
				}
				const origin = config.publicUrl ?? new URL(request.url).origin;
				try {
					const profile = await provider.profile({
						code,
						verifier: state.v,
						redirectUri: `${origin}/api/auth/${params.provider}/callback`,
						client,
						fetch: config.fetch,
					});
					const who = await admit(db, config, {
						...profile,
						method: params.provider,
					});
					const session = await startSession(
						db,
						config,
						request,
						who,
						params.provider,
					);
					return redirect(state.r, [clear, session]);
				} catch (error) {
					if (error instanceof SignInRefused)
						return fail(error.message);
					console.error(
						`signing in with ${provider.name} failed`,
						error,
					);
					return fail(
						`Signing in with ${provider.name} didn't work. Try again.`,
					);
				}
			},
		)
		.post(
			"/email/start",
			{ ...HIDDEN, body: t.Object({ email: Email }) },
			async ({ body, request }) => {
				sameSite(request);
				const { db, config } = services();
				await sendCode(db, config, body.email);
				return { message: SENT };
			},
		)
		.post(
			"/email/verify",
			{
				...HIDDEN,
				body: t.Object({
					email: Email,
					code: t.String({ maxLength: 20 }),
				}),
			},
			async ({ body, request, set }) => {
				sameSite(request);
				const { db, config } = services();
				const profile = await verifyCode(
					db,
					config,
					body.email,
					body.code,
				);
				set.headers["set-cookie"] = await signIn(
					services,
					request,
					profile,
				);
				return { ok: true };
			},
		)
		.post(
			"/local",
			{
				...HIDDEN,
				body: t.Object({
					email: Email,
					name: t.Optional(t.String({ maxLength: 100 })),
				}),
			},
			async ({ body, request, set }) => {
				sameSite(request);
				const { config } = services();
				if (!config.local || !isLocalRequest(request)) {
					throw new Problem(
						404,
						"Local sign-in is for development only.",
					);
				}
				const email = body.email.trim().toLowerCase();
				set.headers["set-cookie"] = await signIn(services, request, {
					method: "local",
					subject: email,
					email,
					name: body.name ?? "",
					avatarUrl: null,
				});
				return { ok: true };
			},
		)
		.post("/sign-out", HIDDEN, async ({ request, set }) => {
			sameSite(request);
			const { db, config } = services();
			set.headers["set-cookie"] = await endSession(db, config, request);
			return { ok: true };
		});

const op = operations("people");
const Role = t.Union([
	t.Literal("viewer"),
	t.Literal("member"),
	t.Literal("admin"),
]);
const Person = t.Object({
	id: t.String(),
	name: t.String(),
	email: t.String(),
	avatarUrl: t.Union([t.String(), t.Null()]),
	role: Role,
	disabled: t.Boolean(),
});
const Invite = t.Object({
	email: t.String(),
	role: Role,
	invitedBy: t.String(),
});
const PEOPLE_ONLY = {
	hidden: "Only a person, signed in to the site, manages people.",
} as const;

/** The people API, mounted under /api/v1. */
export const peopleRoutes = (
	auth: Auth,
	services: () => {
		db: DrizzleD1Database;
		config: PeopleConfig;
	},
	issues = true,
) =>
	new Elysia()
		.use(auth)
		.get(
			"/me",
			{
				...op({
					id: "getMe",
					summary: "Who am I",
					description:
						"The person this credential acts for, their role, the client " +
						"it came through, and what it may do. Call it first to check " +
						"a token works.",
					permission: "signed-in",
					agent: "read",
				}),
				response: t.Object({
					...Person.properties,
					via: t.String(),
					credential: t.Union([
						t.Literal("session"),
						t.Literal("token"),
					]),
					label: t.Optional(
						t.String({ description: "The token's name." }),
					),
					permissions: t.Array(t.String()),
				}),
			},
			async ({ actor }) => {
				const person = await getPerson(services().db, actor.userId);
				return {
					...person,
					via: actor.via,
					credential: actor.credential.kind,
					...(actor.label && { label: actor.label }),
					permissions: [...actor.permissions],
				};
			},
		)
		.get(
			"/people",
			{
				...op({
					id: "listPeople",
					summary: "List people",
					description:
						"Everyone in this deployment, by name, with their role. " +
						"Issues name people by id (assigneeId, holderId); resolve " +
						"them here.",
					permission: issues ? "issues.read" : "people.admin",
					agent: "read",
				}),
				response: t.Object({ people: t.Array(Person) }),
			},
			async () => ({ people: await listPeople(services().db) }),
		)
		.patch(
			"/people/:userId",
			{
				headers: mutationHeaders,
				...op({
					id: "updatePerson",
					summary: "Change a person's role, or turn them off",
					description:
						"Sets `role`, or `disabled` to turn the account off (which " +
						"signs them out within minutes and deletes their tokens) or back on. The owner " +
						"stays an admin, and the last active admin can't be " +
						"demoted.",
					permission: "people.admin",
					agent: PEOPLE_ONLY,
				}),
				params: t.Object({ userId: t.String({ maxLength: 64 }) }),
				body: t.Object({
					role: t.Optional(Role),
					disabled: t.Optional(t.Boolean()),
				}),
				response: Person,
			},
			({ params, body, actor, request }) => {
				const { db, config } = services();
				return withMutation(
					db,
					{ userId: actor.userId, credentialId: actor.credential.id },
					request.headers.get("Mutation-Id"),
					"updatePerson",
					[params.userId, body],
					(receipt) =>
						updatePerson(db, config, params.userId, body, receipt),
					config.now(),
				);
			},
		)
		.get(
			"/people/invites",
			{
				...op({
					id: "listInvites",
					summary: "List invites",
					description:
						"Addresses invited to sign in that haven't yet, with the role " +
						"each will get.",
					permission: "people.admin",
					agent: PEOPLE_ONLY,
				}),
				response: t.Object({ invites: t.Array(Invite) }),
			},
			async () => ({ invites: await listInvites(services().db) }),
		)
		.post(
			"/people/invites",
			{
				headers: mutationHeaders,
				...op({
					id: "invitePerson",
					summary: "Invite someone",
					description:
						"Lets an address sign in, with `role` (default member). " +
						"They sign in with any method that verifies the address. " +
						"Inviting again changes the role.",
					permission: "people.admin",
					agent: PEOPLE_ONLY,
				}),
				body: t.Object({ email: Email, role: t.Optional(Role) }),
				response: Invite,
			},
			({ body, actor, request }) => {
				const { db, config } = services();
				return withMutation(
					db,
					{ userId: actor.userId, credentialId: actor.credential.id },
					request.headers.get("Mutation-Id"),
					"invitePerson",
					body,
					(receipt) =>
						invitePerson(db, config, actor.userId, body, receipt),
					config.now(),
				);
			},
		)
		.delete(
			"/people/invites",
			{
				headers: mutationHeaders,
				...op({
					id: "removeInvite",
					summary: "Withdraw an invite",
					description: "Withdraws the invite for `email`.",
					permission: "people.admin",
					agent: PEOPLE_ONLY,
				}),
				query: t.Object({ email: Email }),
				response: t.Object({ ok: t.Boolean() }),
			},
			({ query, actor, request }) => {
				const { db, config } = services();
				return withMutation(
					db,
					{ userId: actor.userId, credentialId: actor.credential.id },
					request.headers.get("Mutation-Id"),
					"removeInvite",
					query.email,
					async (receipt) => {
						await removeInvite(db, query.email, receipt);
						return { ok: true };
					},
					config.now(),
				);
			},
		);
