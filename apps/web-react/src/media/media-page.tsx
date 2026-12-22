import "@bolt-issues/client/styles/media.css";
import {
	createMediaStore,
	formatBytes,
	hasThumbnail,
	type MediaFile,
	type MediaSnapshot,
} from "@bolt-issues/client/media";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppBar, Icon, Time } from "../components/chrome";
import { useDirectory, useMutation, type Me } from "../hooks";
import { Link, type NavigateFn } from "../router";
import { Button, Card, Empty, Field, Notice, Spinner, Tag } from "../ui";

// Outside the page, so that uploads go on while someone looks elsewhere.
const store = createMediaStore();

const folderPath = (name: string) =>
	`/media?folder=${encodeURIComponent(name)}`;

export function MediaPage(props: {
	me: Me;
	folder: string | null;
	navigate: NavigateFn;
}) {
	const { me, folder, navigate } = props;
	const media = useSyncExternalStore(store.subscribe, store.getSnapshot);
	const can = (permission: string) => me.permissions.includes(permission);
	useEffect(() => void store.open(folder), [me.id, folder]);

	async function upload(prefix: string, files: File[]) {
		await store.upload(prefix, files);
		const into = prefix.trim().replace(/^\/+/, "").split("/")[0]!;
		const { folders } = store.getSnapshot();
		if (!folder && folders?.some((entry) => entry.name === into))
			navigate(folderPath(into));
	}

	return (
		<main className="panel">
			<AppBar
				title="Media"
				meta={
					media.folders && (
						<span className="muted">
							{formatBytes(
								media.folders.reduce(
									(sum, entry) => sum + entry.bytes,
									0,
								),
							)}
						</span>
					)
				}
			/>
			<div className="page-body">
				<div className="media">
					{folder && (
						<FolderHead
							key={folder}
							name={folder}
							known={media.folders?.find(
								(entry) => entry.name === folder,
							)}
							admin={can("media.admin")}
						/>
					)}
					{can("media.write") && (
						<Uploader
							key={folder ?? ""}
							into={folder ?? ""}
							upload={upload}
						/>
					)}
					{media.uploads.length > 0 && (
						<Uploads uploads={media.uploads} />
					)}
					{media.error && (
						<Notice error>
							{media.error}{" "}
							<Button
								size="small"
								onClick={() => void store.refresh()}
							>
								Retry
							</Button>
						</Notice>
					)}
					{folder ? (
						<Files media={media} writable={can("media.write")} />
					) : (
						<Folders media={media} />
					)}
				</div>
			</div>
		</main>
	);
}

function FolderHead(props: {
	name: string;
	known: { public: boolean } | undefined;
	admin: boolean;
}) {
	const { name, known } = props;
	const changing = useMutation();
	function toggle(open: boolean) {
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
	}
	return (
		<>
			<div className="media-head">
				<Link to="/media" className="crumb">
					All folders
				</Link>
				<span className="slash">/</span>
				<strong>{name}</strong>
				{known && (
					<Tag tone={known.public ? "warning" : "neutral"}>
						{known.public ? "Public" : "Signed-in people"}
					</Tag>
				)}
				{known && props.admin && (
					<Button
						size="small"
						loading={changing.pending}
						onClick={() => toggle(!known.public)}
					>
						{known.public ? "Make private" : "Make public"}
					</Button>
				)}
			</div>
			{changing.error && <Notice error>{changing.error}</Notice>}
		</>
	);
}

function Uploader(props: {
	into: string;
	upload: (prefix: string, files: File[]) => Promise<void>;
}) {
	const [over, setOver] = useState(false);
	const [prefix, setPrefix] = useState(props.into);
	const [error, setError] = useState("");
	const picker = useRef<HTMLInputElement>(null);
	const named = () => {
		const ok = !!prefix.trim();
		setError(ok ? "" : "Name a folder to upload into.");
		return ok;
	};
	function send(list: FileList | null) {
		const files = [...(list ?? [])];
		if (files.length && named()) void props.upload(prefix, files);
	}
	return (
		<section
			className="media-drop"
			aria-label="Upload"
			data-over={over ? "" : undefined}
			onDragOver={(event) => {
				event.preventDefault();
				setOver(true);
			}}
			onDragLeave={() => setOver(false)}
			onDrop={(event) => {
				event.preventDefault();
				setOver(false);
				send(event.dataTransfer.files);
			}}
		>
			<Field
				label="Folder"
				placeholder="web"
				maxLength={400}
				value={prefix}
				error={error}
				onInput={setPrefix}
			/>
			<Button
				variant="primary"
				onClick={() => named() && picker.current?.click()}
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
			<p className="muted">
				Or drop them here. A file with the same name replaces the one
				there.
			</p>
		</section>
	);
}

