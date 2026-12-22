import "@bolt-issues/client/styles/apps.css";
import {
	APP_NAME,
	appNameFrom,
	createAppsStore,
	shortCommit,
	type App,
} from "@bolt-issues/client/apps";
import {
	useEffect,
	useState,
	useSyncExternalStore,
	type FormEvent,
} from "react";
import { AppBar, Icon, Time } from "../components/chrome";
import { useDirectory, useMutation, type Me } from "../hooks";
import { Link, type NavigateFn } from "../router";
import {
	Button,
	Card,
	Dialog,
	Empty,
	Field,
	Notice,
	Spinner,
	Tag,
} from "../ui";

// Outside the page, so that coming back paints the list at once.
const store = createAppsStore();

export function AppsPage({ me, navigate }: { me: Me; navigate: NavigateFn }) {
	const { apps, error } = useSyncExternalStore(
		store.subscribe,
		store.getSnapshot,
	);
	const [creating, setCreating] = useState(false);
	useEffect(() => void store.refresh(), [me.id]);
	return (
		<main className="panel">
			<AppBar title="Apps">
				{me.permissions.includes("apps.write") && (
					<Button
						size="small"
						variant="primary"
						onClick={() => setCreating(true)}
					>
						<Icon name="plus" />
						New app
					</Button>
				)}
			</AppBar>
			<div className="page-body">
				<div className="apps">
					{error && (
						<Notice error>
							{error}{" "}
							<Button
								size="small"
								onClick={() => void store.refresh()}
							>
								Retry
							</Button>
						</Notice>
					)}
					{!apps && !error && <Spinner label="Loading apps" />}
					{apps?.length === 0 && (
						<Empty title="No apps yet">
							An app is a repository that runs: push to it and
							it's live, with a database and sign-in already
							there.
						</Empty>
					)}
					{!!apps?.length && (
						<Card title="Apps" flush>
							<ul className="apps-list" aria-label="Apps">
								{apps.map((app) => (
									<AppRow key={app.name} app={app} />
								))}
							</ul>
						</Card>
					)}
				</div>
			</div>
			{creating && (
				<CreateApp
					navigate={navigate}
					onDismiss={() => setCreating(false)}
				/>
			)}
		</main>
	);
}

function AppRow({ app }: { app: App }) {
	const { nameOf } = useDirectory();
	return (
		<li className="apps-row">
			<div className="apps-name">
				<Link to={`/apps/${app.name}`}>
					<strong>{app.title}</strong>
				</Link>
				<span className="muted">
					{app.name} · {nameOf(app.createdBy)} ·{" "}
					<Time at={app.createdAt} />
				</span>
			</div>
			{app.pinned && (
				<Tag tone="warning">
					Held at {shortCommit(app.pinned.commit)}
				</Tag>
			)}
			<Link
				className="text-link"
				to={`/apps/${app.name}/versions`}
				aria-label={`Versions of ${app.title}`}
			>
				Versions
			</Link>
		</li>
	);
}

function CreateApp(props: { navigate: NavigateFn; onDismiss: () => void }) {
	const creating = useMutation();
	const [title, setTitle] = useState("");
	const [name, setName] = useState<string | null>(null);
	const [existing, setExisting] = useState(false);
	const chosen = name ?? appNameFrom(title);
	const submit = (event: FormEvent) => {
		event.preventDefault();
		const input = {
			name: chosen.trim(),
			...(title.trim() && { title: title.trim() }),
			...(existing && { existingRepo: true }),
		};
		void creating.run(input, async (options) => {
			const app = await store.create(input, options);
			props.onDismiss();
			props.navigate(`/apps/${app.name}`);
		});
	};
	return (
		<Dialog
			title="New app"
			busy={creating.pending}
			onDismiss={props.onDismiss}
		>
			<form className="editor" onSubmit={submit}>
				<Field
					label="Title"
					name="title"
					autoFocus
					maxLength={80}
					placeholder="Team lunch"
					value={title}
					onInput={setTitle}
				/>
				<Field
					label="Name"
					name="name"
					required
					pattern={APP_NAME.source}
					maxLength={40}
					placeholder="team-lunch"
					description="Its address and its repository. Lowercase letters, digits and hyphens."
					value={chosen}
					onInput={setName}
				/>
				<label className="check-line">
					<input
						type="checkbox"
						checked={existing}
						onChange={(event) => setExisting(event.target.checked)}
					/>
					<span>Use the repository that already has this name</span>
				</label>
				{creating.error && <Notice error>{creating.error}</Notice>}
				<div className="actions">
					<Button
						type="submit"
						variant="primary"
						loading={creating.pending}
					>
						Create app
					</Button>
					<Button
						variant="ghost"
						disabled={creating.pending}
						onClick={props.onDismiss}
					>
						Cancel
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
