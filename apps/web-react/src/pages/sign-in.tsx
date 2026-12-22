import { safeReturnPath } from "@kuau/client/api";
import { useEffect, useState, type FormEvent } from "react";
import { api, detailOf, useMeta, useSession } from "../hooks";
import { Link, useNavigate } from "../router";
import { Button, Field, LinkButton, Notice, Spinner } from "../ui";

const PROVIDERS = { github: "GitHub", google: "Google" } as const;

export function SignInPage(props: {
	returnTo: string | undefined;
	initialError: string | undefined;
}) {
	const { meta, loaded } = useMeta();
	const { me } = useSession();
	const navigate = useNavigate();
	const back = safeReturnPath(props.returnTo);
	const [error, setError] = useState(props.initialError ?? "");

	useEffect(() => {
		document.title = "Sign in · Kuau";
		return () => {
			document.title = "Kuau";
		};
	}, []);

	useEffect(() => {
		// Access signs people in before the page loads.
		if (me && meta?.signIn.includes("access"))
			navigate("/", { replace: true });
	}, [me, meta, navigate]);

	const methods = meta?.signIn ?? [];
	const has = (method: string) => methods.includes(method);
	const oauth = (["github", "google"] as const).filter(has);
	const done = () => window.location.assign(back);

	return (
		<div className="visitor-shell">
			<header className="visitor-nav">
				<div className="visitor-nav-inner">
					<Link className="visitor-brand" to="/">
						<span className="mark" aria-hidden="true" />
						Kuau
					</Link>
				</div>
			</header>
			<main className="panel sign-in">
				<h1>Sign in to Kuau</h1>
				{error && <Notice error>{error}</Notice>}
				{!loaded ? (
					<Spinner label="Checking sign-in methods" />
				) : (
					<>
						{has("host") && (
							<LinkButton
								href={`/api/auth/host/start?return=${encodeURIComponent(back)}`}
								size="large"
							>
								Continue with{" "}
								{meta?.signInName ?? "your account"}
							</LinkButton>
						)}
						{oauth.map((provider) => (
							<LinkButton
								key={provider}
								href={`/api/auth/${provider}/start?return=${encodeURIComponent(back)}`}
								size="large"
							>
								Continue with {PROVIDERS[provider]}
							</LinkButton>
						))}
						{has("email") && (
							<>
								{oauth.length > 0 && <hr />}
								<EmailCode onError={setError} onDone={done} />
							</>
						)}
						{has("local") && (
							<>
								{(oauth.length > 0 || has("email")) && <hr />}
								<LocalSignIn onError={setError} onDone={done} />
							</>
						)}
						{has("access") && (
							<>
								<p className="note">
									Cloudflare Access signed you in, but this
									account can't open this workspace. Ask its
									owner to add you.
								</p>
								<LinkButton href="/" size="large">
									Try again
								</LinkButton>
							</>
						)}
						{methods.length === 0 && (
							<p className="note">
								No way to sign in is set up yet. See the
								README's “Sign-in” section.
							</p>
						)}
					</>
				)}
			</main>
		</div>
	);
}

type FormProps = {
	onError: (message: string) => void;
	onDone: () => void;
};

function EmailCode(props: FormProps) {
	const [email, setEmail] = useState("");
	const [sent, setSent] = useState("");
	const [busy, setBusy] = useState(false);

	async function start(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusy(true);
		const { data, error } = await api.signInEmailStart(email);
		setBusy(false);
		if (error || !data) return props.onError(detailOf(error));
		props.onError("");
		setSent(data.message);
	}

	async function verify(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const code = String(
			new FormData(event.currentTarget).get("code") ?? "",
		);
		setBusy(true);
		const { error } = await api.signInEmailVerify(email, code);
		setBusy(false);
		if (error) return props.onError(detailOf(error));
		props.onDone();
	}

	if (sent) {
		return (
			<form onSubmit={verify}>
				<p className="note">{sent}</p>
				<Field
					name="code"
					required
					autoComplete="one-time-code"
					label="Code"
				/>
				<Button
					variant="primary"
					type="submit"
					loading={busy}
					size="large"
				>
					Sign in
				</Button>
			</form>
		);
	}

	return (
		<form onSubmit={start}>
			<Field
				type="email"
				required
				autoComplete="email"
				placeholder="you@example.com"
				label="Email"
				value={email}
				onInput={setEmail}
			/>
			<Button variant="primary" type="submit" loading={busy} size="large">
				Email me a code
			</Button>
		</form>
	);
}

function LocalSignIn(props: FormProps) {
	const [busy, setBusy] = useState(false);

	async function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const form = new FormData(event.currentTarget);
		setBusy(true);
		const { error } = await api.signInLocal({
			email: String(form.get("email") ?? ""),
			name: String(form.get("name") ?? ""),
		});
		setBusy(false);
		if (error) return props.onError(detailOf(error));
		props.onDone();
	}

	return (
		<form onSubmit={submit}>
			<p className="note">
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
			<Button variant="primary" type="submit" loading={busy} size="large">
				Sign in locally
			</Button>
		</form>
	);
}
