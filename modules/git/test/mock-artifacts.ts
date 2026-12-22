import type {
	ArtifactCommitWire,
	ArtifactsBindingCreateResult,
	ArtifactsBindingRepoInfo,
	ArtifactsWorkerBinding,
	ArtifactsWorkerRepo,
	ArtifactTreeEntry,
} from "../src/artifacts";

type StoredCommit = ArtifactCommitWire;

type TokenRecord = {
	id: string;
	scope: "read" | "write";
	secret: string;
	createdAt: string;
	expiresAt: string;
	revoked: boolean;
};

function simpleHash(input: string): string {
	let h1 = 0xdeadbeef;
	let h2 = 0x41c6ce57;
	for (let i = 0; i < input.length; i++) {
		const ch = input.charCodeAt(i);
		h1 = Math.imul(h1 ^ ch, 2654435761);
		h2 = Math.imul(h2 ^ ch, 1597334677);
	}
	h1 =
		Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
		Math.imul(h2 ^ (h2 >>> 13), 3266489909);
	h2 =
		Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
		Math.imul(h1 ^ (h1 >>> 13), 3266489909);
	const a = (h1 >>> 0).toString(16).padStart(8, "0");
	const b = (h2 >>> 0).toString(16).padStart(8, "0");
	const c = ((h1 ^ h2) >>> 0).toString(16).padStart(8, "0");
	const d = ((h1 + h2) >>> 0).toString(16).padStart(8, "0");
	const e = ((h1 * 31 + h2) >>> 0).toString(16).padStart(8, "0");
	return `${a}${b}${c}${d}${e}`;
}

function artifactsError(code: string, message: string): Error {
	const err = new Error(`ArtifactsError: ${message}`) as Error & {
		code: string;
	};
	err.code = code;
	return err;
}

export class MockRepoState {
	readonly id: string;
	readonly name: string;
	description: string | null;
	defaultBranch: string;
	readonly createdAt: string;
	updatedAt: string;
	lastPushAt: string | null = null;
	readonly remote: string;
	readonly blobs = new Map<string, Uint8Array>();
	readonly trees = new Map<string, ArtifactTreeEntry[]>();
	readonly commits = new Map<string, StoredCommit>();
	/** Full ref name (`refs/heads/main`, `refs/pr/1/head`, `refs/tags/v1`) -> commit hash. */
	readonly refs = new Map<string, string>();
	readonly tokens = new Map<string, TokenRecord>();
	private seq = 0;

	constructor(
		name: string,
		opts: { description?: string; defaultBranch?: string } = {},
	) {
		this.id = `repo_${name}`;
		this.name = name;
		this.description = opts.description ?? null;
		this.defaultBranch = opts.defaultBranch ?? "main";
		const now = new Date().toISOString();
		this.createdAt = now;
		this.updatedAt = now;
		this.remote = `https://artifacts.example/default/${name}.git`;
	}

	private buildTree(files: Record<string, string | Uint8Array>): string {
		const root = new Map<string, unknown>();
		for (const [path, content] of Object.entries(files)) {
			const parts = path.split("/");
			let cur = root;
			for (let i = 0; i < parts.length - 1; i++) {
				const part = parts[i]!;
				let next = cur.get(part);
				if (!(next instanceof Map)) {
					next = new Map<string, unknown>();
					cur.set(part, next);
				}
				cur = next as Map<string, unknown>;
			}
			cur.set(parts.at(-1)!, content);
		}

		const writeDir = (dir: Map<string, unknown>): string => {
			const entries: ArtifactTreeEntry[] = [];
			const names = [...dir.keys()].sort();
			for (const name of names) {
				const value = dir.get(name)!;
				if (value instanceof Map) {
					const hash = writeDir(value);
					entries.push({
						name,
						mode: "040000",
						hash,
						type: "tree",
					});
				} else {
					const bytes: Uint8Array =
						value instanceof Uint8Array
							? value
							: new TextEncoder().encode(String(value));
					const hash = simpleHash(
						`blob:${bytes.length}:${Array.from(bytes).join(",")}`,
					);
					this.blobs.set(hash, bytes);
					entries.push({
						name,
						mode: "100644",
						hash,
						type: "blob",
					});
				}
			}
			const key = entries
				.map((e) => `${e.mode} ${e.type} ${e.hash} ${e.name}`)
				.join("\n");
			const hash = simpleHash(`tree:${key}`);
			this.trees.set(hash, entries);
			return hash;
		};

		return writeDir(root);
	}

