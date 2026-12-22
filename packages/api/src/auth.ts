import { Elysia, problem } from "elysia";
import type { Actor, Authenticate } from "./actor";
import type { Permission } from "./permissions";

/**
 * The plugin behind `op()`'s `permission`. Every route plugin `.use()`s
 * the same instance, which the Worker builds once with its authenticator.
 */
export const createAuth = (authenticate: Authenticate) =>
	new Elysia({ name: "auth" }).macro({
		permission: (need: Permission | "signed-in") => ({
			async derive({ request, set }) {
				const found = await authenticate(request);
				if (found && "refused" in found)
					return problem(found.status ?? 403, {
						detail: found.refused,
					});
				if (found?.setCookie)
					set.headers["set-cookie"] = found.setCookie;
				const actor = found?.actor;
				if (!actor) {
					return problem(401, {
						detail: "Sign in, or send a token as `Authorization: Bearer <token>`.",
					});
				}
				if (need !== "signed-in" && !actor.permissions.has(need)) {
					return problem(403, { detail: refusal(actor, need) });
				}
				return { actor };
			},
		}),
	});

export type Auth = ReturnType<typeof createAuth>;

const refusal = (actor: Actor, need: Permission) =>
	actor.credential.kind === "token"
		? `This needs the ${need} permission, and this token doesn't carry ` +
			`it. Use a token that does; if you can't create one, your role ` +
			`(${actor.role}) doesn't hold it and an admin must do this.`
		: `This needs the ${need} permission, which your role ` +
			`(${actor.role}) doesn't hold. Ask an admin.`;
