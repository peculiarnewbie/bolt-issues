import type { Fetch, OAuthClient, OAuthProviderId } from "./config";
import { SignInRefused, type Profile } from "./policy";

type Exchange = {
	code: string;
	verifier: string;
	redirectUri: string;
	client: OAuthClient;
	fetch: Fetch;
};

/** An OAuth sign-in provider: authorization code with PKCE (S256). */
export type OAuthProvider = {
	name: string;
	authorizeUrl(options: {
		clientId: string;
		redirectUri: string;
		state: string;
		challenge: string;
	}): string;
	/** The verified profile for a code the provider sent back. */
	profile(exchange: Exchange): Promise<Omit<Profile, "method">>;
};

const url = (base: string, params: Record<string, string>) =>
	`${base}?${new URLSearchParams(params)}`;

async function json<T>(response: Response, what: string): Promise<T> {
	if (!response.ok) {
		throw new Error(`${what} answered ${response.status}`);
	}
	return (await response.json()) as T;
}

const github: OAuthProvider = {
	name: "GitHub",
	authorizeUrl: ({ clientId, redirectUri, state, challenge }) =>
		url("https://github.com/login/oauth/authorize", {
			client_id: clientId,
			redirect_uri: redirectUri,
			scope: "read:user user:email",
			state,
			code_challenge: challenge,
			code_challenge_method: "S256",
			allow_signup: "false",
		}),
	async profile({ code, verifier, redirectUri, client, fetch }) {
		const token = await json<{ access_token?: string; error?: string }>(
			await fetch("https://github.com/login/oauth/access_token", {
				method: "POST",
				headers: {
					accept: "application/json",
					"content-type": "application/x-www-form-urlencoded",
				},
				body: new URLSearchParams({
					client_id: client.clientId,
					client_secret: client.clientSecret,
					code,
					redirect_uri: redirectUri,
					code_verifier: verifier,
				}),
			}),
			"GitHub's token endpoint",
		);
		if (!token.access_token) {
			throw new Error(`GitHub refused the code: ${token.error}`);
		}
		const headers = {
			authorization: `Bearer ${token.access_token}`,
			accept: "application/vnd.github+json",
			"user-agent": "bolt-issues",
		};
		const [user, emails] = await Promise.all([
			fetch("https://api.github.com/user", { headers }).then((r) =>
				json<{
					id: number;
					login: string;
					name: string | null;
					avatar_url: string | null;
				}>(r, "GitHub's user endpoint"),
			),
			fetch("https://api.github.com/user/emails", { headers }).then((r) =>
				json<{ email: string; primary: boolean; verified: boolean }[]>(
					r,
					"GitHub's emails endpoint",
				),
			),
		]);
		const primary = emails.find((e) => e.primary && e.verified);
		if (!primary) {
			throw new SignInRefused(
				"Your GitHub account has no verified primary email. Verify " +
					"one on GitHub, or sign in another way.",
			);
		}
		return {
			subject: String(user.id),
			email: primary.email,
			name: user.name ?? user.login,
			avatarUrl: user.avatar_url,
		};
	},
};

const google: OAuthProvider = {
	name: "Google",
	authorizeUrl: ({ clientId, redirectUri, state, challenge }) =>
		url("https://accounts.google.com/o/oauth2/v2/auth", {
			client_id: clientId,
			redirect_uri: redirectUri,
			response_type: "code",
			scope: "openid email profile",
			state,
			code_challenge: challenge,
			code_challenge_method: "S256",
			prompt: "select_account",
		}),
	async profile({ code, verifier, redirectUri, client, fetch }) {
		const token = await json<{ access_token: string }>(
			await fetch("https://oauth2.googleapis.com/token", {
				method: "POST",
				headers: {
					"content-type": "application/x-www-form-urlencoded",
				},
				body: new URLSearchParams({
					client_id: client.clientId,
					client_secret: client.clientSecret,
					code,
					redirect_uri: redirectUri,
					grant_type: "authorization_code",
					code_verifier: verifier,
				}),
			}),
			"Google's token endpoint",
		);
		const info = await json<{
			sub: string;
			email: string;
			email_verified: boolean;
			name?: string;
			picture?: string;
		}>(
			await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
				headers: { authorization: `Bearer ${token.access_token}` },
			}),
			"Google's userinfo endpoint",
		);
		if (!info.email_verified) {
			throw new SignInRefused(
				"Google hasn't verified that account's email. Sign in another way.",
			);
		}
		return {
			subject: info.sub,
			email: info.email,
			name: info.name ?? "",
			avatarUrl: info.picture ?? null,
		};
	},
};

export const PROVIDERS: Record<OAuthProviderId, OAuthProvider> = {
	github,
	google,
};
