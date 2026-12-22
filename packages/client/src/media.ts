import {
	detailOf,
	requestJson,
	saved,
	type ApiResult,
	type MutationHeaders,
} from "./api";

export type MediaFolder = {
	name: string;
	public: boolean;
	files: number;
	/** What the folder stores, replaced uploads included. */
	bytes: number;
};

export type MediaFile = {
	path: string;
	/** Always serves the latest upload. */
	url: string;
	/** Always serves this upload. */
	versionUrl: string;
	version: string;
	size: number;
	type: string;
	uploadedBy: string;
	via: string;
	label: string | null;
	uploadedAt: string;
	versions: number;
	bytes: number;
};

export type MediaUpload = {
	readonly id: number;
	readonly path: string;
	readonly size: number;
	/** Bytes sent so far. */
	readonly sent: number;
	/** Why it stopped, when it did. */
	readonly error: string | null;
};

export type MediaSnapshot = {
	readonly folders: readonly MediaFolder[] | null;
	/** The open folder's files. Null while they load. */
	readonly files: readonly MediaFile[] | null;
	readonly nextAfter: string | null;
	readonly error: string | null;
	readonly uploads: readonly MediaUpload[];
};

/** Sends one body, telling `progress` how many bytes have gone. */
export type SendBytes = (
	url: string,
	body: Blob,
	options: { progress: (sent: number) => void; signal: AbortSignal },
) => Promise<ApiResult<unknown>>;

/** The server's part size too; anything larger goes in parts. */
const WHOLE_BYTES = 32 * 1024 * 1024;
const PARTS_AT_ONCE = 3;
const TRIES = 3;

const UNITS = ["B", "KB", "MB", "GB"];
export function formatBytes(bytes: number): string {
	let unit = 0;
	while (bytes >= 1000 && unit < UNITS.length - 1) {
		bytes /= 1024;
		unit++;
	}
	return `${bytes < 10 && unit ? bytes.toFixed(1) : Math.round(bytes)} ${UNITS[unit]}`;
}

/** Small enough to draw as its own thumbnail. */
export const hasThumbnail = (file: MediaFile) =>
	file.type.startsWith("image/") && file.size < 2 * 1024 * 1024;

const mediaPath = (path: string) =>
	"/media/" + path.split("/").map(encodeURIComponent).join("/");

/** XMLHttpRequest, because fetch can't say how much it has sent. */
const sendBytes: SendBytes = (url, body, { progress, signal }) =>
	new Promise((resolve, reject) => {
		const request = new XMLHttpRequest();
		const stop = () => request.abort();
		request.open("PUT", url);
		request.responseType = "json";
		request.upload.onprogress = (event) => progress(event.loaded);
		request.onload = () => {
			const ok = request.status >= 200 && request.status < 300;
			resolve({
				data: ok ? request.response : null,
				error: ok ? null : { value: request.response },
				status: request.status,
			});
		};
		request.onerror = () => reject(new Error("The connection dropped."));
		request.onabort = () => reject(new Error("Canceled."));
		request.onloadend = () => signal.removeEventListener("abort", stop);
		signal.addEventListener("abort", stop);
		if (signal.aborted) return reject(new Error("Canceled."));
		request.send(body);
	});

/**
 * The media page's state and calls, for `useSyncExternalStore` and Solid
 * signals alike.
 */
