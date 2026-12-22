/**
 * A request the domain refuses, with the HTTP status the API answers and a
 * message that tells the caller what to do instead. The API turns it into
 * problem details.
 */
export class Problem extends Error {
	override readonly name = "Problem";
	constructor(
		readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503,
		message: string,
	) {
		super(message);
	}
}

export const notFound = (message: string) => new Problem(404, message);
export const conflict = (message: string) => new Problem(409, message);
export const invalid = (message: string) => new Problem(422, message);
