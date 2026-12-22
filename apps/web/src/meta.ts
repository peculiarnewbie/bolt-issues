import { createSignal } from "solid-js";
import { requestJson, type Meta } from "@bolt-issues/client/api";

const [meta, setMeta] = createSignal<Meta | null>(null);
let inflight: Promise<Meta | null> | null = null;

/** Cached deployment metadata from `/api/v1/meta`. Safe to call repeatedly. */
export { meta };

export async function loadMeta(force = false): Promise<Meta | null> {
	if (!force && meta()) return meta();
	if (!force && inflight) return inflight;
	const task = requestJson<Meta>("/api/v1/meta")
		.then(({ data }) => {
			if (data) setMeta(data);
			return data ?? meta();
		})
		.catch(() => meta())
		.finally(() => {
			if (inflight === task) inflight = null;
		});
	inflight = task;
	return task;
}

export function hasModule(name: string): boolean {
	return meta()?.modules.includes(name) ?? false;
}

export function isGitOnly(current: Meta | null = meta()): boolean {
	if (!current) return false;
	return (
		current.modules.includes("git") && !current.modules.includes("issues")
	);
}
