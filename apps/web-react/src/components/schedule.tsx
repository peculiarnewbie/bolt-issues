import "@bolt-issues/client/styles/schedule.css";
import {
	formatIssueDateRange,
	formatMonthHeading,
	formatShortUtcDay,
	formatWeekday,
	isDayInWeek,
	monthWindow,
	today,
	visibleSpan,
	weekStarts,
	type MonthWindow,
} from "@bolt-issues/client/dates";
import type { TeamStore } from "@bolt-issues/client/store";
import {
	flattenGroupRows,
	groupIssuesByDay,
	type Group,
	type View,
} from "@bolt-issues/client/views";
import { useMemo, useState, type CSSProperties } from "react";
import { Link } from "../router";
import { Button, Dialog } from "../ui";
import { Icon } from "./chrome";
import { StateGlyph } from "./glyphs";
import { VirtualList } from "./virtual-list";

type ScheduleProps = {
	team: string;
	store: TeamStore;
	groups: Group[];
	view: View;
	change: (patch: Partial<View>) => void;
};

type WindowProps = ScheduleProps & {
	period: MonthWindow;
	today: string;
};

export function Schedule(props: ScheduleProps) {
	const now = useMemo(() => today(), []);
	const [offset, setOffset] = useState(0);
	const period = useMemo(() => monthWindow(now, offset), [now, offset]);
	const isCalendar = props.view.layout === "calendar";

	return (
		<div className="schedule">
			<div className="flow schedule-tools">
				<button
					type="button"
					className="icon-btn"
					aria-label="Previous month"
					onClick={() => setOffset((v) => v - 1)}
				>
					<Icon name="chevron" />
				</button>
				<h2>{formatMonthHeading(period.month)}</h2>
				<button
					type="button"
					className="icon-btn"
					aria-label="Next month"
					onClick={() => setOffset((v) => v + 1)}
				>
					<Icon name="chevron" />
				</button>
				<Button size="small" onClick={() => setOffset(0)}>
					Today
				</Button>
				{isCalendar && (
					<select
						aria-label="Place issues by"
						value={props.view.placeBy}
						onChange={(event) =>
							props.change({
								placeBy: event.currentTarget
									.value as View["placeBy"],
							})
						}
					>
						<option value="dueDate">Due date</option>
						<option value="startDate">Start date</option>
						<option value="createdAt">Creation date</option>
					</select>
				)}
			</div>
			{isCalendar ? (
				<Calendar {...props} today={now} period={period} />
			) : (
				<Timeline {...props} today={now} period={period} />
			)}
		</div>
	);
}

function Calendar(props: WindowProps) {
	const byDay = useMemo(
		() => groupIssuesByDay(props.store, props.groups, props.view.placeBy),
		[props.store, props.groups, props.view.placeBy],
	);
	const [selected, setSelected] = useState<string | undefined>();
	const missingLabel =
		props.view.placeBy === "startDate" ? "No start date" : "No due date";

	function renderChip(id: string) {
		const row = props.store.byId[id];
		if (!row) return null;
		const state = props.store.states.find((s) => s.id === row.stateId);
		return (
			<Link
				key={id}
				className="date-chip"
				to={`/issue/${props.team}-${row.number}`}
				title={row.title}
			>
				{state && <StateGlyph category={state.category} />}
				<span className="truncate">{row.title}</span>
			</Link>
		);
	}

	const unscheduled = byDay.get("") ?? [];

	return (
		<>
			<div className="schedule-scroll">
				<div className="calendar">
					{props.period.days.slice(0, 7).map((day) => (
						<div key={`head-${day}`} className="day-name">
							{formatWeekday(day)}
						</div>
					))}
					{props.period.days.map((day) => {
						const ids = byDay.get(day) ?? [];
						return (
							<div
								key={day}
								className={
									day.startsWith(props.period.month)
										? "day"
										: "day other-month"
								}
							>
								<span
									className={
										day === props.today ? "today" : ""
									}
								>
									{Number(day.slice(-2))}
								</span>
								{ids.slice(0, 2).map(renderChip)}
								{ids.length > 2 && (
									<button
										type="button"
										className="text-link"
										onClick={() => setSelected(day)}
									>
										+{ids.length - 2} more
									</button>
								)}
							</div>
						);
					})}
				</div>
			</div>
			{unscheduled.length > 0 && (
				<div>
					<Button
						variant="ghost"
						size="small"
						onClick={() => setSelected("")}
					>
						{missingLabel} ({unscheduled.length})
					</Button>
				</div>
			)}
			{selected !== undefined && (
				<Dialog
					title={
						selected ? formatShortUtcDay(selected) : missingLabel
					}
					onDismiss={() => setSelected(undefined)}
				>
					<div className="day-results">
						<VirtualList
							items={byDay.get(selected) ?? []}
							rowHeight={30}
						>
							{renderChip}
						</VirtualList>
					</div>
				</Dialog>
			)}
		</>
	);
}

function Timeline(props: WindowProps) {
	const rows = useMemo(() => flattenGroupRows(props.groups), [props.groups]);
	const weeks = useMemo(
		() => weekStarts(props.period.days),
		[props.period.days],
	);
	const timelineStyle = {
		"--weeks": String(props.period.weeks),
	} as CSSProperties;

	return (
		<div className="schedule-scroll">
			<div className="timeline" style={timelineStyle}>
				<div className="timeline-row timeline-head">
					<span>Issue</span>
					<div className="weeks">
						{weeks.map((week) => (
							<span
								key={week}
								className={
									isDayInWeek(
										props.today,
										week,
										props.period.days,
									)
										? "this-week"
										: ""
								}
							>
								{formatShortUtcDay(week)}
							</span>
						))}
					</div>
				</div>
				<VirtualList items={rows} rowHeight={36}>
					{(id) => {
						if (id.startsWith("group:")) {
							const group = props.groups.find(
								(g) => g.key === id.slice(6),
							);
							return (
								<div className="issue-group">{group?.name}</div>
							);
						}
						const issue = props.store.byId[id];
						if (!issue) return null;
						const span = visibleSpan(issue, props.period.days);
						const range = formatIssueDateRange(issue);
						const state = props.store.states.find(
							(s) => s.id === issue.stateId,
						);
						return (
							<Link
								className="timeline-row"
								to={`/issue/${props.team}-${issue.number}`}
								title={`${issue.title} · ${range}`}
							>
								<span className="inline">
									<span className="code">
										{props.team}-{issue.number}
									</span>
									<span className="truncate">
										{issue.title}
									</span>
								</span>
								<span className="track">
									{span ? (
										<span
											className={`bar ${state?.category ?? ""}`}
											style={{
												marginLeft: `${(100 * span.start) / props.period.days.length}%`,
												width: `${(100 * span.length) / props.period.days.length}%`,
											}}
											aria-label={range}
										>
											{span.length >= 6 ? range : ""}
										</span>
									) : (
										<span className="quiet">{range}</span>
									)}
								</span>
							</Link>
						);
					}}
				</VirtualList>
			</div>
		</div>
	);
}
