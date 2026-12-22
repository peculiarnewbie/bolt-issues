const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const base64url = {
	encode(bytes: Uint8Array): string {
		let binary = "";
		for (const byte of bytes) binary += String.fromCharCode(byte);
		return btoa(binary)
			.replaceAll("+", "-")
			.replaceAll("/", "_")
			.replace(/=+$/, "");
	},
	decode(text: string): Uint8Array<ArrayBuffer> | null {
		if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
		try {
			const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
			return Uint8Array.from(binary, (char) => char.charCodeAt(0));
		} catch {
			return null;
		}
	},
};

/** `bytes` random bytes as base64url: ids, states, verifiers. */
export const randomToken = (bytes = 32) =>
	base64url.encode(crypto.getRandomValues(new Uint8Array(bytes)));

/** What each key is for. A key never serves two purposes. */
export type KeyUse = "cookie" | "oauth-state" | "email-code";

/**
 * HMAC keys derived from the deployment's one secret, `AUTH_SECRET`, with
 * HKDF: one per use, so a value signed for one use never verifies as
 * another.
 */
export class Keys {
	readonly #secret: Promise<CryptoKey>;
	readonly #keys = new Map<KeyUse, Promise<CryptoKey>>();

	constructor(secret: string) {
		if (secret.length < 32) {
			throw new Error("AUTH_SECRET must be at least 32 characters.");
		}
		this.#secret = crypto.subtle.importKey(
			"raw",
			encoder.encode(secret),
			"HKDF",
			false,
			["deriveKey"],
		);
	}

	key(use: KeyUse): Promise<CryptoKey> {
		let key = this.#keys.get(use);
		if (!key) {
			key = this.#secret.then((secret) =>
				crypto.subtle.deriveKey(
					{
						name: "HKDF",
						hash: "SHA-256",
						salt: new Uint8Array(),
						info: encoder.encode(`bolt-issues ${use}`),
					},
					secret,
					{ name: "HMAC", hash: "SHA-256", length: 256 },
					false,
					["sign", "verify"],
				),
			);
			this.#keys.set(use, key);
		}
		return key;
	}

	/** A keyed hash of `value`, for storing codes. */
	async hash(use: KeyUse, value: string): Promise<string> {
		const mac = await crypto.subtle.sign(
			"HMAC",
			await this.key(use),
			encoder.encode(value),
		);
		return base64url.encode(new Uint8Array(mac));
	}

	/** `payload` as JSON, signed: `<payload>.<mac>`, both base64url. */
	async sign(use: KeyUse, payload: unknown): Promise<string> {
		const body = base64url.encode(encoder.encode(JSON.stringify(payload)));
		const mac = await crypto.subtle.sign(
			"HMAC",
			await this.key(use),
			encoder.encode(body),
		);
		return `${body}.${base64url.encode(new Uint8Array(mac))}`;
	}

	/** The payload of a value `sign` made, or null if it was altered. */
	async verify<T>(use: KeyUse, value: string): Promise<T | null> {
		const [body, mac, extra] = value.split(".");
		if (!body || !mac || extra !== undefined) return null;
		const signature = base64url.decode(mac);
		if (!signature) return null;
		// subtle.verify compares in constant time.
		const valid = await crypto.subtle.verify(
			"HMAC",
			await this.key(use),
			signature,
			encoder.encode(body),
		);
		if (!valid) return null;
		const json = base64url.decode(body);
		try {
			return json ? (JSON.parse(decoder.decode(json)) as T) : null;
		} catch {
			return null;
		}
	}
}

/** The S256 PKCE challenge for a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		encoder.encode(verifier),
	);
	return base64url.encode(new Uint8Array(digest));
}

/**
 * A plain hash, for storing a token. Unlike a six-digit code, 256 random
 * bits can't be guessed from their hash, so it needs no key. That lets
 * tokens work on deployments without an AUTH_SECRET.
 */
export async function tokenHash(token: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", encoder.encode(token));
	return base64url.encode(new Uint8Array(digest));
}
