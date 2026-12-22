import type { ArtifactDiffFile, DiffFileStatus } from "@cloudflare/artifacts";
import { useMemo, type ReactNode } from "react";
import { Card, Notice, Tag, type Tone } from "../ui";
import type { FileChangeStatus } from "./api";
import { diffLines, parseUnifiedPatch, type DiffHunk } from "./diff";

export function fileStatusTone(
	status: DiffFileStatus | FileChangeStatus,
): Tone {
	switch (status) {
		case "added":
			return "success";
		case "deleted":
			return "danger";
		case "renamed":
			return "info";
		default:
			return "warning";
	}
}

export function DiffHunksTable(props: {
	hunks: readonly DiffHunk[];
	emptyMessage?: string | undefined;
}) {
	if (props.hunks.length === 0) {
		return (
			<div className="ui-card-body ui-card-body-alone">
				<span className="muted">
					{props.emptyMessage ?? "No text line changes."}
				</span>
			</div>
		);
	}

	return (
		<div className="git-code-scroll">
			<table className="git-diff-table">
				<tbody>
					{props.hunks.map((hunk, hunkIdx) => (
						<HunkRows
							key={`${hunkIdx}-${hunk.header}`}
							hunk={hunk}
						/>
					))}
				</tbody>
			</table>
		</div>
	);
}

function HunkRows(props: { hunk: DiffHunk }) {
	return (
		<>
			<tr className="git-diff-hunk">
				<td className="git-diff-num" />
				<td className="git-diff-num" />
				<td className="git-diff-sign" />
				<td className="git-diff-code">{props.hunk.header}</td>
			</tr>
			{props.hunk.lines.map((line, index) => (
				<tr
					key={index}
					className={
						line.kind === "add"
							? "git-diff-add"
							: line.kind === "del"
								? "git-diff-del"
								: undefined
					}
				>
					<td className="git-diff-num">{line.oldLine ?? ""}</td>
					<td className="git-diff-num">{line.newLine ?? ""}</td>
					<td className="git-diff-sign">
						{line.kind === "add"
							? "+"
							: line.kind === "del"
								? "-"
								: " "}
					</td>
					<td className="git-diff-code">{line.text}</td>
				</tr>
			))}
		</>
	);
}

export function ArtifactFileDiffCard(props: {
	file: ArtifactDiffFile;
	headerAction?: ReactNode;
}) {
	const { file } = props;
	const hunks = useMemo(() => {
		if (file.kind !== "text") return [];
		if (file.patch) return parseUnifiedPatch(file.patch);
		return diffLines(
			file.status === "added" ? null : file.oldFile.contents,
			file.status === "deleted" ? null : file.newFile.contents,
		).hunks;
	}, [file]);

	const label =
		file.oldPath && file.oldPath !== file.path
			? `${file.oldPath} → ${file.path}`
			: file.path;

	return (
		<Card
			flush
			title={
				<span className="inline">
					<Tag tone={fileStatusTone(file.status)}>{file.status}</Tag>
					<span className="code">{label}</span>
				</span>
			}
			detail={
				<span className="inline">
					{file.kind === "text" && (
						<>
							<span className="git-stat-add">
								+{file.additions}
							</span>
							<span className="git-stat-del">
								-{file.deletions}
							</span>
						</>
					)}
					{props.headerAction}
				</span>
			}
		>
			{file.kind === "binary" ? (
				<div className="ui-card-body ui-card-body-alone">
					<Notice>Binary file changed; diff is not shown.</Notice>
				</div>
			) : file.kind === "too_large" ? (
				<div className="ui-card-body ui-card-body-alone">
					<Notice tone="warning">
						File is too large to display an inline diff.
					</Notice>
				</div>
			) : (
				<>
					{file.approximate && (
						<div className="ui-card-body ui-card-body-alone">
							<Notice tone="warning">
								Large diff shown as an approximate hunk.
							</Notice>
						</div>
					)}
					<DiffHunksTable
						hunks={hunks}
						emptyMessage={
							file.oldMode !== file.newMode
								? `File mode changed (${file.oldMode ?? "none"} → ${file.newMode ?? "none"}).`
								: "No line differences."
						}
					/>
				</>
			)}
		</Card>
	);
}

export function TextPairDiff(props: {
	oldText: string | null;
	newText: string | null;
	binary?: boolean | undefined;
	tooLarge?: boolean | undefined;
}) {
	const result = useMemo(
		() =>
			props.binary || props.tooLarge
				? null
				: diffLines(props.oldText, props.newText),
		[props.oldText, props.newText, props.binary, props.tooLarge],
	);

	if (props.binary) {
		return (
			<div className="ui-card-body ui-card-body-alone">
				<Notice>Binary file changed; diff is not shown.</Notice>
			</div>
		);
	}
	if (props.tooLarge) {
		return (
			<div className="ui-card-body ui-card-body-alone">
				<Notice tone="warning">
					File is too large to display an inline diff.
				</Notice>
			</div>
		);
	}
	return (
		<>
			{result?.approximate && (
				<div className="ui-card-body ui-card-body-alone">
					<Notice tone="warning">
						Large diff shown as an approximate hunk.
					</Notice>
				</div>
			)}
			<DiffHunksTable hunks={result?.hunks ?? []} />
		</>
	);
}
