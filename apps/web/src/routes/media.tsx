import "@bolt-issues/client/styles/media.css";
import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { createEffect, createSignal, For, Show } from "solid-js";
import {
	createMediaStore,
	formatBytes,
	hasThumbnail,
	type MediaFile,
	type MediaUpload,
} from "@bolt-issues/client/media";
import {
	Button,
	Card,
	Empty,
	Field,
	Notice,
	Spinner,
	Tag,
} from "@bolt-issues/ui";
import { AppBar, Icon, Time } from "../components/chrome";
import { createMutation } from "../components/mutation";
import { nameOf } from "../directory";
import { me, requireSession } from "../session";

export const Route = createFileRoute("/media")({
	validateSearch: (search: Record<string, unknown>): { folder?: string } =>
		typeof search.folder === "string" ? { folder: search.folder } : {},
	loader: async ({ location }) => {
		await requireSession(location);
	},
	component: MediaPage,
});

// Outside the page, so that uploads go on while someone looks elsewhere.
const store = createMediaStore();
const [media, setMedia] = createSignal(store.getSnapshot());
store.subscribe(() => setMedia(store.getSnapshot()));

const can = (permission: string) => !!me()?.permissions.includes(permission);

function MediaPage() {
	const search = Route.useSearch();
	const navigate = useNavigate();
	const folder = () => search().folder;
	const current = () =>
		media().folders?.find((entry) => entry.name === folder());
	const total = () =>
		media().folders?.reduce((sum, entry) => sum + entry.bytes, 0);
	createEffect(
		() => ({ id: me()?.id, name: folder() }),
		({ id, name }) => {
			if (id) void store.open(name ?? null);
		},
	);

	const upload = async (prefix: string, files: File[]) => {
		await store.upload(prefix, files);
		const into = prefix.trim().replace(/^\/+/, "").split("/")[0];
		if (
			folder() === undefined &&
			media().folders?.some((entry) => entry.name === into)
		)
			await navigate({ to: "/media", search: { folder: into! } });
	};

	return (
		<main class="panel">
			<AppBar
				title="Media"
				meta={
					<Show when={total() !== undefined}>
						<span class="muted">{formatBytes(total()!)}</span>
					</Show>
				}
			/>
			<div class="page-body">
				<div class="media">
					<Show when={folder()}>
						{(name) => (
							<FolderHead
								name={name()}
								public={current()?.public ?? false}
								known={!!current()}
							/>
						)}
					</Show>
					<Show when={can("media.write")}>
						<Show keyed when={folder() ?? "/"}>
							{(name) => (
								<Uploader
									into={name === "/" ? "" : name}
									upload={upload}
								/>
							)}
						</Show>
					</Show>
					<Show when={media().uploads.length}>
						<Uploads uploads={media().uploads} />
					</Show>
					<Show when={media().error}>
						{(message) => (
							<Notice error>
								{message()}{" "}
								<Button
									size="small"
									onClick={() => void store.refresh()}
								>
									Retry
								</Button>
							</Notice>
						)}
					</Show>
					<Show when={folder()} fallback={<Folders />}>
						<Files />
					</Show>
				</div>
			</div>
		</main>
	);
}

function FolderHead(props: { name: string; public: boolean; known: boolean }) {
	const changing = createMutation();
	const toggle = () => {
		const { name } = props;
		const open = !props.public;
		if (
			open &&
			!window.confirm(
				`Make ${name} public? Anyone with a file's address can open it, without signing in.`,
			)
		)
			return;
		void changing.run([name, open], (options) =>
			store.setPublic(name, open, options),
		);
	};
	return (
		<>
			<div class="media-head">
				<Link to="/media" search={{}} class="crumb">
					All folders
				</Link>
				<span class="slash">/</span>
				<strong>{props.name}</strong>
				<Show when={props.known}>
					<Tag tone={props.public ? "warning" : "neutral"}>
						{props.public ? "Public" : "Signed-in people"}
					</Tag>
				</Show>
				<Show when={props.known && can("media.admin")}>
					<Button
						size="small"
						loading={changing.pending()}
						onClick={toggle}
					>
						{props.public ? "Make private" : "Make public"}
					</Button>
				</Show>
			</div>
			<Show when={changing.error()}>
				<Notice error>{changing.error()}</Notice>
			</Show>
		</>
	);
}

function Uploader(props: {
	into: string;
	upload: (prefix: string, files: File[]) => Promise<void>;
}) {
	const [over, setOver] = createSignal(false);
	const [prefix, setPrefix] = createSignal(props.into);
	const [error, setError] = createSignal("");
	let picker!: HTMLInputElement;
	const send = (list: FileList | null | undefined) => {
		const files = [...(list ?? [])];
		if (!files.length) return;
		if (!prefix().trim()) {
			setError("Name a folder to upload into.");
			return;
		}
		setError("");
		void props.upload(prefix(), files);
	};
	return (
		<section
			class="media-drop"
			aria-label="Upload"
			data-over={over() ? "" : undefined}
			onDragOver={(event) => {
				event.preventDefault();
				setOver(true);
			}}
			onDragLeave={() => setOver(false)}
			onDrop={(event) => {
				event.preventDefault();
				setOver(false);
				send(event.dataTransfer?.files);
			}}
		>
			<Field
				label="Folder"
				placeholder="web"
				maxlength={400}
				value={prefix()}
				error={error()}
				onInput={setPrefix}
			/>
			<Button
				variant="primary"
				onClick={() => {
					if (prefix().trim()) picker.click();
					else setError("Name a folder to upload into.");
				}}
			>
				Choose files
			</Button>
			<input
				ref={picker}
				type="file"
				multiple
				aria-label="Files"
				onChange={(event) => {
					send(event.currentTarget.files);
					event.currentTarget.value = "";
				}}
			/>
			<p class="muted">
				Or drop them here. A file with the same name replaces the one
				there.
			</p>
		</section>
	);
}

