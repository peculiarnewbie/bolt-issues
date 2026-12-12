import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import { Color, Id, TeamKey, Version, VersionField } from "./schemas";

const op = operations("labels");

const Name = t.String({
	minLength: 1,
	maxLength: 80,
	description: "The label's name, unique in the team.",
});

const Description = t.String({ maxLength: 500 });

const LabelRow = t.Object({
	id: Id,
	team: TeamKey,
	name: Name,
	color: Color,
	description: t.String(),
});

/** Drops keys whose value is undefined, for exact optional types. */
const defined = <T extends object>(value: T) =>
	Object.fromEntries(
		Object.entries(value).filter(([, v]) => v !== undefined),
	) as T;

export const labelRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia()
		.use(auth)
		.get(
			"/teams/:team/labels",
			{
				...op({
					id: "listLabels",
					summary: "List a team's labels",
					description:
						"Every label in a team, by name, with its color and " +
						"description. Label ids go on issues with createIssue's " +
						"`labelIds`, or updateIssue's.",
					permission: "issues.read",
					agent: "read",
				}),
				params: t.Object({ team: TeamKey }),
				response: t.Array(LabelRow),
			},
			({ params, actor, request }) =>
				issuesFor(services, actor, request).listLabels(params.team),
		)
		.post(
			"/teams/:team/labels",
			{
				headers: mutationHeaders,
				...op({
					id: "createLabel",
					summary: "Create a label",
					description:
						"Creates a label in a team. Names are unique per team, " +
						"so a clash names the existing label (409). `color` is " +
						"#rrggbb. Returns the label's id.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ team: TeamKey }),
				body: t.Object({
					name: Name,
					color: Color,
					description: t.Optional(Description),
				}),
				response: t.Object({ id: Id, version: VersionField }),
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).createLabel(
					params.team,
					defined(body),
				),
		)
		.patch(
			"/labels/:labelId",
			{
				headers: mutationHeaders,
				...op({
					id: "updateLabel",
					summary: "Change a label",
					description:
						"Changes the label's name, color and/or description and " +
						"leaves the rest. Renaming to a name another label in " +
						"the team already has is a 409 naming that label. Issues " +
						"keep the label: its id does not change.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ labelId: Id }),
				body: t.Object({
					name: t.Optional(Name),
					color: t.Optional(Color),
					description: t.Optional(Description),
				}),
				response: Version,
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).updateLabel(
					params.labelId,
					defined(body),
				),
		)
		.delete(
			"/labels/:labelId",
			{
				headers: mutationHeaders,
				...op({
					id: "deleteLabel",
					summary: "Delete a label",
					description:
						"Deletes a label and removes it from every issue that " +
						"had it; those issues are updated and their history " +
						"records the loss. Issues themselves stay. This can't " +
						"be undone.",
					permission: "teams.admin",
					agent: "destructive",
				}),
				params: t.Object({ labelId: Id }),
				response: Version,
			},
			({ params, actor, request }) =>
				issuesFor(services, actor, request).deleteLabel(params.labelId),
		);
