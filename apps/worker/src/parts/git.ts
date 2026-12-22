import { GIT_PERMISSIONS } from "@bolt-issues/api";
import { gitMigrations, GitService } from "@bolt-issues/git";
import { handleGitRawRequest } from "../git-http";
import type { Part } from "../worker";

export const git: Part = {
	title: "Git hosting",
	bindings: ["ARTIFACTS"],
	permissions: GIT_PERMISSIONS,
	migrations: gitMigrations,
	paths: /^\/api\/v1\/(?:repos|pulls)(?:\/|$)/,
	raw: (services, request) => handleGitRawRequest(services, request),
	consumers: ({ db, env }) => ({
		"git.checks": new GitService({
			db,
			d1: env.DB,
			artifacts: env.ARTIFACTS!,
		}).checkConsumer(),
	}),
};
