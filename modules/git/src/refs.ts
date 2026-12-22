/**
 * Parses a Git protocol v0/v1 `info/refs?service=git-upload-pack` ref
 * advertisement into a map of ref name -> 40-char commit SHA.
 */

export type RefAdvertisement = ReadonlyMap<string, string>;

export type ListRefs = (
	remote: string,
	token: string,
) => Promise<RefAdvertisement>;

const OID = /^[0-9a-f]{40}$/;

export function parseRefAdvertisement(body: Uint8Array): RefAdvertisement {
	const refs = new Map<string, string>();
	const text = new TextDecoder();
	let at = 0;
	while (at + 4 <= body.length) {
		const size = Number.parseInt(
			text.decode(body.subarray(at, at + 4)),
			16,
		);
		if (!Number.isInteger(size) || size < 0)
			throw new Error("Not a Git ref advertisement");
		if (size === 0) {
			at += 4;
			continue;
		}
		if (size < 4 || at + size > body.length)
			throw new Error("Truncated Git ref advertisement");
		const line = text
			.decode(body.subarray(at + 4, at + size))
			.replace(/\n$/, "");
		at += size;
		if (line.startsWith("# service=")) continue;
		const [entry = ""] = line.split("\0");
		const space = entry.indexOf(" ");
		const oid = entry.slice(0, space);
		const ref = entry.slice(space + 1);
		if (space !== 40 || !OID.test(oid) || ref.endsWith("^{}")) continue;
		refs.set(ref, oid);
	}
	return refs;
}

export const fetchRefs =
	(fetcher: typeof fetch = fetch): ListRefs =>
	async (remote, token) => {
		const response = await fetcher(
			`${remote.replace(/\/$/, "")}/info/refs?service=git-upload-pack`,
			{
				headers: {
					authorization: `Bearer ${token}`,
					"user-agent": "git/2.47.0 (kuau-git)",
				},
			},
		);
		if (!response.ok) {
			throw new Error(
				`Artifacts info/refs answered ${response.status}: ${(await response.text()).slice(0, 200)}`,
			);
		}
		return parseRefAdvertisement(
			new Uint8Array(await response.arrayBuffer()),
		);
	};
