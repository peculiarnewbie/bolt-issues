import {
	createEffect,
	createMemo,
	createSignal,
	For,
	onSettled,
	Show,
} from "solid-js";
import { Button } from "@bolt-issues/ui";
import { gitApi, type RepoRefs } from "../../git-api";
import { Icon } from "../chrome";
import { COMMIT_SHA_RE, shortSha } from "./format";

const refsCache = new Map<string, RepoRefs>();

export function RefPicker(props: {
	repo: string;
	defaultBranch: string;
	currentRef: string | undefined;
	onPick: (ref: string | undefined) => void;
}) {
	const [open, setOpen] = createSignal(false);
	const [query, setQuery] = createSignal("");
	const [refs, setRefs] = createSignal<RepoRefs | null>(
		refsCache.get(props.repo) ?? null,
	);
	const [loading, setLoading] = createSignal(false);
	let container!: HTMLDivElement;

	const loadRefs = async (repo: string) => {
		if (refsCache.has(repo)) {
			setRefs(refsCache.get(repo)!);
			return;
		}
		setLoading(true);
		try {
			const { data } = await gitApi.getRepoRefs(repo);
			if (data) {
				refsCache.set(repo, data);
				setRefs(data);
			}
		} finally {
			setLoading(false);
		}
	};

	createEffect(
		() => props.repo,
		(repo) => {
			setRefs(refsCache.get(repo) ?? null);
			setOpen(false);
			setQuery("");
		},
	);

	createEffect(open, (isOpen) => {
		if (isOpen) void loadRefs(props.repo);
	});

	onSettled(() => {
		const onDocClick = (event: MouseEvent) => {
			if (
				open() &&
				container &&
				event.target instanceof Node &&
				!container.contains(event.target)
			) {
				setOpen(false);
			}
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape" && open()) setOpen(false);
		};
		document.addEventListener("mousedown", onDocClick);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("mousedown", onDocClick);
			document.removeEventListener("keydown", onKey);
		};
	});

	const defaultName = () => refs()?.defaultBranch ?? props.defaultBranch;

	const currentLabel = createMemo(() => {
		const active = props.currentRef;
		if (!active) return defaultName();
		if (COMMIT_SHA_RE.test(active)) return shortSha(active);
		return active;
	});

	const filteredBranches = createMemo(() => {
		const q = query().trim().toLowerCase();
		const list = refs()?.branches ?? [];
		const fallback =
			list.length > 0 ? list : [{ name: defaultName(), hash: "" }];
		return q
			? fallback.filter((b) => b.name.toLowerCase().includes(q))
			: fallback;
	});

	const filteredTags = createMemo(() => {
		const q = query().trim().toLowerCase();
		const list = refs()?.tags ?? [];
		return q ? list.filter((t) => t.name.toLowerCase().includes(q)) : list;
	});

	const pick = (name: string | undefined) => {
		setOpen(false);
		setQuery("");
		props.onPick(name === defaultName() ? undefined : name);
	};

	return (
		<div ref={container} class="git-picker-wrap">
			<Button
				size="small"
				aria-haspopup="listbox"
				aria-expanded={open() ? "true" : "false"}
				aria-label="Switch branch or tag"
				onClick={() => setOpen((v) => !v)}
			>
				<Icon name="branch" />
				<span>{currentLabel()}</span>
			</Button>
			<Show when={open()}>
				<div
					role="dialog"
					aria-label="Switch branch or tag"
					class="git-picker-menu"
				>
					<div class="git-picker-search">
						<input
							type="search"
							placeholder="Filter branches or tags…"
							aria-label="Filter branches or tags"
							autofocus
							value={query()}
							onInput={(e) => setQuery(e.currentTarget.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") {
									const first =
										filteredBranches()[0] ??
										filteredTags()[0];
									if (first) pick(first.name);
								}
							}}
							class="git-picker-input"
						/>
					</div>
					<div class="git-picker-list">
						<Show when={loading()}>
							<span class="git-inset">Loading refs…</span>
						</Show>
						<Show when={filteredBranches().length > 0}>
							<div class="git-picker-section">Branches</div>
							<For each={filteredBranches()}>
								{(branch) => {
									const active = () =>
										props.currentRef === branch.name ||
										(!props.currentRef &&
											branch.name === defaultName());
									return (
										<button
											type="button"
											onClick={() => pick(branch.name)}
											class="git-picker-item"
											data-active={
												active() ? "true" : undefined
											}
										>
											<span class="truncate">
												{branch.name}
											</span>
											<span class="git-mono git-faint">
												{branch.hash
													? shortSha(branch.hash, 7)
													: "default"}
											</span>
										</button>
									);
								}}
							</For>
						</Show>
						<Show when={filteredTags().length > 0}>
							<div class="git-picker-section">Tags</div>
							<For each={filteredTags()}>
								{(tag) => (
									<button
										type="button"
										onClick={() => pick(tag.name)}
										class="git-picker-item"
										data-active={
											props.currentRef === tag.name
												? "true"
												: undefined
										}
									>
										<span class="truncate">{tag.name}</span>
										<span class="git-mono git-faint">
											{shortSha(tag.hash, 7)}
										</span>
									</button>
								)}
							</For>
						</Show>
						<Show
							when={
								!loading() &&
								filteredBranches().length === 0 &&
								filteredTags().length === 0
							}
						>
							<span class="git-inset">
								No matching branches or tags.
							</span>
						</Show>
					</div>
				</div>
			</Show>
		</div>
	);
}