	commit(
		files: Record<string, string | Uint8Array>,
		message: string,
		opts: {
			ref?: string;
			author?: { name: string; email: string };
			authoredAt?: number;
			parents?: string[];
		} = {},
	): string {
		const fullRef = opts.ref
			? opts.ref.startsWith("refs/")
				? opts.ref
				: `refs/heads/${opts.ref}`
			: `refs/heads/${this.defaultBranch}`;
		const existingParent = this.refs.get(fullRef);
		const parents =
			opts.parents ?? (existingParent ? [existingParent] : []);
		const treeHash = this.buildTree(files);
		const authoredAt =
			opts.authoredAt ?? Math.floor(Date.now() / 1000) + this.seq++;
		const author = opts.author ?? {
			name: "Jane",
			email: "jane@example.com",
		};
		const hash = simpleHash(
			`commit:${treeHash}:${parents.join(",")}:${message}:${author.email}:${authoredAt}:${this.seq}`,
		);
		const commit: StoredCommit = {
			hash,
			treeHash,
			message,
			author,
			committer: author,
			parents,
			authoredAt,
			committedAt: authoredAt,
		};
		this.commits.set(hash, commit);
		this.refs.set(fullRef, hash);
		const now = new Date().toISOString();
		this.updatedAt = now;
		this.lastPushAt = now;
		return hash;
	}

	tag(name: string, hash: string): void {
		this.refs.set(`refs/tags/${name}`, hash);
	}

	resolveRef(ref?: string): string | null {
		if (!ref || ref === "HEAD") {
			return this.refs.get(`refs/heads/${this.defaultBranch}`) ?? null;
		}
		if (this.commits.has(ref)) return ref;
		if (this.refs.has(ref)) return this.refs.get(ref)!;
		if (this.refs.has(`refs/heads/${ref}`)) {
			return this.refs.get(`refs/heads/${ref}`)!;
		}
		if (this.refs.has(`refs/tags/${ref}`)) {
			return this.refs.get(`refs/tags/${ref}`)!;
		}
		return null;
	}

