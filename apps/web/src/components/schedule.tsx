import "./schedule.css";
import { Link } from "@tanstack/solid-router";
import { Button, Dialog } from "@bolt-issues/ui";
import type { TeamCache } from "@bolt-issues/client";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Icon } from "./chrome";
import { StateGlyph } from "./glyphs";
import { monthWindow, today, validDay, visibleSpan } from "./dates";
import type { Group, View } from "./issue-rows";
import { VirtualList } from "./virtual-list";

const heading = new Intl.DateTimeFormat(undefined, {
	month: "long",
	year: "numeric",
	timeZone: "UTC",
});
const short = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
	timeZone: "UTC",
});
const weekday = new Intl.DateTimeFormat(undefined, {
	weekday: "short",
	timeZone: "UTC",
});
type ScheduleProps = {
	cache: TeamCache;
	groups: Group[];
	view: View;
	change: (patch: Partial<View>) => void;
};
type WindowProps = ScheduleProps & {
	period: ReturnType<typeof monthWindow>;
	today: string;
};

export function Schedule(props: ScheduleProps) {
	const now = today();
	const [offset, setOffset] = createSignal(0);
	const period = createMemo(() => monthWindow(now, offset()));
	const calendar = () => props.view.layout === "calendar";
	return (
		<div class="schedule">
			<div class="flow schedule-tools">
				<button
					class="icon-btn"
					aria-label="Previous month"
					onClick={() => setOffset((v) => v - 1)}
				>
					<Icon name="chevron" />
				</button>
				<h2>{heading.format(new Date(period().month + "-01"))}</h2>
				<button
					class="icon-btn"
					aria-label="Next month"
					onClick={() => setOffset((v) => v + 1)}
				>
					<Icon name="chevron" />
				</button>
				<Button size="small" onClick={() => setOffset(0)}>
					Today
				</Button>
				<Show when={calendar()}>
					<select
						aria-label="Place issues by"
						value={props.view.placeBy}
						onChange={(e) =>
							props.change({
								placeBy: e.currentTarget
									.value as View["placeBy"],
							})
						}
					>
						<option value="dueDate">Due date</option>
						<option value="startDate">Start date</option>
						<option value="createdAt">Creation date</option>
					</select>
				</Show>
			</div>
			<Show
				when={calendar()}
				fallback={<Timeline {...props} today={now} period={period()} />}
			>
				<Calendar {...props} today={now} period={period()} />
			</Show>
		</div>
	);
}

