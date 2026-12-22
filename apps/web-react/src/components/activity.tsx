import type {
	IssueComment,
	IssueDetail,
	IssueHistoryPage,
	MutationHeaders,
} from "@bolt-issues/client/api";
import { formatEventText } from "@bolt-issues/client/views";
import { useEffect, useState, type FormEvent } from "react";
import { api, saved, useDirectory } from "../hooks";
import { Button, Card, Notice, TextArea } from "../ui";
import { Avatar, Time } from "./chrome";

export type Act = (
	input: unknown,
	send: (options: MutationHeaders) => Promise<{ version: number }>,
	done?: () => void,
) => void;

type SectionProps = {
	detail: IssueDetail;
	writable: boolean;
	pending: boolean;
	act: Act;
};

export function Criteria(props: SectionProps) {
	const [draft, setDraft] = useState("");

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const text = draft.trim();
		if (!text) return;
		props.act(
			{ text },
			async (opts) =>
				saved(
					await api.addIssueCriterion(props.detail.key, text, opts),
				),
			() => setDraft(""),
		);
	}

	const met = props.detail.criteria.filter((c) => c.done).length;

	return (
		<Card
			title="Acceptance criteria"
			detail={`${met} of ${props.detail.criteria.length} met`}
		>
			<div className="stack">
				{props.detail.criteria.length === 0 ? (
					<p className="quiet">
						None yet. Agents read these before they start.
					</p>
				) : (
					props.detail.criteria.map((criterion) => (
						<label key={criterion.id} className="check-line">
							<input
								type="checkbox"
								checked={criterion.done}
								disabled={!props.writable || props.pending}
								onChange={(event) => {
									const done = event.currentTarget.checked;
									props.act(
										{ criterionId: criterion.id, done },
										async (opts) =>
											saved(
												await api.updateCriterion(
													criterion.id,
													done,
													opts,
												),
											),
									);
								}}
							/>
							<span className={criterion.done ? "completed" : ""}>
								{criterion.text}
							</span>
						</label>
					))
				)}
				{props.writable && (
					<form className="inline" onSubmit={submit}>
						<input
							type="text"
							className="input"
							placeholder="Add an acceptance criterion"
							aria-label="Add an acceptance criterion"
							value={draft}
							onChange={(event) =>
								setDraft(event.currentTarget.value)
							}
							maxLength={500}
							disabled={props.pending}
							required
						/>
						<Button
							type="submit"
							disabled={!draft.trim() || props.pending}
						>
							Add
						</Button>
					</form>
				)}
			</div>
		</Card>
	);
}

function History(props: { detail: IssueDetail }) {
	const { nameOf } = useDirectory();
	const [page, setPage] = useState<IssueHistoryPage>(props.detail);
	const [cursors, setCursors] = useState<string[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		if (cursors.length === 0) {
			setPage(props.detail);
		}
	}, [props.detail, cursors.length]);

	async function show(next: string[]) {
		if (busy) return;
		setError("");
		const before = next.at(-1);
		if (!before) {
			setPage(props.detail);
			setCursors([]);
			return;
		}
		setBusy(true);
		try {
			const result = await api.getIssueHistory(props.detail.key, before);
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
			{(cursors.length > 0 || page.nextBefore) && (
				<div className="inline">
					<Button
						size="small"
						disabled={busy || cursors.length === 0}
						onClick={() => void show(cursors.slice(0, -1))}
					>
						Newer events
					</Button>
					<Button
						size="small"
						disabled={busy || !page.nextBefore}
						onClick={() =>
							void show([...cursors, page.nextBefore!])
						}
					>
						Older events
					</Button>
				</div>
			)}
			{error && <Notice error>{error}</Notice>}
			{page.events.map((event) => (
				<div key={event.id} className="flow event">
					<Avatar id={event.actorId} />
					<span>
						<strong>
							{event.actorId ? nameOf(event.actorId) : "System"}
						</strong>{" "}
						{formatEventText(event)}
					</span>
					<span className="quiet">{event.label ?? event.via}</span>
					<Time at={event.createdAt} />
				</div>
			))}
		</>
	);
}

export function Activity(
	props: SectionProps & { comments: readonly IssueComment[] },
) {
	const { nameOf } = useDirectory();
	const [draft, setDraft] = useState("");
	const [showHistory, setShowHistory] = useState(false);

	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const body = draft.trim();
		if (!body) return;
		props.act(
			{ comment: body },
			async (opts) =>
				saved(await api.addIssueComment(props.detail.key, body, opts)),
			() => setDraft(""),
		);
	}

	return (
		<Card
			title="Activity"
			detail={
				<div className="switcher">
					<button
						type="button"
						aria-pressed={showHistory ? "false" : "true"}
						onClick={() => setShowHistory(false)}
					>
						Comments ({props.comments.length})
					</button>
					<button
						type="button"
						aria-pressed={showHistory ? "true" : "false"}
						onClick={() => setShowHistory(true)}
					>
						History
					</button>
				</div>
			}
		>
			<div className="stack">
				{showHistory ? (
					<History detail={props.detail} />
				) : (
					<>
						{props.comments.length === 0 ? (
							<p className="quiet">No comments yet.</p>
						) : (
							props.comments.map((comment) => (
								<article key={comment.id} className="comment">
									<div className="inline">
										<Avatar id={comment.authorId} />
										<strong>
											{nameOf(comment.authorId)}
										</strong>
										<Time at={comment.createdAt} />
										<span className="quiet">
											{comment.label ?? comment.via}
										</span>
									</div>
									<p className="description">
										{comment.body}
									</p>
								</article>
							))
						)}
						{props.writable && (
							<form className="stack" onSubmit={submit}>
								<TextArea
									aria-label="Comment"
									placeholder="Leave a comment…"
									rows={3}
									maxLength={100000}
									value={draft}
									disabled={props.pending}
									onChange={(event) =>
										setDraft(event.currentTarget.value)
									}
									required
								/>
								<div className="actions">
									<Button
										type="submit"
										disabled={
											!draft.trim() || props.pending
										}
									>
										Comment
									</Button>
								</div>
							</form>
						)}
					</>
				)}
			</div>
		</Card>
	);
}
