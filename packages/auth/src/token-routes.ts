import { Elysia, t } from "elysia";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import {
	mutationHeaders,
	operations,
	permissionsFor,
	type Actor,
	type Auth,
	type Permission,
} from "@bolt-issues/api";
import { Problem, withMutation } from "@bolt-issues/core";
import {
	createToken,
	listTokens,
	revokeToken,
	TOKEN_DAYS,
	type Token,
	type TokenContext,
} from "./tokens";

/** What the routes need, read inside handlers (never at build time). */
export type TokenServices = () => {
	db: DrizzleD1Database;
	config: TokenContext;
};

const op = operations("tokens");
const TokenSchema = t.Object({
	id: t.String(),
	name: t.String(),
	scopes: t.Array(t.String()),
	createdAt: t.String(),
	expiresAt: t.String(),
	lastUsedAt: t.Union([t.String(), t.Null()], {
		description: "When it was last used, within a few minutes.",
	}),
});
const PERSON_ONLY = {
	hidden: "Only a person, signed in to the site, manages tokens.",
} as const;

/** A token that could make tokens would outlive being revoked. */
function person(actor: Actor): string {
	if (actor.credential.kind === "token")
		throw new Problem(
			403,
			"A token can't manage tokens. Ask the person it acts for to do " +
				"this on the site.",
		);
	return actor.userId;
}

/** A person's own access tokens, mounted under /api/v1. */
export const tokenRoutes = (auth: Auth, services: TokenServices) =>
	new Elysia()
		.use(auth)
		.get(
			"/me/tokens",
			{
				...op({
					id: "listTokens",
					summary: "List your access tokens",
					description:
						"Your own tokens and when each was last used, with the " +
						"permissions a new one could have. Never the tokens " +
						"themselves.",
					permission: "signed-in",
					agent: PERSON_ONLY,
				}),
				response: t.Object({
					tokens: t.Array(TokenSchema),
					grantable: t.Array(
						t.Object({ name: t.String(), description: t.String() }),
					),
					unavailable: t.Optional(
						t.String({ description: "Why tokens are off here." }),
					),
				}),
			},
			async ({ actor }) => {
				const { db, config } = services();
				const userId = person(actor);
				const names = Object.keys(config.permissions) as Permission[];
				return {
					tokens: await listTokens(db, userId),
					grantable: [
						...permissionsFor(
							config.permissions,
							actor.role,
							names,
						),
					].map((name) => ({
						name,
						description: config.permissions[name]!.description,
					})),
					...(config.noTokens && { unavailable: config.noTokens }),
				};
			},
		)
		.post(
			"/me/tokens",
			{
				headers: mutationHeaders,
				...op({
					id: "createToken",
					summary: "Make an access token",
					description:
						"Makes a token that acts for you with `scopes` at most, " +
						"and never more than your role allows. `token` is shown " +
						"this once: a retry with the same Mutation-Id answers " +
						"null, and you revoke that token and make another.",
					permission: "signed-in",
					agent: PERSON_ONLY,
				}),
				body: t.Object({
					name: t.String({
						minLength: 1,
						maxLength: 60,
						description:
							"What will use it, such as Build agent. Shown " +
							"beside what it writes.",
					}),
					scopes: t.Array(t.String({ maxLength: 40 }), {
						maxItems: 40,
						description:
							"Permissions, at least one. listTokens names " +
							"the ones you can give.",
					}),
					expiresInDays: t.Optional(
						t.Integer({
							minimum: 1,
							maximum: TOKEN_DAYS.max,
							description: `Defaults to ${TOKEN_DAYS.default}.`,
						}),
					),
				}),
				response: t.Object({
					...TokenSchema.properties,
					token: t.Union([t.String(), t.Null()]),
				}),
			},
			({ actor, body, request, set }) => {
				const { db, config } = services();
				const userId = person(actor);
				set.headers["cache-control"] = "no-store";
				return withMutation<Token & { token: string | null }>(
					db,
					{ userId, credentialId: actor.credential.id },
					request.headers.get("Mutation-Id"),
					"createToken",
					body,
					(receipt) => createToken(db, config, userId, body, receipt),
				);
			},
		)
		.delete(
			"/me/tokens/:tokenId",
			{
				headers: mutationHeaders,
				...op({
					id: "revokeToken",
					summary: "Revoke an access token",
					description: "Stops one of your tokens at once, for good.",
					permission: "signed-in",
					agent: PERSON_ONLY,
				}),
				params: t.Object({ tokenId: t.String({ maxLength: 64 }) }),
				response: t.Object({ ok: t.Boolean() }),
			},
			({ actor, params, request }) => {
				const { db } = services();
				const userId = person(actor);
				return withMutation(
					db,
					{ userId, credentialId: actor.credential.id },
					request.headers.get("Mutation-Id"),
					"revokeToken",
					params.tokenId,
					(receipt) =>
						revokeToken(db, userId, params.tokenId, receipt),
				);
			},
		);