function Uploads({ uploads }: Pick<MediaSnapshot, "uploads">) {
	return (
		<Card title="Uploading" flush>
			<ul className="media-list">
				{uploads.map(({ id, path, size, sent, error }) => (
					<li key={id} className="media-row">
						<div className="media-name">
							{path}
							<span className="muted">
								{error ??
									`${formatBytes(sent)} of ${formatBytes(size)}`}
							</span>
						</div>
						{!error && (
							<progress
								max={size || 1}
								value={sent}
								aria-label={path}
							/>
						)}
						<Button size="small" onClick={() => store.dismiss(id)}>
							{error ? "Dismiss" : "Cancel"}
						</Button>
					</li>
				))}
			</ul>
		</Card>
	);
}

function Folders({ media }: { media: MediaSnapshot }) {
	const { folders, error } = media;
	return (
		<Card title="Folders" flush>
			{!folders && !error && <Spinner label="Loading folders" />}
			{folders && !folders.length && (
				<Empty title="No files yet">
					Upload images, video or any other file, and use its address
					anywhere.
				</Empty>
			)}
			{!!folders?.length && (
				<ul className="media-list" aria-label="Folders">
					{folders.map((entry) => (
						<li key={entry.name} className="media-row">
							<span className="media-thumb">
								<Icon name="folder" />
							</span>
							<div className="media-name">
								<Link to={folderPath(entry.name)}>
									<strong>{entry.name}</strong>
								</Link>
								<span className="muted">
									{entry.files}{" "}
									{entry.files === 1 ? "file" : "files"},{" "}
									{formatBytes(entry.bytes)}
								</span>
							</div>
							{entry.public && <Tag tone="warning">Public</Tag>}
						</li>
					))}
				</ul>
			)}
		</Card>
	);
}

function Files(props: { media: MediaSnapshot; writable: boolean }) {
	const { files, error, nextAfter } = props.media;
	const changing = useMutation();
	function remove(file: MediaFile) {
		if (
			!window.confirm(
				`Delete ${file.path}? Its addresses stop working everywhere they're used.`,
			)
		)
			return;
		void changing.run(["all", file.path, file.version], (options) =>
			store.remove(file.path, options),
		);
	}
	function removeOld(file: MediaFile) {
		if (
			!window.confirm(
				`Delete the uploads ${file.path} replaced? Their permanent URLs stop working.`,
			)
		)
			return;
		void changing.run(["old", file.path, file.version], (options) =>
			store.removeOld(file.path, options),
		);
	}
	return (
		<Card title="Files" flush>
			{changing.error && <Notice error>{changing.error}</Notice>}
			{!files && !error && <Spinner label="Loading files" />}
			{files && !files.length && (
				<Empty title="No files in this folder" />
			)}
			{!!files?.length && (
				<ul className="media-list" aria-label="Files">
					{files.map((file) => (
						<FileRow
							key={file.path}
							file={file}
							writable={props.writable}
							busy={changing.pending}
							remove={() => remove(file)}
							removeOld={() => removeOld(file)}
						/>
					))}
				</ul>
			)}
			{nextAfter && (
				<div className="media-row">
					<Button size="small" onClick={() => void store.more()}>
						Show more
					</Button>
				</div>
			)}
		</Card>
	);
}

function FileRow(props: {
	file: MediaFile;
	writable: boolean;
	busy: boolean;
	remove: () => void;
	removeOld: () => void;
}) {
	const { file, busy } = props;
	const { nameOf } = useDirectory();
	const name = file.path.slice(file.path.indexOf("/") + 1);
	return (
		<li className="media-row">
			<span className="media-thumb">
				{hasThumbnail(file) ? (
					<img src={file.versionUrl} alt="" loading="lazy" />
				) : (
					<Icon name="file" />
				)}
			</span>
			<div className="media-name">
				<a href={file.url} target="_blank" rel="noreferrer">
					{name}
				</a>
				<span className="muted">
					{formatBytes(file.size)} ·{" "}
					{file.label ?? nameOf(file.uploadedBy)} ·{" "}
					<Time at={file.uploadedAt} />
				</span>
			</div>
			<div className="inline">
				<Copy label="Copy URL" text={file.url} />
				<Copy
					label="Copy permanent URL"
					title="Keeps serving this exact upload after the file is replaced"
					text={file.versionUrl}
				/>
				{props.writable && file.versions > 1 && (
					<Button
						size="small"
						disabled={busy}
						title={`Frees ${formatBytes(file.bytes - file.size)}`}
						onClick={props.removeOld}
					>
						Delete {file.versions - 1} old
					</Button>
				)}
				{props.writable && (
					<Button
						size="small"
						variant="danger"
						aria-label={`Delete ${name}`}
						disabled={busy}
						onClick={props.remove}
					>
						Delete
					</Button>
				)}
			</div>
		</li>
	);
}

function Copy(props: { label: string; text: string; title?: string }) {
	const [copied, setCopied] = useState(false);
	async function copy() {
		try {
			await navigator.clipboard.writeText(props.text);
			setCopied(true);
			setTimeout(() => setCopied(false), 1500);
		} catch {
			window.prompt(props.label, props.text);
		}
	}
	return (
		<Button size="small" title={props.title} onClick={() => void copy()}>
			{copied ? "Copied" : props.label}
		</Button>
	);
}
