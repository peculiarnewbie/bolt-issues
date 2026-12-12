/** Public identifiers only. A service's client secret stays with that caller. */
export type AccessPolicy = {
	hostname: string;
	issuer: string;
	audience: string;
	ownerEmail: string;
	readers: string[];
};

export function accessPolicy(input: unknown): AccessPolicy {
	const p = input as Partial<AccessPolicy> | null;
	if (
		!p ||
		typeof p.hostname !== "string" ||
		!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(p.hostname) ||
		typeof p.issuer !== "string" ||
		!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(p.issuer) ||
		typeof p.audience !== "string" ||
		!/^[a-f0-9]{64}$/.test(p.audience) ||
		typeof p.ownerEmail !== "string" ||
		!/^[^@\s]+@[^@\s]+$/.test(p.ownerEmail) ||
		!Array.isArray(p.readers) ||
		p.readers.some(
			(id) =>
				typeof id !== "string" || !/^[a-zA-Z0-9_-]+\.access$/.test(id),
		)
	)
		throw new Error(
			"Check the Access hostname, issuer, audience, owner email and reader client IDs.",
		);
	return {
		hostname: p.hostname,
		issuer: p.issuer,
		audience: p.audience,
		ownerEmail: p.ownerEmail.toLowerCase(),
		readers: p.readers,
	};
}
