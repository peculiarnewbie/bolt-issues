import {
	createFileRoute,
	Link,
	redirect,
	useNavigate,
} from "@tanstack/solid-router";
import { createEffect, createSignal, For, Show, lazy } from "solid-js";
import { Button, Dialog, Field, Empty, Notice, Spinner } from "@bolt-issues/ui";
import { api } from "../api";
import { AppBar, Icon } from "../components/chrome";
import { createMutation, saved } from "../components/mutation";
import { isGitOnly, loadMeta, meta } from "../meta";
import { session, me } from "../session";
import { teams, teamError, loadTeams } from "../directory";

export const Route = createFileRoute("/")({
	loader: async () => {
		const [person, info] = await Promise.all([session(), loadMeta()]);
		if (person && isGitOnly(info)) {
			throw redirect({ to: "/repos" });
		}
	},
	component: Home,
});

const Landing = lazy(() => import("../site/landing"));
function Home() {
	const navigate = useNavigate();
	createEffect(
		() => ({ person: me(), info: meta() }),
		({ person, info }) => {
			if (person && isGitOnly(info)) {
				void navigate({ to: "/repos", replace: true });
			}
		},
	);
	return (
		<Show when={me()} fallback={<Landing />}>
			{(person) => (
				<Directory
					owner={person().id}
					read={person().permissions.includes("issues.read")}
					admin={person().permissions.includes("teams.admin")}
				/>
			)}
		</Show>
	);
}
function Directory(props: { owner: string; read: boolean; admin: boolean }) {
	const [adding, setAdding] = createSignal(false);
	createEffect(
		() => props.owner,
		(owner) => {
			if (props.read) void loadTeams(owner);
		},
	);
	const count = () => teams()?.length;
	return (
		<main class="panel">
			<AppBar
				title="Issues"
				meta={
					<Show when={count() != null}>
						<span class="muted">
							{count()} {count() === 1 ? "team" : "teams"}
						</span>
					</Show>
				}
			>
				<Show when={props.admin}>
					<Button
						size="small"
						variant="ghost"
						onClick={() => setAdding(true)}
					>
						<Icon name="plus" />
						New team
					</Button>
				</Show>
			</AppBar>
			<div class="page-body">
				<Show
					when={props.read}
					fallback={
						<Notice error>
							Issues is unavailable for this account or
							installation.
						</Notice>
					}
				>
					<Show
						when={!teamError()}
						fallback={
							<Notice error>
								{teamError()}{" "}
								<Button
									size="small"
									onClick={() => loadTeams(props.owner)}
								>
									Retry
								</Button>
							</Notice>
						}
					>
						<Show
							when={teams()}
							fallback={<Spinner label="Loading teams" />}
						>
							{(list) => (
								<Show
									when={list().length}
									fallback={
										<Empty title="Create your first issue team">
											{props.admin
												? "Give a team a name and a short key like WEB. Its first issue will be WEB-1."
												: "Ask an administrator to create a team."}
											<Show when={props.admin}>
												<Button
													variant="primary"
													onClick={() =>
														setAdding(true)
													}
												>
													Create a team
												</Button>
											</Show>
											<Link
												to="/docs/$topic"
												params={{ topic: "workspace" }}
												class="text-link"
											>
												Read the workspace guide →
											</Link>
										</Empty>
									}
								>
									<div class="table-scroll">
										<table
											class="data-table"
											aria-label="Issue teams"
										>
											<thead>
												<tr>
													<th>Team</th>
													<th>Open</th>
													<th>In progress</th>
													<th>In review</th>
													<th>Agent-ready</th>
													<th>Yours</th>
												</tr>
											</thead>
											<tbody>
												<For each={list()}>
													{(team) => (
														<tr>
															<td>
																<Link
																	class="team-link"
																	to="/$team"
																	params={{
																		team: team.key,
																	}}
																>
																	<strong>
																		{
																			team.name
																		}
																	</strong>
																	<span class="code">
																		{
																			team.key
																		}
																	</span>
																</Link>
															</td>
															<td>{team.open}</td>
															<td>
																{
																	team.inProgress
																}
															</td>
															<td>
																{team.inReview}
															</td>
															<td>
																{
																	team.agentReady
																}
															</td>
															<td>
																{team.yours}
															</td>
														</tr>
													)}
												</For>
											</tbody>
										</table>
									</div>
								</Show>
							)}
						</Show>
					</Show>
				</Show>
			</div>
			<Show when={adding()}>
				<CreateTeam
					owner={props.owner}
					cancel={() => setAdding(false)}
				/>
			</Show>
		</main>
	);
}

function CreateTeam(props: { owner: string; cancel: () => void }) {
	const navigate = useNavigate();
	const mutation = createMutation();
	function submit(event: SubmitEvent) {
		event.preventDefault();
		const form = new FormData(event.target as HTMLFormElement);
		const input = {
			name: String(form.get("name")).trim(),
			key: String(form.get("key")).toUpperCase(),
		};
		void mutation.run(input, async (options) => {
			const { key } = saved(await api.teams.post(input, options));
			void loadTeams(props.owner, true);
			await navigate({ to: "/$team", params: { team: key } });
		});
	}
	return (
		<Dialog
			title="New team"
			busy={mutation.pending()}
			onDismiss={props.cancel}
		>
			<form class="editor" onSubmit={submit}>
				<Field
					label="Team name"
					name="name"
					autofocus
					maxlength={80}
					placeholder="Web"
					required
				/>
				<Field
					label="Team key"
					name="key"
					pattern="[A-Za-z][A-Za-z0-9]{0,9}"
					maxlength={10}
					placeholder="WEB"
					required
					description="Issue numbers start with this key, like WEB-1."
				/>
				<Show when={mutation.error()}>
					<Notice error>{mutation.error()}</Notice>
				</Show>
				<div class="actions">
					<Button
						type="submit"
						loading={mutation.pending()}
						variant="primary"
					>
						Create team
					</Button>

					<Button
						variant="ghost"
						disabled={mutation.pending()}
						onClick={props.cancel}
					>
						Cancel
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
