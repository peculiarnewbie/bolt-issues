import { parseKey } from "@kuau/core/wire";
import { Link, useLocation } from "@tanstack/solid-router";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { Button, Dialog, Notice, SearchField } from "@kuau/ui";
import { guideLink } from "../../../guides";
import { api, detailOf } from "../api";
import { loadDirectory, loadPeople, teams } from "../directory";
import { hasModule, home, loadMeta, meta } from "../meta";
import { me, signOut } from "../session";
import { Avatar, drawer, Icon, setDrawer, ToggleNavigation } from "./chrome";

const PAGE_SIZE = 25;
const findIssues = (search: string, offset: number) =>
	api.issues.get({
		query: { search, closed: true, limit: PAGE_SIZE + 1, offset },
	});
type Results = NonNullable<Awaited<ReturnType<typeof findIssues>>["data"]>;

function Search(props: { dismiss: () => void }) {
	const [input, setInput] = createSignal("");
	const [results, setResults] = createSignal<Results>([]);
	const [message, setMessage] = createSignal("");
	const [offset, setOffset] = createSignal(0);
	const key = () =>
		parseKey(input().trim()) ? input().trim().toUpperCase() : null;
	createEffect(
		() => ({ search: input().trim(), start: offset() }),
		({ search, start }) => {
			setResults([]);
			setMessage("");
			if (!search || key()) return;
			setMessage("Searching…");
			let active = true;
			const timer = setTimeout(async () => {
				try {
					const { data, error } = await findIssues(search, start);
					if (active) {
						setResults(data ?? []);
						setMessage(
							!data
								? detailOf(error)
								: data.length
									? ""
									: "No matching issues.",
						);
					}
				} catch {
					if (active) setMessage("Search unavailable. Try again.");
				}
			}, 180);
			return () => {
				active = false;
				clearTimeout(timer);
			};
		},
	);
	return (
		<Dialog title="Search issues" onDismiss={props.dismiss}>
			<div
				class="stack search-dialog"
				onKeyDown={(e) => {
					if (
						e.key === "Enter" &&
						e.target instanceof HTMLInputElement
					)
						e.currentTarget.querySelector("a")?.click();
				}}
			>
				<SearchField
					label="Issue title or key"
					autofocus
					maxlength={200}
					value={input()}
					onInput={(text) => {
						setOffset(0);
						setInput(text);
					}}
				/>
				<Show when={key()}>
					{(k) => (
						<Link
							class="nav-item"
							to="/issue/$key"
							params={{ key: k() }}
							onClick={props.dismiss}
						>
							Open {k()}
						</Link>
					)}
				</Show>
				<Show when={message()}>
					<Notice>{message()}</Notice>
				</Show>
				<Show when={offset() > 0 || results().length > PAGE_SIZE}>
					<div class="inline">
						<Button
							size="small"
							disabled={!offset()}
							onClick={() => setOffset(offset() - PAGE_SIZE)}
						>
							Previous
						</Button>
						<Show when={results().length}>
							<span class="quiet" aria-live="polite">
								Page {offset() / PAGE_SIZE + 1}
							</span>
						</Show>
						<Button
							size="small"
							disabled={results().length <= PAGE_SIZE}
							onClick={() => setOffset(offset() + PAGE_SIZE)}
						>
							Next
						</Button>
					</div>
				</Show>
				<For each={results().slice(0, PAGE_SIZE)}>
					{(row) => (
						<Link
							class="nav-item"
							to="/issue/$key"
							params={{ key: row.key }}
							onClick={props.dismiss}
						>
							<span class="code">{row.key}</span>
							<span class="truncate">{row.title}</span>
						</Link>
					)}
				</For>
			</div>
		</Dialog>
	);
}

