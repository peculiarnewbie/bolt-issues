import { Elysia, problem, ValidationError } from "elysia";
import { LeaseHeld, Problem } from "@bolt-issues/core/issues";

type Issue = {
	path: string;
	message: string;
	params?: { additionalProperties?: string[]; requiredProperties?: string[] };
};

/**
 * Validation failures as problem details an agent can act on: which part
 * of the request, which field, and what to send instead. Unknown fields
 * are refused (the Worker runs Elysia with `normalize: false`), so a typo
 * like `assigne` fails loudly instead of being dropped.
 */
export const createProblems = (displayName?: (id: string) => Promise<string>) =>
	new Elysia({ name: "problems" })
		.onError("global", Problem, async ({ error }) => {
			if (error instanceof LeaseHeld) {
				const name = await displayName?.(error.holderId).catch(
					() => undefined,
				);
				const advice =
					error.action === "claim"
						? " Use nextIssue to find available work."
						: "";
				return problem(409, { detail: error.detail(name) + advice });
			}
			return problem(error.status, { detail: error.message });
		})
		.onError("global", ValidationError, ({ error }) => {
			const where =
				typeof error.type === "string" ? error.type : "request";
			const issues = error.all as Issue[];
			return problem(422, {
				detail: explain(where, issues, fieldsOf(error.schema)),
				in: where,
				errors: issues
					.filter((issue) => issue.path !== "root" || !issue.params)
					.map(({ path, message }) => ({ path, message })),
			});
		});

function explain(where: string, issues: Issue[], fields: string[]): string {
	const known = fields.length > 0 ? ` Fields: ${fields.join(", ")}.` : "";
	const unknown = issues.flatMap((i) => i.params?.additionalProperties ?? []);
	if (unknown.length > 0) {
		const names = unknown.map((name) => `"${name}"`).join(", ");
		const verb = unknown.length === 1 ? "isn't a field" : "aren't fields";
		return `${names} ${verb} of the ${where}.${known}`;
	}
	const missing = issues.flatMap((i) => i.params?.requiredProperties ?? []);
	if (missing.length > 0) {
		const names = missing.map((name) => `"${name}"`).join(", ");
		return `The ${where} is missing ${names}.${known}`;
	}
	const first = issues[0];
	if (!first) return `The ${where} isn't valid.`;
	const field = first.path === "root" ? "" : ` field "${first.path}"`;
	return `The ${where}${field} ${first.message}.`;
}

const fieldsOf = (schema: unknown): string[] =>
	typeof schema === "object" && schema !== null && "properties" in schema
		? Object.keys(schema.properties as object)
		: [];

export const problems = createProblems();
