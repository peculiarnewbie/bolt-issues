import { asc, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { newId } from "./ids";
import type { WriteContext, Written } from "./issues";
import { issueEvents, issueLabels, issues, labels, teams } from "./issues-sql";
import { conflict, invalid, notFound } from "./problem";
import { chunk, teamBatch } from "./sync";

type Db = DrizzleD1Database;

export type Label = {
	id: string;
	team: string;
	name: string;
	color: string;
	description: string;
};

export type LabelInput = {
	name: string;
	color: string;
	description?: string;
};

export type LabelPatch = {
	name?: string;
	color?: string;
	description?: string;
};

const COLOR = /^#[0-9a-fA-F]{6}$/;

const cleanName = (name: string) => {
	const clean = name.trim();
	if (clean.length === 0) throw invalid("A label needs a name.");
	if (clean.length > 80)
		throw invalid("Keep a label's name under 80 characters.");
	return clean;
};

const cleanColor = (color: string) => {
	if (!COLOR.test(color)) {
		throw invalid(`"${color}" isn't a color. Use #rrggbb, like #d33f33.`);
	}
	return color;
};

const teamOf = async (db: Db, team: string) => {
	const [found] = await db
		.select({ key: teams.key })
		.from(teams)
		.where(eq(teams.key, team));
	if (!found) {
		throw notFound(
			`There's no team ${team}. Create it with createTeam first.`,
		);
	}
};

const named = (rows: Label[], name: string) =>
	rows.find((row) => row.name.toLowerCase() === name.toLowerCase());

/** The team's labels, by name. */
export async function listLabels(db: Db, team: string): Promise<Label[]> {
	const key = team.toUpperCase();
	const rows = await db
		.select()
		.from(labels)
		.where(eq(labels.team, key))
		.orderBy(asc(labels.name));
	return rows.map((row) => ({ ...row }));
}

/** Creates a label in a team. Label names are unique in the team. */
export async function createLabel(
	context: WriteContext,
	team: string,
	input: LabelInput,
): Promise<{ id: string } & Written> {
	const { db } = context;
	const key = team.toUpperCase();
	const name = cleanName(input.name);
	const color = cleanColor(input.color);
	await teamOf(db, key);
	const existing = await listLabels(db, key);
	const clash = named(existing, name);
	if (clash) {
		throw conflict(
			`There's already a label "${clash.name}" in ${key}. Pick a ` +
				`different name, or update that label instead.`,
		);
	}
	const id = newId();
	const { version } = await teamBatch(
		context,
		key,
		[],
		[
			db.insert(labels).values({
				id,
				team: key,
				name,
				color,
				description: input.description ?? "",
			}),
		],
		{ fields: { id } },
	);
	return { id, version };
}

async function labelById(db: Db, id: string) {
	const [label] = await db.select().from(labels).where(eq(labels.id, id));
	if (!label) {
		throw notFound(
			`There's no label ${id}. List the team's labels with listLabels.`,
		);
	}
	return label;
}

const teamVersionOf = async (db: Db, team: string) => {
	const [row] = await db
		.select({ version: teams.version })
		.from(teams)
		.where(eq(teams.key, team));
	return row!.version;
};

/** Changes a label's name, color or description. */
export async function updateLabel(
	context: WriteContext,
	labelId: string,
	patch: LabelPatch,
): Promise<Written> {
	const { db } = context;
	const label = await labelById(db, labelId);
	const set: Partial<typeof labels.$inferInsert> = {};
	if (patch.name !== undefined) {
		const name = cleanName(patch.name);
		if (name !== label.name) {
			const clash = named(await listLabels(db, label.team), name);
			if (clash && clash.id !== label.id) {
				throw conflict(
					`There's already a label "${clash.name}" in ` +
						`${label.team}. Pick a different name, or update ` +
						`that label instead.`,
				);
			}
			set.name = name;
		}
	}
	if (patch.color !== undefined) {
		const color = cleanColor(patch.color);
		if (color !== label.color) set.color = color;
	}
	if (
		patch.description !== undefined &&
		patch.description !== label.description
	) {
		set.description = patch.description;
	}
	if (Object.keys(set).length === 0) {
		return { version: await teamVersionOf(db, label.team) };
	}
	const { version } = await teamBatch(
		context,
		label.team,
		[],
		[db.update(labels).set(set).where(eq(labels.id, label.id))],
	);
	return { version };
}

/** Deletes a label and removes it from every issue that had it. */
export async function deleteLabel(
	context: WriteContext,
	labelId: string,
): Promise<Written> {
	const { db } = context;
	const label = await labelById(db, labelId);
	const now = (context.now?.() ?? new Date()).toISOString();
	const affected = await db
		.select({ issueId: issueLabels.issueId })
		.from(issueLabels)
		.where(eq(issueLabels.labelId, label.id));
	const ids = affected.map((row) => row.issueId);
	const writes: BatchItem<"sqlite">[] = [
		db.delete(issueLabels).where(eq(issueLabels.labelId, label.id)),
		db.delete(labels).where(eq(labels.id, label.id)),
	];
	for (const part of chunk(ids, 50)) {
		writes.push(
			db
				.update(issues)
				.set({ updatedAt: now })
				.where(inArray(issues.id, part)),
		);
	}
	// Each event row binds 8 params; 10 rows a statement stays under 100.
	for (const part of chunk(ids, 10)) {
		writes.push(
			db.insert(issueEvents).values(
				part.map((issueId) => ({
					id: newId(),
					issueId,
					kind: "updated",
					actorId: context.author.userId,
					via: context.author.via,
					label: context.author.label ?? null,
					detail: { labelRemoved: label.id },
					createdAt: now,
				})),
			),
		);
	}
	const { version } = await teamBatch(context, label.team, [], writes, {
		related: ids,
	});
	return { version };
}