export function createMediaStore(
	options: { fetchImpl?: typeof fetch; send?: SendBytes } = {},
) {
	const send = options.send ?? sendBytes;
	const listeners = new Set<() => void>();
	const running = new Map<number, AbortController>();
	let folder: string | null = null;
	let ids = 0;
	let snapshot: MediaSnapshot = {
		folders: null,
		files: null,
		nextAfter: null,
		error: null,
		uploads: [],
	};
	const emit = (patch: Partial<MediaSnapshot>) => {
		snapshot = { ...snapshot, ...patch };
		for (const listener of listeners) listener();
	};
	const call = <T>(
		path: string,
		request: Parameters<typeof requestJson<T>>[1] = {},
	) =>
		requestJson<T>("/api/v1/media" + path, {
			...request,
			...(options.fetchImpl && { fetchImpl: options.fetchImpl }),
		}).catch((): ApiResult<T> => ({
			data: null,
			error: {
				value: { detail: "Couldn't reach the server. Try again." },
			},
			status: 0,
		}));
	const patchUpload = (id: number, patch: Partial<MediaUpload>) =>
		emit({
			uploads: snapshot.uploads.map((upload) =>
				upload.id === id ? { ...upload, ...patch } : upload,
			),
		});

	type Page = { files: MediaFile[]; nextAfter: string | null };
	const page = (after?: string) =>
		call<Page>("/files", { query: { folder: folder!, after } });

	/** Loads the folders, and the open one's files again from the top. */
	async function refresh() {
		const wanted = folder;
		const [folders, files] = await Promise.all([
			call<{ folders: MediaFolder[] }>("/folders"),
			wanted === null ? null : page(),
		]);
		// Another folder was opened meanwhile, and has its own refresh.
		if (wanted !== folder) return;
		const error = folders.error ?? files?.error;
		if (error) return emit({ error: detailOf(error) });
		emit({
			folders: folders.data!.folders,
			files: files?.data?.files ?? null,
			nextAfter: files?.data?.nextAfter ?? null,
			error: null,
		});
	}

	async function sendWhole(
		path: string,
		file: Blob,
		progress: (sent: number) => void,
		signal: AbortSignal,
	) {
		saved(await send(mediaPath(path), file, { progress, signal }));
	}

	async function sendParts(
		path: string,
		file: Blob,
		progress: (sent: number) => void,
		signal: AbortSignal,
	) {
		const upload = saved(
			await call<{
				uploadId: string;
				partSize: number;
				parts: number;
				partUrl: string;
			}>("/uploads", { method: "POST", body: { path, size: file.size } }),
		);
		const sent = new Array<number>(upload.parts).fill(0);
		const parts: unknown[] = [];
		let next = 0;
		// One part failing for good stops the others.
		const stopped = new AbortController();
		const either = AbortSignal.any([signal, stopped.signal]);
		const worker = async () => {
			while (next < upload.parts) {
				const index = next++;
				const from = index * upload.partSize;
				const body = file.slice(from, from + upload.partSize);
				for (let tries = 1; ; tries++) {
					try {
						const response = await send(
							upload.partUrl + (index + 1),
							body,
							{
								progress: (bytes) => {
									sent[index] = bytes;
									progress(sent.reduce((a, b) => a + b, 0));
								},
								signal: either,
							},
						);
						parts.push(saved(response));
						break;
					} catch (error) {
						if (tries === TRIES || either.aborted) throw error;
						sent[index] = 0;
					}
				}
			}
		};
		const address = `/uploads/${encodeURIComponent(upload.uploadId)}`;
		try {
			await Promise.all(Array.from({ length: PARTS_AT_ONCE }, worker));
			// The same id each time, so a lost answer can be asked for again.
			const headers = { "mutation-id": crypto.randomUUID() };
			for (let tries = 1; ; tries++) {
				const response = await call(address + "/finish", {
					method: "POST",
					body: { parts },
					headers,
				});
				if (response.status === 0 && tries < TRIES) continue;
				saved(response);
				return;
			}
		} catch (error) {
			stopped.abort();
			void call(address, { method: "DELETE" });
			throw error;
		}
	}

	async function uploadOne(path: string, file: Blob) {
		const id = ++ids;
		const controller = new AbortController();
		running.set(id, controller);
		emit({
			uploads: [
				...snapshot.uploads,
				{ id, path, size: file.size, sent: 0, error: null },
			],
		});
		try {
			await (file.size > WHOLE_BYTES ? sendParts : sendWhole)(
				path,
				file,
				(sent) => patchUpload(id, { sent: Math.min(sent, file.size) }),
				controller.signal,
			);
			dismiss(id);
		} catch (error) {
			if (controller.signal.aborted) dismiss(id);
			else
				patchUpload(id, {
					error:
						error instanceof Error
							? error.message
							: "That didn't work. Try again.",
				});
		} finally {
			running.delete(id);
		}
	}

	/** Stops an upload, or clears one that failed. */
	function dismiss(id: number) {
		running.get(id)?.abort();
		emit({
			uploads: snapshot.uploads.filter((upload) => upload.id !== id),
		});
	}

	return {
		getSnapshot: () => snapshot,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		/** Shows a folder, or null for the list of them. */
		open(name: string | null) {
			folder = name;
			emit({ files: null, nextAfter: null, error: null });
			return refresh();
		},
		refresh,
		async more() {
			const { nextAfter, files } = snapshot;
			if (!nextAfter || !files) return;
			const { data, error } = await page(nextAfter);
			// The list was loaded again meanwhile.
			if (snapshot.files !== files) return;
			if (!data) return emit({ error: detailOf(error) });
			emit({
				files: [...files, ...data.files],
				nextAfter: data.nextAfter,
			});
		},
		/** Uploads files one after another into `prefix`, like web/img. */
		async upload(prefix: string, files: readonly File[]) {
			const under = prefix.trim().replace(/^\/+|\/+$/g, "");
			for (const file of files)
				await uploadOne(`${under}/${file.name}`, file);
			await refresh();
		},
		dismiss,
		setPublic: async (
			name: string,
			value: boolean,
			mutation: MutationHeaders,
		) => {
			saved(
				await call(`/folders/${encodeURIComponent(name)}`, {
					method: "PATCH",
					body: { public: value },
					...mutation,
				}),
			);
			await refresh();
		},
		remove: async (path: string, mutation: MutationHeaders) => {
			saved(
				await call("/files", {
					method: "DELETE",
					query: { path },
					...mutation,
				}),
			);
			await refresh();
		},
		removeOld: async (path: string, mutation: MutationHeaders) => {
			saved(
				await call("/versions", {
					method: "DELETE",
					query: { path },
					...mutation,
				}),
			);
			await refresh();
		},
	};
}

export type MediaStore = ReturnType<typeof createMediaStore>;
