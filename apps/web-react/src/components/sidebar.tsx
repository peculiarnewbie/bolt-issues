import type { IssueSummary } from "@bolt-issues/client/api";
import { parseKey } from "@bolt-issues/core/wire";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, detailOf, useDirectory, useMeta, useSession } from "../hooks";
import { getEnabledModuleNavItems, isModuleEnabled } from "../modules";
import { Link, useLocation } from "../router";
import { Button, Dialog, Notice, SearchField } from "../ui";
import {
	Avatar,
	Icon,
	setDrawerOpen,
	ToggleNavigation,
	useNavState,
} from "./chrome";

const PAGE_SIZE = 25;

function SearchDialog(props: { dismiss: () => void }) {
	const [input, setInput] = useState("");
	const [results, setResults] = useState<IssueSummary[]>([]);
	const [message, setMessage] = useState("");
	const [offset, setOffset] = useState(0);
	const trimmed = input.trim();
	const directKey = parseKey(trimmed) ? trimmed.toUpperCase() : null;

	useEffect(() => {
		setResults([]);
		setMessage("");
		if (!trimmed || directKey) return;
		setMessage("Searching…");
		let active = true;
		const timer = setTimeout(async () => {
			try {
				const { data, error } = await api.searchIssues({
					search: trimmed,
					closed: true,
					limit: PAGE_SIZE + 1,
					offset,
				});
				if (!active) return;
				setResults(data ?? []);
				setMessage(
					!data
						? detailOf(error)
						: data.length
							? ""
							: "No matching issues.",
				);
			} catch {
				if (active) setMessage("Search unavailable. Try again.");
			}
		}, 180);
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [trimmed, directKey, offset]);

	return (
		<Dialog title="Search issues" onDismiss={props.dismiss}>
			<div
				className="stack search-dialog"
				onKeyDown={(event) => {
					if (
						event.key === "Enter" &&
						event.target instanceof HTMLInputElement
					) {
						event.currentTarget.querySelector("a")?.click();
					}
				}}
			>
				<SearchField
					label="Issue title or key"
					autoFocus
					maxLength={200}
					value={input}
					onInput={(text) => {
						setOffset(0);
						setInput(text);
					}}
				/>
				{directKey && (
					<Link
						className="nav-item"
						to={`/issue/${directKey}`}
						onClick={props.dismiss}
					>
						Open {directKey}
					</Link>
				)}
				{message && <Notice>{message}</Notice>}
				{(offset > 0 || results.length > PAGE_SIZE) && (
					<div className="inline">
						<Button
							size="small"
							disabled={!offset}
							onClick={() => setOffset(offset - PAGE_SIZE)}
						>
							Previous
						</Button>
						{results.length > 0 && (
							<span className="quiet" aria-live="polite">
								Page {offset / PAGE_SIZE + 1}
							</span>
						)}
						<Button
							size="small"
							disabled={results.length <= PAGE_SIZE}
							onClick={() => setOffset(offset + PAGE_SIZE)}
						>
							Next
						</Button>
					</div>
				)}
				{results.slice(0, PAGE_SIZE).map((row) => (
					<Link
						key={row.key}
						className="nav-item"
						to={`/issue/${row.key}`}
						onClick={props.dismiss}
					>
						<span className="code">{row.key}</span>
						<span className="truncate">{row.title}</span>
					</Link>
				))}
			</div>
		</Dialog>
	);
}

export function Sidebar() {
	const [searching, setSearching] = useState(false);
	const location = useLocation();
	const { me, signOut } = useSession();
	const { teams, loadDirectory } = useDirectory();
	const { meta, loaded: metaLoaded } = useMeta();
	const { drawer } = useNavState();

	const issuesEnabled = !metaLoaded || isModuleEnabled(meta, "issues");
	const gitOnly =
		metaLoaded &&
		isModuleEnabled(meta, "git") &&
		!isModuleEnabled(meta, "issues");
	const canReadIssues =
		issuesEnabled && !!me?.permissions.includes("issues.read");
	const ownerId = canReadIssues ? me?.id : undefined;
	const extraNavItems = getEnabledModuleNavItems(meta, me);

	useEffect(() => {
		if (me?.id) loadDirectory(me.id);
	}, [me?.id, loadDirectory]);

	useEffect(() => {
		setDrawerOpen(false);
	}, [location.pathname]);

	useEffect(() => {
		function onKeyDown(event: KeyboardEvent) {
			if (
				(event.metaKey || event.ctrlKey) &&
				event.key.toLowerCase() === "k" &&
				ownerId &&
				!document.querySelector("dialog[open]")
			) {
				event.preventDefault();
				setSearching(true);
			}
		}
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [ownerId]);

	const shortcutHint =
		typeof navigator !== "undefined" && navigator.platform.startsWith("Mac")
			? "⌘ K"
			: "Ctrl K";

	const navigation = (
		<nav aria-label="Workspace" className="workspace-nav">
			<div className="brand-row">
				<Link to={gitOnly ? "/repos" : "/"} className="brand">
					<span className="mark" aria-hidden="true" />{" "}
					{gitOnly ? "Repositories" : "Issues"}
				</Link>
				<ToggleNavigation />
			</div>
			{ownerId && (
				<button
					type="button"
					className="global-search"
					onClick={() => {
						setDrawerOpen(false);
						setSearching(true);
					}}
				>
					<Icon name="search" />
					Search
					<kbd>{shortcutHint}</kbd>
				</button>
			)}
			<div className="nav-links">
				{(ownerId || extraNavItems.length > 0) && (
					<div className="nav-heading">Workspace</div>
				)}
				{ownerId && (
					<Link to="/" className="nav-item" activeExact>
						<Icon name="teams" />
						All teams
					</Link>
				)}
				{extraNavItems.map((item) => (
					<Link
						key={item.id}
						to={item.to}
						className="nav-item"
						activeExact={item.activeExact}
						data-selected={
							item.match?.(location.pathname) ? "true" : undefined
						}
					>
						<Icon name={item.icon} />
						<span className="truncate">{item.label}</span>
					</Link>
				))}
				{ownerId && teams && teams.length > 0 && (
					<>
						<div className="nav-heading">Teams</div>
						{teams.map((team) => (
							<Link
								key={team.key}
								to={`/${team.key}`}
								className="nav-item"
								aria-label={team.name}
								data-selected={
									location.pathname
										.toUpperCase()
										.startsWith("/ISSUE/" + team.key + "-")
										? "true"
										: undefined
								}
							>
								<span className="team-symbol">
									{team.key[0]}
								</span>
								<span className="truncate">{team.name}</span>
								<span className="nav-key">{team.key}</span>
							</Link>
						))}
					</>
				)}
			</div>
			<Link className="nav-item sidebar-docs" to="/docs">
				<Icon name="book" />
				Documentation
			</Link>
			<Link className="nav-item" to="/tokens">
				<Icon name="key" />
				Access tokens
			</Link>
			<div className="profile">
				<Avatar id={me?.id ?? null} />
				<span className="truncate">{me?.name}</span>
				<button
					type="button"
					className="icon-btn"
					title="Sign out"
					aria-label="Sign out"
					onClick={() => void signOut()}
				>
					<Icon name="logout" />
				</button>
			</div>
		</nav>
	);

	return (
		<>
			<aside className="desktop-nav">{navigation}</aside>
			{drawer && <MobileNav>{navigation}</MobileNav>}
			{searching && <SearchDialog dismiss={() => setSearching(false)} />}
		</>
	);
}

function MobileNav(props: { children: ReactNode }) {
	const ref = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		if (!dialog.open) dialog.showModal();
		return () => {
			if (dialog.open) dialog.close();
		};
	}, []);

	return (
		<dialog
			className="drawer"
			ref={ref}
			onClose={() => setDrawerOpen(false)}
			aria-label="Navigation"
			onClick={(event) => {
				if (
					event.target === ref.current ||
					(event.target instanceof Element &&
						event.target.closest("a"))
				) {
					setDrawerOpen(false);
				}
			}}
		>
			{props.children}
		</dialog>
	);
}
