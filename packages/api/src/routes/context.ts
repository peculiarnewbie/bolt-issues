import { createIssues } from "@bolt-issues/core/issues";
import type { Actor } from "../actor";
import type { Services } from "../module";

/** Adapt the authenticated request only after the Worker has its bindings. */
export function issuesFor<Env>(
	services: () => Services<Env>,
	actor: Actor,
	request: Request,
) {
	const { db, poke } = services();
	return createIssues({
		db,
		authorize: (_, permission) => actor.permissions.has(permission),
		onWrite: poke,
	}).forActor(
		{
			userId: actor.userId,
			via: actor.via,
			credentialId: actor.credential.id,
			label: actor.label ?? null,
		},
		{ mutationId: request.headers.get("Mutation-Id") },
	);
}
