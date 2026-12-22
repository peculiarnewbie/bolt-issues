import { permissionTable } from "./grants";
import {
	configFromEnv,
	type AuthConfig,
	type AuthServices,
} from "@bolt-issues/auth";
import { permissionsFor, type Services } from "@bolt-issues/api";
import type { Env } from "./env";

let config: AuthConfig | undefined;

/** The sign-in config, built from the variables once per isolate. */
export function authConfig(services: Services<Env>): AuthConfig {
	const { env } = services;
	const { EMAIL, EMAIL_FROM } = env;
	config ??= configFromEnv(env, {
		permissions: (role) => permissionsFor(permissionTable(env), role),
		sendEmail:
			EMAIL && EMAIL_FROM
				? async (message) => {
						await EMAIL.send({ from: EMAIL_FROM, ...message });
					}
				: null,
	});
	return config;
}

/** For tests: forget the config, so the next call reads new variables. */
export const resetAuthConfig = () => {
	config = undefined;
};

export const authServices =
	(services: () => Services<Env>): AuthServices =>
	() => {
		const current = services();
		return { db: current.db, config: authConfig(current) };
	};
