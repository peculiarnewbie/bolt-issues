import {
	DEFAULT_TOKEN_DAYS,
	TOKEN_LIFETIMES,
	type AccessToken,
	type AccessTokens,
} from "@bolt-issues/client/api";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AppBar, Icon, Time } from "../components/chrome";
import { api, detailOf, saved, useMutation } from "../hooks";
import { Button, Card, Empty, Field, Notice, Spinner } from "../ui";

type Made = { name: string; token: string };

export function TokensPage() {
	const [list, setList] = useState<AccessTokens | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [made, setMade] = useState<Made | null>(null);
	const revoking = useMutation();

	const load = useCallback(async () => {
		setError(null);
		const { data, error } = await api
			.listTokens()
			.catch(() => ({ data: null, error: null }));
		if (data) setList(data);
		else setError(detailOf(error));
	}, []);
	useEffect(() => void load(), [load]);

	function revoke({ id, name }: AccessToken) {
		if (!window.confirm(`Revoke ${name}? Whatever uses it stops working.`))
			return;
		void revoking.run(id, async (options) => {
			saved(await api.revokeToken(id, options));
			await load();
		});
	}

	return (
		<main className="panel">
			<AppBar title="Access tokens" />
			<div className="page-body">
				<div className="tokens">
					<p className="muted">
						A token lets an agent, a script or Git act for you, with
						only the permissions you pick. What it writes is shown
						under your name with the token's.
					</p>
					{error && (
						<Notice error>
							{error}{" "}
							<Button size="small" onClick={() => void load()}>
								Retry
							</Button>
						</Notice>
					)}
					{made && (
						<MadeToken
							key={made.token}
							{...made}
							done={() => setMade(null)}
						/>
					)}
					{!list && !error && <Spinner label="Loading tokens" />}
					{list &&
						(list.unavailable ? (
							<Notice tone="warning">{list.unavailable}</Notice>
						) : (
							<NewToken
								grantable={list.grantable}
								made={(token) => {
									setMade(token);
									void load();
								}}
							/>
						))}
					{list && (
						<Card title="Your tokens" flush>
							{revoking.error && (
								<Notice error>{revoking.error}</Notice>
							)}
							{list.tokens.length ? (
								<TokenTable
									tokens={list.tokens}
									busy={revoking.pending}
									revoke={revoke}
								/>
							) : (
								<Empty title="No tokens yet" />
							)}
						</Card>
					)}
				</div>
			</div>
		</main>
	);
}

function TokenTable(props: {
	tokens: AccessToken[];
	busy: boolean;
	revoke: (token: AccessToken) => void;
}) {
	const now = new Date().toISOString();
	return (
		<div className="table-scroll">
			<table className="data-table" aria-label="Your tokens">
				<thead>
					<tr>
						<th>Name</th>
						<th>Permissions</th>
						<th>Last used</th>
						<th>Expires</th>
						<th />
					</tr>
				</thead>
				<tbody>
					{props.tokens.map((token) => (
						<tr key={token.id}>
							<td>
								<strong>{token.name}</strong>
							</td>
							<td>
								<span className="code">
									{token.scopes.join(", ")}
								</span>
							</td>
							<td>
								{token.lastUsedAt ? (
									<Time at={token.lastUsedAt} />
								) : (
									"Never"
								)}
							</td>
							<td>
								{token.expiresAt > now ? (
									<Time at={token.expiresAt} />
								) : (
									"Expired"
								)}
							</td>
							<td>
								<Button
									size="small"
									variant="danger"
									aria-label={`Revoke ${token.name}`}
									disabled={props.busy}
									onClick={() => props.revoke(token)}
								>
									Revoke
								</Button>
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function NewToken(props: {
	grantable: AccessTokens["grantable"];
	made: (token: Made) => void;
}) {
	const creating = useMutation();
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = event.currentTarget;
		const fields = new FormData(form);
		const input = {
			name: String(fields.get("name")),
			scopes: fields.getAll("scope").map(String),
			expiresInDays: Number(fields.get("days")),
		};
		void creating.run(input, async (options) => {
			props.made(await api.createToken(input, options));
			form.reset();
		});
	}
	return (
		<Card title="New token">
			<form className="editor" onSubmit={submit}>
				<Field
					label="Name"
					name="name"
					required
					maxLength={60}
					placeholder="Build agent"
					description="What will use it. One token for each makes them easy to tell apart and revoke."
				/>
				<Field label="Expires after">
					{(control) => (
						<select
							{...control}
							name="days"
							defaultValue={DEFAULT_TOKEN_DAYS}
						>
							{TOKEN_LIFETIMES.map(({ days, label }) => (
								<option key={days} value={days}>
									{label}
								</option>
							))}
						</select>
					)}
				</Field>
				<div className="stack" role="group" aria-label="Permissions">
					{props.grantable.map(({ name, description }) => (
						<label key={name} className="check-line">
							<input type="checkbox" name="scope" value={name} />
							<span>
								<span className="code">{name}</span>{" "}
								<span className="muted">{description}</span>
							</span>
						</label>
					))}
				</div>
				{creating.error && <Notice error>{creating.error}</Notice>}
				<div className="actions">
					<Button
						type="submit"
						variant="primary"
						loading={creating.pending}
					>
						Create token
					</Button>
				</div>
			</form>
		</Card>
	);
}

function MadeToken(props: Made & { done: () => void }) {
	const [copied, setCopied] = useState(false);
	async function copy() {
		try {
			await navigator.clipboard.writeText(props.token);
			setCopied(true);
		} catch {
			// It stays on screen to select by hand.
		}
	}
	return (
		<Card title={`Copy the token for ${props.name}`}>
			<div className="stack">
				<p>
					This is the only time it's shown. Send it as{" "}
					<span className="code">Authorization: Bearer</span>, or give
					it to Git as the password.
				</p>
				<code className="token-secret">{props.token}</code>
				<div className="actions">
					<Button variant="primary" onClick={() => void copy()}>
						<Icon name="copy" />
						{copied ? "Copied" : "Copy"}
					</Button>
					<Button onClick={props.done}>Done</Button>
				</div>
			</div>
		</Card>
	);
}
