import { homeWithoutIssues } from "@kuau/client/api";
import { useEffect, useState, type FormEvent } from "react";
import { AppBar, Icon } from "../components/chrome";
import {
	api,
	saved,
	useDirectory,
	useMeta,
	useMutation,
	useSession,
} from "../hooks";
import { Link, useNavigate } from "../router";
import { Button, Dialog, Empty, Field, Notice, Spinner } from "../ui";

export function HomePage() {
	const { me, loading } = useSession();
	const { meta, loaded: metaLoaded } = useMeta();
	const navigate = useNavigate();

	const home = homeWithoutIssues(meta);
	const to = home?.to;

	useEffect(() => {
		if (me && to) navigate(to, { replace: true });
		else if (!me && !loading) navigate("/sign-in", { replace: true });
	}, [me, loading, to, navigate]);

	if (loading || (me && !metaLoaded) || (me && home)) {
		return (
			<main className="panel">
				<div className="page-body">
					<Spinner
						label={
							home
								? `Opening ${home.title.toLowerCase()}`
								: "Loading workspace"
						}
					/>
				</div>
			</main>
		);
	}

	if (!me) return null;

	return (
		<Directory
			owner={me.id}
			read={me.permissions.includes("issues.read")}
			admin={me.permissions.includes("teams.admin")}
		/>
	);
}

function Directory(props: { owner: string; read: boolean; admin: boolean }) {
	const [adding, setAdding] = useState(false);
	const { teams, teamError, loadTeams } = useDirectory();

	useEffect(() => {
		if (props.read) void loadTeams(props.owner);
	}, [props.owner, props.read, loadTeams]);

	const count = teams?.length;

	return (
		<main className="panel">
			<AppBar
				title="Issues"
				meta={
					count != null && (
						<span className="muted">
							{count} {count === 1 ? "team" : "teams"}
						</span>
					)
				}
			>
				{props.admin && (
					<Button
						size="small"
						variant="ghost"
						onClick={() => setAdding(true)}
					>
						<Icon name="plus" />
						New team
					</Button>
				)}
			</AppBar>
			<div className="page-body">
				{!props.read ? (
					<Notice error>
						Issues is unavailable for this account or installation.
					</Notice>
				) : teamError ? (
					<Notice error>
						{teamError}{" "}
						<Button
							size="small"
							onClick={() => void loadTeams(props.owner)}
						>
							Retry
						</Button>
					</Notice>
				) : !teams ? (
					<Spinner label="Loading teams" />
				) : teams.length === 0 ? (
					<Empty title="Create your first issue team">
						{props.admin
							? "Give a team a name and a short key like WEB. Its first issue will be WEB-1."
							: "Ask an administrator to create a team."}
						{props.admin && (
							<Button
								variant="primary"
								onClick={() => setAdding(true)}
							>
								Create a team
							</Button>
						)}
					</Empty>
				) : (
					<div className="table-scroll">
						<table className="data-table" aria-label="Issue teams">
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
								{teams.map((team) => (
									<tr key={team.key}>
										<td>
											<Link
												className="team-link"
												to={`/${team.key}`}
											>
												<strong>{team.name}</strong>
												<span className="code">
													{team.key}
												</span>
											</Link>
										</td>
										<td>{team.open}</td>
										<td>{team.inProgress}</td>
										<td>{team.inReview}</td>
										<td>{team.agentReady}</td>
										<td>{team.yours}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</div>
			{adding && (
				<CreateTeam
					owner={props.owner}
					cancel={() => setAdding(false)}
				/>
			)}
		</main>
	);
}

function CreateTeam(props: { owner: string; cancel: () => void }) {
	const navigate = useNavigate();
	const mutation = useMutation();
	const { loadTeams } = useDirectory();

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const input = {
			name: String(form.get("name")).trim(),
			key: String(form.get("key")).toUpperCase(),
		};
		void mutation.run(input, async (options) => {
			const { key } = saved(await api.createTeam(input, options));
			void loadTeams(props.owner, true);
			props.cancel();
			navigate(`/${key}`);
		});
	}

	return (
		<Dialog
			title="New team"
			busy={mutation.pending}
			onDismiss={props.cancel}
		>
			<form className="editor" onSubmit={submit}>
				<Field
					label="Team name"
					name="name"
					autoFocus
					maxLength={80}
					placeholder="Web"
					required
				/>
				<Field
					label="Team key"
					name="key"
					pattern="[A-Za-z][A-Za-z0-9]{0,9}"
					maxLength={10}
					placeholder="WEB"
					required
					description="Issue numbers start with this key, like WEB-1."
				/>
				{mutation.error && <Notice error>{mutation.error}</Notice>}
				<div className="actions">
					<Button
						type="submit"
						loading={mutation.pending}
						variant="primary"
					>
						Create team
					</Button>
					<Button
						variant="ghost"
						disabled={mutation.pending}
						onClick={props.cancel}
					>
						Cancel
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
