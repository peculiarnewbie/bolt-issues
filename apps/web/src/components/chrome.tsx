import type { JSX } from "@solidjs/web";
import { Link } from "@tanstack/solid-router";
import { createSignal, Show } from "solid-js";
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
	plus: "M5 12h14M12 5v14",
	logout: "M10 3H4v18h6M9 12h12m-5-5 5 5-5 5",
	chevron: "M9 5l7 7-7 7",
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
	const initials = () =>
		nameOf(props.id)
			.split(/\s+/)
			.slice(0, 2)
			.map((w) => w[0])
			.join("")
			.toUpperCase();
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
export const shortDate = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
});
const fullTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});
export function Time(props: { at: string }) {
	return (
		<time datetime={props.at} title={fullTime.format(new Date(props.at))}>
			{shortDate.format(new Date(props.at))}
		</time>
	);
}
