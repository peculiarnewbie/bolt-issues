import { createFileRoute } from "@tanstack/solid-router";
import { createEffect, createSignal, For, Show } from "solid-js";
import { Button, Card, Empty, Field, Notice, Spinner } from "@bolt-issues/ui";
import {
	createApiClient,
	DEFAULT_TOKEN_DAYS,
	detailOf,
	TOKEN_LIFETIMES,
	type AccessToken,
	type AccessTokens,
} from "@bolt-issues/client/api";
import { AppBar, Icon, Time } from "../components/chrome";
import { createMutation, saved } from "../components/mutation";
import { me, requireSession } from "../session";

export const Route = createFileRoute("/tokens")({
	loader: async ({ location }) => {
		await requireSession(location);
	},
	component: TokensPage,
});

const api = createApiClient();

function TokensPage() {
	const [list, setList] = createSignal<AccessTokens | null>(null);
	const [error, setError] = createSignal<string | null>(null);
	const [made, setMade] = createSignal<{
		name: string;
		token: string;
	} | null>(null);
	const revoking = createMutation();

	const load = async () => {
		setError(null);
		const { data, error } = await api
			.listTokens()
			.catch(() => ({ data: null, error: null }));
		if (data) setList(data);
		else setError(detailOf(error));
	};
	createEffect(
		() => me()?.id,
		(id) => {
			if (id) void load();
		},
	);

	const revoke = ({ id, name }: AccessToken) => {
		if (!window.confirm(`Revoke ${name}? Whatever uses it stops working.`))
			return;
		void revoking.run(id, async (options) => {
			saved(await api.revokeToken(id, options));
			await load();
		});
	};

	return (
		<main class="panel">
			<AppBar title="Access tokens" />
			<div class="page-body">
				<div class="tokens">
					<p class="muted">
						A token lets an agent, a script or Git act for you, with
						only the permissions you pick. What it writes is shown
						under your name with the token's.
					</p>
					<Show when={error()}>
						{(message) => (
							<Notice error>
								{message()}{" "}
								<Button
									size="small"
									onClick={() => void load()}
								>
									Retry
								</Button>
							</Notice>
						)}
					</Show>
					<Show when={made()}>
						{(token) => (
							<Made
								name={token().name}
								token={token().token}
								done={() => setMade(null)}
							/>
						)}
					</Show>
					<Show
						when={list()}
						fallback={
							<Show when={!error()}>
								<Spinner label="Loading tokens" />
							</Show>
						}
					>
						{(found) => (
							<>
								<Show
									when={!found().unavailable}
									fallback={
										<Notice tone="warning">
											{found().unavailable}
										</Notice>
									}
								>
									<NewToken
										grantable={found().grantable}
										made={(token) => {
											setMade(token);
											void load();
										}}
									/>
								</Show>
								<Card title="Your tokens" flush>
									<Show when={revoking.error()}>
										<Notice error>
											{revoking.error()}
										</Notice>
									</Show>
									<Show
										when={found().tokens.length}
										fallback={
											<Empty title="No tokens yet" />
										}
									>
										<TokenTable
											tokens={found().tokens}
											busy={revoking.pending()}
											revoke={revoke}
										/>
									</Show>
								</Card>
							</>
						)}
					</Show>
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
	return (
		<div class="table-scroll">
			<table class="data-table" aria-label="Your tokens">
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
					<For each={props.tokens}>
						{(token) => (
							<tr>
								<td>
									<strong>{token.name}</strong>
								</td>
								<td>
									<span class="code">
										{token.scopes.join(", ")}
									</span>
								</td>
								<td>
									<Show
										when={token.lastUsedAt}
										fallback="Never"
									>
										{(at) => <Time at={at()} />}
									</Show>
								</td>
								<td>
									<Show
										when={
											token.expiresAt >
											new Date().toISOString()
										}
										fallback="Expired"
									>
										<Time at={token.expiresAt} />
									</Show>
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
						)}
					</For>
				</tbody>
			</table>
		</div>
	);
}

function NewToken(props: {
	grantable: AccessTokens["grantable"];
	made: (token: { name: string; token: string }) => void;
}) {
	const creating = createMutation();
	const submit = (event: SubmitEvent) => {
		event.preventDefault();
		const form = event.currentTarget as HTMLFormElement;
		const fields = new FormData(form);
		const input = {
			name: String(fields.get("name")),
			scopes: fields.getAll("scope").map(String),
			expiresInDays: Number(fields.get("days")),
		};
		void creating.run(input, async (options) => {
			props.made(await api.createToken(input, options));
			form.reset();
			// Resetting picks the first option, not the one drawn selected.
			form.querySelector("select")!.value = String(DEFAULT_TOKEN_DAYS);
		});
	};
	return (
		<Card title="New token">
			<form class="editor" onSubmit={submit}>
				<Field
					label="Name"
					name="name"
					required
					maxlength={60}
					placeholder="Build agent"
					description="What will use it. One token for each makes them easy to tell apart and revoke."
				/>
				<Field label="Expires after">
					{(control) => (
						<select {...control} name="days">
							<For each={TOKEN_LIFETIMES}>
								{({ days, label }) => (
									<option
										value={days}
										selected={days === DEFAULT_TOKEN_DAYS}
									>
										{label}
									</option>
								)}
							</For>
						</select>
					)}
				</Field>
				<div class="stack" role="group" aria-label="Permissions">
					<For each={props.grantable}>
						{({ name, description }) => (
							<label class="check-line">
								<input
									type="checkbox"
									name="scope"
									value={name}
								/>
								<span>
									<span class="code">{name}</span>{" "}
									<span class="muted">{description}</span>
								</span>
							</label>
						)}
					</For>
				</div>
				<Show when={creating.error()}>
					<Notice error>{creating.error()}</Notice>
				</Show>
				<div class="actions">
					<Button
						type="submit"
						variant="primary"
						loading={creating.pending()}
					>
						Create token
					</Button>
				</div>
			</form>
		</Card>
	);
}

function Made(props: { name: string; token: string; done: () => void }) {
	const [copied, setCopied] = createSignal(false);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(props.token);
			setCopied(true);
		} catch {
			// It stays on screen to select by hand.
		}
	};
	return (
		<Card title={`Copy the token for ${props.name}`}>
			<div class="stack">
				<p>
					This is the only time it's shown. Send it as{" "}
					<span class="code">Authorization: Bearer</span>, or give it
					to Git as the password.
				</p>
				<code class="token-secret">{props.token}</code>
				<div class="actions">
					<Button variant="primary" onClick={() => void copy()}>
						<Icon name="copy" />
						{copied() ? "Copied" : "Copy"}
					</Button>
					<Button onClick={props.done}>Done</Button>
				</div>
			</div>
		</Card>
	);
}