	handle(): ArtifactsWorkerRepo {
		const state = this;
		let tokenCounter = state.tokens.size;
		return {
			async info(): Promise<ArtifactsBindingRepoInfo> {
				return {
					id: state.id,
					name: state.name,
					description: state.description,
					defaultBranch: state.defaultBranch,
					createdAt: state.createdAt,
					updatedAt: state.updatedAt,
					lastPushAt: state.lastPushAt,
					source: null,
					readOnly: false,
					remote: state.remote,
					status: "ready",
				};
			},
			async createToken(scope = "read", ttl = 600) {
				const id = `tok_${++tokenCounter}_${Math.random().toString(36).slice(2, 8)}`;
				const secret = `art_v1_${id}`;
				const now = Date.now();
				const createdAt = new Date(now).toISOString();
				const expiresAt = new Date(now + ttl * 1000).toISOString();
				state.tokens.set(id, {
					id,
					scope,
					secret,
					createdAt,
					expiresAt,
					revoked: false,
				});
				return { id, scope, plaintext: secret, expiresAt };
			},
			async listTokens() {
				const active = [...state.tokens.values()]
					.filter((t) => !t.revoked)
					.map((t) => ({
						id: t.id,
						scope: t.scope,
						state: "active" as const,
						createdAt: t.createdAt,
						expiresAt: t.expiresAt,
					}));
				return { tokens: active, total: active.length };
			},
			async revokeToken(tokenOrId: string) {
				const found =
					state.tokens.get(tokenOrId) ??
					[...state.tokens.values()].find(
						(t) => t.secret === tokenOrId,
					);
				if (!found || found.revoked) return false;
				found.revoked = true;
				return true;
			},
			async readCommit(hash: string) {
				return state.commits.get(hash) ?? null;
			},
			async readTree(hash: string) {
				return state.trees.get(hash) ?? null;
			},
			async readBlob(hash: string) {
				const bytes = state.blobs.get(hash);
				return bytes ? new Blob([new Uint8Array(bytes)]) : null;
			},
			async readFile({ ref, path }) {
				const tip = state.resolveRef(ref);
				if (!tip) return null;
				const commit = state.commits.get(tip);
				if (!commit) return null;
				let treeHash = commit.treeHash;
				const parts = path.split("/").filter(Boolean);
				for (let i = 0; i < parts.length; i++) {
					const entries = state.trees.get(treeHash);
					const entry = entries?.find((e) => e.name === parts[i]);
					if (!entry) return null;
					if (i === parts.length - 1) {
						if (entry.type === "tree") return null;
						const bytes = state.blobs.get(entry.hash);
						return bytes ? new Blob([new Uint8Array(bytes)]) : null;
					}
					if (entry.type !== "tree") return null;
					treeHash = entry.hash;
				}
				return null;
			},
			async log(opts = {}) {
				const start = state.resolveRef(opts.ref);
				if (!start) return [];
				const limit = opts.limit ?? 100;
				const offset = opts.offset ?? 0;
				const chain: StoredCommit[] = [];
				let cursor: string | undefined = start;
				const seen = new Set<string>();
				while (cursor && !seen.has(cursor)) {
					seen.add(cursor);
					const commit = state.commits.get(cursor);
					if (!commit) break;
					chain.push(commit);
					cursor = commit.parents[0];
				}
				return chain.slice(offset, offset + limit);
			},
			async fork(name: string) {
				throw artifactsError("UNSUPPORTED", `fork(${name}) not mocked`);
			},
			async listRefs(opts = {}) {
				const prefix = opts.prefix ?? "";
				const refs = [...state.refs.entries()]
					.filter(([name]) => name.startsWith(prefix))
					.sort(([a], [b]) => a.localeCompare(b))
					.map(([name, hash]) => ({ name, hash }));
				return {
					head: { target: `refs/heads/${state.defaultBranch}` },
					refs,
				};
			},
			[Symbol.dispose]() {},
		};
	}
}

export class MockArtifactsBinding implements ArtifactsWorkerBinding {
	readonly repos = new Map<string, MockRepoState>();

	repo(name: string): MockRepoState {
		const found = this.repos.get(name);
		if (!found) {
			throw artifactsError("NOT_FOUND", `Repository not found: ${name}.`);
		}
		return found;
	}

	activeTokens(repoName: string): TokenRecord[] {
		const r = this.repos.get(repoName);
		return r ? [...r.tokens.values()].filter((t) => !t.revoked) : [];
	}

	async create(
		name: string,
		opts: {
			readOnly?: boolean;
			description?: string;
			setDefaultBranch?: string;
		} = {},
	): Promise<ArtifactsBindingCreateResult> {
		if (this.repos.has(name)) {
			throw artifactsError(
				"ALREADY_EXISTS",
				`Repository already exists: ${name}.`,
			);
		}
		const state = new MockRepoState(name, {
			...(opts.description !== undefined && {
				description: opts.description,
			}),
			defaultBranch: opts.setDefaultBranch ?? "main",
		});
		this.repos.set(name, state);
		return {
			id: state.id,
			name: state.name,
			description: state.description,
			defaultBranch: state.defaultBranch,
			remote: state.remote,
			token: `art_v1_create_${name}`,
		};
	}

	async get(name: string): Promise<ArtifactsWorkerRepo> {
		return this.repo(name).handle();
	}

	async list(opts: { limit?: number; cursor?: string } = {}) {
		const all = [...this.repos.values()]
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((state) => ({
				id: state.id,
				name: state.name,
				description: state.description,
				defaultBranch: state.defaultBranch,
				createdAt: state.createdAt,
				updatedAt: state.updatedAt,
				lastPushAt: state.lastPushAt,
				source: null,
				readOnly: false,
				remote: state.remote,
				status: "ready" as const,
			}));
		const limit = opts.limit ?? 100;
		return { repos: all.slice(0, limit), total: all.length };
	}

	async import(): Promise<ArtifactsBindingCreateResult> {
		throw artifactsError("UNSUPPORTED", "import not mocked");
	}

	async delete(name: string): Promise<boolean> {
		return this.repos.delete(name);
	}
}
