import "@bolt-issues/client/styles/issue-detail.css";
import type {
	IssueComment,
	IssueDetail as IssueDetailData,
	MutationHeaders,
} from "@bolt-issues/client/api";
import { formatFullDateTime } from "@bolt-issues/client/dates";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	api,
	detailOf,
	saved,
	useDirectory,
	useMutation,
	useTeamStore,
} from "../hooks";
import { Link } from "../router";
import { Button, Card, Notice, Spinner, Tag } from "../ui";
import { Activity, Criteria } from "./activity";
import { AppBar, Avatar, Time } from "./chrome";
import { IssueForm, type IssueText } from "./issue-form";
import { NewIssue } from "./new-issue";
import { Properties, type PropertyPatch } from "./properties";
import { TeamTabs } from "./team-tabs";

export function IssueDetail(props: {
	issueKey: string;
	team: string;
	number: number;
	owner: string;
	writable: boolean;
}) {
	const teamData = useTeamStore(props.owner, props.team);
	const { nameOf } = useDirectory();
	const mutation = useMutation();

	const cachedId = teamData.store.byNumber[props.number];
	const cached = cachedId ? teamData.store.byId[cachedId] : undefined;

	const [detail, setDetail] = useState<IssueDetailData | undefined>();
	const [comments, setComments] = useState<IssueComment[]>([]);
	const [error, setError] = useState("");
	const [editing, setEditing] = useState<IssueText | undefined>();
	const [adding, setAdding] = useState(false);

	const sequenceRef = useRef(0);
	const inflightRef = useRef<
		{ version: number; task: Promise<void> } | undefined
	>(undefined);
	const detailVersionRef = useRef<number | undefined>(undefined);
	detailVersionRef.current = detail?.version;

	const fetchDetails = useCallback(async () => {
		const request = ++sequenceRef.current;
		try {
			const [issue, thread] = await Promise.all([
				api.getIssue(props.issueKey),
				api.getIssueComments(props.issueKey),
			]);
			if (request !== sequenceRef.current) return;
			if (issue.data) setDetail(issue.data);
			if (thread.data) setComments(thread.data);
			setError(
				issue.error || thread.error
					? detailOf(issue.error ?? thread.error)
					: "",
			);
		} catch {
			if (request === sequenceRef.current) {
				setError("Could not load this issue. Try again.");
			}
		}
	}, [props.issueKey]);

	const refresh = useCallback(
		(version = cached?.version ?? 0) => {
			if (inflightRef.current && inflightRef.current.version >= version) {
				return inflightRef.current.task;
			}
			const task = fetchDetails().finally(() => {
				if (inflightRef.current?.task === task) {
					inflightRef.current = undefined;
				}
			});
			inflightRef.current = { version, task };
			return task;
		},
		[cached?.version, fetchDetails],
	);

	useEffect(() => {
		setDetail(undefined);
		setComments([]);
		setError("");
		setEditing(undefined);
		setAdding(false);
		inflightRef.current = undefined;
		return () => {
			sequenceRef.current++;
		};
	}, [props.issueKey]);

	const cachedVersion = cached?.version;
	useEffect(() => {
		if (
			detailVersionRef.current === undefined ||
			cachedVersion === undefined ||
			cachedVersion > detailVersionRef.current
		) {
			void refresh(cachedVersion ?? 0);
		}
	}, [cachedVersion, refresh]);

	const row = cached ?? detail;
	const team = teamData.store.team ?? { key: props.team, name: props.team };
	const state = teamData.store.states.find((s) => s.id === row?.stateId);
	const closed = state?.category === "done" || state?.category === "canceled";
	const targetState = teamData.store.states.find(
		(s) => s.category === (closed ? "unstarted" : "done"),
	);

	const act = useCallback(
		(
			input: unknown,
			send: (options: MutationHeaders) => Promise<{ version: number }>,
			done?: () => void,
			pullsAfterEdit = false,
		) => {
			void mutation.run(
				{ key: props.issueKey, input },
				async (options) => {
					const result = await send(options);
					done?.();
					if (
						!pullsAfterEdit &&
						(teamData.version ?? 0) < result.version
					) {
						void teamData.pull();
					}
					if ((detailVersionRef.current ?? 0) < result.version) {
						await refresh(result.version);
					}
				},
			);
		},
		[mutation, props.issueKey, refresh, teamData],
	);

	function update(patch: PropertyPatch & Partial<IssueText>) {
		const current = row;
		const optimistic = !!cached;
		if (!current) return;
		act(
			{ patch },
			async (options) => {
				const send = async () =>
					saved(await api.patchIssue(props.issueKey, patch, options));
				const { body: _body, ...fields } = patch;
				return optimistic
					? teamData.edit(current.id, fields, send)
					: send();
			},
			() => {
				if (patch.title !== undefined) setEditing(undefined);
				setDetail((prev) => (prev ? { ...prev, ...patch } : prev));
			},
			optimistic,
		);
	}

	return (
		<main className="panel">
			<AppBar
				title={props.issueKey}
				team={team}
				detail
				meta={
					row && (
						<span className="inline muted issue-summary">
							<span>{state?.name}</span> · opened by{" "}
							<Avatar id={row.creatorId} />
							{nameOf(row.creatorId)} <Time at={row.createdAt} />
						</span>
					)
				}
			>
				{props.writable && row && targetState && !editing && (
					<Button
						size="small"
						disabled={mutation.pending}
						onClick={() => update({ stateId: targetState.id })}
					>
						{closed ? "Reopen issue" : "Close issue"}
					</Button>
				)}
			</AppBar>
			<TeamTabs team={props.team} />
			<div className="page-body column">
				{error && (
					<Notice error>
						{error}{" "}
						<Button size="small" onClick={() => void refresh()}>
							Retry
						</Button>
					</Notice>
				)}
				{mutation.error && !editing && (
					<Notice error>{mutation.error}</Notice>
				)}
				{row?.lease && (
					<Notice tone="warning" className="lease-banner">
						<span className="inline">
							<Tag tone="warning">Claimed</Tag>
							<span>
								Leased by{" "}
								<strong>
									{row.lease.label ??
										nameOf(row.lease.holderId)}
								</strong>{" "}
								until {formatFullDateTime(row.lease.expiresAt)}
							</span>
						</span>
					</Notice>
				)}
				{row ? (
					<div className="detail-grid">
						<article className="reading stack">
							{detail?.parent && (
								<Link
									to={`/issue/${detail.parent.key}`}
									className="text-link muted"
								>
									↑ {detail.parent.key} {detail.parent.title}
								</Link>
							)}
							{editing ? (
								<IssueForm
									initial={editing}
									pending={mutation.pending}
									error={mutation.error}
									onSave={update}
									onCancel={() => setEditing(undefined)}
								/>
							) : (
								<>
									<h1>{row.title}</h1>
									{detail &&
										(detail.body ? (
											<p className="description">
												{detail.body}
											</p>
										) : (
											<p className="quiet">
												<em>No description.</em>
											</p>
										))}
									{props.writable && (
										<div>
											<Button
												size="small"
												variant="ghost"
												disabled={
													!detail || mutation.pending
												}
												onClick={() =>
													detail &&
													setEditing({
														title: row.title,
														body: detail.body,
													})
												}
											>
												Edit
											</Button>
										</div>
									)}
								</>
							)}
						</article>
						<Properties
							row={row}
							store={teamData.store}
							owner={props.owner}
							parent={detail?.parent}
							change={update}
							disabled={!props.writable || mutation.pending}
						/>
						{detail && (
							<div className="column discussion">
								{(props.writable ||
									detail.subIssues.length > 0) && (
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
										{detail.subIssues.length === 0 ? (
											<p className="quiet">
												No sub-issues.
											</p>
										) : (
											detail.subIssues.map((sub) => (
												<Link
													key={sub.key}
													className="nav-item"
													to={`/issue/${sub.key}`}
												>
													<span className="code">
														{sub.key}
													</span>
													<span className="truncate">
														{sub.title}
													</span>
												</Link>
											))
										)}
									</Card>
								)}
								{detail.links.length + detail.incoming.length >
									0 && (
									<Card title="Links">
										{detail.links.map((link) => (
											<p
												key={`${link.role}:${link.target}`}
											>
												{link.role} · {link.target}
											</p>
										))}
										{detail.incoming.map((link) => (
											<Link
												key={`${link.role}:${link.key}`}
												to={`/issue/${link.key}`}
												className="text-link"
											>
												{link.role} · {link.key}
											</Link>
										))}
									</Card>
								)}
								<Criteria
									detail={detail}
									act={act}
									writable={props.writable}
									pending={mutation.pending}
								/>
								<Activity
									detail={detail}
									act={act}
									writable={props.writable}
									pending={mutation.pending}
									comments={comments}
								/>
							</div>
						)}
					</div>
				) : (
					!error && <Spinner label={`Loading ${props.issueKey}`} />
				)}
			</div>
			{adding && (
				<NewIssue
					team={props.team}
					store={teamData.store}
					pull={teamData.pull}
					owner={props.owner}
					parent={props.issueKey}
					onDismiss={() => setAdding(false)}
				/>
			)}
		</main>
	);
}
