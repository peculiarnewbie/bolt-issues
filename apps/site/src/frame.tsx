import { Link, useLocation } from "@tanstack/solid-router";
import { createEffect } from "solid-js";
import type { JSX } from "@solidjs/web";
import { repository } from "../../guides";

const icons = {
	arrow: "M5 12h14M13 6l6 6-6 6",

	book: "M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
	cloud: "M6.5 18H6a4.5 4.5 0 1 1 .3-9A6 6 0 0 1 18 10a4 4 0 1 1 0 8z",

	terminal: "m4 6 6 6-6 6m9 0h7",
	agent: "M5 7h14a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3m7 0V3m-2 0h4M8 12v3m8-3v3",
	layers: "m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5",
	code: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
	guide: "M4 6h16M4 12h10m-10 6h13",
	branch: "M6 4v12m0 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5m12-7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5m0 0c0 5-12 2-12 7",
	image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01",
	app: "M4 4h16v16H4zM4 9h16M7 6.5h.01M10 6.5h.01",
	list: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
	board: "M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v11h-4z",
};
export function SiteIcon(props: { name: keyof typeof icons }) {
	return (
		<svg
			viewBox="0 0 24 24"
			width="18"
			height="18"
			fill="none"
			stroke="currentColor"
			stroke-width="1.8"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d={icons[props.name]} />
		</svg>
	);
}
function Brand() {
	return (
		<Link class="site-brand" to="/">
			<span class="mark" aria-hidden="true" />
			Kuau
		</Link>
	);
}

export function SiteFrame(props: {
	title: string;
	compact?: boolean;
	children: JSX.Element;
}) {
	const location = useLocation();
	createEffect(
		() => props.title,
		(title) => {
			document.title = title + " · Kuau";
			return () => {
				document.title = "Kuau";
			};
		},
	);
	createEffect(
		() => location().pathname,
		() => {
			if (!location().hash) window.scrollTo(0, 0);
		},
	);
	return (
		<div class={props.compact ? "site site-compact" : "site"}>
			<header class="site-nav">
				<div class="site-width">
					<Brand />
					<nav aria-label="Resources">
						<Link to="/docs" activeOptions={{ exact: true }}>
							Docs
						</Link>
						<Link to="/pricing">Pricing</Link>
						<Link to="/docs/$topic" params={{ topic: "agents" }}>
							Agents
						</Link>
						<Link to="/docs/$topic" params={{ topic: "api" }}>
							API
						</Link>
					</nav>
					<a href={repository} class="site-login">
						GitHub
					</a>
				</div>
			</header>
			{props.children}
		</div>
	);
}
