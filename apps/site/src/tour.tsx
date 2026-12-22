import { Link } from "@tanstack/solid-router";
import { createSignal, For, type Component } from "solid-js";
import type { Topic } from "../../guides";
import { AppsDemo } from "./demos/apps";
import { GitDemo } from "./demos/git";
import { IssuesDemo } from "./demos/issues";
import { MediaDemo } from "./demos/media";
import { SiteIcon } from "./frame";
import "./demos/demos.css";

const tools: {
	name: string;
	icon: "list" | "branch" | "image" | "app";
	topic: Topic;
	about: string;
	Demo: Component;
}[] = [
	{
		name: "Issues",
		icon: "list",
		topic: "workspace",
		about: "Lists, boards and timelines that update live. An agent claims an issue for 30 minutes, ticks off what it checked, and hands it back for review.",
		Demo: IssuesDemo,
	},
	{
		name: "Git",
		icon: "branch",
		topic: "git",
		about: "Repositories you push to with plain Git, with history, blame, pull requests, reviews and checks. Merging needs no build machine.",
		Demo: GitDemo,
	},
	{
		name: "Media",
		icon: "image",
		topic: "media",
		about: "Images, video and fonts up to 20 GB each. Drop them on the page or send them with curl. Folders are private until you open them.",
		Demo: MediaDemo,
	},
	{
		name: "Apps",
		icon: "app",
		topic: "apps",
		about: "Repositories that run. Push a page, add a server if it needs one, and everyone who can sign in can use it.",
		Demo: AppsDemo,
	},
];

/** The four tools, each as something to try. Tabs follow the ARIA pattern:
 * arrow keys move between them. */
export function Tour() {
	const [current, setCurrent] = createSignal(0);
	const move = (event: KeyboardEvent) => {
		const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		const next = (current() + step + tools.length) % tools.length;
		setCurrent(next);
		document.getElementById("tab-" + tools[next]!.topic)?.focus();
	};
	return (
		<section class="tour" aria-labelledby="tour-title">
			<h2 id="tour-title">Try all four</h2>
			<div
				class="tour-tabs"
				role="tablist"
				aria-label="Tools"
				onKeyDown={move}
			>
				<For each={tools}>
					{(tool, i) => (
						<button
							type="button"
							role="tab"
							id={"tab-" + tool.topic}
							aria-controls={"panel-" + tool.topic}
							aria-selected={current() === i() ? "true" : "false"}
							tabindex={current() === i() ? 0 : -1}
							onClick={() => setCurrent(i())}
						>
							<SiteIcon name={tool.icon} />
							{tool.name}
						</button>
					)}
				</For>
			</div>
			<For each={tools}>
				{(tool, i) => (
					<div
						role="tabpanel"
						id={"panel-" + tool.topic}
						aria-labelledby={"tab-" + tool.topic}
						hidden={current() !== i()}
					>
						<p class="tour-about">
							{tool.about}{" "}
							<Link
								to="/docs/$topic"
								params={{ topic: tool.topic }}
							>
								Read the {tool.name} guide
							</Link>
						</p>
						<tool.Demo />
					</div>
				)}
			</For>
		</section>
	);
}
