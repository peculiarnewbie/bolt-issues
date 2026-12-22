import { useSession } from "../hooks";
import { Link } from "../router";
import { Empty } from "../ui";

export function WelcomeFallbackPage() {
	const { me } = useSession();
	return (
		<div className="visitor-shell">
			<header className="visitor-nav">
				<div className="visitor-nav-inner">
					<Link className="visitor-brand" to="/">
						<span className="mark" aria-hidden="true" />
						Issues
					</Link>
					<div className="visitor-action">
						<Link to={me ? "/" : "/sign-in"} className="ui-button">
							{me ? "Open workspace" : "Sign in"}
						</Link>
					</div>
				</div>
			</header>
			<main className="visitor-card">
				<h1>Issues</h1>
				<p className="muted">
					Open-source issue tracking for people and coding agents,
					running in your own Cloudflare account.
				</p>
				<div className="inline">
					<Link
						to={me ? "/" : "/sign-in"}
						className="ui-button ui-button-primary"
					>
						{me ? "Go to teams" : "Sign in"}
					</Link>
				</div>
			</main>
		</div>
	);
}

export function DocsFallbackPage(props: { topic: string | undefined }) {
	const { me } = useSession();
	return (
		<div className="visitor-shell">
			<header className="visitor-nav">
				<div className="visitor-nav-inner">
					<Link className="visitor-brand" to="/">
						<span className="mark" aria-hidden="true" />
						Issues
					</Link>
					<div className="visitor-action">
						<Link to={me ? "/" : "/sign-in"} className="ui-button">
							{me ? "Open workspace" : "Sign in"}
						</Link>
					</div>
				</div>
			</header>
			<main className="visitor-card">
				<h1>
					{props.topic
						? `Documentation: ${props.topic}`
						: "Documentation"}
				</h1>
				<p className="muted">
					Use the REST API at <code>/openapi.json</code> or return to
					your workspace.
				</p>
				<div className="inline">
					<Link to="/" className="ui-button ui-button-primary">
						Back to workspace
					</Link>
				</div>
			</main>
		</div>
	);
}

export function NotFoundPage() {
	return (
		<main className="panel">
			<div className="page-body">
				<Empty title="Page not found">
					<Link to="/" className="ui-button ui-button-primary">
						Go home
					</Link>
				</Empty>
			</div>
		</main>
	);
}
