/** The value of cookie `name` in a request, or null. */
export function readCookie(request: Request, name: string): string | null {
	const header = request.headers.get("cookie");
	if (!header) return null;
	for (const part of header.split(";")) {
		const at = part.indexOf("=");
		if (at > 0 && part.slice(0, at).trim() === name) {
			return part.slice(at + 1).trim();
		}
	}
	return null;
}

/**
 * A cookie's name for a request's origin. Over HTTPS it takes the
 * `__Host-` prefix, which browsers only accept as Secure, host-only and
 * for the whole site; plain-HTTP localhost can't use it.
 */
export const cookieName = (request: Request, name: string) =>
	new URL(request.url).protocol === "https:" ? `__Host-${name}` : name;

/**
 * A `Set-Cookie` value: HttpOnly, path /, SameSite=Lax, and Secure over
 * HTTPS. `maxAge` 0 deletes it.
 */
export function setCookie(
	request: Request,
	name: string,
	value: string,
	maxAge: number,
): string {
	const secure = new URL(request.url).protocol === "https:";
	return [
		`${cookieName(request, name)}=${value}`,
		"Path=/",
		`Max-Age=${maxAge}`,
		"HttpOnly",
		"SameSite=Lax",
		...(secure ? ["Secure"] : []),
	].join("; ");
}