function Calendar(props: WindowProps) {
	const store = props.cache.store;
	const byDay = createMemo(() => {
		const map = new Map<string, string[]>();
		for (const group of props.groups)
			for (const id of group.ids) {
				const value = store.byId[id]?.[props.view.placeBy];
				const day =
					(value && props.view.placeBy === "createdAt"
						? today(new Date(value))
						: validDay(value)) ?? "";
				const items = map.get(day);
				if (items) items.push(id);
				else map.set(day, [id]);
			}
		return map;
	});
	const [selected, select] = createSignal<string>();
	const missing = () =>
		props.view.placeBy === "startDate" ? "No start date" : "No due date";
	function chip(id: string) {
		const issue = () => store.byId[id];
		return (
			<Show when={issue()}>
				{(row) => (
					<Link
						class="date-chip"
						to="/issue/$key"
						params={{ key: props.cache.team + "-" + row().number }}
						title={row().title}
					>
						<Show
							when={store.states.find(
								(s) => s.id === row().stateId,
							)}
						>
							{(s) => <StateGlyph category={s().category} />}
						</Show>
						<span class="truncate">{row().title}</span>
					</Link>
				)}
			</Show>
		);
	}
	return (
		<>
			<div class="schedule-scroll">
				<div class="calendar">
					<For each={props.period.days.slice(0, 7)}>
						{(day) => (
							<div class="day-name">
								{weekday.format(new Date(day))}
							</div>
						)}
					</For>
					<For each={props.period.days}>
						{(day) => {
							const ids = () => byDay().get(day) ?? [];
							return (
								<div
									class={
										day.startsWith(props.period.month)
											? "day"
											: "day other-month"
									}
								>
									<span
										class={
											day === props.today ? "today" : ""
										}
									>
										{Number(day.slice(-2))}
									</span>
									<For each={ids().slice(0, 2)}>{chip}</For>
									<Show when={ids().length > 2}>
										<button
											class="text-link"
											onClick={() => select(day)}
										>
											+{ids().length - 2} more
										</button>
									</Show>
								</div>
							);
						}}
					</For>
				</div>
			</div>
			<Show when={byDay().get("")?.length}>
				<div>
					<Button
						variant="ghost"
						size="small"
						onClick={() => select("")}
					>
						{missing()} ({byDay().get("")?.length})
					</Button>
				</div>
			</Show>
			<Show when={selected() !== undefined}>
				<Dialog
					title={
						selected()
							? short.format(new Date(selected()!))
							: missing()
					}
					onDismiss={() => select(undefined)}
				>
					<div class="day-results">
						<VirtualList
							items={byDay().get(selected()!) ?? []}
							rowHeight={30}
						>
							{chip}
						</VirtualList>
					</div>
				</Dialog>
			</Show>
		</>
	);
}
function Timeline(props: WindowProps) {
	const store = props.cache.store;
	const rows = createMemo(() =>
		props.groups.flatMap((g) =>
			g.key === "all" ? g.ids : ["group:" + g.key, ...g.ids],
		),
	);
	const weeks = () => props.period.days.filter((_, i) => i % 7 === 0);
	return (
		<div class="schedule-scroll">
			<div
				class="timeline"
				style={{ "--weeks": String(props.period.weeks) }}
			>
				<div class="timeline-row timeline-head">
					<span>Issue</span>
					<div class="weeks">
						<For each={weeks()}>
							{(week) => (
								<span
									class={
										week <= props.today &&
										props.today <=
											props.period.days[
												props.period.days.indexOf(
													week,
												) + 6
											]!
											? "this-week"
											: ""
									}
								>
									{short.format(new Date(week))}
								</span>
							)}
						</For>
					</div>
				</div>
				<VirtualList items={rows()} rowHeight={36}>
					{(id) => {
						if (id.startsWith("group:"))
							return (
								<div class="issue-group">
									{
										props.groups.find(
											(g) => g.key === id.slice(6),
										)?.name
									}
								</div>
							);
						const row = () => store.byId[id];
						const span = createMemo(() =>
							row()
								? visibleSpan(row()!, props.period.days)
								: null,
						);
						const range = () =>
							[
								...new Set([
									validDay(row()?.startDate),
									validDay(row()?.dueDate),
								]),
							]
								.flatMap((d) =>
									d ? [short.format(new Date(d))] : [],
								)
								.join(" – ") || "Unscheduled";
						return (
							<Show when={row()}>
								{(issue) => (
									<Link
										class="timeline-row"
										to="/issue/$key"
										params={{
											key:
												props.cache.team +
												"-" +
												issue().number,
										}}
										title={issue().title + " · " + range()}
									>
										<span class="inline">
											<span class="code">
												{props.cache.team}-
												{issue().number}
											</span>
											<span class="truncate">
												{issue().title}
											</span>
										</span>
										<span class="track">
											<Show
												when={span()}
												fallback={
													<span class="quiet">
														{range()}
													</span>
												}
											>
												{(bar) => (
													<span
														class={
															"bar " +
															store.states.find(
																(s) =>
																	s.id ===
																	issue()
																		.stateId,
															)?.category
														}
														style={{
															"margin-left":
																(100 *
																	bar()
																		.start) /
																	props.period
																		.days
																		.length +
																"%",
															width:
																(100 *
																	bar()
																		.length) /
																	props.period
																		.days
																		.length +
																"%",
														}}
														aria-label={range()}
													>
														{bar().length >= 6
															? range()
															: ""}
													</span>
												)}
											</Show>
										</span>
									</Link>
								)}
							</Show>
						);
					}}
				</VirtualList>
			</div>
		</div>
	);
}
