import { Link, useLocation } from "@tanstack/solid-router";
import { SearchField } from "@bolt-issues/ui";
import { createEffect, createSignal, createMemo, For, Show } from "solid-js";
import guides from "virtual:issues-guides";
import { SiteFrame, SiteIcon } from "./frame";
import { chapters } from "./chapters";
import "./guides.css";

type Chapter = (typeof chapters)[number];
function ChapterLink(props: {
	chapter: Chapter;
	folder?: string;
	current?: boolean;
}) {
	const label = () => (
		<>
			<Show when={!props.folder}>
				<SiteIcon name={props.chapter.icon} />
			</Show>
			<span>
				<Show when={props.folder}>
					<small>{props.folder}</small>
				</Show>
				{props.chapter.name}
			</span>
		</>
	);
	return (
		<Show
			when={props.chapter.key !== "start"}
			fallback={
				<Link
					to="/docs"
					class="chapter"
					data-active={props.current ? "yes" : "no"}
				>
					{label()}
				</Link>
			}
		>
			<Link
				to="/docs/$topic"
				params={{ topic: props.chapter.key }}
				class="chapter"
				data-active={props.current ? "yes" : "no"}
			>
				{label()}
			</Link>
		</Show>
	);
}

// Search by section, so a match takes the reader straight to the example.
const entries = chapters.flatMap((chapter) => {
	const guide = guides[chapter.key]!;
	return guide.markdown.split(/^## /m).map((section, i) => {
		const heading = guide.sections[i - 1];
		return {
			chapter,
			hash: heading?.id ?? "",
			label: heading?.label ?? chapter.name,
			text: section.toLowerCase().replace(/\s+/g, " "),
		};
	});
});

function Results(props: { query: string }) {
	const matches = createMemo(() =>
		entries.filter((item) => item.text.includes(props.query.toLowerCase())),
	);
	return (
		<div class="guide-results">
			<div class="eyebrow" role="status">
				{matches().length === 0
					? "No matching sections"
					: matches().length + " matches"}
			</div>
			<For each={matches()}>
				{(match) => (
					<Link
						class="chapter"
						to="/docs/$topic"
						params={{ topic: match.chapter.key }}
						hash={match.hash}
					>
						<span>
							<small>{match.chapter.name}</small>
							{match.label}
						</span>
					</Link>
				)}
			</For>
		</div>
	);
}

async function copy(button: HTMLButtonElement, text: string) {
	const before = button.textContent;
	button.disabled = true;
	try {
		await navigator.clipboard.writeText(text);
		button.textContent = "Copied";
	} catch {
		button.textContent = "Copy unavailable";
	} finally {
		setTimeout(() => {
			button.textContent = before;
			button.disabled = false;
		}, 1700);
	}
}

export function Guides(props: { topic: string }) {
	const index = () => chapters.findIndex((c) => c.key === props.topic);
	const chapter = () => chapters[index()];
	const [query, setQuery] = createSignal("");
	const [expanded, setExpanded] = createSignal(false);
	const location = useLocation();
	createEffect(
		() => location().href,
		() => {
			setExpanded(false);
			setQuery("");
			const hash = location().hash;
			if (!hash) return;
			const frame = requestAnimationFrame(() =>
				document.getElementById(hash)?.scrollIntoView(),
			);
			return () => cancelAnimationFrame(frame);
		},
	);
	return (
		<SiteFrame title={(chapter()?.name ?? "Guide not found") + " · Docs"}>
			<main class="site-width guides">
				<aside class="guide-nav">
					<button
						type="button"
						class="chapter-toggle"
						aria-expanded={expanded() ? "true" : "false"}
						onClick={() => setExpanded((x) => !x)}
					>
						<SiteIcon name="guide" />
						Documentation{" "}
						<span aria-hidden="true">{expanded() ? "−" : "+"}</span>
					</button>
					<nav
						aria-label="Documentation"
						data-open={expanded() ? "yes" : "no"}
					>
						<div class="guide-find">
							<SearchField
								label="Search guides"
								value={query()}
								onInput={setQuery}
							/>
						</div>
						<Show
							when={!query().trim()}
							fallback={<Results query={query().trim()} />}
						>
							<For each={chapters}>
								{(item, i) => (
									<>
										<Show
											when={
												chapters[i() - 1]?.section !==
												item.section
											}
										>
											<div class="eyebrow">
												{item.section}
											</div>
										</Show>
										<ChapterLink
											chapter={item}
											current={item === chapter()}
										/>
									</>
								)}
							</For>
						</Show>
					</nav>
				</aside>
				<Show
					keyed
					when={chapter()}
					fallback={
						<article class="guide-content">
							<h1>Guide not found</h1>
							<Link to="/docs">Go to Get started</Link>
						</article>
					}
				>
					{(current) => {
						const guide = guides[current.key]!;
						return (
							<>
								<article class="guide-content">
									<div class="guide-tools">
										<span class="eyebrow">
											Docs / {current.section}
										</span>
										<div class="guide-source">
											<a
												href={
													"/docs/" +
													current.key +
													".md"
												}
											>
												Raw
											</a>
											<button
												type="button"
												onClick={(e) =>
													void copy(
														e.currentTarget,
														guide.markdown,
													)
												}
											>
												Copy Markdown
											</button>
										</div>
									</div>
									<div
										class="guide-text"
										innerHTML={guide.html}
										onClick={(event) => {
											const target = event.target;
											if (
												target instanceof
													HTMLButtonElement &&
												target.hasAttribute(
													"data-snippet",
												)
											) {
												const code =
													target.parentElement?.querySelector(
														"code",
													);
												if (code)
													void copy(
														target,
														code.textContent ?? "",
													);
											}
										}}
									/>
									<nav
										class="adjacent"
										aria-label="More guides"
									>
										<Show when={chapters[index() - 1]}>
											{(prev) => (
												<ChapterLink
													chapter={prev()}
													folder="← Previous"
												/>
											)}
										</Show>
										<Show when={chapters[index() + 1]}>
											{(next) => (
												<ChapterLink
													chapter={next()}
													folder="Next →"
												/>
											)}
										</Show>
									</nav>
								</article>
								<aside class="guide-outline">
									<nav aria-label="On this page">
										<div class="eyebrow">On this page</div>
										<For each={guide.sections}>
											{(section) => (
												<Link
													to="."
													hash={section.id}
													data-highlight={
														location().hash ===
														section.id
															? "yes"
															: "no"
													}
												>
													{section.label}
												</Link>
											)}
										</For>
									</nav>
								</aside>
							</>
						);
					}}
				</Show>
			</main>
		</SiteFrame>
	);
}
