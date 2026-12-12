import { createSignal } from "solid-js";
import { detailOf } from "../api";

/** Keep the same ID when a lost response leaves the outcome unknown. */
export function createMutation() {
	const [pending, setPending] = createSignal(false);
	const [error, setError] = createSignal("");
	let previous: { input: string; id: string } | undefined;
	async function run(
		input: unknown,
		send: (options: {
			headers: { "mutation-id": string };
		}) => Promise<void>,
	) {
		if (pending()) return;
		const json = JSON.stringify(input);
		if (previous?.input !== json)
			previous = { input: json, id: crypto.randomUUID() };
		setPending(true);
		setError("");
		try {
			await send({ headers: { "mutation-id": previous.id } });
			previous = undefined;
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: "Couldn't save. Try again.",
			);
		} finally {
			setPending(false);
		}
	}
	return { run, pending, error };
}

export function saved<T>(response: {
	data: T | null;
	error: { value: unknown } | null;
}): T {
	if (response.error || response.data === null)
		throw new Error(detailOf(response.error));
	return response.data;
}
