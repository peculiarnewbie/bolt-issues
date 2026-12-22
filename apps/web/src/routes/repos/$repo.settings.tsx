import { createFileRoute } from "@tanstack/solid-router";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { Button, Card, Field, Notice, Spinner, Tag } from "@bolt-issues/ui";
import { createMutation, saved } from "../../components/mutation";
import {
	formatFullDate,
	formatRelativeTime,
} from "../../components/git/format";
import { useRepoContext } from "../../components/git/repo-context";
import { loadPeople, members, nameOf } from "../../directory";
import {
	detailOf,
	gitApi,
	type Contributor,
	type MemberRole,
	type RepoSettings,
} from "../../git-api";
import { me } from "../../session";

export const Route = createFileRoute("/repos/$repo/settings")({
	component: RepoSettingsPage,
});

function RepoSettingsPage() {
	const ctx = useRepoContext();
	const canAdmin = () => !!me()?.permissions.includes("repos.admin");

	const [settings, setSettings] = createSignal<RepoSettings | null>(null);
	const [contributors, setContributors] = createSignal<Contributor[] | null>(
		null,
	);
	const [loading, setLoading] = createSignal(true);
	const [error, setError] = createSignal<string | null>(null);

	const [approvalsInput, setApprovalsInput] = createSignal("1");
	const [checksInput, setChecksInput] = createSignal("");
	const [savedNotice, setSavedNotice] = createSignal<string | null>(null);

	const [selectedUserId, setSelectedUserId] = createSignal("");
	const [selectedRole, setSelectedRole] = createSignal<MemberRole>("writer");

	const settingsMutation = createMutation();
	const contributorMutation = createMutation();

	let seq = 0;

	const loadAll = async (repo: string) => {
		const id = ++seq;
		setLoading(true);
		setError(null);
		try {
			const [settingsRes, contribRes] = await Promise.all([
				gitApi.getRepoSettings(repo),
				gitApi.listContributors(repo),
			]);
			if (id !== seq) return;
			if (settingsRes.data) {
				setSettings(settingsRes.data);
				setApprovalsInput(String(settingsRes.data.requiredApprovals));
				setChecksInput(settingsRes.data.requiredChecks.join(", "));
			} else {
				setError(detailOf(settingsRes.error));
			}
			if (contribRes.data) {
				setContributors(contribRes.data.contributors);
			} else if (!settingsRes.error) {
				setError(detailOf(contribRes.error));
			}
		} catch (cause) {
			if (id !== seq) return;
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			if (id === seq) setLoading(false);
		}
	};

	createEffect(
		() => ctx.repo(),
		(repo) => {
			setSavedNotice(null);
			const uid = me()?.id;
			if (uid) loadPeople(uid);
			void loadAll(repo);
		},
	);

	const availablePeople = createMemo(() => {
		const existing = new Set(
			(contributors() ?? []).map((entry) => entry.userId),
		);
		return members().filter((p) => !p.disabled && !existing.has(p.id));
	});

	const saveSettings = (event: SubmitEvent) => {
		event.preventDefault();
		setSavedNotice(null);
		const requiredApprovals = Number(approvalsInput());
		const requiredChecks = checksInput()
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		const body = { requiredApprovals, requiredChecks };
		void settingsMutation.run(body, async (options) => {
			const updated = saved(
				await gitApi.updateRepoSettings(ctx.repo(), body, options),
			);
			setSettings(updated);
			setApprovalsInput(String(updated.requiredApprovals));
			setChecksInput(updated.requiredChecks.join(", "));
			setSavedNotice("Merge settings saved.");
			await ctx.refreshOverview();
		});
	};

	const addMember = (event: SubmitEvent) => {
		event.preventDefault();
		const userId = selectedUserId().trim();
		if (!userId) return;
		const body = { userId, role: selectedRole() };
		void contributorMutation.run(body, async (options) => {
			saved(await gitApi.addContributor(ctx.repo(), body, options));
			setSelectedUserId("");
			await loadAll(ctx.repo());
		});
	};

	const changeRole = (userId: string, role: MemberRole) => {
		const body = { userId, role };
		void contributorMutation.run(body, async (options) => {
			saved(await gitApi.addContributor(ctx.repo(), body, options));
			await loadAll(ctx.repo());
		});
	};

	const removeMember = (userId: string) => {
		if (!window.confirm(`Remove ${nameOf(userId)} from ${ctx.repo()}?`)) {
			return;
		}
		void contributorMutation.run(
			{ remove: userId, at: Date.now() },
			async (options) => {
				saved(
					await gitApi.removeContributor(ctx.repo(), userId, options),
				);
				await loadAll(ctx.repo());
			},
		);
	};

	return (
		<div class="page-body">
			<div class="git-column">
				<Show when={error()}>
					{(msg) => (
						<Notice error>
							{msg()}{" "}
							<Button
								size="small"
								onClick={() => void loadAll(ctx.repo())}
							>
								Retry
							</Button>
						</Notice>
					)}
				</Show>

				<Show
					when={!loading()}
					fallback={<Spinner label="Loading repository settings" />}
				>
					<div class="git-overview-layout">
						<div class="git-column">
							<Card title="Merge rules">
								<div class="stack">
									<Show when={settings()}>
										{(s) => (
											<p class="git-muted">
												Requires{" "}
												<strong>
													{s().requiredApprovals}
												</strong>{" "}
												{s().requiredApprovals === 1
													? "approval"
													: "approvals"}
												{s().requiredChecks.length > 0
													? ` and passing checks: ${s().requiredChecks.join(", ")}.`
													: " and no required checks."}
												<Show when={s().updatedAt}>
													{(at) => (
														<>
															{" "}
															Updated{" "}
															<span
																title={formatFullDate(
																	at(),
																)}
															>
																{formatRelativeTime(
																	at(),
																)}
															</span>
															{s().updatedBy
																? ` by ${nameOf(s().updatedBy)}`
																: ""}
															.
														</>
													)}
												</Show>
											</p>
										)}
									</Show>

									<Show
										when={canAdmin()}
										fallback={
											<p class="git-faint">
												Ask an administrator with{" "}
												<span class="git-mono">
													repos.admin
												</span>{" "}
												to change merge rules.
											</p>
										}
									>
										<form
											class="editor"
											onSubmit={saveSettings}
										>
											<Field
												label="Required approvals"
												type="number"
												min={0}
												max={5}
												required
												value={approvalsInput()}
												onInput={setApprovalsInput}
												description="Number of approvals from independent sessions (0 to 5)."
											/>
											<Field
												label="Required checks"
												type="text"
												placeholder="ci/build, ci/test"
												value={checksInput()}
												onInput={setChecksInput}
												description="Comma-separated check context names (up to 10)."
											/>
											<Show when={savedNotice()}>
												{(msg) => (
													<Notice>{msg()}</Notice>
												)}
											</Show>
											<Show
												when={settingsMutation.error()}
											>
												<Notice error>
													{settingsMutation.error()}
												</Notice>
											</Show>
											<div class="actions">
												<Button
													type="submit"
													variant="primary"
													loading={settingsMutation.pending()}
												>
													Save settings
												</Button>
											</div>
										</form>
									</Show>
								</div>
							</Card>
						</div>

						<div class="git-column">
							<Card
								title="Contributors"
								flush
								detail={
									<Show when={contributors()}>
										{(list) => <span>{list().length}</span>}
									</Show>
								}
							>
								<Show when={contributorMutation.error()}>
									<div class="git-inset">
										<Notice error>
											{contributorMutation.error()}
										</Notice>
									</div>
								</Show>
								<Show
									when={
										contributors() &&
										contributors()!.length > 0
									}
									fallback={
										<div class="git-inset">
											No explicit contributors configured
											yet.
										</div>
									}
								>
									<ul
										aria-label="Repository contributors"
										class="git-list"
									>
										<For each={contributors() ?? []}>
											{(entry) => (
												<li class="git-list-row">
													<div class="git-row-main">
														<div class="git-row-line">
															<strong>
																{nameOf(
																	entry.userId,
																)}
															</strong>
															<Tag
																tone={
																	entry.role ===
																	"maintainer"
																		? "info"
																		: "neutral"
																}
															>
																{entry.role}
															</Tag>
														</div>
														<span class="git-faint">
															added by{" "}
															{nameOf(
																entry.addedBy,
															)}{" "}
															·{" "}
															<span
																title={formatFullDate(
																	entry.createdAt,
																)}
															>
																{formatRelativeTime(
																	entry.createdAt,
																)}
															</span>
														</span>
													</div>
													<Show when={canAdmin()}>
														<div class="git-row-end">
															<Button
																size="small"
																variant="ghost"
																disabled={contributorMutation.pending()}
																onClick={() =>
																	changeRole(
																		entry.userId,
																		entry.role ===
																			"maintainer"
																			? "writer"
																			: "maintainer",
																	)
																}
															>
																{entry.role ===
																"maintainer"
																	? "Make writer"
																	: "Make maintainer"}
															</Button>
															<Button
																size="small"
																variant="danger"
																disabled={contributorMutation.pending()}
																onClick={() =>
																	removeMember(
																		entry.userId,
																	)
																}
															>
																Remove
															</Button>
														</div>
													</Show>
												</li>
											)}
										</For>
									</ul>
								</Show>
							</Card>

							<Show when={canAdmin()}>
								<Card title="Add contributor">
									<form class="editor" onSubmit={addMember}>
										<Field label="Person">
											{(control) => (
												<select
													{...control}
													required
													value={selectedUserId()}
													onChange={(e) =>
														setSelectedUserId(
															e.currentTarget
																.value,
														)
													}
												>
													<option value="">
														Select a person…
													</option>
													<For
														each={availablePeople()}
													>
														{(person) => (
															<option
																value={
																	person.id
																}
															>
																{person.name} (
																{person.email})
															</option>
														)}
													</For>
												</select>
											)}
										</Field>
										<Field label="Role">
											{(control) => (
												<select
													{...control}
													value={selectedRole()}
													onChange={(e) =>
														setSelectedRole(
															e.currentTarget
																.value as MemberRole,
														)
													}
												>
													<option value="writer">
														Writer (open and push
														PRs)
													</option>
													<option value="maintainer">
														Maintainer (review and
														manage PRs)
													</option>
												</select>
											)}
										</Field>
										<div class="actions">
											<Button
												type="submit"
												variant="primary"
												disabled={!selectedUserId()}
												loading={contributorMutation.pending()}
											>
												Add contributor
											</Button>
										</div>
									</form>
								</Card>
							</Show>
						</div>
					</div>
				</Show>
			</div>
		</div>
	);
}
