import type { TeamStore } from "@bolt-issues/client/store";
import {
	activeFilterCount,
	defaults,
	findActiveSavedView,
	groupBy,
	layouts,
	parseSaved,
	PRIORITY,
	VIEW_SCOPES,
	type SavedView,
	type View,
} from "@bolt-issues/client/views";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type FormEvent,
	type Ref,
} from "react";
import { api, saved, useMutation } from "../hooks";
import { Button, Dialog, Field, Notice, SearchField } from "../ui";
import { Icon } from "./chrome";

export function ViewToolbar(props: {
	team: string;
	store: TeamStore;
	view: View;
	change: (patch: Partial<View>) => void;
	inputRef: Ref<HTMLInputElement>;
}) {
	const [menu, setMenu] = useState<"filter" | "display" | undefined>();
	const [dialog, setDialog] = useState(false);
	const [views, setViews] = useState<SavedView[]>([]);
	const [ready, setReady] = useState(false);
	const [loadError, setLoadError] = useState("");
	const mutation = useMutation();
	const documentViewRef = useRef<Record<string, unknown>>({});
	const toolbarRef = useRef<HTMLDivElement>(null);

	const load = useCallback(async () => {
		setLoadError("");
		try {
			const data = saved(await api.getTeamView(props.team));
			documentViewRef.current = data.view ?? {};
			setViews(parseSaved(documentViewRef.current.saved));
			setReady(true);
		} catch {
			setLoadError("Could not load saved views.");
		}
	}, [props.team]);

	useEffect(() => {
		void load();
	}, [load]);

	useEffect(() => {
		const outside = (event: PointerEvent) => {
			const toolbar = toolbarRef.current;
			if (!(
				toolbar &&
				event.target instanceof Element &&
				toolbar.contains(event.target) &&
				event.target.closest(".menu-anchor")
			)) {
				setMenu(undefined);
			}
		};
		const onEscape = (event: KeyboardEvent) => {
			if (
				event.key === "Escape" &&
				menu &&
				!document.querySelector("dialog[open]")
			) {
				toolbarRef.current
					?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')
					?.focus();
				setMenu(undefined);
			}
		};
		document.addEventListener("pointerdown", outside);
		document.addEventListener("keydown", onEscape);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("keydown", onEscape);
		};
	}, [menu]);

	function saveViews(next: SavedView[]) {
		const nextDoc = { ...documentViewRef.current, saved: next };
		void mutation.run(nextDoc, async (options) => {
			const result = saved(
				await api.putTeamView(props.team, nextDoc, options),
			);
			documentViewRef.current = result.view ?? nextDoc;
			setViews(next);
			setDialog(false);
		});
	}

	const active = useMemo(
		() => findActiveSavedView(views, props.view),
		[views, props.view],
	);
	const count = activeFilterCount(props.view);
	const toggle = (which: "display" | "filter") =>
		setMenu((current) => (current === which ? undefined : which));

	function submitSavedView(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const name = String(
			new FormData(event.currentTarget).get("name"),
		).trim();
		if (name) {
			saveViews([
				...views.filter((item) => item.name !== name),
				{ name, view: props.view },
			]);
		}
	}

	return (
		<>
			<div className="views" role="group" aria-label="Issue views">
				{VIEW_SCOPES.map(([scope, name]) => (
					<button
						key={scope}
						type="button"
						aria-pressed={
							!active && props.view.scope === scope
								? "true"
								: "false"
						}
						onClick={() => props.change({ scope })}
					>
						{name}
					</button>
				))}
				{views.map((item) => (
					<button
						key={item.name}
						type="button"
						aria-pressed={active === item ? "true" : "false"}
						onClick={() => props.change(item.view)}
					>
						{item.name}
					</button>
				))}
				{ready && (
					<button
						type="button"
						className="save-view"
						aria-label="Save view"
						title="Save view"
						onClick={() => setDialog(true)}
					>
						<Icon name="plus" />
						<span>Save view</span>
					</button>
				)}
			</div>
			{loadError && (
				<Notice error>
					{loadError}{" "}
					<Button size="small" onClick={() => void load()}>
						Retry
					</Button>
				</Notice>
			)}
			<div className="toolbar" ref={toolbarRef}>
				<SearchField
					label="Search issues"
					placeholder="Search issues (/)"
					value={props.view.query}
					inputRef={props.inputRef}
					onInput={(query) => props.change({ query })}
					onKeyDown={(event) => {
						if (event.key === "Escape") {
							props.change({ query: "" });
							event.currentTarget.blur();
						}
					}}
				/>
				<div className="menu-anchor">
					<Button
						variant="ghost"
						aria-expanded={menu === "filter" ? "true" : "false"}
						onClick={() => toggle("filter")}
					>
						<Icon name="filter" /> Filter
						{count ? ` (${count})` : ""}
					</Button>
					{menu === "filter" && (
						<div
							className="menu stack"
							role="group"
							aria-label="Issue filters"
						>
							<label>
								State
								<select
									value={props.view.state}
									onChange={(event) =>
										props.change({
											state: event.currentTarget.value,
										})
									}
								>
									<option value="">All open states</option>
									{props.store.states
										.filter(
											(state) =>
												state.category !== "done" &&
												state.category !== "canceled",
										)
										.map((state) => (
											<option
												key={state.id}
												value={state.id}
											>
												{state.name}
											</option>
										))}
								</select>
							</label>
							<label>
								Priority
								<select
									value={props.view.priority}
									onChange={(event) =>
										props.change({
											priority: event.currentTarget.value,
										})
									}
								>
									<option value="">Any priority</option>
									{PRIORITY.map((name, index) => (
										<option
											key={name}
											value={String(index)}
										>
											{name}
										</option>
									))}
								</select>
							</label>
							<label>
								Label
								<select
									value={props.view.label}
									onChange={(event) =>
										props.change({
											label: event.currentTarget.value,
										})
									}
								>
									<option value="">Any label</option>
									{props.store.labels.map((label) => (
										<option key={label.id} value={label.id}>
											{label.name}
										</option>
									))}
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
					)}
				</div>
				<div className="menu-anchor display-menu">
					<Button
						variant="ghost"
						aria-expanded={menu === "display" ? "true" : "false"}
						onClick={() => toggle("display")}
					>
						<Icon name="display" /> Display
					</Button>
					{menu === "display" && (
						<div
							className="menu stack"
							role="group"
							aria-label="Display options"
						>
							<div className="layout-options">
								{layouts.map((layout) => (
									<button
										key={layout}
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
								))}
							</div>
							<label>
								Group by
								<select
									disabled={
										props.view.layout === "board" ||
										props.view.layout === "calendar"
									}
									value={groupBy(props.view)}
									onChange={(event) =>
										props.change({
											group: event.currentTarget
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
									onChange={(event) =>
										props.change({
											order: event.currentTarget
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
					)}
				</div>
			</div>
			{dialog && (
				<Dialog
					title="Save view"
					busy={mutation.pending}
					onDismiss={() => setDialog(false)}
				>
					<form className="editor" onSubmit={submitSavedView}>
						<Field
							label="View name"
							name="name"
							required
							autoFocus
							maxLength={50}
							defaultValue={active?.name ?? ""}
							description="Private to you. Reuse a name to update that view."
						/>
						{mutation.error && (
							<Notice error>{mutation.error}</Notice>
						)}
						<div className="actions">
							{active && (
								<Button
									variant="danger"
									disabled={mutation.pending}
									onClick={() =>
										saveViews(
											views.filter((v) => v !== active),
										)
									}
								>
									Remove view
								</Button>
							)}
							<Button
								variant="primary"
								type="submit"
								loading={mutation.pending}
							>
								Save
							</Button>
						</div>
					</form>
				</Dialog>
			)}
		</>
	);
}
