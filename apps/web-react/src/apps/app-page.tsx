import "@kuau/client/styles/apps.css";
import {
	APP_ALLOW,
	APP_SANDBOX,
	createAppStore,
	shortCommit,
	startCommands,
	type AppDetail,
} from "@kuau/client/apps";
import { useEffect, useState, useSyncExternalStore } from "react";
import { guideLink } from "../../../guides";
import { AppBar, Icon } from "../components/chrome";
import { Link } from "../router";
import { Button, Card, Notice, Spinner } from "../ui";

/** Keyed on the name, so the store lasts as long as the app is shown. */
export function AppPage(props: { name: string; version: string | null }) {
	const { name, version } = props;
	const [store] = useState(() => createAppStore(name));
	const { app, opened, error } = useSyncExternalStore(
		store.subscribe,
		store.getSnapshot,
	);
	useEffect(() => {
		void store.load();
		return store.keepOpen();
	}, [store]);
	useEffect(() => void store.open(version), [store, version]);
	const title = app?.title ?? name;
	return (
		<main className="panel">
			<AppBar title={title}>
				<Button
					size="small"
					variant="ghost"
					aria-label="Reload"
					title="Open the latest again"
					onClick={() => void store.open(version)}
				>
					<Icon name="refresh" />
				</Button>
				<Link className="text-link" to={`/apps/${name}/versions`}>
					Versions
				</Link>
			</AppBar>
			{version && (
				<div className="app-strip">
					<span>
						{shortCommit(opened?.commit ?? version)}, on data of its
						own. Nothing here touches the live app.
					</span>
					<Link className="text-link" to={`/apps/${name}`}>
						Back to live
					</Link>
				</div>
			)}
			{opened?.url ? (
				<iframe
					className="app-frame"
					title={title}
					src={opened.url + window.location.hash}
					sandbox={APP_SANDBOX}
					allow={APP_ALLOW}
				/>
			) : (
				<div className="page-body">
					<div className="apps">
						{error && <Notice error>{error}</Notice>}
						{!opened && !error && <Spinner label="Opening" />}
						{opened?.commit && (
							<Notice error>
								This version can't open yet.
								<ul className="app-problems">
									{opened.problems.map((text) => (
										<li key={text}>{text}</li>
									))}
								</ul>
							</Notice>
						)}
						{opened && !opened.commit && app && (
							<Start
								app={app}
								check={() => void store.open(null)}
							/>
						)}
					</div>
				</div>
			)}
		</main>
	);
}

/** An app nobody has pushed to yet. */
function Start({ app, check }: { app: AppDetail; check: () => void }) {
	const [copied, setCopied] = useState(false);
	return (
		<Card title="Push to make it live">
			<div className="stack">
				<pre className="app-code">{startCommands(app)}</pre>
				<div className="actions">
					<Button
						size="small"
						onClick={async () => {
							await navigator.clipboard.writeText(
								startCommands(app),
							);
							setCopied(true);
						}}
					>
						<Icon name={copied ? "check" : "copy"} />
						{copied ? "Copied" : "Copy"}
					</Button>
					<Button size="small" variant="primary" onClick={check}>
						I've pushed
					</Button>
				</div>
				<p className="muted">
					Git asks for a password. Use an{" "}
					<Link className="text-link" to="/tokens">
						access token
					</Link>{" "}
					with repos.write, and any username. What an app can do is in{" "}
					<a className="text-link" href={guideLink("apps")}>
						the guide
					</a>
					.
				</p>
			</div>
		</Card>
	);
}
