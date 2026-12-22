import "@bolt-issues/client/styles/apps.css";
import {
	createAppStore,
	shortCommit,
	subjectOf,
	type AppLogLine,
	type AppVersion,
} from "@bolt-issues/client/apps";
import {
	useEffect,
	useState,
	useSyncExternalStore,
	type FormEvent,
} from "react";
import { AppBar, Time } from "../components/chrome";
import { useDirectory, useMutation } from "../hooks";
import { Link, type NavigateFn } from "../router";
import { Button, Card, Field, Notice, Spinner, Tag } from "../ui";

/** Keyed on the name, so the store lasts as long as the app is shown. */
export function VersionsPage(props: { name: string; navigate: NavigateFn }) {
	const { name, navigate } = props;
	const [store] = useState(() => createAppStore(name));
	const { app, versions, next, lines, error } = useSyncExternalStore(
		store.subscribe,
		store.getSnapshot,
	);
	const { nameOf } = useDirectory();
	const changing = useMutation();
	useEffect(() => void store.manage(), [store]);
	const hold = (commit: string | null) =>
		void changing.run(["hold", commit], (options) =>
			store.update({ pinnedCommit: commit }, options),
		);
	const rename = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		const title = String(form.get("title") ?? "").trim();
		if (title)
			void changing.run(["title", title], (options) =>
				store.update({ title }, options),
			);
	};
	const remove = () => {
		if (
			!window.confirm(
				`Delete ${app?.title}, with everything it saved? This can't be undone. Its repository stays.`,
			)
		)
			return;
		void changing.run(["delete"], async (options) => {
			await store.remove(options);
			navigate("/apps");
		});
	};
	const message = error ?? changing.error;
	return (
		<main className="panel">
			<AppBar title={app?.title ?? name}>
				<Link className="text-link" to={`/apps/${name}`}>
					Open
				</Link>
			</AppBar>
			<div className="page-body">
				<div className="apps">
					{message && <Notice error>{message}</Notice>}
					{!!app?.problems.length && (
						<Notice error>
							The live version can't open.
							<ul className="app-problems">
								{app.problems.map((text) => (
									<li key={text}>{text}</li>
								))}
							</ul>
						</Notice>
					)}
					{app?.pinned && (
						<Notice>
							{nameOf(app.pinned.by)} held{" "}
							{shortCommit(app.pinned.commit)} live on{" "}
							<Time at={app.pinned.at} />. New pushes don't go
							live until it's let go.{" "}
							{app.canManage && (
								<Button
									size="small"
									loading={changing.pending}
									onClick={() => hold(null)}
								>
									Follow the latest again
								</Button>
							)}
						</Notice>
					)}
					<Card title="Versions" flush>
						{versions ? (
							<ul className="apps-list" aria-label="Versions">
								{!versions.length && (
									<li className="apps-row muted">
										Nothing is pushed yet.
									</li>
								)}
								{versions.map((version) => (
									<Version
										key={version.hash}
										app={name}
										version={version}
										canManage={!!app?.canManage}
										busy={changing.pending}
										hold={hold}
									/>
								))}
							</ul>
						) : (
							<Spinner label="Loading versions" />
						)}
					</Card>
					{next && (
						<div>
							<Button
								size="small"
								onClick={() => void store.moreVersions()}
							>
								Older versions
							</Button>
						</div>
					)}
					<Logs
						lines={lines ?? []}
						refresh={() => void store.loadLogs()}
					/>
					{app?.canManage && (
						<Card title="Settings">
							<form className="editor" onSubmit={rename}>
								<Field
									key={app.title}
									label="Title"
									name="title"
									required
									maxLength={80}
									defaultValue={app.title}
								/>
								<div className="actions">
									<Button
										type="submit"
										loading={changing.pending}
									>
										Rename
									</Button>
									<Button
										variant="danger"
										disabled={changing.pending}
										onClick={remove}
									>
										Delete app
									</Button>
								</div>
							</form>
						</Card>
					)}
				</div>
			</div>
		</main>
	);
}

function Version(props: {
	app: string;
	version: AppVersion;
	canManage: boolean;
	busy: boolean;
	hold: (commit: string) => void;
}) {
	const { app, version, canManage, busy, hold } = props;
	return (
		<li className="apps-row">
			<div className="apps-name">
				<strong>{subjectOf(version.message)}</strong>
				<span className="muted">
					{shortCommit(version.hash)} · {version.authorName} ·{" "}
					<Time at={version.authoredAt} />
				</span>
			</div>
			<div className="apps-actions">
				{version.live ? (
					<Tag tone="success">Live</Tag>
				) : (
					<>
						<Link
							className="text-link"
							to={`/apps/${app}?version=${version.hash}`}
						>
							Try it
						</Link>
						{canManage && (
							<Button
								size="small"
								disabled={busy}
								onClick={() => hold(version.hash)}
							>
								Make live
							</Button>
						)}
					</>
				)}
			</div>
		</li>
	);
}

function Logs(props: { lines: readonly AppLogLine[]; refresh: () => void }) {
	return (
		<Card
			title="Live logs"
			flush
			detail={
				<Button size="small" variant="ghost" onClick={props.refresh}>
					Refresh
				</Button>
			}
		>
			<ol className="app-log" aria-label="Live logs">
				{!props.lines.length && (
					<li className="muted">Nothing printed or thrown yet.</li>
				)}
				{props.lines.map((line, index) => (
					<li key={index} data-level={line.level}>
						<time className="muted" dateTime={line.at}>
							{new Date(line.at).toLocaleTimeString()}
						</time>
						<span>{line.message}</span>
					</li>
				))}
			</ol>
		</Card>
	);
}