export function Sidebar() {
	const [searching, setSearching] = createSignal(false);
	const location = useLocation();
	const gitEnabled = () =>
		hasModule("git") && !!me()?.permissions.includes("repos.read");
	const mediaEnabled = () =>
		hasModule("media") && !!me()?.permissions.includes("media.read");
	const appsEnabled = () =>
		hasModule("apps") && !!me()?.permissions.includes("apps.read");
	const issuesEnabled = () => {
		const info = meta();
		const allowed = !!me()?.permissions.includes("issues.read");
		if (!allowed) return false;
		if (!info) return true;
		return info.modules.includes("issues");
	};
	const owner = () => (issuesEnabled() ? me()?.id : undefined);
	onSettled(() => {
		void loadMeta();
	});
	createEffect(
		() => ({
			id: me()?.id,
			issues: issuesEnabled(),
			others: gitEnabled() || mediaEnabled() || appsEnabled(),
		}),
		({ id, issues, others }) => {
			if (!id) return;
			if (issues) loadDirectory(id);
			else if (others) loadPeople(id);
		},
	);
	createEffect(
		() => location().pathname,
		() => {
			setDrawer(false);
		},
	);
	onSettled(() => {
		function key(event: KeyboardEvent) {
			if (
				(event.metaKey || event.ctrlKey) &&
				event.key.toLowerCase() === "k" &&
				owner() &&
				!document.querySelector("dialog[open]")
			) {
				event.preventDefault();
				setSearching(true);
			}
		}
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	});
	const navigation = () => (
		<nav aria-label="Workspace" class="workspace-nav">
			<div class="brand-row">
				<Link to={home()?.to ?? "/"} class="brand">
					<span class="mark" aria-hidden="true" /> Kuau
				</Link>
				<ToggleNavigation />
			</div>
			<Show when={owner()}>
				<button
					type="button"
					class="global-search"
					onClick={() => {
						setDrawer(false);
						setSearching(true);
					}}
				>
					<Icon name="search" />
					Search
					<kbd>
						{navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl"} K
					</kbd>
				</button>
			</Show>
			<div class="nav-links">
				<Show
					when={
						owner() ||
						gitEnabled() ||
						mediaEnabled() ||
						appsEnabled()
					}
				>
					<div class="nav-heading">Workspace</div>
				</Show>
				<Show when={owner()}>
					<Link
						to="/"
						class="nav-item"
						activeOptions={{ exact: true }}
					>
						<Icon name="teams" />
						All teams
					</Link>
				</Show>
				<Show when={gitEnabled()}>
					<Link
						to="/repos"
						class="nav-item"
						data-selected={
							location().pathname.startsWith("/repos")
								? "true"
								: undefined
						}
					>
						<Icon name="repo" />
						Repos
					</Link>
				</Show>
				<Show when={appsEnabled()}>
					<Link
						to="/apps"
						class="nav-item"
						data-selected={
							location().pathname.startsWith("/apps")
								? "true"
								: undefined
						}
					>
						<Icon name="apps" />
						Apps
					</Link>
				</Show>
				<Show when={mediaEnabled()}>
					<Link to="/media" class="nav-item">
						<Icon name="image" />
						Media
					</Link>
				</Show>
				<Show when={owner() && teams()?.length}>
					<div class="nav-heading">Teams</div>
					<For each={teams()}>
						{(team) => (
							<Link
								to="/$team"
								params={{ team: team.key }}
								class="nav-item"
								aria-label={team.name}
								data-selected={
									location()
										.pathname.toUpperCase()
										.startsWith("/ISSUE/" + team.key + "-")
										? "true"
										: undefined
								}
							>
								<span class="team-symbol">{team.key[0]}</span>
								<span class="truncate">{team.name}</span>
								<span class="nav-key">{team.key}</span>
							</Link>
						)}
					</For>
				</Show>
			</div>
			<a class="nav-item sidebar-docs" href={guideLink("start")}>
				<Icon name="book" />
				Documentation
			</a>
			<Link class="nav-item" to="/tokens">
				<Icon name="key" />
				Access tokens
			</Link>
			<div class="profile">
				<Avatar id={me()?.id ?? null} />
				<span class="truncate">{me()?.name}</span>
				<button
					class="icon-btn"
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
			<aside class="desktop-nav">{navigation()}</aside>
			<Show when={drawer()}>
				<MobileNav>{navigation()}</MobileNav>
			</Show>
			<Show when={searching()}>
				<Search dismiss={() => setSearching(false)} />
			</Show>
		</>
	);
}

function MobileNav(props: { children: import("@solidjs/web").JSX.Element }) {
	let nav!: HTMLDialogElement;
	onSettled(() => {
		nav.showModal();
		return () => nav.close();
	});
	return (
		<dialog
			class="drawer"
			ref={nav}
			onClose={() => setDrawer(false)}
			aria-label="Navigation"
			onClick={(e) => {
				if (
					e.target === nav ||
					(e.target instanceof Element && e.target.closest("a"))
				)
					setDrawer(false);
			}}
		>
			{props.children}
		</dialog>
	);
}
