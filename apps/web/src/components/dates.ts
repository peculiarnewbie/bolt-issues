import type { SyncedIssue } from "@bolt-issues/core/wire";

// These are calendar days, independent of the browser's time zone. Only the
// choice of today's day uses the viewer's local time.
const dayMs = 86_400_000;
export function today(now = new Date()) {
	return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
		.toISOString()
		.slice(0, 10);
}

export function monthWindow(anchor: string, offset: number) {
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

export function validDay(value: string | null | undefined) {
	if (!value || !Number.isFinite(Date.parse(value))) return null;
	return new Date(value).toISOString().slice(0, 10) === value ? value : null;
}
export function visibleSpan(
	issue: Pick<SyncedIssue, "startDate" | "dueDate">,
	days: string[],
) {
	const startDay = validDay(issue.startDate),
		dueDay = validDay(issue.dueDate);
	const first = startDay ?? dueDay;
	const last = dueDay ?? startDay;
	if (
		!first ||
		!last ||
		first > last ||
		first > days[days.length - 1]! ||
		last < days[0]!
	)
		return null;
	const start = Math.max(0, days.indexOf(first));
	const end =
		last > days[days.length - 1]! ? days.length - 1 : days.indexOf(last);
	return { start, length: end - start + 1 };
}
