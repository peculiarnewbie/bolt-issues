import { t } from "elysia";
import type { Permission } from "./permissions";

/**
 * How an agent gateway should treat an operation: `read` runs freely,
 * `write` changes state, `destructive` asks first. `hidden` keeps it out
 * of agent tools entirely, with the reason.
 */
export type AgentUse = "read" | "write" | "destructive" | { hidden: string };

/** What a caller needs: a permission, any credential, or nothing. */
export type Access = Permission | "signed-in" | "public";

export type OpSpec<A extends Access> = {
	/** Stable `operationId`. Agents call the operation by it: never rename. */
	id: string;
	summary: string;
	/** Written for agents: what it does, when to use it, what to call next. */
	description: string;
	permission: A;
	agent: AgentUse;
};

export type OpDetail = {
	operationId: string;
	tags: string[];
	summary: string;
	description: string;
	"x-permission": Access;
	"x-agent": AgentUse;
};

export type OpHook<A extends Access> = A extends "public"
	? { detail: OpDetail }
	: { permission: Exclude<A, "public">; detail: OpDetail };

/**
 * Makes the `op()` for one group of routes; the group becomes the
 * operations' OpenAPI tag.
 *
 * ```ts
 * const op = operations("issues");
 * app.get("/issues/:key", {
 * 	...op({ id: "getIssue", summary: "Get an issue", description: "…",
 * 		permission: "issues.read", agent: "read" }),
 * 	params: t.Object({ key: IssueKey }),
 * }, ({ params, actor }) => …);
 * ```
 *
 * Spreading it sets the `permission` macro, which checks the caller before
 * the handler runs and hands it a typed `actor`, and writes the
 * operation's id, tag, `x-permission` and `x-agent` into OpenAPI.
 */
export const operations =
	(tag: string) =>
	<const A extends Access>(spec: OpSpec<A>): OpHook<A> => {
		const detail: OpDetail = {
			operationId: spec.id,
			tags: [tag],
			summary: spec.summary,
			description: spec.description,
			"x-permission": spec.permission,
			"x-agent": spec.agent,
		};
		return (
			spec.permission === "public"
				? { detail }
				: { permission: spec.permission, detail }
		) as OpHook<A>;
	};

/** A retry token belongs to one caller, operation and payload. */
export const mutationHeaders = t.Object(
	{
		"mutation-id": t.Optional(
			t.String({
				description:
					"Reuse the same ID and input to retry this operation for 24 hours. Changed input returns 409.",
				pattern: "^[!-~]{1,128}$",
			}),
		),
	},
	{ additionalProperties: true },
);
