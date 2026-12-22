import { defineModule, GIT_PERMISSIONS } from "@bolt-issues/api";
import { migrations as gitMigrations } from "./migrations.generated";
import { gitRoutes, gitServiceFor, type GitEnv } from "./routes";

export {
	ARTIFACTS_BASE_PATH,
	DEFAULT_ARTIFACTS_NAMESPACE,
	artifactsErrorCode,
	branchTip,
	handleGitArtifacts,
	readRepoRefs,
	tokenSecret,
	withRepo,
	type ArtifactCommitWire,
	type ArtifactTreeEntry,
	type ArtifactsWorkerBinding,
	type ArtifactsWorkerRepo,
} from "./artifacts";
export {
	BLAME_VERSIONS,
	blameVersions,
	walkBlame,
	type FileVersion,
} from "./blame";
export {
	MAX_FILES,
	MAX_TEXT_BYTES,
	blobAt,
	blobText,
	diffTrees,
	treeAt,
	type GitCommit,
	type GitRead,
} from "./changes";
export { CommitIndex, INDEX_BATCH, type ChangeFilters } from "./commit-index";
export {
	WALK_COMMITS,
	commitView,
	readCommit,
	readFile,
	readFolder,
	readHistory,
	walkLastChanges,
	walkPathHistory,
} from "./git-read";
export * from "./git-sql";
export { migrations as gitMigrations } from "./migrations.generated";
export {
	CannotMerge,
	compareHistory,
	mergeTrees,
	objectId,
	writeCommit,
	writePack,
} from "./merge";
export { prRange } from "./pr-range";
export {
	MAX_COMMAND_BYTES,
	gitSecret,
	gitTarget,
	handleGitProxy,
	parseReceivePackCommands,
	refusal,
	reportAccepted,
	type GitGrant,
	type GitProxyDeps,
	type GitPushed,
	type GitTarget,
	type ParsedCommands,
	type ReceivePackCommand,
} from "./git-proxy";
export {
	fetchRefs,
	parseRefAdvertisement,
	type ListRefs,
	type RefAdvertisement,
} from "./refs";
export { gitRoutes, gitServiceFor, type GitEnv } from "./routes";
export * from "./schemas";
export { GitService, type GitActor, type GitServiceDeps } from "./service";

/** The optional Git hosting module backed by Cloudflare Artifacts + D1. */
export const gitModule = defineModule<GitEnv>({
	name: "git",
	requires: ["ARTIFACTS"],
	permissions: GIT_PERMISSIONS,
	migrations: gitMigrations,
	routes: (context) => gitRoutes(context),
	refs: ({ services }) => gitServiceFor(services).refProvider(),
	host: ({ services }) => gitServiceFor(services).codeHost(),
	consumers: ({ services }) => ({
		"git.checks": gitServiceFor(services).checkConsumer(),
	}),
});

export default gitModule;
