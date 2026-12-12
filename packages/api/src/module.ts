import type { AnyElysia } from "elysia";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type {
	CodeHost,
	Consumer,
	Migration,
	RefProvider,
} from "@bolt-issues/core";
import type { Auth } from "./auth";
import type { PermissionTable } from "./permissions";

/** The isolate's bindings and database, set once when the Worker starts. */
export type Services<Env> = {
	env: Env;
	db: DrizzleD1Database;
	/** Keeps the isolate alive for work that finishes after the response. */
	waitUntil(promise: Promise<unknown>): void;
	/** Tells a team's open tabs about its new version. Never throws. */
	poke(team: string, version: number): void;
};

/** What the Worker hands each part of a module. */
export type ModuleContext<Env> = {
	/** The auth plugin: `.use(auth)` to get `op()`'s permission check. */
	auth: Auth;
	/**
	 * Call it inside handlers, consumers and jobs, never while routes are
	 * being built: the ahead-of-time build imports routes under Bun, where
	 * there are no bindings.
	 */
	services: () => Services<Env>;
};

/**
 * An optional part of the product: Git hosting, CI, GitHub, attachments.
 * A module is on when every binding and variable it `requires` is set,
 * and the app works with every module off.
 *
 * Every module in the build is mounted, because Elysia's routes are
 * compiled ahead of time; a module that is off answers 404.
 *
 * Durable Object, Workflow and Container classes can't be listed here:
 * the Worker's entry exports them by name, and `cloudflare.config.ts`
 * declares their bindings.
 */
export type Module<Env = Record<string, unknown>> = {
	name: string;
	/** Bindings and variables it needs, by name. */
	requires: readonly (keyof Env & string)[];
	permissions?: PermissionTable;
	migrations?: readonly Migration[];
	/** Its HTTP routes, under `/api/v1/<name>` unless it says otherwise. */
	routes?: (context: ModuleContext<Env>) => AnyElysia;
	/** Describes refs with its prefix, for pull request chips. */
	refs?: (context: ModuleContext<Env>) => RefProvider;
	/** Gives CI and runners access to code it hosts. */
	host?: (context: ModuleContext<Env>) => CodeHost;
	/** Event log consumers, by stable name: renaming one replays nothing. */
	consumers?: (context: ModuleContext<Env>) => Record<string, Consumer>;
	/** Runs every minute. */
	cron?: (context: ModuleContext<Env>) => Promise<void>;
};

export const defineModule = <Env>(module: Module<Env>): Module<Env> => module;

/** The modules whose requirements this deployment meets. */
export const enabledModules = <Env extends object>(
	modules: readonly Module<Env>[],
	env: Env,
): Module<Env>[] =>
	modules.filter((module) =>
		module.requires.every((name) => env[name] != null && env[name] !== ""),
	);
