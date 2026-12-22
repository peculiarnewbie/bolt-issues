import type { JSX } from "@solidjs/web";
import { Link } from "@tanstack/solid-router";
import { createSignal, Show } from "solid-js";
import { initialsOf } from "@bolt-issues/client/api";
import {
	formatFullDateTime,
	formatShortDate,
	shortDate,
} from "@bolt-issues/client/dates";
import { PageBar } from "@bolt-issues/ui";
import { person, nameOf } from "../directory";

const icons = {
	book: "M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
	sidebar: "M3 4h18v16H3zM9 4v16",
	search: "M18 10A7 7 0 1 1 4 10a7 7 0 1 1 14 0M16 15l5 6",
	teams: "M2 21v-2a6 6 0 0 1 12 0v2M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 4a3 3 0 0 1 0 6m1 4q5 0 5 6",
	issue: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
	label: "M3 3h9l10 10-9 9L3 12zM9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
	filter: "M3 5h18M6 12h12m-9 7h6",
	display:
		"M3 6h3m4 0h11M3 18h10m4 0h4M10 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0m7 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
	list: "M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13",
	table: "M3 4h18v16H3zM3 10h18M3 15h18M10 4v16",
	board: "M3 4h4v16H3zM10 4h4v10h-4zM17 4h4v13h-4z",
	calendar:
		"M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M7 14h1m3 0h1m3 0h1m-9 3h1m3 0h1",
	timeline: "M3 4h8v4H3zM8 10h8v4H8zM13 16h8v4h-8z",
	image: "M4 4h16v16H4zM4 16l5-5 4 4 2-2 5 5M16 9a1 1 0 1 1-2 0 1 1 0 1 1 2 0",
	apps: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
	plus: "M5 12h14M12 5v14",
	logout: "M10 3H4v18h6M9 12h12m-5-5 5 5-5 5",
	chevron: "M9 5l7 7-7 7",
	repo: "M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2V5zm0 14a2 2 0 0 1 2-2h12",
	branch: "M6 3v12m0 0a3 3 0 1 0 3 3 3 3 0 0 0-3-3zm12-6a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 0c0 6-6 6-12 6",
	commit: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM3 12h5m8 0h5",
	pullRequest:
		"M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0 6v12m12-6a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm0 0V9a3 3 0 0 0-3-3h-3m2-2-2 2 2 2",
	settings:
		"M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-2.1a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V19a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
	folder: "M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z",
	file: "M6 3h8l5 5v13H6V3zm8 0v5h5",
	copy: "M8 8h11v13H8V8zm-3 8H4V4h11v1",
	check: "M5 13l4 4L19 7",
	blame: "M4 6h6M4 12h6M4 18h6M14 6h6M14 12h6M14 18h6",
	refresh: "M21 12a9 9 0 1 1-2.6-6.4L21 8m0-5v5h-5",
	key: "M21 3l-9.5 9.5M16 8l3 3M11 15.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0z",
	code: "M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16",
};
export function Icon(props: { name: keyof typeof icons }) {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="1.65"
			stroke-linecap="round"
			stroke-linejoin="round"
			aria-hidden="true"
		>
			<path d={icons[props.name]} />
		</svg>
	);
}
export function Avatar(props: { id: string | null }) {
	const initials = () => initialsOf(nameOf(props.id));
	return (
		<span
			class={props.id ? "avatar" : "avatar unassigned"}
			title={nameOf(props.id)}
			aria-label={nameOf(props.id)}
			role="img"
		>
			<Show
				when={person(props.id)?.avatarUrl}
				fallback={props.id && initials()}
			>
				{(src) => <img src={src()} alt="" />}
			</Show>
		</span>
	);
}

const [collapsed, setCollapsed] = createSignal(false);
const [drawer, setDrawer] = createSignal(false);
export { collapsed, drawer, setDrawer };
export function ToggleNavigation() {
	return (
		<button
			class="icon-btn"
			type="button"
			aria-label="Toggle sidebar"
			onClick={() => {
				if (window.matchMedia("(max-width: 767px)").matches)
					setDrawer((v) => !v);
				else setCollapsed((v) => !v);
			}}
		>
			<Icon name="sidebar" />
		</button>
	);
}

export function AppBar(props: {
	title: string;
	team?: { key: string; name: string };
	meta?: JSX.Element;
	children?: JSX.Element;
	detail?: boolean;
}) {
	return (
		<PageBar
			title={props.title}
			heading={!props.detail}
			meta={props.meta}
			parent={
				<>
					<span class="show-navigation">
						<ToggleNavigation />
					</span>
					<Show when={props.team}>
						{(team) => (
							<>
								<Link class="crumb" to="/">
									Issues
								</Link>
								<span class="slash">/</span>
								<Show when={props.detail}>
									<Link
										class="crumb"
										to="/$team"
										params={{ team: team().key }}
									>
										{team().name}
									</Link>
									<span class="slash">/</span>
								</Show>
							</>
						)}
					</Show>
				</>
			}
		>
			{props.children}
		</PageBar>
	);
}
export function LabelChip(props: { label: { color: string; name: string } }) {
	return (
		<span class="label-chip">
			<i style={{ background: props.label.color }} />
			<span class="truncate">{props.label.name}</span>
		</span>
	);
}
export { shortDate };
export function Time(props: { at: string }) {
	return (
		<time datetime={props.at} title={formatFullDateTime(props.at)}>
			{formatShortDate(props.at)}
		</time>
	);
}
