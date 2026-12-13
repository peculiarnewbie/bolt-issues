import { Button, Card, Notice, TextArea } from "@bolt-issues/ui";
import { createSignal, For, Show } from "solid-js";
import { api } from "../api";
import { nameOf } from "../directory";
import { Avatar, Time } from "./chrome";
import { saved } from "./mutation";

export const readIssue = (key: string) => api.issues({ key }).get();
export const readComments = (key: string) => api.issues({ key }).comments.get();
export type Detail = NonNullable<Awaited<ReturnType<typeof readIssue>>["data"]>;
export type Comments = NonNullable<
	Awaited<ReturnType<typeof readComments>>["data"]
>;
export type Act = (
	input: unknown,
	send: (options: {
		headers: { "mutation-id": string };
	}) => Promise<{ version: number }>,
	done?: () => void,
) => void;
type Props = { detail: Detail; writable: boolean; pending: boolean; act: Act };

export function Criteria(props: Props) {
	const [draft, setDraft] = createSignal("");
	function submit(e: SubmitEvent) {
		e.preventDefault();
		const text = draft().trim();
		if (!text) return;
		props.act(
			{ text },
			async (opts) =>
				saved(
					await api
						.issues({ key: props.detail.key })
						.criteria.post({ text }, opts),
				),
			() => setDraft(""),
		);
	}
	return (
		<Card
			title="Acceptance criteria"
			detail={
				props.detail.criteria.filter((c) => c.done).length +
				" of " +
				props.detail.criteria.length +
				" met"
			}
		>
			<div class="stack">
				<For
					each={props.detail.criteria}
					fallback={
						<p class="quiet">
							None yet. Agents read these before they start.
						</p>
					}
				>
					{(criterion) => (
						<label class="check-line">
							<input
								type="checkbox"
								checked={criterion.done}
								disabled={!props.writable || props.pending}
								onChange={(e) => {
									const done = e.currentTarget.checked;
									e.currentTarget.checked = criterion.done;
									const criterionId = criterion.id;
									props.act(
										{ criterionId, done },
										async (opts) =>
											saved(
												await api
													.criteria({ criterionId })
													.patch({ done }, opts),
											),
									);
								}}
							/>
							<span class={criterion.done ? "completed" : ""}>
								{criterion.text}
							</span>
						</label>
					)}
				</For>
				<Show when={props.writable}>
					<form class="inline" onSubmit={submit}>
						<input
							type="text"
							class="input"
							placeholder="Add an acceptance criterion"
							aria-label="Add an acceptance criterion"
							value={draft()}
							onInput={(e) => setDraft(e.currentTarget.value)}
							maxlength={500}
							disabled={props.pending}
							required
						/>
						<Button
							type="submit"
							disabled={!draft().trim() || props.pending}
						>
							Add
						</Button>
					</form>
				</Show>
			</div>
		</Card>
	);
}
const actions: Record<string, string> = {
	created: "created this issue",
	commented: "commented",
	criterion_added: "added a criterion",
	criterion_checked: "checked a criterion",
	criterion_unchecked: "unchecked a criterion",
	claimed: "claimed this issue",
	released: "released this issue",
};
function eventText(event: Detail["events"][number]) {
	if (event.kind === "updated")
		return (
			"changed " +
			Object.keys(event.detail)
				.map(
					(key) =>
						({
							stateId: "state",
							assigneeId: "assignee",
							agentReady: "agent readiness",
							labelIds: "labels",
							startDate: "start date",
							dueDate: "due date",
							body: "description",
						})[key] ?? key,
				)
				.join(", ")
		);
	return actions[event.kind] ?? event.kind.replaceAll("_", " ");
}

type HistoryPage = Pick<Detail, "events" | "nextBefore">;

function History(props: { detail: Detail }) {
	const [page, setPage] = createSignal<HistoryPage>(props.detail);
	const [cursors, setCursors] = createSignal<string[]>([]);
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal("");

	async function show(next: string[]) {
		if (busy()) return;
		setError("");
		const before = next.at(-1);
		if (!before) {
			setPage(props.detail);
			setCursors([]);
			return;
		}
		setBusy(true);
		try {
			const result = await api
				.issues({ key: props.detail.key })
				.history.get({ query: { before } });
			setPage(saved(result));
			setCursors(next);
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: "Could not load history. Try again.",
			);
		} finally {
			setBusy(false);
		}
	}

	return (
		<>
			<Show when={cursors().length || page().nextBefore}>
				<div class="inline">
					<Button
						size="small"
						disabled={busy() || !cursors().length}
						onClick={() => void show(cursors().slice(0, -1))}
					>
						Newer events
					</Button>
					<Button
						size="small"
						disabled={busy() || !page().nextBefore}
						onClick={() =>
							void show([...cursors(), page().nextBefore!])
						}
					>
						Older events
					</Button>
				</div>
			</Show>
			<Show when={error()}>
				<Notice error>{error()}</Notice>
			</Show>
			<For each={page().events}>
				{(event) => (
					<div class="flow event">
						<Avatar id={event.actorId} />
						<span>
							<strong>
								{event.actorId
									? nameOf(event.actorId)
									: "System"}
							</strong>{" "}
							{eventText(event)}
						</span>
						<span class="quiet">{event.label ?? event.via}</span>
						<Time at={event.createdAt} />
					</div>
				)}
			</For>
		</>
	);
}

export function Activity(props: Props & { comments: Comments }) {
	const [draft, setDraft] = createSignal("");
	const [history, setHistory] = createSignal(false);
	function submit(e: SubmitEvent) {
		e.preventDefault();
		const body = draft().trim();
		if (!body) return;
		props.act(
			{ comment: body },
			async (opts) =>
				saved(
					await api
						.issues({ key: props.detail.key })
						.comments.post({ body }, opts),
				),
			() => setDraft(""),
		);
	}
	return (
		<Card
			title="Activity"
			detail={
				<div class="switcher">
					<button
						type="button"
						aria-pressed={history() ? "false" : "true"}
						onClick={() => setHistory(false)}
					>
						Comments ({props.comments.length})
					</button>
					<button
						type="button"
						aria-pressed={history() ? "true" : "false"}
						onClick={() => setHistory(true)}
					>
						History
					</button>
				</div>
			}
		>
			<div class="stack">
				<Show
					when={history()}
					fallback={
						<>
							<For
								each={props.comments}
								fallback={<p class="quiet">No comments yet.</p>}
							>
								{(comment) => (
									<article class="comment">
										<div class="inline">
											<Avatar id={comment.authorId} />
											<strong>
												{nameOf(comment.authorId)}
											</strong>
											<Time at={comment.createdAt} />
											<span class="quiet">
												{comment.label ?? comment.via}
											</span>
										</div>
										<p class="description">
											{comment.body}
										</p>
									</article>
								)}
							</For>
							<Show when={props.writable}>
								<form class="stack" onSubmit={submit}>
									<TextArea
										aria-label="Comment"
										placeholder="Leave a comment…"
										rows={3}
										maxlength={100000}
										value={draft()}
										disabled={props.pending}
										onInput={(e) =>
											setDraft(e.currentTarget.value)
										}
										required
									/>
									<div class="actions">
										<Button
											type="submit"
											disabled={
												!draft().trim() || props.pending
											}
										>
											Comment
										</Button>
									</div>
								</form>
							</Show>
						</>
					}
				>
					<Show keyed when={props.detail}>
						{(detail) => <History detail={detail} />}
					</Show>
				</Show>
			</div>
		</Card>
	);
}
