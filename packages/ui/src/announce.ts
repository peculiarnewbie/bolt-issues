/**
 * Says something to screen-reader users without moving focus.
 *
 * The document has one polite and one assertive live region, and every
 * component announces through them. A screen reader announces a *change* to
 * a region it already knows about, so an element that mounts with
 * `role="status"` and its text already inside is often never read; that is
 * why components don't make their own.
 */
export type Priority = "polite" | "assertive";

const HIDDEN =
	"position:fixed;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
const CLEAR_AFTER = 2000;

const regions: Partial<Record<Priority, HTMLElement>> = {};
const timers: Partial<Record<Priority, ReturnType<typeof setTimeout>>> = {};
// What's waiting to be said: everything announced in the same moment
// (three fields failing at once) is read together, not just the last.
const queued: Partial<Record<Priority, string[]>> = {};

function region(priority: Priority) {
	let element = regions[priority];
	if (!element?.isConnected) {
		element = document.createElement("div");
		element.setAttribute("aria-live", priority);
		element.setAttribute("aria-atomic", "true");
		element.setAttribute("data-ui-announcer", priority);
		element.style.cssText = HIDDEN;
		regions[priority] = element;
	}
	// A modal dialog makes everything outside it inert, live regions
	// included, so the regions live inside the newest open one.
	const modals = document.querySelectorAll("dialog:modal");
	const host = modals[modals.length - 1] ?? document.body;
	if (element.parentElement !== host) host.appendChild(element);
	return element;
}

/**
 * Announces `message`: politely by default (after what's being read), or
 * assertively for errors (interrupting it).
 */
export function announce(message: string, priority: Priority = "polite") {
	if (typeof document === "undefined" || !message) return;
	const element = region(priority);
	const waiting = (queued[priority] ??= []);
	if (!waiting.includes(message)) waiting.push(message);
	clearTimeout(timers[priority]);
	// Emptied first, so saying the same thing twice is still a change.
	element.textContent = "";
	timers[priority] = setTimeout(() => {
		element.textContent = waiting.join(" ");
		queued[priority] = [];
		timers[priority] = setTimeout(() => {
			element.textContent = "";
		}, CLEAR_AFTER);
	}, 50);
}
