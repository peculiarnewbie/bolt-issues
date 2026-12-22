/**
 * The ports modules plug into. The core depends only on these; a module
 * implements them and never imports another module.
 */

/**
 * A reference to something outside the issue tracker. The part before the
 * first `:` names the module that can describe it:
 *
 * - `github:acme/web#12`, a pull request on GitHub
 * - `git:web#12`, a pull request on our own Git hosting
 * - `github:acme/web@<sha>`, a commit
 * - `git:web@main`, a branch
 */
export type Ref = `${string}:${string}`;

/** The module prefix of a ref: `github` for `github:acme/web#12`. */
export const prefixOf = (ref: Ref): string => ref.slice(0, ref.indexOf(":"));

export type CheckSummary = {
	state: "pending" | "passing" | "failing";
	passed: number;
	total: number;
};

/** What the web app shows for a linked pull request. */
export type RefStatus = {
	ref: Ref;
	url: string;
	title: string;
	state: "open" | "draft" | "merged" | "closed";
	checks?: CheckSummary;
	review?: { approvals: number; required: number; changesRequested: boolean };
	/** Why it can't merge yet, in words: "Checks failing", "Needs approval". */
	blockers?: string[];
};

/** Describes the refs that carry its prefix. */
export interface RefProvider {
	prefix: string;
	/**
	 * Turns what a person pastes (a URL, `acme/web#12`) into a ref, or
	 * returns null if it isn't one of this module's.
	 */
	parse(text: string): Ref | null;
	/** Statuses for chips and the Development panel. Missing refs are left out. */
	describe(refs: readonly Ref[]): Promise<RefStatus[]>;
}

/** Short-lived credentials for Git over HTTPS. */
export type GitAccess = {
	url: string;
	username: string;
	password: string;
	expiresAt: string;
};

/** A source host: where code lives and how to start work on an issue. */
export interface CodeHost {
	prefix: string;
	/** Credentials CI and runners use to fetch (or push) one repo. */
	access(repo: string, mode: "read" | "write"): Promise<GitAccess>;
	/** The branch to work on and the commands that get there. */
	startWork(
		issueKey: string,
		repo: string,
	): { branch: string; commands: string[] };
}

/** A commit, as `CodeReader` lists them. */
export type StoredCommit = {
	hash: string;
	/** The folder it saved. Commits with the same files share one. */
	tree: string;
	message: string;
	authorName: string;
	authoredAt: string;
};

/** Who asks a `CodeStore` for something. */
export type CodeActor = {
	userId: string;
	credentialId: string;
	via: string;
	permissions: ReadonlySet<string>;
};

/** One open repository. */
export interface CodeReader {
	/** Newest first from a branch or commit, or from the default branch. */
	commits(from: string | null, limit: number): Promise<StoredCommit[]>;
	/** One folder's entries, by its id. */
	tree(
		id: string,
	): Promise<{ name: string; id: string; kind: "file" | "folder" }[]>;
	/** A file's bytes, by its id. */
	file(id: string): Promise<Blob | null>;
}

/** The repositories this deployment hosts, for modules that run their code. */
export interface CodeStore {
	/** Makes an empty repository that takes pushes to its default branch. */
	create(actor: CodeActor, repo: string, description: string): Promise<void>;
	/** Whether they decide what's on its default branch. */
	maintains(actor: CodeActor, repo: string): Promise<boolean>;
	/** Opens a repository for the length of `read`. */
	read<T>(repo: string, read: (reader: CodeReader) => Promise<T>): Promise<T>;
}
