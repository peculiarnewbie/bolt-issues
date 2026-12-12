import { Link } from "@tanstack/solid-router";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Button, Dialog } from "@bolt-issues/ui";
import { Icon } from "../components/chrome";
import { PriorityGlyph, StateGlyph } from "../components/glyphs";
import { SiteFrame, SiteIcon } from "./frame";
import "./landing.css";

const states = [
	{ name: "Todo", category: "unstarted", action: "Claim as agent" },
	{ name: "In progress", category: "started", action: "Send to review" },
	{ name: "In review", category: "review", action: "Return to Todo" },
] as const;
const tickets = [
	{
		key: "WEB-38",
		title: "Add keyboard shortcuts to search",
		priority: 2,
		label: "Feature",
		tone: "violet",
		goal: "Press / to focus the filter and Escape to clear it.",
		owner: "",
		state: 0,
	},
	{
		key: "WEB-37",
		title: "Fix focus after closing a dialog",
		priority: 1,
		label: "Bug",
		tone: "red",
		goal: "Focus returns to the control that opened the dialog.",
		owner: "",
		state: 0,
	},
	{
		key: "WEB-35",
		title: "Cache issue lists for offline reads",
		priority: 1,
		label: "Performance",
		tone: "blue",
		goal: "Previously opened lists remain readable when the connection drops.",
		owner: "Agent",
		state: 1,
	},
	{
		key: "WEB-34",
		title: "Redesign the team switcher",
		priority: 3,
		label: "Design",
		tone: "coral",
		goal: "Keep the selected team visible on small screens.",
		owner: "Jane",
		state: 1,
	},
	{
		key: "WEB-31",
		title: "Support filters in saved views",
		priority: 2,
		label: "Feature",
		tone: "violet",
		goal: "Opening a saved view restores its label and priority filters.",
		owner: "Alex",
		state: 2,
	},
	{
		key: "WEB-28",
		title: "Document the claim endpoint",
		priority: 3,
		label: "Docs",
		tone: "green",
		goal: "Include an example response and show how to handle a busy issue.",
		owner: "Agent",
		state: 2,
	},
];
type Ticket = (typeof tickets)[number];

function Intro(props: { ticket: Ticket; onOpen: (ticket: Ticket) => void }) {
	const state = () => states[props.ticket.state]!;
	return (
		<section class="intro">
			<div>
				<h1>
					Issue tracking for
					<br />
					people and <span>agents.</span>
				</h1>
				<p>
					Let agents claim work and send it back for review.
					Everything runs in your own Cloudflare account.
				</p>
				<div class="intro-links">
					<Link to="/docs">
						Get started <SiteIcon name="arrow" />
					</Link>
					<Link to="/docs/$topic" params={{ topic: "deploy" }}>
						<SiteIcon name="cloud" />
						Deploy to Cloudflare
					</Link>
				</div>
			</div>
			<div class="handoff">
				<button
					class="handoff-ticket"
					type="button"
					onClick={() => props.onOpen(props.ticket)}
					aria-label={`Open ${props.ticket.key} · ${props.ticket.title} · ${state().name}`}
					aria-haspopup="dialog"
				>
					<span class="sample-key">
						<PriorityGlyph priority={props.ticket.priority} />
						{props.ticket.key}
					</span>
					<span class="sample-title">{props.ticket.title}</span>
					<span class="handoff-state">
						<StateGlyph
							category={state().category}
							name={state().name}
						/>
						{state().name}
					</span>
					<span class="sample-label" data-tone={props.ticket.tone}>
						{props.ticket.label}
					</span>
				</button>
				<span class="handoff-pointer human" aria-hidden="true">
					Jane
				</span>
				<span class="handoff-pointer agent" aria-hidden="true">
					<SiteIcon name="agent" /> Agent
				</span>
			</div>
		</section>
	);
}

