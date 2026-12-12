import { and, eq, gt, lt, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { Problem } from "@bolt-issues/core";
import { emailCodes } from "./auth-sql";
import { normalEmail, type AuthConfig } from "./config";
import { mayAdmit, type Profile } from "./policy";

type Db = DrizzleD1Database;

/** No 0/O, 1/I/L: codes are read off a screen and typed. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const LENGTH = 6;
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;
const RESEND_SECONDS = 30;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const SENT =
	"If that address may sign in, a code is on its way. It works for " +
	`${CODE_MINUTES} minutes.`;

function newCode(): string {
	let code = "";
	// 31 symbols: reject bytes past the last whole multiple, so each is
	// equally likely.
	while (code.length < LENGTH) {
		for (const byte of crypto.getRandomValues(new Uint8Array(LENGTH))) {
			if (byte < 248 && code.length < LENGTH) code += ALPHABET[byte % 31];
		}
	}
	return code;
}

const later = (date: Date, ms: number) =>
	new Date(date.getTime() + ms).toISOString();

/**
 * Emails a sign-in code to `email`, if that address may sign in. The
 * answer doesn't say whether it may, and nothing is sent to an address
 * that may not, so the form can't be used to mail strangers.
 */
export async function sendCode(
	db: Db,
	config: AuthConfig,
	input: string,
): Promise<void> {
	const send = config.sendEmail;
	if (!send) throw new Problem(404, "Email sign-in isn't turned on here.");
	const email = normalEmail(input);
	if (!EMAIL.test(email) || email.length > 254) {
		throw new Problem(422, `"${input}" isn't an email address.`);
	}
	if (!(await mayAdmit(db, config, email))) return;

	const now = config.now();
	const at = now.toISOString();
	const [row] = await db
		.select()
		.from(emailCodes)
		.where(eq(emailCodes.email, email));
	if (row && row.sentAt > later(now, -RESEND_SECONDS * 1000)) {
		throw new Problem(
			429,
			"A code was sent moments ago. Check your inbox, or wait half a " +
				"minute before asking for another.",
		);
	}
	const fresh = !row || row.windowStart <= later(now, -60 * 60 * 1000);
	if (!fresh && row.sends >= MAX_SENDS_PER_HOUR) {
		throw new Problem(
			429,
			"Too many codes for this address. Try again in an hour.",
		);
	}
	const code = newCode();
	const codeHash = await config.keys.hash("email-code", `${email}:${code}`);
	const values = {
		codeHash,
		expiresAt: later(now, CODE_MINUTES * 60 * 1000),
		attempts: 0,
		sends: fresh ? 1 : row.sends + 1,
		windowStart: fresh ? at : row.windowStart,
		sentAt: at,
	};
	await db
		.insert(emailCodes)
		.values({ email, ...values })
		.onConflictDoUpdate({ target: emailCodes.email, set: values });
	await send({
		to: email,
		subject: `Your sign-in code: ${code}`,
		text:
			`Your sign-in code is ${code}\n\n` +
			`It works for ${CODE_MINUTES} minutes. If you didn't ask for it, ` +
			`ignore this email: nobody can sign in without the code.\n`,
	});
}

/**
 * The profile for a right code; the code is used up. Each guess counts
 * before it is checked, so parallel guesses can't exceed the limit.
 */
export async function verifyCode(
	db: Db,
	config: AuthConfig,
	input: string,
	code: string,
): Promise<Profile> {
	const email = normalEmail(input);
	const now = config.now().toISOString();
	const [row] = await db
		.update(emailCodes)
		.set({ attempts: sql`${emailCodes.attempts} + 1` })
		.where(
			and(
				eq(emailCodes.email, email),
				gt(emailCodes.expiresAt, now),
				lt(emailCodes.attempts, MAX_ATTEMPTS),
			),
		)
		.returning({ codeHash: emailCodes.codeHash });
	if (!row) {
		throw new Problem(
			422,
			"That code has expired or had too many wrong tries. Ask for a " +
				"new one.",
		);
	}
	const typed = code.replace(/[\s-]/g, "").toUpperCase();
	const hash = await config.keys.hash("email-code", `${email}:${typed}`);
	if (hash !== row.codeHash) {
		throw new Problem(
			422,
			"That code isn't right. Check it and try again.",
		);
	}
	await db.delete(emailCodes).where(eq(emailCodes.email, email));
	return {
		method: "email",
		subject: email,
		email,
		name: email.split("@")[0]!,
		avatarUrl: null,
	};
}
