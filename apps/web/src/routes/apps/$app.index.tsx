import "@bolt-issues/client/styles/apps.css";
import { createFileRoute, Link } from "@tanstack/solid-router";
import {
	createEffect,
	createSignal,
	For,
	onCleanup,
	onSettled,
	Show,
	untrack,
} from "solid-js";
import {
	APP_ALLOW,
	APP_SANDBOX,
	createAppStore,
	shortCommit,
	startCommands,
} from "@bolt-issues/client/apps";
import { Button, Card, Notice, Spinner } from "@bolt-issues/ui";
import { AppBar, Icon } from "../../components/chrome";
import { requireSession } from "../../session";

export const Route = createFileRoute("/apps/$app/")({
	validateSearch: (search: Record<string, unknown>): { version?: string } =>
		typeof search.version === "string" ? { version: search.version } : {},
	loader: async ({ location }) => {
		await requireSession(location);
	},
	component: AppPage,
});

function AppPage() {
	const params = Route.useParams();
	return (
		<Show keyed when={params().app}>
			{(name) => <OpenApp name={name} />}
		</Show>
	);
}

function OpenApp(props: { name: string }) {
	const search = Route.useSearch();
	const version = () => search().version ?? null;
	// The page is keyed on the name.
	const store = createAppStore(untrack(() => props.name));
	const [state, setState] = createSignal(store.getSnapshot());
	onCleanup(store.subscribe(() => setState(store.getSnapshot())));
	onSettled(() => {
		void store.load();
		return store.keepOpen();
	});
	createEffect(version, (at) => {
		void store.open(at);
	});
	const title = () => state().app?.title ?? props.name;
	const url = () => state().opened?.url;
	return (
		<main class="panel">
			<AppBar title={title()}>
				<Button
					size="small"
					variant="ghost"
					aria-label="Reload"
					title="Open the latest again"
					onClick={() => void store.open(version())}
				>
					<Icon name="refresh" />
				</Button>
				<Link
					class="text-link"
					to="/apps/$app/versions"
					params={{ app: props.name }}
				>
					Versions
				</Link>
			</AppBar>
			<Show when={version()}>
				<div class="app-strip">
					<span>
						{shortCommit(state().opened?.commit ?? version()!)}, on
						data of its own. Nothing here touches the live app.
					</span>
					<Link
						class="text-link"
						to="/apps/$app"
						params={{ app: props.name }}
						search={{}}
					>
						Back to live
					</Link>
				</div>
			</Show>
			<Show
				when={url()}
				fallback={
					<div class="page-body">
						<div class="apps">
							<Show when={state().error}>
								{(message) => (
									<Notice error>{message()}</Notice>
								)}
							</Show>
							<Show
								when={state().opened}
								fallback={
									<Show when={!state().error}>
										<Spinner label="Opening" />
									</Show>
								}
							>
								{(opened) => (
									<Show
										when={opened().commit}
										fallback={<Start store={store} />}
									>
										<Notice error>
											This version can't open yet.
											<ul class="app-problems">
												<For each={opened().problems}>
													{(text) => <li>{text}</li>}
												</For>
											</ul>
										</Notice>
									</Show>
								)}
							</Show>
						</div>
					</div>
				}
			>
				{(src) => (
					<iframe
						class="app-frame"
						title={title()}
						src={src() + window.location.hash}
						sandbox={APP_SANDBOX}
						allow={APP_ALLOW}
					/>
				)}
			</Show>
		</main>
	);
}

/** An app nobody has pushed to yet. */
function Start(props: { store: ReturnType<typeof createAppStore> }) {
	const [state, setState] = createSignal(props.store.getSnapshot());
	onCleanup(props.store.subscribe(() => setState(props.store.getSnapshot())));
	const [copied, setCopied] = createSignal(false);
	return (
		<Show when={state().app}>
			{(app) => (
				<Card title="Push to make it live">
					<div class="stack">
						<pre class="app-code">{startCommands(app())}</pre>
						<div class="actions">
							<Button
								size="small"
								onClick={async () => {
									await navigator.clipboard.writeText(
										startCommands(app()),
									);
									setCopied(true);
								}}
							>
								<Icon name={copied() ? "check" : "copy"} />
								{copied() ? "Copied" : "Copy"}
							</Button>
							<Button
								size="small"
								variant="primary"
								onClick={() => void props.store.open(null)}
							>
								I've pushed
							</Button>
						</div>
						<p class="muted">
							Git asks for a password. Use an{" "}
							<Link class="text-link" to="/tokens">
								access token
							</Link>{" "}
							with repos.write, and any username. What an app can
							do is in{" "}
							<Link
								class="text-link"
								to="/docs/$topic"
								params={{ topic: "apps" }}
							>
								the guide
							</Link>
							.
						</p>
					</div>
				</Card>
			)}
		</Show>
	);
}
