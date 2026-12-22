import { createFileRoute, redirect } from "@tanstack/solid-router";
import { createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { safeReturnPath } from "@kuau/client/api";
import { Button, Field, LinkButton, Notice } from "@kuau/ui";
import { api, detailOf, signIn } from "../api";
import { session } from "../session";

type Search = { return?: string; error?: string };

export const Route = createFileRoute("/sign-in")({
	validateSearch: (search: Record<string, unknown>): Search => ({
		...(typeof search.return === "string" && { return: search.return }),
		...(typeof search.error === "string" && { error: search.error }),
	}),
	loader: async () => {
		const { data } = await api.meta.get();
		// Access signs people in before the page loads.
		if (data?.signIn.includes("access") && (await session()))
			throw redirect({ to: "/" });
		return {
			methods: data?.signIn ?? [],
			host: data?.signInName ?? "your account",
		};
	},
	component: SignIn,
});

const PROVIDERS = { github: "GitHub", google: "Google" } as const;

function SignIn() {
	const data = Route.useLoaderData();
	const search = Route.useSearch();
	const back = () => safeReturnPath(search().return);
	// Only the first value: later messages come from the forms.
	const [error, setError] = createSignal(untrack(() => search().error) ?? "");
	const has = (method: string) => data().methods.includes(method as never);
	const done = () => window.location.assign(back());
	const oauth = () =>
		(["github", "google"] as const).filter((provider) => has(provider));

	document.title = "Sign in · Kuau";
	onCleanup(() => {
		document.title = "Kuau";
	});

	return (
		<main class="panel sign-in">
			<span class="mark" aria-hidden="true" />
			<h1>Sign in to Kuau</h1>
			<Show when={error()}>
				<Notice error>{error()}</Notice>
			</Show>
			<Show when={has("host")}>
				<LinkButton
					href={`/api/auth/host/start?return=${encodeURIComponent(back())}`}
					size="large"
				>
					Continue with {data().host}
				</LinkButton>
			</Show>
			<For each={oauth()}>
				{(provider) => (
					<LinkButton
						href={`/api/auth/${provider}/start?return=${encodeURIComponent(back())}`}
						size="large"
					>
						Continue with {PROVIDERS[provider]}
					</LinkButton>
				)}
			</For>
			<Show when={has("email")}>
				<Show when={oauth().length > 0}>
					<hr />
				</Show>
				<EmailCode onError={setError} onDone={done} />
			</Show>
			<Show when={has("local")}>
				<Show when={oauth().length > 0 || has("email")}>
					<hr />
				</Show>
				<LocalSignIn onError={setError} onDone={done} />
			</Show>
			<Show when={has("access")}>
				<p class="note">
					Cloudflare Access signed you in, but this account can't open
					this workspace. Ask its owner to add you.
				</p>
				<LinkButton href="/" size="large">
					Try again
				</LinkButton>
			</Show>
			<Show when={data().methods.length === 0}>
				<p class="note">
					No way to sign in is set up yet. See the README's “Sign-in”
					section.
				</p>
			</Show>
		</main>
	);
}

type FormProps = { onError: (message: string) => void; onDone: () => void };

function EmailCode(props: FormProps) {
	const [email, setEmail] = createSignal("");
	const [sent, setSent] = createSignal("");
	const [busy, setBusy] = createSignal(false);

	const start = async (event: SubmitEvent) => {
		event.preventDefault();
		setBusy(true);
		const { data, error } = await signIn.email.start.post({
			email: email(),
		});
		setBusy(false);
		if (error) return props.onError(detailOf(error));
		props.onError("");
		setSent(data.message);
	};
	const verify = async (event: SubmitEvent) => {
		event.preventDefault();
		const code = new FormData(event.target as HTMLFormElement).get("code");
		setBusy(true);
		const { error } = await signIn.email.verify.post({
			email: email(),
			code: String(code ?? ""),
		});
		setBusy(false);
		if (error) return props.onError(detailOf(error));
		props.onDone();
	};

	return (
		<Show
			when={sent()}
			fallback={
				<form onSubmit={start}>
					<Field
						type="email"
						required
						autocomplete="email"
						placeholder="you@example.com"
						label="Email"
						value={email()}
						onInput={setEmail}
					/>
					<Button
						variant="primary"
						type="submit"
						loading={busy()}
						size="large"
					>
						Email me a code
					</Button>
				</form>
			}
		>
			<form onSubmit={verify}>
				<p class="note">{sent()}</p>
				<Field
					name="code"
					required
					autocomplete="one-time-code"
					label="Code"
				/>
				<Button
					variant="primary"
					type="submit"
					loading={busy()}
					size="large"
				>
					Sign in
				</Button>
			</form>
		</Show>
	);
}

function LocalSignIn(props: FormProps) {
	const submit = async (event: SubmitEvent) => {
		event.preventDefault();
		const form = new FormData(event.target as HTMLFormElement);
		const { error } = await signIn.local.post({
			email: String(form.get("email") ?? ""),
			name: String(form.get("name") ?? ""),
		});
		if (error) return props.onError(detailOf(error));
		props.onDone();
	};
	return (
		<form onSubmit={submit}>
			<p class="note">
				Use any email address on this machine. The first person to sign
				in is an administrator.
			</p>
			<Field
				name="email"
				type="email"
				required
				placeholder="you@example.com"
				label="Email"
			/>
			<Field name="name" label="Name" />
			<Button variant="primary" type="submit" size="large">
				Sign in locally
			</Button>
		</form>
	);
}
