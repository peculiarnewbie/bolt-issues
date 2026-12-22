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
import { isModuleEnabled } from "../modules";
import { Link, useNavigate } from "../router";
import { Button, Dialog, Empty, Field, Notice, Spinner } from "../ui";

export function HomePage() {
	const { me, loading } = useSession();
	const { meta, loaded: metaLoaded } = useMeta();
	const navigate = useNavigate();

	const gitOnly =
		metaLoaded &&
		isModuleEnabled(meta, "git") &&
		!isModuleEnabled(meta, "issues");

	useEffect(() => {
		if (me && gitOnly) {
			navigate("/repos", { replace: true });
		}
	}, [me, gitOnly, navigate]);

	if (loading || (me && !metaLoaded) || (me && gitOnly)) {
		return (
			<main className="panel">
				<div className="page-body">
					<Spinner
						label={
							gitOnly
								? "Opening repositories"
								: "Loading workspace"
						}
					/>
				</div>
			</main>
		);
	}

	if (!me) {
		return (
			<div className="visitor-shell">
				<header className="visitor-nav">
					<div className="visitor-nav-inner">
						<Link className="visitor-brand" to="/">
							<span className="mark" aria-hidden="true" />
							{gitOnly ? "Repositories" : "Issues"}
						</Link>
						<div className="visitor-action">
							<Link to="/sign-in" className="ui-button">
								Sign in
							</Link>
						</div>
					</div>
				</header>
				<main className="visitor-card">
					<h1>
						{gitOnly
							? "Git hosting and code review for people and coding agents"
							: "Issue tracking for people and coding agents"}
					</h1>
					<p className="muted">
						{gitOnly
							? "Sign in to browse repositories, commit history, blame, and pull request reviews."
							: "Sign in to access your teams, live-synced issue lists, boards, schedules, and agent workflows."}
					</p>
					<div className="inline">
						<Link
							to="/sign-in"
							className="ui-button ui-button-primary ui-button-large"
						>
							Sign in to workspace
						</Link>
					</div>
				</main>
			</div>
		);
	}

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
