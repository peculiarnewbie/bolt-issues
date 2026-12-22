import { initialsOf } from "@bolt-issues/client/api";
import {
	formatFullDateTime,
	formatShortDate,
	shortDate,
} from "@bolt-issues/client/dates";
import { useSyncExternalStore, type ReactNode } from "react";
import { useDirectory } from "../hooks";
import { Link } from "../router";
import { PageBar } from "../ui";

const icons = {
	book: "M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14",
	sidebar: "M3 4h18v16H3zM9 4v16",
	search: "M18 10A7 7 0 1 1 4 10a7 7 0 1 1 14 0M16 15l5 6",
	teams: "M2 21v-2a6 6 0 0 1 12 0v2M12 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 4a3 3 0 0 1 0 6m1 4q5 0 5 6",
	repo: "M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2V5zm0 12a2 2 0 0 1 2-2h12",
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
	check: "M5 13l4 4L19 7",
	refresh: "M21 12a9 9 0 1 1-2.6-6.4L21 8m0-5v5h-5",
	apps: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
	plus: "M5 12h14M12 5v14",
	logout: "M10 3H4v18h6M9 12h12m-5-5 5 5-5 5",
	chevron: "M9 5l7 7-7 7",
	key: "M21 3l-9.5 9.5M16 8l3 3M11 15.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0z",
	code: "M16 18l6-6-6-6M8 6l-6 6 6 6",
	commit: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 12h6m6 0h6",
	pr: "M6 3v12m12 6V9a3 3 0 0 0-3-3h-3m0 0 3-3m-3 3 3 3M6 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm12 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
	settings:
		"M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z",
	folder: "M3 6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z",
	file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5zm0 0v5h5",
	branch: "M6 3v12m12-6a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM6 21a3 3 0 1 1 0-6 3 3 0 0 1 0 6zm0-6c0-3 3-6 9-6",
	copy: "M9 9h11v11H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1",
} as const;

export type IconName = keyof typeof icons;

export function Icon(props: { name: IconName }) {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.65"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d={icons[props.name]} />
		</svg>
	);
}

export function Avatar(props: { id: string | null }) {
	const { person, nameOf } = useDirectory();
	const name = nameOf(props.id);
	const avatarUrl = person(props.id)?.avatarUrl;
	return (
		<span
			className={props.id ? "avatar" : "avatar unassigned"}
			title={name}
			aria-label={name}
			role="img"
		>
			{avatarUrl ? (
				<img src={avatarUrl} alt="" />
			) : (
				props.id && initialsOf(name)
			)}
		</span>
	);
}

type NavState = {
	collapsed: boolean;
	drawer: boolean;
};

let navState: NavState = { collapsed: false, drawer: false };
const navListeners = new Set<() => void>();

function updateNav(patch: Partial<NavState>) {
	navState = { ...navState, ...patch };
	for (const listener of navListeners) listener();
}

export function setDrawerOpen(drawer: boolean) {
	if (navState.drawer !== drawer) updateNav({ drawer });
}

export function toggleNavigation() {
	if (
		typeof window !== "undefined" &&
		window.matchMedia("(max-width: 767px)").matches
	) {
		updateNav({ drawer: !navState.drawer });
	} else {
		updateNav({ collapsed: !navState.collapsed });
	}
}

export function useNavState(): NavState {
	return useSyncExternalStore(
		(listener) => {
			navListeners.add(listener);
			return () => navListeners.delete(listener);
		},
		() => navState,
		() => navState,
	);
}

export function ToggleNavigation() {
	return (
		<button
			className="icon-btn"
			type="button"
			aria-label="Toggle sidebar"
			onClick={toggleNavigation}
		>
			<Icon name="sidebar" />
		</button>
	);
}

export function AppBar(props: {
	title: string;
	team?: { key: string; name: string } | undefined;
	meta?: ReactNode;
	children?: ReactNode;
	detail?: boolean | undefined;
}) {
	return (
		<PageBar
			title={props.title}
			heading={!props.detail}
			meta={props.meta}
			parent={
				<>
					<span className="show-navigation">
						<ToggleNavigation />
					</span>
					{props.team && (
						<>
							<Link className="crumb" to="/">
								Issues
							</Link>
							<span className="slash">/</span>
							{props.detail && (
								<>
									<Link
										className="crumb"
										to={`/${props.team.key}`}
									>
										{props.team.name}
									</Link>
									<span className="slash">/</span>
								</>
							)}
						</>
					)}
				</>
			}
		>
			{props.children}
		</PageBar>
	);
}

export function LabelChip(props: { label: { color: string; name: string } }) {
	return (
		<span className="label-chip">
			<i style={{ background: props.label.color }} />
			<span className="truncate">{props.label.name}</span>
		</span>
	);
}

export { shortDate };

export function Time(props: { at: string }) {
	return (
		<time dateTime={props.at} title={formatFullDateTime(props.at)}>
			{formatShortDate(props.at)}
		</time>
	);
}