function Uploads(props: { uploads: readonly MediaUpload[] }) {
	return (
		<Card title="Uploading" flush>
			<ul class="media-list">
				<For each={props.uploads} keyed={(upload) => upload.id}>
					{(upload) => (
						<li class="media-row">
							<div class="media-name">
								{upload().path}
								<span class="muted">
									{upload().error ??
										`${formatBytes(upload().sent)} of ${formatBytes(upload().size)}`}
								</span>
							</div>
							<Show when={!upload().error}>
								<progress
									max={upload().size || 1}
									value={upload().sent}
									aria-label={upload().path}
								/>
							</Show>
							<Button
								size="small"
								onClick={() => store.dismiss(upload().id)}
							>
								{upload().error ? "Dismiss" : "Cancel"}
							</Button>
						</li>
					)}
				</For>
			</ul>
		</Card>
	);
}

function Folders() {
	return (
		<Card title="Folders" flush>
			<Show
				when={media().folders}
				fallback={
					<Show when={!media().error}>
						<Spinner label="Loading folders" />
					</Show>
				}
			>
				{(folders) => (
					<Show
						when={folders().length}
						fallback={
							<Empty title="No files yet">
								Upload images, video or any other file, and use
								its address anywhere.
							</Empty>
						}
					>
						<ul class="media-list" aria-label="Folders">
							<For each={folders()}>
								{(entry) => (
									<li class="media-row">
										<span class="media-thumb">
											<Icon name="folder" />
										</span>
										<div class="media-name">
											<Link
												to="/media"
												search={{ folder: entry.name }}
											>
												<strong>{entry.name}</strong>
											</Link>
											<span class="muted">
												{entry.files}{" "}
												{entry.files === 1
													? "file"
													: "files"}
												, {formatBytes(entry.bytes)}
											</span>
										</div>
										<Show when={entry.public}>
											<Tag tone="warning">Public</Tag>
										</Show>
									</li>
								)}
							</For>
						</ul>
					</Show>
				)}
			</Show>
		</Card>
	);
}

function Files() {
	const changing = createMutation();
	const remove = (file: MediaFile) => {
		if (
			!window.confirm(
				`Delete ${file.path}? Its addresses stop working everywhere they're used.`,
			)
		)
			return;
		void changing.run(["all", file.path, file.version], (options) =>
			store.remove(file.path, options),
		);
	};
	const removeOld = (file: MediaFile) => {
		if (
			!window.confirm(
				`Delete the uploads ${file.path} replaced? Their permanent URLs stop working.`,
			)
		)
			return;
		void changing.run(["old", file.path, file.version], (options) =>
			store.removeOld(file.path, options),
		);
	};
	return (
		<Card title="Files" flush>
			<Show when={changing.error()}>
				<Notice error>{changing.error()}</Notice>
			</Show>
			<Show
				when={media().files}
				fallback={
					<Show when={!media().error}>
						<Spinner label="Loading files" />
					</Show>
				}
			>
				{(files) => (
					<Show
						when={files().length}
						fallback={<Empty title="No files in this folder" />}
					>
						<ul class="media-list" aria-label="Files">
							<For each={files()}>
								{(file) => (
									<FileRow
										file={file}
										busy={changing.pending()}
										remove={() => remove(file)}
										removeOld={() => removeOld(file)}
									/>
								)}
							</For>
						</ul>
					</Show>
				)}
			</Show>
			<Show when={media().nextAfter}>
				<div class="media-row">
					<Button size="small" onClick={() => void store.more()}>
						Show more
					</Button>
				</div>
			</Show>
		</Card>
	);
}

function FileRow(props: {
	file: MediaFile;
	busy: boolean;
	remove: () => void;
	removeOld: () => void;
}) {
	const name = () => props.file.path.slice(props.file.path.indexOf("/") + 1);
	return (
		<li class="media-row">
			<span class="media-thumb">
				<Show
					when={hasThumbnail(props.file)}
					fallback={<Icon name="file" />}
				>
					<img src={props.file.versionUrl} alt="" loading="lazy" />
				</Show>
			</span>
			<div class="media-name">
				<a href={props.file.url} target="_blank" rel="noreferrer">
					{name()}
				</a>
				<span class="muted">
					{formatBytes(props.file.size)} ·{" "}
					{props.file.label ?? nameOf(props.file.uploadedBy)} ·{" "}
					<Time at={props.file.uploadedAt} />
				</span>
			</div>
			<div class="inline">
				<Copy label="Copy URL" text={props.file.url} />
				<Copy
					label="Copy permanent URL"
					title="Keeps serving this exact upload after the file is replaced"
					text={props.file.versionUrl}
				/>
				<Show when={can("media.write")}>
					<Show when={props.file.versions > 1}>
						<Button
							size="small"
							disabled={props.busy}
							title={`Frees ${formatBytes(props.file.bytes - props.file.size)}`}
							onClick={props.removeOld}
						>
							Delete {props.file.versions - 1} old
						</Button>
					</Show>
					<Button
						size="small"
						variant="danger"
						aria-label={`Delete ${name()}`}
						disabled={props.busy}
						onClick={props.remove}
					>
						Delete
					</Button>
				</Show>
			</div>
		</li>
	);
}

function Copy(props: { label: string; text: string; title?: string }) {
	const [copied, setCopied] = createSignal(false);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(props.text);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch {
			window.prompt(props.label, props.text);
		}
	};
	return (
		<Button size="small" title={props.title} onClick={() => void copy()}>
			{copied() ? "Copied" : props.label}
		</Button>
	);
}
