import { Elysia, t } from "elysia";
import type { ModuleContext } from "../module";
import { mutationHeaders, operations } from "../op";
import { issuesFor } from "./context";
import { IssueKey, TeamKey, Version, VersionField } from "./schemas";

const op = operations("issues");

const Label = t.String({
	maxLength: 80,
	description:
		"What is doing the work, shown on the issue and its history: " +
		'"Claude Code on laptop". Leave it out when a person claims.',
});

const ExpiresAt = t.String({
	description:
		"When the lease runs out unless renewed. Any write to the issue " +
		"through the same credential renews it for 30 minutes.",
});

const Leased = t.Object({
	key: IssueKey,
	expiresAt: ExpiresAt,
	renewed: t.Boolean({
		description: "True when you already held it and this renewed it.",
	}),
	version: VersionField,
});

export const leaseRoutes = <Env>({ auth, services }: ModuleContext<Env>) =>
	new Elysia()
		.use(auth)
		.post(
			"/issues/:key/claim",
			{
				headers: mutationHeaders,
				...op({
					id: "claimIssue",
					summary: "Claim an issue to work on it",
					description:
						"Leases the issue to your credential for 30 minutes, " +
						"assigns it to you, and moves it from backlog or todo to " +
						"the team's first started state. Writes to the issue " +
						"through the same credential renew the lease and are " +
						"recorded with its label; claiming again renews it too, " +
						"so a retry is safe. 409 names the holder when someone " +
						"else has it, or when the issue is done or canceled. " +
						"Finish with releaseIssue.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ key: IssueKey }),
				body: t.Object({ label: t.Optional(Label) }),
				response: Leased,
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).claimIssue(
					params.key,
					body,
				),
		)
		.post(
			"/issues/:key/release",
			{
				headers: mutationHeaders,
				...op({
					id: "releaseIssue",
					summary: "Release a claimed issue",
					description:
						"Ends the lease and, with `stateId`, moves the issue " +
						"there in the same write: In Review once a pull request " +
						"is up, or back to Todo when giving up. The credential " +
						"holding it, the person it works for, or a team admin " +
						"may release it. On an issue nobody holds, only moves it. " +
						"A lease nobody releases runs out after 30 minutes, and " +
						"the issue goes back to where it was unless a pull " +
						"request links to it as fixes.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ key: IssueKey }),
				body: t.Object({
					stateId: t.Optional(
						t.String({
							minLength: 1,
							maxLength: 64,
							description:
								"The state to end in. Read the states array from pullTeam.",
						}),
					),
				}),
				response: Version,
			},
			({ params, body, actor, request }) =>
				issuesFor(services, actor, request).releaseIssue(
					params.key,
					body,
				),
		)
		.post(
			"/teams/:team/next",
			{
				headers: mutationHeaders,
				...op({
					id: "nextIssue",
					summary: "Claim the next issue to work on",
					description:
						"Claims the most urgent agent-ready issue in the team " +
						"that nobody holds, as claimIssue does: todo before " +
						"backlog, then urgent to low priority (none last), then " +
						"oldest. `issue` is null when there's nothing to do. " +
						"Read it with getIssue, work through its criteria, then " +
						"releaseIssue.",
					permission: "issues.write",
					agent: "write",
				}),
				params: t.Object({ team: TeamKey }),
				body: t.Object({ label: t.Optional(Label) }),
				response: t.Object({
					issue: t.Union([
						t.Object({
							key: IssueKey,
							title: t.String(),
							expiresAt: ExpiresAt,
							version: VersionField,
						}),
						t.Null(),
					]),
				}),
			},
			async ({ params, body, actor, request }) => {
				const next = await issuesFor(
					services,
					actor,
					request,
				).nextIssue(params.team, body);
				return {
					issue: next && {
						key: next.key,
						title: next.title,
						expiresAt: next.expiresAt,
						version: next.version,
					},
				};
			},
		);
