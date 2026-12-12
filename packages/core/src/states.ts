import { asc, and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { newId } from "./ids";
import type { WriteContext, Written } from "./issues";
import {
	isClosed,
	issueEvents,
	issues,
	states,
	teams,
	STATE_CATEGORIES,
	type StateCategory,
} from "./issues-sql";
import { conflict, invalid, notFound } from "./problem";
import { teamBatch } from "./sync";

type Db = DrizzleD1Database;

export type State = typeof states.$inferSelect;

export type StateInput = {
	name: string;
	category: string;
	wipLimit?: number | null;
};

export type StatePatch = {
	name?: string;
	wipLimit?: number | null;
	position?: number;
};

const cleanName = (name: string) => {
	const clean = name.trim();
	if (clean.length === 0) throw invalid("A state needs a name.");
	if (clean.length > 80)
		throw invalid("Keep a state's name under 80 characters.");
	return clean;
};

const cleanCategory = (category: string): StateCategory => {
	if (!(STATE_CATEGORIES as readonly string[]).includes(category)) {
		throw invalid(
			`"${category}" isn't a state category. Categories: ` +
				`${STATE_CATEGORIES.join(", ")}.`,
		);
	}
	return category as StateCategory;
};

const cleanWipLimit = (wipLimit: number | null | undefined) => {
	if (wipLimit === undefined || wipLimit === null) return wipLimit;
	if (!Number.isInteger(wipLimit) || wipLimit < 0) {
		throw invalid(
			"A wip limit is a whole number of issues, or null for no limit.",
		);
	}
	return wipLimit;
};

const order = (category: StateCategory) => STATE_CATEGORIES.indexOf(category);

/** The team's states in board order: position, then category, then name. */
export async function statesOfTeam(db: Db, team: string): Promise<State[]> {
	const rows = await db
		.select()
		.from(states)
		.where(eq(states.team, team.toUpperCase()))
		.orderBy(asc(states.position));
	return rows.sort(
		(a, b) =>
			a.position - b.position ||
			order(a.category) - order(b.category) ||
			a.name.localeCompare(b.name),
	);
}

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

const clashIn = (rows: State[], name: string, exceptId?: string) =>
	rows.find(
		(row) =>
			row.id !== exceptId &&
			row.name.toLowerCase() === name.toLowerCase(),
	);

const describeStates = (rows: State[]) =>
	rows.map((s) => `${s.name} (${s.id})`).join(", ");

/**
 * Creates a state at the end of its category's group, so the board keeps
 * its categories in order (backlog, unstarted, started, review, done,
 * canceled) and later states shift down one position.
 */
export async function createState(
	context: WriteContext,
	team: string,
	input: StateInput,
): Promise<{ id: string } & Written> {
	const { db } = context;
	const key = team.toUpperCase();
	const name = cleanName(input.name);
	const category = cleanCategory(input.category);
	const wipLimit = cleanWipLimit(input.wipLimit) ?? null;
	await teamOf(db, key);
	const current = await statesOfTeam(db, key);
	const clash = clashIn(current, name);
	if (clash) {
		throw conflict(
			`There's already a state "${clash.name}" in ${key}. Pick a ` +
				`different name, or update that state instead.`,
		);
	}
	const at = current.findIndex((s) => order(s.category) > order(category));
	const position = at === -1 ? current.length : at;
	const id = newId();
	const writes: BatchItem<"sqlite">[] = [
		db.insert(states).values({
			id,
			team: key,
			name,
			category,
			position,
			wipLimit,
		}),
	];
	current.forEach((state, index) => {
		const moved = index >= position ? index + 1 : index;
		if (moved !== state.position) {
			writes.push(
				db
					.update(states)
					.set({ position: moved })
					.where(eq(states.id, state.id)),
			);
		}
	});
	const { version } = await teamBatch(context, key, [], writes, {
		fields: { id },
	});
	return { id, version };
}

async function stateById(db: Db, id: string) {
	const [state] = await db.select().from(states).where(eq(states.id, id));
	if (!state) {
		throw notFound(
			`There's no state ${id}. Pull the team with pullTeam to see ` +
				`its states.`,
		);
	}
	return state;
}

const teamVersionOf = async (db: Db, team: string) => {
	const [row] = await db
		.select({ version: teams.version })
		.from(teams)
		.where(eq(teams.key, team));
	return row!.version;
};

/** Changes a state's name, wip limit or board position. */
export async function updateState(
	context: WriteContext,
	stateId: string,
	patch: StatePatch,
): Promise<Written> {
	const { db } = context;
	const state = await stateById(db, stateId);
	const current = await statesOfTeam(db, state.team);
	const set: Partial<typeof states.$inferInsert> = {};
	if (patch.name !== undefined) {
		const name = cleanName(patch.name);
		if (name !== state.name) {
			const clash = clashIn(current, name, state.id);
			if (clash) {
				throw conflict(
					`There's already a state "${clash.name}" in ` +
						`${state.team}. Pick a different name, or update ` +
						`that state instead.`,
				);
			}
			set.name = name;
		}
	}
	if (patch.wipLimit !== undefined) {
		const wipLimit = cleanWipLimit(patch.wipLimit);
		if (wipLimit !== state.wipLimit) set.wipLimit = wipLimit ?? null;
	}
	const writes: BatchItem<"sqlite">[] = [];
	if (patch.position !== undefined) {
		if (!Number.isInteger(patch.position)) {
			throw invalid("A state's position is a whole number.");
		}
		// An out-of-range position lands at the nearest end.
		const to = Math.max(0, Math.min(patch.position, current.length - 1));
		const next = current.filter((s) => s.id !== state.id);
		next.splice(to, 0, state);
		next.forEach((row, index) => {
			if (row.position !== index) {
				writes.push(
					db
						.update(states)
						.set({ position: index })
						.where(eq(states.id, row.id)),
				);
			}
		});
	}
	if (Object.keys(set).length === 0 && writes.length === 0) {
		return { version: await teamVersionOf(db, state.team) };
	}
	if (Object.keys(set).length > 0) {
		writes.push(db.update(states).set(set).where(eq(states.id, state.id)));
	}
	const { version } = await teamBatch(context, state.team, [], writes);
	return { version };
}

const chunk = <T>(items: readonly T[], size: number): T[][] => {
	const out: T[][] = [];
	for (let at = 0; at < items.length; at += size) {
		out.push(items.slice(at, at + size));
	}
	return out;
};

/**
 * Deletes a state. Issues in it move to `moveTo`, a state in the same
 * team, which is required while any issue uses the state. A team always
 * keeps at least one open and one closed state.
 */
export async function deleteState(
	context: WriteContext,
	stateId: string,
	moveToInput?: string | { moveTo?: string },
): Promise<Written> {
	const { db } = context;
	const state = await stateById(db, stateId);
	const moveTo =
		typeof moveToInput === "string" ? moveToInput : moveToInput?.moveTo;
	const current = await statesOfTeam(db, state.team);
	const closed = current.filter((s) => isClosed(s.category));
	const open = current.filter((s) => !isClosed(s.category));
	if (isClosed(state.category) && closed.length === 1) {
		throw invalid(
			`${state.team} needs at least one closed (done or canceled) ` +
				`state. Create another closed state before deleting ` +
				`"${state.name}".`,
		);
	}
	if (!isClosed(state.category) && open.length === 1) {
		throw invalid(
			`${state.team} needs at least one open state. Create ` +
				`another open state before deleting "${state.name}".`,
		);
	}
	let target: State | undefined;
	if (moveTo !== undefined) {
		if (moveTo === state.id) {
			throw invalid(
				`Issues can't move to "${state.name}", the state being ` +
					`deleted. Pass another state's id as moveTo.`,
			);
		}
		target = current.find((s) => s.id === moveTo);
		if (!target) {
			throw invalid(
				`"${moveTo}" isn't one of ${state.team}'s states: ` +
					`${describeStates(current)}. Pass moveTo as one of ` +
					`those ids.`,
			);
		}
	}
	const now = (context.now?.() ?? new Date()).toISOString();
	const using = await db
		.select({ id: issues.id, parentId: issues.parentId })
		.from(issues)
		.where(eq(issues.stateId, state.id));
	if (using.length > 0 && !target) {
		throw invalid(
			`"${state.name}" still has ${using.length} ` +
				`${using.length === 1 ? "issue" : "issues"} in ` +
				`${state.team}. Pass moveTo=<state id> to move them: ` +
				`${describeStates(current)}.`,
		);
	}
	const ids = using.map((row) => row.id);
	const writes: BatchItem<"sqlite">[] = [];
	if (target && ids.length > 0) {
		const targetClosed = isClosed(target.category);
		for (const part of chunk(ids, 50)) {
			if (!targetClosed) {
				writes.push(
					db
						.update(issues)
						.set({
							stateId: target.id,
							stateChangedAt: now,
							updatedAt: now,
							closedAt: null,
						})
						.where(inArray(issues.id, part)),
				);
			} else {
				writes.push(
					db
						.update(issues)
						.set({
							stateId: target.id,
							stateChangedAt: now,
							updatedAt: now,
							closedAt: now,
						})
						.where(
							and(
								inArray(issues.id, part),
								isNull(issues.closedAt),
							),
						),
					db
						.update(issues)
						.set({
							stateId: target.id,
							stateChangedAt: now,
							updatedAt: now,
						})
						.where(
							and(
								inArray(issues.id, part),
								isNotNull(issues.closedAt),
							),
						),
				);
			}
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
						detail: {
							stateId: { from: state.id, to: target!.id },
						},
						createdAt: now,
					})),
				),
			);
		}
	}
	writes.push(db.delete(states).where(eq(states.id, state.id)));
	current
		.filter((s) => s.id !== state.id)
		.forEach((row, index) => {
			if (row.position !== index) {
				writes.push(
					db
						.update(states)
						.set({ position: index })
						.where(eq(states.id, row.id)),
				);
			}
		});
	const { version } = await teamBatch(context, state.team, [], writes, {
		related: using.flatMap((row) =>
			row.parentId ? [row.id, row.parentId] : [row.id],
		),
	});
	return { version };
}
