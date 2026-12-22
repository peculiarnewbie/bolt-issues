import { detailOf, saved, type Me } from "@bolt-issues/client/api";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Avatar, Time } from "../components/chrome";
import { useDirectory, useMutation } from "../hooks";
import { Button, Card, Field, Notice, Spinner, Tag } from "../ui";
import {
	CHECK_CONTEXT_PATTERN,
	MAX_REQUIRED_APPROVALS,
	MAX_REQUIRED_CHECKS,
	type Contributor,
	type MemberRole,
	type RepoSettings,
} from "./api";
import { useGitApi } from "./provider";
import { RepoLayout } from "./repo-layout";

const CHECK_RE = new RegExp(CHECK_CONTEXT_PATTERN);

export function SettingsPage(props: { repo: string; me: Me }) {
	const gitApi = useGitApi();
	const { members, nameOf, person } = useDirectory();
	const canAdmin = props.me.permissions.includes("repos.admin");

	const [settings, setSettings] = useState<RepoSettings | null>(null);
	const [contributors, setContributors] = useState<Contributor[] | null>(
		null,
	);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);

	// Merge settings form
	const [requiredApprovals, setRequiredApprovals] = useState(0);
	const [requiredChecks, setRequiredChecks] = useState<string[]>([]);
	const [newCheck, setNewCheck] = useState("");
	const [checkError, setCheckError] = useState<string | null>(null);
	const [savedNote, setSavedNote] = useState(false);
	const settingsMutation = useMutation();

	// Contributors form
	const [selectedUserId, setSelectedUserId] = useState("");
	const [selectedRole, setSelectedRole] = useState<MemberRole>("writer");
	const contributorMutation = useMutation();

	const loadAll = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [settingsRes, contribRes] = await Promise.all([
				gitApi.getRepoSettings(props.repo),
				gitApi.listContributors(props.repo),
			]);
			if (settingsRes.data) {
				setSettings(settingsRes.data);
				setRequiredApprovals(settingsRes.data.requiredApprovals);
				setRequiredChecks(settingsRes.data.requiredChecks);
			} else {
				setError(detailOf(settingsRes.error));
			}
			if (contribRes.data) {
				setContributors(contribRes.data.contributors);
			} else if (!settingsRes.error) {
				setError(detailOf(contribRes.error));
			}
		} catch {
			setError("Could not load repository settings.");
		} finally {
			setLoading(false);
		}
	}, [gitApi, props.repo]);

	useEffect(() => {
		void loadAll();
	}, [loadAll]);

	function addCheck() {
		const trimmed = newCheck.trim();
		if (!trimmed) return;
		if (!CHECK_RE.test(trimmed)) {
			setCheckError(
				"Check context must start with a lowercase letter or digit and use only a-z, 0-9, ., _, /, or -.",
			);
			return;
		}
		if (requiredChecks.includes(trimmed)) {
			setCheckError("That check context is already listed.");
			return;
		}
		if (requiredChecks.length >= MAX_REQUIRED_CHECKS) {
			setCheckError(
				`At most ${MAX_REQUIRED_CHECKS} required checks are supported.`,
			);
			return;
		}
		setCheckError(null);
		setRequiredChecks((prev) => [...prev, trimmed]);
		setNewCheck("");
	}

	function removeCheck(context: string) {
		setRequiredChecks((prev) => prev.filter((item) => item !== context));
	}

	function saveSettings(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setSavedNote(false);
		const input = {
			requiredApprovals,
			requiredChecks,
		};
		void settingsMutation.run(input, async (opts) => {
			const updated = saved(
				await gitApi.updateRepoSettings(props.repo, input, opts),
			);
			setSettings(updated);
			setRequiredApprovals(updated.requiredApprovals);
			setRequiredChecks(updated.requiredChecks);
			setSavedNote(true);
		});
	}

	function addContributor(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const userId = selectedUserId.trim();
		if (!userId) return;
		const input = { userId, role: selectedRole };
		void contributorMutation.run(
			{ action: "add", ...input },
			async (opts) => {
				saved(await gitApi.addContributor(props.repo, input, opts));
				setSelectedUserId("");
				await loadAll();
			},
		);
	}

	function removeContributor(userId: string) {
		void contributorMutation.run(
			{ action: "remove", userId },
			async (opts) => {
				saved(await gitApi.removeContributor(props.repo, userId, opts));
				await loadAll();
			},
		);
	}

	const activePeople = members.filter((m) => !m.disabled);

	return (
		<RepoLayout repo={props.repo} tab="settings">
			{() => (
				<div className="git-section">
					{error && (
						<Notice error>
							{error}{" "}
							<Button size="small" onClick={() => void loadAll()}>
								Retry
							</Button>
						</Notice>
					)}

					{loading && !settings ? (
						<Spinner label="Loading settings" />
					) : (
						<>
							<Card
								title="Merge requirements"
								detail={
									settings?.updatedAt && (
										<span className="quiet">
											Updated{" "}
											<Time at={settings.updatedAt} />
											{settings.updatedBy &&
												` by ${nameOf(settings.updatedBy)}`}
										</span>
									)
								}
							>
								<form
									className="editor"
									onSubmit={saveSettings}
								>
									<Field
										label="Required approvals"
										description={`Minimum approving reviews pinned to the PR head (0 to ${MAX_REQUIRED_APPROVALS}).`}
									>
										{(control) => (
											<select
												{...control}
												disabled={
													!canAdmin ||
													settingsMutation.pending
												}
												value={requiredApprovals}
												onChange={(event) =>
													setRequiredApprovals(
														Number(
															event.currentTarget
																.value,
														),
													)
												}
											>
												{Array.from(
													{
														length:
															MAX_REQUIRED_APPROVALS +
															1,
													},
													(_, i) => (
														<option
															key={i}
															value={i}
														>
															{i}{" "}
															{i === 1
																? "approval"
																: "approvals"}
														</option>
													),
												)}
											</select>
										)}
									</Field>

									<div className="stack">
										<span className="ui-field-label">
											Required check contexts
										</span>
										{requiredChecks.length === 0 ? (
											<p className="quiet">
												No required checks configured.
											</p>
										) : (
											<div className="git-pill-list">
												{requiredChecks.map((ctx) => (
													<span
														key={ctx}
														className="git-check-chip"
													>
														<span>{ctx}</span>
														{canAdmin && (
															<button
																type="button"
																aria-label={`Remove ${ctx}`}
																onClick={() =>
																	removeCheck(
																		ctx,
																	)
																}
															>
																✕
															</button>
														)}
													</span>
												))}
											</div>
										)}

										{canAdmin && (
											<div className="inline">
												<input
													type="text"
													className="input"
													aria-label="Add required check context"
													placeholder="ci/test"
													value={newCheck}
													maxLength={80}
													onChange={(event) => {
														setNewCheck(
															event.currentTarget
																.value,
														);
														setCheckError(null);
													}}
													onKeyDown={(event) => {
														if (
															event.key ===
															"Enter"
														) {
															event.preventDefault();
															addCheck();
														}
													}}
												/>
												<Button
													size="small"
													onClick={addCheck}
												>
													Add check
												</Button>
											</div>
										)}
										{checkError && (
											<Notice error>{checkError}</Notice>
										)}
									</div>

									{settingsMutation.error && (
										<Notice error>
											{settingsMutation.error}
										</Notice>
									)}
									{savedNote && (
										<Notice>Merge settings saved.</Notice>
									)}

									{canAdmin && (
										<div className="actions">
											<Button
												type="submit"
												variant="primary"
												loading={
													settingsMutation.pending
												}
											>
												Save settings
											</Button>
										</div>
									)}
								</form>
							</Card>

							<Card
								flush
								title="Contributors & access"
								detail={
									contributors && (
										<Tag>{contributors.length}</Tag>
									)
								}
							>
								<div className="git-list">
									{!contributors ||
									contributors.length === 0 ? (
										<div className="ui-card-body ui-card-body-alone">
											<span className="quiet">
												No explicit contributors
												configured yet.
											</span>
										</div>
									) : (
										contributors.map((contributor) => {
											const member = person(
												contributor.userId,
											);
											return (
												<div
													key={contributor.userId}
													className="git-row"
												>
													<div className="git-row-main">
														<div className="inline">
															<Avatar
																id={
																	contributor.userId
																}
															/>
															<strong>
																{nameOf(
																	contributor.userId,
																)}
															</strong>
															<Tag
																tone={
																	contributor.role ===
																	"maintainer"
																		? "info"
																		: "neutral"
																}
															>
																{
																	contributor.role
																}
															</Tag>
														</div>
														<div className="git-row-meta">
															{member?.email && (
																<span>
																	{
																		member.email
																	}
																</span>
															)}
															<span>
																Added by{" "}
																{nameOf(
																	contributor.addedBy,
																)}
															</span>
															<Time
																at={
																	contributor.createdAt
																}
															/>
														</div>
													</div>
													{canAdmin && (
														<div className="git-row-end">
															<Button
																size="small"
																variant="danger"
																disabled={
																	contributorMutation.pending
																}
																onClick={() =>
																	removeContributor(
																		contributor.userId,
																	)
																}
															>
																Remove
															</Button>
														</div>
													)}
												</div>
											);
										})
									)}
								</div>

								{canAdmin && (
									<div
										className="ui-card-body"
										style={{
											borderTop: "1px solid var(--rule)",
											paddingTop: "12px",
										}}
									>
										<form
											className="git-toolbar"
											onSubmit={addContributor}
										>
											{activePeople.length > 0 ? (
												<select
													aria-label="Select person"
													value={selectedUserId}
													onChange={(event) =>
														setSelectedUserId(
															event.currentTarget
																.value,
														)
													}
													required
												>
													<option value="">
														Select person…
													</option>
													{activePeople.map((p) => (
														<option
															key={p.id}
															value={p.id}
														>
															{p.name} ({p.email})
														</option>
													))}
												</select>
											) : (
												<input
													type="text"
													className="input"
													aria-label="User ID"
													placeholder="User ID"
													value={selectedUserId}
													onChange={(event) =>
														setSelectedUserId(
															event.currentTarget
																.value,
														)
													}
													required
												/>
											)}
											<select
												aria-label="Contributor role"
												value={selectedRole}
												onChange={(event) =>
													setSelectedRole(
														event.currentTarget
															.value as MemberRole,
													)
												}
											>
												<option value="writer">
													Writer
												</option>
												<option value="maintainer">
													Maintainer
												</option>
											</select>
											<Button
												type="submit"
												size="small"
												variant="primary"
												loading={
													contributorMutation.pending
												}
												disabled={!selectedUserId}
											>
												Add / update
											</Button>
										</form>
										{contributorMutation.error && (
											<div style={{ marginTop: "8px" }}>
												<Notice error>
													{contributorMutation.error}
												</Notice>
											</div>
										)}
									</div>
								)}
							</Card>
						</>
					)}
				</div>
			)}
		</RepoLayout>
	);
}
