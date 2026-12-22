import type { SyncedIssue } from "@bolt-issues/core/wire";

// These are calendar days, independent of the browser's time zone. Only the
// choice of today's day uses the viewer's local time.
const dayMs = 86_400_000;

export const shortDate = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
});
export const fullTime = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});
export const monthHeadingFormat = new Intl.DateTimeFormat(undefined, {
	month: "long",
	year: "numeric",
	timeZone: "UTC",
});
export const shortUtcDayFormat = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
	timeZone: "UTC",
});
export const weekdayFormat = new Intl.DateTimeFormat(undefined, {
	weekday: "short",
	timeZone: "UTC",
});

export function today(now = new Date()): string {
	return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
		.toISOString()
		.slice(0, 10);
}

export type MonthWindow = {
	month: string;
	weeks: number;
	days: string[];
};

export function monthWindow(anchor: string, offset: number): MonthWindow {
	const date = new Date(anchor);
	const month = Date.UTC(
		date.getUTCFullYear(),
		date.getUTCMonth() + offset,
		1,
	);
	const next = new Date(month);
	next.setUTCMonth(next.getUTCMonth() + 1);
	const start = month - ((new Date(month).getUTCDay() + 6) % 7) * dayMs;
	const weeks = Math.ceil((next.valueOf() - start) / (7 * dayMs));
	return {
		month: new Date(month).toISOString().slice(0, 7),
		weeks,
		days: Array.from({ length: weeks * 7 }, (_, i) =>
			new Date(start + i * dayMs).toISOString().slice(0, 10),
		),
	};
}

export function validDay(value: string | null | undefined): string | null {
	if (!value || !Number.isFinite(Date.parse(value))) return null;
	return new Date(value).toISOString().slice(0, 10) === value ? value : null;
}

export function visibleSpan(
	issue: Pick<SyncedIssue, "startDate" | "dueDate">,
	days: readonly string[],
): { start: number; length: number } | null {
	const startDay = validDay(issue.startDate);
	const dueDay = validDay(issue.dueDate);
	const first = startDay ?? dueDay;
	const last = dueDay ?? startDay;
	if (
		!first ||
		!last ||
		first > last ||
		first > days[days.length - 1]! ||
		last < days[0]!
	) {
		return null;
	}
	const start = Math.max(0, days.indexOf(first));
	const end =
		last > days[days.length - 1]! ? days.length - 1 : days.indexOf(last);
	return { start, length: end - start + 1 };
}

export function weekStarts(days: readonly string[]): string[] {
	return days.filter((_, index) => index % 7 === 0);
}

export function isDayInWeek(
	day: string,
	weekStart: string,
	days: readonly string[],
): boolean {
	const index = days.indexOf(weekStart);
	if (index < 0) return false;
	const weekEnd = days[index + 6];
	return weekEnd !== undefined && weekStart <= day && day <= weekEnd;
}

export function formatMonthHeading(month: string): string {
	return monthHeadingFormat.format(new Date(month + "-01"));
}

export function formatShortUtcDay(day: string): string {
	return shortUtcDayFormat.format(new Date(day));
}

export function formatWeekday(day: string): string {
	return weekdayFormat.format(new Date(day));
}

export function formatShortDate(at: string | Date): string {
	return shortDate.format(typeof at === "string" ? new Date(at) : at);
}

export function formatFullDateTime(at: string | Date): string {
	return fullTime.format(typeof at === "string" ? new Date(at) : at);
}

export function formatIssueDateRange(
	issue: Pick<SyncedIssue, "startDate" | "dueDate">,
): string {
	return (
		[...new Set([validDay(issue.startDate), validDay(issue.dueDate)])]
			.flatMap((day) => (day ? [formatShortUtcDay(day)] : []))
			.join(" – ") || "Unscheduled"
	);
}
