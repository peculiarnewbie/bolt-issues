import "@bolt-issues/client/styles/apps.css";
import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import {
	createEffect,
	createSignal,
	For,
	onCleanup,
	Show,
	untrack,
} from "solid-js";
import {
	createAppStore,
	shortCommit,
	subjectOf,
	type AppVersion,
} from "@bolt-issues/client/apps";
import { Button, Card, Field, Notice, Spinner, Tag } from "@bolt-issues/ui";
import { AppBar, Time } from "../../components/chrome";
import { createMutation } from "../../components/mutation";
import { nameOf } from "../../directory";
import { me, requireSession } from "../../session";

export const Route = createFileRoute("/apps/$app/versions")({
	loader: async ({ location }) => {
		await requireSession(location);
	},
	component: VersionsPage,
});

function VersionsPage() {
	const params = Route.useParams();
	return (
		<Show keyed when={params().app}>
			{(name) => <Versions name={name} />}
		</Show>
	);
}

function Versions(props: { name: string }) {
	const navigate = useNavigate();
	// The page is keyed on the name.
	const store = createAppStore(untrack(() => props.name));
	const [state, setState] = createSignal(store.getSnapshot());
	onCleanup(store.subscribe(() => setState(store.getSnapshot())));
	createEffect(
		() => me()?.id,
		(id) => {
			if (id) void store.manage();
		},
	);
	const changing = createMutation();
	const canManage = () => !!state().app?.canManage;
	const hold = (commit: string | null) =>
		void changing.run(["hold", commit], (options) =>
			store.update({ pinnedCommit: commit }, options),
		);
	const rename = (event: SubmitEvent) => {
		event.preventDefault();
		const form = new FormData(event.target as HTMLFormElement);
		const title = String(form.get("title") ?? "").trim();
		if (title)
			void changing.run(["title", title], (options) =>
				store.update({ title }, options),
			);
	};
	const remove = () => {
		if (
			!window.confirm(
				`Delete ${state().app?.title}, with everything it saved? This can't be undone. Its repository stays.`,
			)
		)
			return;
		void changing.run(["delete"], async (options) => {
			await store.remove(options);
			await navigate({ to: "/apps" });
		});
	};
	return (
		<main class="panel">
			<AppBar title={state().app?.title ?? props.name}>
				<Link
					class="text-link"
					to="/apps/$app"
					params={{ app: props.name }}
					search={{}}
				>
					Open
				</Link>
			</AppBar>
			<div class="page-body">
				<div class="apps">
					<Show when={state().error ?? changing.error()}>
						{(message) => <Notice error>{message()}</Notice>}
					</Show>
					<Show when={state().app?.problems.length}>
						<Notice error>
							The live version can't open.
							<ul class="app-problems">
								<For each={state().app!.problems}>
									{(text) => <li>{text}</li>}
								</For>
							</ul>
						</Notice>
					</Show>
					<Show when={state().app?.pinned}>
						{(pinned) => (
							<Notice>
								{nameOf(pinned().by)} held{" "}
								{shortCommit(pinned().commit)} live on{" "}
								<Time at={pinned().at} />. New pushes don't go
								live until it's let go.{" "}
								<Show when={canManage()}>
									<Button
										size="small"
										loading={changing.pending()}
										onClick={() => hold(null)}
									>
										Follow the latest again
									</Button>
								</Show>
							</Notice>
						)}
					</Show>
					<Card title="Versions" flush>
						<Show
							when={state().versions}
							fallback={<Spinner label="Loading versions" />}
						>
							{(versions) => (
								<ul class="apps-list" aria-label="Versions">
									<For
										each={versions()}
										fallback={
											<li class="apps-row muted">
												Nothing is pushed yet.
											</li>
										}
									>
										{(version) => (
											<Version
												app={props.name}
												version={version}
												canManage={canManage()}
												busy={changing.pending()}
												hold={hold}
											/>
										)}
									</For>
								</ul>
							)}
						</Show>
					</Card>
					<Show when={state().next}>
						<div>
							<Button
								size="small"
								onClick={() => void store.moreVersions()}
							>
								Older versions
							</Button>
						</div>
					</Show>
					<Card
						title="Live logs"
						flush
						detail={
							<Button
								size="small"
								variant="ghost"
								onClick={() => void store.loadLogs()}
							>
								Refresh
							</Button>
						}
					>
						<ol class="app-log" aria-label="Live logs">
							<For
								each={state().lines ?? []}
								fallback={
									<li class="muted">
										Nothing printed or thrown yet.
									</li>
								}
							>
								{(line) => (
									<li data-level={line.level}>
										<time class="muted" datetime={line.at}>
											{new Date(
												line.at,
											).toLocaleTimeString()}
										</time>
										<span>{line.message}</span>
									</li>
								)}
							</For>
						</ol>
					</Card>
					<Show when={canManage()}>
						<Card title="Settings">
							<form class="editor" onSubmit={rename}>
								<Show keyed when={state().app?.title}>
									{(title) => (
										<Field
											label="Title"
											name="title"
											required
											maxlength={80}
											value={title}
										/>
									)}
								</Show>
								<div class="actions">
									<Button
										type="submit"
										loading={changing.pending()}
									>
										Rename
									</Button>
									<Button
										variant="danger"
										disabled={changing.pending()}
										onClick={remove}
									>
										Delete app
									</Button>
								</div>
							</form>
						</Card>
					</Show>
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
	return (
		<li class="apps-row">
			<div class="apps-name">
				<strong>{subjectOf(props.version.message)}</strong>
				<span class="muted">
					{shortCommit(props.version.hash)} ·{" "}
					{props.version.authorName} ·{" "}
					<Time at={props.version.authoredAt} />
				</span>
			</div>
			<div class="apps-actions">
				<Show
					when={props.version.live}
					fallback={
						<>
							<Link
								class="text-link"
								to="/apps/$app"
								params={{ app: props.app }}
								search={{ version: props.version.hash }}
							>
								Try it
							</Link>
							<Show when={props.canManage}>
								<Button
									size="small"
									disabled={props.busy}
									onClick={() =>
										props.hold(props.version.hash)
									}
								>
									Make live
								</Button>
							</Show>
						</>
					}
				>
					<Tag tone="success">Live</Tag>
				</Show>
			</div>
		</li>
	);
}
