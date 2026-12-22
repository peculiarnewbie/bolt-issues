import { createSignal } from "solid-js";
import { createMutationController, saved } from "@bolt-issues/client/api";

export { saved };

/** Keep the same ID when a lost response leaves the outcome unknown. */
export function createMutation() {
	const controller = createMutationController();
	const [pending, setPending] = createSignal(
		controller.getSnapshot().pending,
	);
	const [error, setError] = createSignal(controller.getSnapshot().error);
	controller.subscribe(() => {
		const snap = controller.getSnapshot();
		setPending(snap.pending);
		setError(snap.error);
	});
	return { run: controller.run, pending, error };
}
