import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import { Id, IssueKey, Version, VersionField } from "./schemas";

const op = operations("criteria");

const Text = t.String({
	minLength: 1,
	maxLength: 500,
	description: "What done means, in one line.",
});

export const criterionRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia()
		.use(auth)
		.post(
			"/issues/:key/criteria",
			{
				headers: mutationHeaders,
				...op({
					id: "addCriterion",
					summary: "Add an acceptance criterion",
					description:
						"Adds a criterion at the end of an issue's list: one thing " +
						"that must be true before the issue can close. Tick it off " +
						"with updateCriterion; read the list with getIssue.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ key: IssueKey }),
				body: t.Object({ text: Text }),
				response: t.Object({ id: Id, version: VersionField }),
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).addCriterion(
					params.key,
					body,
				),
		)
		.patch(
			"/criteria/:criterionId",
			{
				headers: mutationHeaders,
				...op({
					id: "updateCriterion",
					summary: "Change a criterion",
					description:
						"Changes a criterion's text and/or done state and leaves " +
						"the rest. `done: true` records you and the time; `done: " +
						"false` clears them. A change that changes nothing " +
						"returns the current version without a bump.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ criterionId: Id }),
				body: t.Object({
					text: t.Optional(Text),
					done: t.Optional(t.Boolean()),
				}),
				response: Version,
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).updateCriterion(
					params.criterionId,
					body,
				),
		)
		.delete(
			"/criteria/:criterionId",
			{
				headers: mutationHeaders,
				...op({
					id: "removeCriterion",
					summary: "Remove a criterion",
					description:
						"Removes a criterion from its issue. The removal stays in " +
						"the issue's history with its text. If it is merely not " +
						"true yet, uncheck it with updateCriterion instead.",
					permission: "issues.write",
					agent: "destructive",
				}),
				params: t.Object({ criterionId: Id }),
				response: Version,
			},
			({ params, actor, request }) =>
				issuesFor(services, actor, request).removeCriterion(
					params.criterionId,
				),
		);
