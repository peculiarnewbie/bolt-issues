import type { AnyElysia } from "elysia";
import type { OpDetail } from "./op";

const REQUIRED = [
	"operationId",
	"summary",
	"description",
	"x-permission",
	"x-agent",
] as const;

/**
 * The API's rules, checked over every route of a built app. Returns one
 * line per broken rule; the Worker's tests fail on any.
 *
 * - Every route is declared with `op()`, and operation ids are unique.
 * - A `read` operation is a GET, and a GET is `read` or hidden.
 * - Path, query and body field names are unique within an operation:
 *   agent gateways show them as one flat object.
 */
export function checkContract(app: AnyElysia): string[] {
	const broken: string[] = [];
	const ids = new Map<string, string>();
	for (const route of app.routes) {
		const hooks = route.hooks as Record<string, unknown> | undefined;
		const detail = hooks?.detail as
			(Partial<OpDetail> & { hide?: boolean }) | undefined;
		const where = `${route.method} ${route.path}`;
		if (detail?.hide) continue;
		const missing = REQUIRED.filter((key) => detail?.[key] === undefined);
		if (missing.length > 0 || !detail) {
			broken.push(`${where}: declare it with op() (missing ${missing})`);
			continue;
		}
		if (!hooks?.response)
			broken.push(`${where}: declare a response schema`);
		const id = detail.operationId as string;
		const other = ids.get(id);
		if (other) broken.push(`${where}: operationId ${id} is also ${other}`);
		ids.set(id, where);

		const agent = detail["x-agent"];
		const hidden = typeof agent === "object";
		if (route.method === "GET" && agent !== "read" && !hidden) {
			broken.push(`${where}: a GET must be agent "read"`);
		}
		if (route.method !== "GET" && agent === "read") {
			broken.push(`${where}: a "read" operation must be a GET`);
		}

		const seen = new Map<string, string>();
		for (const part of ["params", "query", "body"] as const) {
			for (const field of fieldsOf(hooks?.[part])) {
				const first = seen.get(field);
				if (first) {
					broken.push(
						`${where}: "${field}" is in both ${first} and ${part}`,
					);
				}
				seen.set(field, part);
			}
		}
	}
	return broken;
}

const fieldsOf = (schema: unknown): string[] =>
	typeof schema === "object" && schema !== null && "properties" in schema
		? Object.keys(schema.properties as object)
		: [];
