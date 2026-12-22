import "@bolt-issues/client/styles/apps.css";
import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { createEffect, createSignal, For, Show } from "solid-js";
import {
	APP_NAME,
	appNameFrom,
	createAppsStore,
	shortCommit,
} from "@bolt-issues/client/apps";
import {
	Button,
	Card,
	Dialog,
	Empty,
	Field,
	Notice,
	Spinner,
	Tag,
} from "@bolt-issues/ui";
import { AppBar, Icon, Time } from "../../components/chrome";
import { createMutation } from "../../components/mutation";
import { nameOf } from "../../directory";
import { me, requireSession } from "../../session";

export const Route = createFileRoute("/apps/")({
	loader: async ({ location }) => {
		await requireSession(location);
	},
	component: AppsPage,
});

// Outside the page, so that coming back paints the list at once.
const store = createAppsStore();
const [list, setList] = createSignal(store.getSnapshot());
store.subscribe(() => setList(store.getSnapshot()));

function AppsPage() {
	const [creating, setCreating] = createSignal(false);
	const canCreate = () => !!me()?.permissions.includes("apps.write");
	createEffect(
		() => me()?.id,
		(id) => {
			if (id) void store.refresh();
		},
	);
	return (
		<main class="panel">
			<AppBar title="Apps">
				<Show when={canCreate()}>
					<Button
						size="small"
						variant="primary"
						onClick={() => setCreating(true)}
					>
						<Icon name="plus" />
						New app
					</Button>
				</Show>
			</AppBar>
			<div class="page-body">
				<div class="apps">
					<Show when={list().error}>
						{(message) => (
							<Notice error>
								{message()}{" "}
								<Button
									size="small"
									onClick={() => void store.refresh()}
								>
									Retry
								</Button>
							</Notice>
						)}
					</Show>
					<Show
						when={list().apps}
						fallback={
							<Show when={!list().error}>
								<Spinner label="Loading apps" />
							</Show>
						}
					>
						{(apps) => (
							<Show
								when={apps().length}
								fallback={
									<Empty title="No apps yet">
										An app is a repository that runs: push
										to it and it's live, with a database and
										sign-in already there.
									</Empty>
								}
							>
								<Card title="Apps" flush>
									<ul class="apps-list" aria-label="Apps">
										<For each={apps()}>
											{(app) => (
												<li class="apps-row">
													<div class="apps-name">
														<Link
															to="/apps/$app"
															params={{
																app: app.name,
															}}
															search={{}}
														>
															<strong>
																{app.title}
															</strong>
														</Link>
														<span class="muted">
															{app.name} ·{" "}
															{nameOf(
																app.createdBy,
															)}{" "}
															·{" "}
															<Time
																at={
																	app.createdAt
																}
															/>
														</span>
													</div>
													<Show when={app.pinned}>
														{(pinned) => (
															<Tag tone="warning">
																Held at{" "}
																{shortCommit(
																	pinned()
																		.commit,
																)}
															</Tag>
														)}
													</Show>
													<Link
														class="text-link"
														to="/apps/$app/versions"
														params={{
															app: app.name,
														}}
														aria-label={`Versions of ${app.title}`}
													>
														Versions
													</Link>
												</li>
											)}
										</For>
									</ul>
								</Card>
							</Show>
						)}
					</Show>
				</div>
			</div>
			<Show when={creating()}>
				<CreateApp onDismiss={() => setCreating(false)} />
			</Show>
		</main>
	);
}

function CreateApp(props: { onDismiss: () => void }) {
	const navigate = useNavigate();
	const creating = createMutation();
	const [title, setTitle] = createSignal("");
	const [name, setName] = createSignal<string | null>(null);
	const [existing, setExisting] = createSignal(false);
	const chosen = () => name() ?? appNameFrom(title());
	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const input = {
			name: chosen().trim(),
			...(title().trim() && { title: title().trim() }),
			...(existing() && { existingRepo: true }),
		};
		void creating.run(input, async (options) => {
			const app = await store.create(input, options);
			props.onDismiss();
			await navigate({
				to: "/apps/$app",
				params: { app: app.name },
				search: {},
			});
		});
	};
	return (
		<Dialog
			title="New app"
			busy={creating.pending()}
			onDismiss={props.onDismiss}
		>
			<form class="editor" onSubmit={submit}>
				<Field
					label="Title"
					name="title"
					autofocus
					maxlength={80}
					placeholder="Team lunch"
					value={title()}
					onInput={(text) => setTitle(text)}
				/>
				<Field
					label="Name"
					name="name"
					required
					pattern={APP_NAME.source}
					maxlength={40}
					placeholder="team-lunch"
					description="Its address and its repository. Lowercase letters, digits and hyphens."
					value={chosen()}
					onInput={(text) => setName(text)}
				/>
				<label class="check-line">
					<input
						type="checkbox"
						checked={existing()}
						onChange={(event) =>
							setExisting(event.currentTarget.checked)
						}
					/>
					<span>Use the repository that already has this name</span>
				</label>
				<Show when={creating.error()}>
					<Notice error>{creating.error()}</Notice>
				</Show>
				<div class="actions">
					<Button
						type="submit"
						variant="primary"
						loading={creating.pending()}
					>
						Create app
					</Button>
					<Button
						variant="ghost"
						disabled={creating.pending()}
						onClick={props.onDismiss}
					>
						Cancel
					</Button>
				</div>
			</form>
		</Dialog>
	);
}
