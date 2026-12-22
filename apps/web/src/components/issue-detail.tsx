import { Button, Card, Notice, Spinner } from "@bolt-issues/ui";
import { Link } from "@tanstack/solid-router";
import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { teamCache } from "@bolt-issues/client";
import { api, detailOf } from "../api";
import { IssueForm, type IssueText } from "./issue-form";
import { createMutation, saved } from "./mutation";
import { AppBar, Avatar, Time } from "./chrome";
import { TeamTabs } from "./team-tabs";
import {
	Activity,
	Criteria,
	readIssue,
	readComments,
	type Act,
	type Detail,
	type Comments,
} from "./activity";
import { NewIssue } from "./new-issue";
import { Properties, type PropertyPatch } from "./properties";
import { nameOf } from "../directory";
import "@bolt-issues/client/styles/issue-detail.css";

export function Issue(props: {
	issueKey: string;
	team: string;
	number: number;
	owner: string;
	writable: boolean;
}) {
	const key = props.issueKey;
	const cache = teamCache(props.owner, props.team);
	const team = () =>
		cache.store.team ?? { key: props.team, name: props.team };
	const cached = () => {
		const id = cache.store.byNumber[props.number];
		return id ? cache.store.byId[id] : undefined;
	};
	const [detail, setDetail] = createSignal<Detail>();
	const [comments, setComments] = createSignal<Comments>([]);
	const [error, setError] = createSignal("");
	const [editing, setEditing] = createSignal<IssueText>();
	const [adding, setAdding] = createSignal(false);
	const mutation = createMutation();
	const row = () => cached() ?? detail();
	const state = () => cache.store.states.find((s) => s.id === row()?.stateId);
	const closed = () =>
		state()?.category === "done" || state()?.category === "canceled";
	const target = () =>
		cache.store.states.find(
			(s) => s.category === (closed() ? "unstarted" : "done"),
		);
	// Confirmed row versions also advance on criteria and comments. Keep the
	// draft mounted while refreshing the details that aren't in the snapshot.
	let sequence = 0;
	let inflight: { version: number; task: Promise<void> } | undefined;
	function refresh(version = cached()?.version ?? 0) {
		if (inflight && inflight.version >= version) return inflight.task;
		const task = fetchDetails().finally(() => {
			if (inflight?.task === task) inflight = undefined;
		});
		inflight = { version, task };
		return task;
	}
	onCleanup(() => {
		sequence++;
	});
	async function fetchDetails() {
		const request = ++sequence;
		try {
			const [issue, thread] = await Promise.all([
				readIssue(key),
				readComments(key),
			]);
			if (request !== sequence) return;
			if (issue.data) setDetail(issue.data);
			if (thread.data) setComments(thread.data);
			setError(
				issue.error || thread.error
					? detailOf(issue.error ?? thread.error)
					: "",
			);
		} catch {
			if (request === sequence)
				setError("Could not load this issue. Try again.");
		}
	}
	createEffect(
		() => cached()?.version,
		(version) => {
			if (
				!detail() ||
				version === undefined ||
				version > detail()!.version
			)
				void refresh();
		},
	);
	const act = (
		input: unknown,
		send: Parameters<Act>[1],
		done?: () => void,
		pullsAfterEdit = false,
	) => {
		void mutation.run({ key, input }, async (options) => {
			const result = await send(options);
			done?.();
			if (!pullsAfterEdit && (cache.version() ?? 0) < result.version)
				void cache.pull();
			if ((detail()?.version ?? 0) < result.version)
				await refresh(result.version);
		});
	};
	function update(patch: PropertyPatch & Partial<IssueText>) {
		const current = row();
		const optimistic = !!cached();
		if (!current) return;
		act(
			{ patch },
			async (options) => {
				const send = async () =>
					saved(await api.issues({ key }).patch(patch, options));
				const { body, ...fields } = patch;
				return optimistic
					? cache.edit(current.id, fields, send)
					: send();
			},
			() => {
				if (patch.title !== undefined) setEditing(undefined);
				setDetail((previous) => previous && { ...previous, ...patch });
			},
			optimistic,
		);
	}
	return (
		<main class="panel">
			<AppBar
				title={key}
				team={team()}
				detail
				meta={
					<Show when={row()}>
						{(issue) => (
							<span class="inline muted issue-summary">
								<span>{state()?.name}</span> · opened by{" "}
								<Avatar id={issue().creatorId} />
								{nameOf(issue().creatorId)}{" "}
								<Time at={issue().createdAt} />
							</span>
						)}
					</Show>
				}
			>
				<Show when={props.writable && row() && target() && !editing()}>
					<Button
						size="small"
						disabled={mutation.pending()}
						onClick={() => update({ stateId: target()!.id })}
					>
						{closed() ? "Reopen issue" : "Close issue"}
					</Button>
				</Show>
			</AppBar>
			<TeamTabs team={props.team} />
			<div class="page-body column">
				<Show when={error()}>
					<Notice error>
						{error()}{" "}
						<Button onClick={() => refresh()}>Retry</Button>
					</Notice>
				</Show>
				<Show when={mutation.error() && !editing()}>
					<Notice error>{mutation.error()}</Notice>
				</Show>
				<Show
					when={row()}
					fallback={!error() && <Spinner label={"Loading " + key} />}
				>
					{(issue) => (
						<div class="detail-grid">
							<article class="reading stack">
								<Show when={detail()?.parent}>
									{(parent) => (
										<Link
											to="/issue/$key"
											params={{ key: parent().key }}
											class="text-link muted"
										>
											↑ {parent().key} {parent().title}
										</Link>
									)}
								</Show>
								<Show
									when={editing()}
									fallback={
										<>
											<h1>{issue().title}</h1>
											<Show when={detail()}>
												{(data) => (
													<Show
														when={data().body}
														fallback={
															<p class="quiet">
																<em>
																	No
																	description.
																</em>
															</p>
														}
													>
														<p class="description">
															{data().body}
														</p>
													</Show>
												)}
											</Show>
											<Show when={props.writable}>
												<div>
													<Button
														size="small"
														variant="ghost"
														disabled={
															!detail() ||
															mutation.pending()
														}
														onClick={() =>
															setEditing({
																title: issue()
																	.title,
																body: detail()!
																	.body,
															})
														}
													>
														Edit
													</Button>
												</div>
											</Show>
										</>
									}
								>
									{(initial) => (
										<IssueForm
											initial={initial()}
											pending={mutation.pending()}
											error={mutation.error()}
											onSave={update}
											onCancel={() =>
												setEditing(undefined)
											}
										/>
									)}
								</Show>
							</article>
							<Properties
								row={issue()}
								cache={cache}
								owner={props.owner}
								change={update}
								disabled={!props.writable || mutation.pending()}
							/>
							<Show when={detail()}>
								{(data) => (
									<div class="column discussion">
										<Show
											when={
												props.writable ||
												data().subIssues.length
											}
										>
											<Card
												title="Sub-issues"
												detail={
													props.writable && (
														<Button
															size="small"
															variant="ghost"
															onClick={() =>
																setAdding(true)
															}
														>
															Add sub-issue
														</Button>
													)
												}
											>
												<For
													each={data().subIssues}
													fallback={
														<p class="quiet">
															No sub-issues.
														</p>
													}
												>
													{(sub) => (
														<Link
															class="nav-item"
															to="/issue/$key"
															params={{
																key: sub.key,
															}}
														>
															<span class="code">
																{sub.key}
															</span>
															<span class="truncate">
																{sub.title}
															</span>
														</Link>
													)}
												</For>
											</Card>
										</Show>
										<Show
											when={
												data().links.length +
												data().incoming.length
											}
										>
											<Card title="Links">
												<For each={data().links}>
													{(link) => (
														<p>
															{link.role} ·{" "}
															{link.target}
														</p>
													)}
												</For>
												<For each={data().incoming}>
													{(link) => (
														<Link
															to="/issue/$key"
															class="text-link"
															params={{
																key: link.key,
															}}
														>
															{link.role} ·{" "}
															{link.key}
														</Link>
													)}
												</For>
											</Card>
										</Show>
										<Criteria
											detail={data()}
											act={act}
											writable={props.writable}
											pending={mutation.pending()}
										/>
										<Activity
											detail={data()}
											act={act}
											writable={props.writable}
											pending={mutation.pending()}
											comments={comments()}
										/>
									</div>
								)}
							</Show>
						</div>
					)}
				</Show>
			</div>
			<Show when={adding()}>
				<NewIssue
					cache={cache}
					owner={props.owner}
					parent={key}
					onDismiss={() => setAdding(false)}
				/>
			</Show>
		</main>
	);
}
