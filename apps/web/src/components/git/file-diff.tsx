import {
	createMemo,
	createSignal,
	For,
	Match,
	onSettled,
	Show,
	Switch,
} from "solid-js";
import { Notice } from "@bolt-issues/ui";
import type { ChangedFile, PrFile } from "../../git-api";
import { computeLineDiff, toSplitRows, type DiffLine } from "./diff";

const STATUS_MARK = {
	added: "A",
	modified: "M",
	deleted: "D",
} as const;

export type LoadedFileSides =
	{ ok: true; file: PrFile } | { ok: false; error: string };

/**
 * Expandable per-file diff card used on both PR detail and Commit detail pages.
 * Lazy-loads file contents on first open.
 */
export function FileDiffPanel(props: {
	file: ChangedFile;
	split: boolean;
	initiallyOpen?: boolean;
	loadSides: () => Promise<LoadedFileSides>;
}) {
	const [open, setOpen] = createSignal(!!props.initiallyOpen);
	const [loaded, setLoaded] = createSignal<LoadedFileSides | null>(null);
	const [loading, setLoading] = createSignal(false);

	const load = async () => {
		if (loaded() || loading()) return;
		setLoading(true);
		try {
			setLoaded(await props.loadSides());
		} catch (cause) {
			setLoaded({
				ok: false,
				error: cause instanceof Error ? cause.message : String(cause),
			});
		} finally {
			setLoading(false);
		}
	};

	onSettled(() => {
		if (open()) void load();
	});

	const toggle = () => {
		const next = !open();
		setOpen(next);
		if (next) void load();
	};

	const diff = createMemo(() => {
		const current = loaded();
		if (!current || !current.ok) return null;
		if (current.file.binary || current.file.tooLarge) return null;
		return computeLineDiff(current.file.oldText, current.file.newText);
	});

	return (
		<div class="git-diff-card">
			<button
				type="button"
				onClick={toggle}
				aria-expanded={open() ? "true" : "false"}
				class="git-diff-header"
			>
				<span class="inline" style={{ "min-width": 0 }}>
					<span
						class="git-status-mark"
						data-status={props.file.status}
					>
						{STATUS_MARK[props.file.status]}
					</span>
					<span class="truncate git-mono" title={props.file.path}>
						{props.file.path}
					</span>
				</span>
				<span class="inline" style={{ "flex-shrink": 0 }}>
					<Show when={diff()}>
						{(d) => (
							<>
								<Show when={d().additions > 0}>
									<span class="git-stat-added">
										+{d().additions}
									</span>
								</Show>
								<Show when={d().deletions > 0}>
									<span class="git-stat-deleted">
										-{d().deletions}
									</span>
								</Show>
							</>
						)}
					</Show>
					<span class="git-faint">{open() ? "Hide" : "Show"}</span>
				</span>
			</button>
			<Show when={open()}>
				<Switch fallback={<div class="git-inset">Loading diff…</div>}>
					<Match
						when={
							loaded() && !loaded()!.ok
								? (loaded() as { ok: false; error: string })
								: undefined
						}
					>
						{(failed) => (
							<div class="git-inset">
								<Notice error>{failed().error}</Notice>
							</div>
						)}
					</Match>
					<Match
						when={
							loaded() && loaded()!.ok
								? (loaded() as { ok: true; file: PrFile }).file
								: undefined
						}
					>
						{(sides) => (
							<Switch>
								<Match when={sides().binary}>
									<div class="git-inset">
										Binary file — diff not shown inline.
									</div>
								</Match>
								<Match when={sides().tooLarge}>
									<div class="git-inset">
										File is too large to diff inline. Fetch
										the commit or PR locally to inspect it.
									</div>
								</Match>
								<Match when={diff()}>
									{(result) => (
										<Show
											when={result().hunks.length > 0}
											fallback={
												<div class="git-inset">
													No textual line changes.
												</div>
											}
										>
											<div class="git-code-wrap">
												<Show
													when={props.split}
													fallback={
														<UnifiedDiffTable
															hunks={
																result().hunks
															}
														/>
													}
												>
													<SplitDiffTable
														hunks={result().hunks}
													/>
												</Show>
											</div>
											<Show when={result().truncated}>
												<div class="git-inset">
													Diff output truncated for
													display.
												</div>
											</Show>
										</Show>
									)}
								</Match>
							</Switch>
						)}
					</Match>
				</Switch>
			</Show>
		</div>
	);
}

const lineClass = (kind: DiffLine["kind"] | undefined): string =>
	kind === "added"
		? "git-diff-added"
		: kind === "removed"
			? "git-diff-removed"
			: "";

function UnifiedDiffTable(props: {
	hunks: readonly { header: string; lines: readonly DiffLine[] }[];
}) {
	return (
		<table class="git-code-table">
			<tbody>
				<For each={props.hunks}>
					{(hunk) => (
						<>
							<tr>
								<td colspan={4} class="git-diff-hunk-header">
									{hunk.header}
								</td>
							</tr>
							<For each={hunk.lines}>
								{(line) => (
									<tr class={lineClass(line.kind)}>
										<td class="git-line-num">
											{line.oldLine ?? ""}
										</td>
										<td class="git-line-num">
											{line.newLine ?? ""}
										</td>
										<td
											class="git-diff-sign"
											data-kind={line.kind}
										>
											{line.kind === "added"
												? "+"
												: line.kind === "removed"
													? "-"
													: " "}
										</td>
										<td class="git-code-cell">
											{line.text}
										</td>
									</tr>
								)}
							</For>
						</>
					)}
				</For>
			</tbody>
		</table>
	);
}

function SplitDiffTable(props: {
	hunks: readonly { header: string; lines: readonly DiffLine[] }[];
}) {
	return (
		<table class="git-code-table">
			<tbody>
				<For each={props.hunks}>
					{(hunk) => {
						const rows = createMemo(() => toSplitRows(hunk.lines));
						return (
							<>
								<tr>
									<td
										colspan={6}
										class="git-diff-hunk-header"
									>
										{hunk.header}
									</td>
								</tr>
								<For each={rows()}>
									{(row) => (
										<tr>
											<td
												class={`git-line-num ${lineClass(row.left?.kind)}`}
											>
												{row.left?.oldLine ?? ""}
											</td>
											<td
												class={`git-diff-sign ${lineClass(row.left?.kind)}`}
												data-kind={row.left?.kind}
											>
												{row.left?.kind === "removed"
													? "-"
													: " "}
											</td>
											<td
												class={`git-code-cell ${lineClass(row.left?.kind)}`}
											>
												{row.left?.text ?? ""}
											</td>
											<td
												class={`git-line-num git-diff-split-divider ${lineClass(row.right?.kind)}`}
											>
												{row.right?.newLine ?? ""}
											</td>
											<td
												class={`git-diff-sign ${lineClass(row.right?.kind)}`}
												data-kind={row.right?.kind}
											>
												{row.right?.kind === "added"
													? "+"
													: " "}
											</td>
											<td
												class={`git-code-cell ${lineClass(row.right?.kind)}`}
											>
												{row.right?.text ?? ""}
											</td>
										</tr>
									)}
								</For>
							</>
						);
					}}
				</For>
			</tbody>
		</table>
	);
}
