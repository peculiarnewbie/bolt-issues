export const problem = (status: number, detail: string) =>
	Response.json(
		{ type: "about:blank", status, detail },
		{ status, headers: { "content-type": "application/problem+json" } },
	);

/** Takes the operations of disabled tools out of `/openapi.json`. */
export async function filterOpenApiSpec(
	response: Response,
	disabledPermissions: readonly string[],
): Promise<Response> {
	const spec = (await response.json()) as {
		paths: Record<string, Record<string, { "x-permission": string }>>;
	};
	for (const [url, methods] of Object.entries(spec.paths)) {
		for (const [method, op] of Object.entries(methods)) {
			if (disabledPermissions.includes(op["x-permission"])) {
				delete methods[method];
			}
		}
		if (!Object.keys(methods).length) delete spec.paths[url];
	}
	return Response.json(spec);
}