// An isolated example. A visitor can try a handoff without an account or writes.
function Demo() {
	const [issues, setIssues] = createSignal(tickets);
	const [mode, setMode] = createSignal<"board" | "list">("list");
	const [selected, setSelected] = createSignal<Ticket>();
	const changed = createMemo(() => issues() !== tickets);
	function advance(ticket: Ticket) {
		setIssues((rows) =>
			rows.map((row) =>
				row === ticket
					? {
							...row,
							state: (row.state + 1) % states.length,
							owner: row.state === 2 ? "" : row.owner || "Agent",
						}
					: row,
			),
		);
		setSelected(undefined);
	}
	return (
		<>
			<Intro ticket={issues()[0]!} onOpen={setSelected} />
			<section class="example" aria-label="Interactive example workspace">
				<header>
					<div class="example-name">
						<span>
							<SiteIcon name="layers" />
						</span>
						Web <i>/</i> Issues <small>Demo</small>
					</div>
					<div
						role="group"
						aria-label="Example layout"
						class="example-mode"
					>
						<For each={["list", "board"] as const}>
							{(layout) => (
								<button
									type="button"
									aria-pressed={
										layout === mode() ? "true" : "false"
									}
									onClick={() => setMode(layout)}
								>
									<Icon name={layout} />
									{layout === "board" ? "Board" : "List"}
								</button>
							)}
						</For>
					</div>
				</header>
				<div class={"sample-" + mode()}>
					<For each={states}>
						{(state, i) => {
							const rows = createMemo(() =>
								issues().filter((t) => t.state === i()),
							);
							return (
								<section class="sample-column">
									<h3>
										<StateGlyph category={state.category} />
										{state.name}
										<span>{rows().length}</span>
									</h3>
									<For
										each={rows()}
										fallback={
											<p class="sample-empty">
												No issues
											</p>
										}
									>
										{(ticket) => (
											<button
												type="button"
												class="sample-ticket"
												onClick={() =>
													setSelected(ticket)
												}
											>
												<span class="sample-key">
													<PriorityGlyph
														priority={
															ticket.priority
														}
													/>
													{ticket.key}
												</span>
												<span class="sample-title">
													{ticket.title}
												</span>
												<span
													class="sample-label"
													data-tone={ticket.tone}
												>
													{ticket.label}
												</span>
												<Show
													when={
														ticket.owner &&
														ticket.owner !== "Agent"
													}
													fallback={
														<span
															class={
																ticket.owner
																	? "sample-agent"
																	: "sample-agent ready"
															}
														>
															<SiteIcon name="agent" />
															{ticket.owner
																? "Agent"
																: "Agent-ready"}
														</span>
													}
												>
													<span
														class="sample-owner"
														data-person={
															ticket.owner
														}
													>
														{ticket.owner[0]}
													</span>
												</Show>
											</button>
										)}
									</For>
								</section>
							);
						}}
					</For>
				</div>
				<footer>
					<span>
						Open an issue to try a handoff. Changes stay in this
						demo.
					</span>
					<Show when={changed()}>
						<button onClick={() => setIssues(tickets)}>
							Reset demo
						</button>
					</Show>
				</footer>
				<Show when={selected()}>
					{(item) => (
						<Dialog
							title={
								item().key + " · " + states[item().state]!.name
							}
							onDismiss={() => setSelected(undefined)}
						>
							<div class="sample-dialog">
								<h2>{item().title}</h2>
								<p>
									<strong>Acceptance criterion</strong>
									<br />
									{item().goal}
								</p>
								<p>
									{
										[
											"An agent can claim this issue for 30 minutes. Claiming moves it to In progress.",
											"Release the claim and move the issue to In review for a teammate.",
											"Send the issue back to the queue for another pass.",
										][item().state]
									}
								</p>
								<div class="actions">
									<Button
										variant="ghost"
										onClick={() => setSelected(undefined)}
									>
										Cancel
									</Button>
									<Button
										variant="primary"
										onClick={() => advance(item())}
									>
										{states[item().state]!.action}
									</Button>
								</div>
							</div>
						</Dialog>
					)}
				</Show>
			</section>
		</>
	);
}

export default function Landing() {
	return (
		<SiteFrame title="Issue tracking for people and agents" compact>
			<main class="site-width">
				<Demo />
			</main>
			<footer class="site-width site-footer">
				<span>
					<a href="https://github.com/peculiarnewbie/bolt-issues">
						Source on GitHub
					</a>{" "}
					· MIT license
				</span>
				<nav aria-label="Explore Issues">
					<Link to="/docs/$topic" params={{ topic: "workspace" }}>
						Workspace guide
					</Link>
					<Link to="/docs/$topic" params={{ topic: "embedding" }}>
						Embed Issues
					</Link>
					<Link to="/docs/$topic" params={{ topic: "ui" }}>
						Components
					</Link>
				</nav>
			</footer>
		</SiteFrame>
	);
}
