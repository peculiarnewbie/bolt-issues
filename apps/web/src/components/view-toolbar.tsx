import { Button, Dialog, Field, Notice, SearchField } from "@bolt-issues/ui";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import type { TeamCache } from "@bolt-issues/client";
import { api } from "../api";
import { Icon } from "./chrome";
import {
	defaults,
	groupBy,
	layouts,
	parseSaved,
	PRIORITY,
	type SavedView,
	type View,
} from "./issue-rows";
import { createMutation, saved } from "./mutation";

const scopes = [
	["open", "All issues"],
	["mine", "Assigned to me"],
	["ready", "Agent-ready"],
] as const;
export function ViewToolbar(props: {
	cache: TeamCache;
	view: View;
	change: (patch: Partial<View>) => void;
	input: (node: HTMLInputElement) => void;
}) {
	const [menu, setMenu] = createSignal<"filter" | "display">();
	const [dialog, setDialog] = createSignal(false);
	const [views, setViews] = createSignal<SavedView[]>([]);
	const [ready, setReady] = createSignal(false);
	const [loadError, setLoadError] = createSignal("");
	const mutation = createMutation();
	const endpoint = api.teams({ team: props.cache.team }).view;
	let documentView: Record<string, unknown> = {};
	let toolbar!: HTMLDivElement;
	async function load() {
		setLoadError("");
		try {
			const data = saved(await endpoint.get());
			documentView = data.view ?? {};
			setViews(parseSaved(documentView.saved));
			setReady(true);
		} catch {
			setLoadError("Could not load saved views.");
		}
	}
	onSettled(() => {
		void load();
		const outside = (e: PointerEvent) => {
			if (!(
				e.target instanceof Element &&
				toolbar.contains(e.target) &&
				e.target.closest(".menu-anchor")
			))
				setMenu(undefined);
		};
		function close(e: KeyboardEvent) {
			if (
				e.key === "Escape" &&
				menu() &&
				!document.querySelector("dialog[open]")
			) {
				toolbar
					.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
					?.focus();
				setMenu(undefined);
			}
		}
		document.addEventListener("pointerdown", outside);
		document.addEventListener("keydown", close);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("keydown", close);
		};
	});
	function save(next: SavedView[]) {
		const view = { ...documentView, saved: next };
		void mutation.run(view, async (options) => {
			documentView =
				saved(await endpoint.put({ view }, options)).view ?? view;
			setViews(next);
			setDialog(false);
		});
	}
	const active = createMemo(() =>
		views().find((item) =>
			Object.keys(defaults).every(
				(k) =>
					item.view[k as keyof View] === props.view[k as keyof View],
			),
		),
	);
	const count = () =>
		[props.view.state, props.view.priority, props.view.label].filter(
			Boolean,
		).length;
	const toggle = (which: "display" | "filter") =>
		setMenu((m) => (m === which ? undefined : which));
	return (
		<>
			<div class="views" role="group" aria-label="Issue views">
				<For each={scopes}>
					{([scope, name]) => (
						<button
							type="button"
							aria-pressed={
								!active() && props.view.scope === scope
									? "true"
									: "false"
							}
							onClick={() => props.change({ scope })}
						>
							{name}
						</button>
					)}
				</For>
				<For each={views()}>
					{(item) => (
						<button
							type="button"
							aria-pressed={active() === item ? "true" : "false"}
							onClick={() => props.change(item.view)}
						>
							{item.name}
						</button>
					)}
				</For>
				<Show when={ready()}>
					<button
						type="button"
						class="save-view"
						aria-label="Save view"
						title="Save view"
						onClick={() => setDialog(true)}
					>
						<Icon name="plus" />
						<span>Save view</span>
					</button>
				</Show>
			</div>
			<Show when={loadError()}>
				<Notice error>
					{loadError()}{" "}
					<Button size="small" onClick={load}>
						Retry
					</Button>
				</Notice>
			</Show>
			<div class="toolbar" ref={toolbar}>
				<SearchField
					label="Search issues"
					placeholder="Search issues (/)"
					value={props.view.query}
					ref={props.input}
					onInput={(query) => props.change({ query })}
					onKeyDown={(e) => {
						if (e.key === "Escape") {
							props.change({ query: "" });
							e.currentTarget.blur();
						}
					}}
				/>
				<div class="menu-anchor">
					<Button
						variant="ghost"
						aria-expanded={menu() === "filter" ? "true" : "false"}
						onClick={() => toggle("filter")}
					>
						<Icon name="filter" /> Filter
						{count() ? " (" + count() + ")" : ""}
					</Button>
					<Show when={menu() === "filter"}>
						<div
							class="menu stack"
							role="group"
							aria-label="Issue filters"
						>
							<label>
								State
								<select
									value={props.view.state}
									onChange={(e) =>
										props.change({
											state: e.currentTarget.value,
										})
									}
								>
									<option value="">All open states</option>
									<For
										each={props.cache.store.states.filter(
											(s) =>
												!["done", "canceled"].includes(
													s.category,
												),
										)}
									>
										{(s) => (
											<option value={s.id}>
												{s.name}
											</option>
										)}
									</For>
								</select>
							</label>
							<label>
								Priority
								<select
									value={props.view.priority}
									onChange={(e) =>
										props.change({
											priority: e.currentTarget.value,
										})
									}
								>
									<option value="">Any priority</option>
									<For each={PRIORITY}>
										{(name, i) => (
											<option value={i()}>{name}</option>
										)}
									</For>
								</select>
							</label>
							<label>
								Label
								<select
									value={props.view.label}
									onChange={(e) =>
										props.change({
											label: e.currentTarget.value,
										})
									}
								>
									<option value="">Any label</option>
									<For each={props.cache.store.labels}>
										{(l) => (
											<option value={l.id}>
												{l.name}
											</option>
										)}
									</For>
								</select>
							</label>
							<Button
								onClick={() => {
									props.change({
										state: "",
										priority: "",
										label: "",
									});
									setMenu(undefined);
								}}
							>
								Clear filters
							</Button>
						</div>
					</Show>
				</div>
				<div class="menu-anchor display-menu">
					<Button
						variant="ghost"
						aria-expanded={menu() === "display" ? "true" : "false"}
						onClick={() => toggle("display")}
					>
						<Icon name="display" /> Display
					</Button>
					<Show when={menu() === "display"}>
						<div
							class="menu stack"
							role="group"
							aria-label="Display options"
						>
							<div class="layout-options">
								<For each={layouts}>
									{(layout) => (
										<button
											type="button"
											aria-pressed={
												props.view.layout === layout
													? "true"
													: "false"
											}
											onClick={() => {
												props.change({ layout });
												setMenu(undefined);
											}}
										>
											<Icon name={layout} />
											{layout[0]!.toUpperCase() +
												layout.slice(1)}
										</button>
									)}
								</For>
							</div>
							<label>
								Group by
								<select
									disabled={
										props.view.layout === "board" ||
										props.view.layout === "calendar"
									}
									value={groupBy(props.view)}
									onChange={(e) =>
										props.change({
											group: e.currentTarget
												.value as View["group"],
										})
									}
								>
									<option value="state">State</option>
									<option value="priority">Priority</option>
									<option value="none">None</option>
								</select>
							</label>
							<label>
								Order by
								<select
									value={props.view.order}
									onChange={(e) =>
										props.change({
											order: e.currentTarget
												.value as View["order"],
										})
									}
								>
									<option value="priority">Priority</option>
									<option value="updated">
										Last updated
									</option>
									<option value="created">Newest</option>
									<option value="title">Title</option>
								</select>
							</label>
							<Button
								variant="ghost"
								onClick={() => {
									props.change(defaults);
									setMenu(undefined);
								}}
							>
								Reset view
							</Button>
						</div>
					</Show>
				</div>
			</div>
			<Show when={dialog()}>
				<Dialog
					title="Save view"
					busy={mutation.pending()}
					onDismiss={() => setDialog(false)}
				>
					<form
						class="editor"
						onSubmit={(e) => {
							e.preventDefault();
							const name = String(
								new FormData(e.currentTarget).get("name"),
							).trim();
							if (name)
								save([
									...views().filter((v) => v.name !== name),
									{ name, view: props.view },
								]);
						}}
					>
						<Field
							label="View name"
							name="name"
							required
							autofocus
							maxlength={50}
							value={active()?.name ?? ""}
							description="Private to you. Reuse a name to update that view."
						/>
						<Show when={mutation.error()}>
							<Notice error>{mutation.error()}</Notice>
						</Show>
						<div class="actions">
							<Show when={active()}>
								{(item) => (
									<Button
										variant="danger"
										disabled={mutation.pending()}
										onClick={() =>
											save(
												views().filter(
													(v) => v !== item(),
												),
											)
										}
									>
										Remove view
									</Button>
								)}
							</Show>
							<Button
								variant="primary"
								type="submit"
								loading={mutation.pending()}
							>
								Save
							</Button>
						</div>
					</form>
				</Dialog>
			</Show>
		</>
	);
}
