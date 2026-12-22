import type { Me } from "@bolt-issues/client/api";
import { Component, useEffect, type ErrorInfo, type ReactNode } from "react";
import { useNavState } from "./components/chrome";
import { IssueDetail } from "./components/issue-detail";
import { Sidebar } from "./components/sidebar";
import { Workspace } from "./components/workspace";
import { registerAppsModule } from "./apps";
import { registerGitModule } from "./git";
import { useMeta, useSession, workspaceOrigin } from "./hooks";
import { registerMediaModule } from "./media";
import { isModulePath, matchEnabledModuleRoute } from "./modules";
import {
	matchAppRoute,
	RouterProvider,
	useLocation,
	useNavigate,
} from "./router";
import {
	DocsFallbackPage,
	NotFoundPage,
	WelcomeFallbackPage,
} from "./pages/fallback";
import { HomePage } from "./pages/home";
import { SignInPage } from "./pages/sign-in";
import { TokensPage } from "./pages/tokens";
import { Button, Notice, Spinner } from "./ui";

registerGitModule();
registerAppsModule();
registerMediaModule();

type ErrorBoundaryState = { error: unknown };

class ErrorBoundary extends Component<
	{ children: ReactNode },
	ErrorBoundaryState
> {
	override state: ErrorBoundaryState = { error: null };

	static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
		return { error };
	}

	override componentDidCatch(_error: unknown, _info: ErrorInfo) {}

	override render() {
		if (this.state.error) {
			return (
				<main className="editor" style={{ padding: "24px" }}>
					<Notice error>
						Something went wrong. {String(this.state.error)}
					</Notice>
					<div>
						<Button onClick={() => window.location.reload()}>
							Reload
						</Button>
					</div>
				</main>
			);
		}
		return this.props.children;
	}
}

function RequireAuth(props: {
	children: (me: Me) => ReactNode;
	permission?: string | undefined;
}) {
	const { me, checked } = useSession();
	const location = useLocation();
	const navigate = useNavigate();

	useEffect(() => {
		if (workspaceOrigin) {
			window.location.assign(workspaceOrigin + location.href);
			return;
		}
		if (checked && !me) {
			navigate(`/sign-in?return=${encodeURIComponent(location.href)}`, {
				replace: true,
			});
			return;
		}
		if (
			me &&
			props.permission &&
			!me.permissions.includes(props.permission)
		) {
			navigate("/", { replace: true });
		}
	}, [checked, me, location.href, navigate, props.permission]);

	if (!checked || !me) {
		return (
			<main className="panel">
				<div className="page-body">
					<Spinner label="Checking session" />
				</div>
			</main>
		);
	}

	if (props.permission && !me.permissions.includes(props.permission)) {
		return null;
	}

	return <>{props.children(me)}</>;
}

const VISITOR_PATHS = /^\/(?:sign-in|welcome|docs(?:\/.*)?)\/?$/;

export function AppShell() {
	const location = useLocation();
	const navigate = useNavigate();
	const { me } = useSession();
	const { meta, loaded } = useMeta();
	const { collapsed } = useNavState();

	const showWorkspaceChrome = !!me && !VISITOR_PATHS.test(location.pathname);

	// Optional module routes (e.g. Git/Artifacts `/repos`) take priority over
	// team key matching whenever `/api/v1/meta` reports that module enabled.
	const moduleMatch = matchEnabledModuleRoute(
		meta,
		location.pathname,
		location.search,
	);
	const appMatch = moduleMatch
		? null
		: matchAppRoute(location.pathname, location.search);

	function renderRoute(): ReactNode {
		if (moduleMatch && meta) {
			const { route, params } = moduleMatch;
			return (
				<RequireAuth>
					{(person) =>
						route.render({
							me: person,
							meta,
							pathname: location.pathname,
							search: new URLSearchParams(location.search),
							params,
							navigate,
						})
					}
				</RequireAuth>
			);
		}

		if (!loaded && isModulePath(location.pathname, location.search))
			return (
				<main className="panel">
					<div className="page-body">
						<Spinner label="Loading" />
					</div>
				</main>
			);

		switch (appMatch?.kind) {
			case "home":
				return <HomePage />;
			case "sign-in":
				return (
					<SignInPage
						returnTo={appMatch.returnTo}
						initialError={appMatch.error}
					/>
				);
			case "tokens":
				return <RequireAuth>{() => <TokensPage />}</RequireAuth>;
			case "welcome":
				return <WelcomeFallbackPage />;
			case "docs":
				return <DocsFallbackPage topic={appMatch.topic} />;
			case "team":
				return (
					<RequireAuth permission="issues.read">
						{(person) => (
							<Workspace
								key={appMatch.team}
								team={appMatch.team}
								owner={person.id}
								writable={person.permissions.includes(
									"issues.write",
								)}
								labels={appMatch.labels}
							/>
						)}
					</RequireAuth>
				);
			case "issue":
				return (
					<RequireAuth permission="issues.read">
						{(person) => (
							<IssueDetail
								key={appMatch.key}
								issueKey={appMatch.key}
								team={appMatch.team}
								number={appMatch.number}
								owner={person.id}
								writable={person.permissions.includes(
									"issues.write",
								)}
							/>
						)}
					</RequireAuth>
				);
			default:
				return <NotFoundPage />;
		}
	}

	return (
		<div className="app-shell">
			<div
				className={showWorkspaceChrome ? "workspace" : "visitor"}
				data-collapsed={collapsed ? "" : undefined}
			>
				{showWorkspaceChrome && <Sidebar />}
				{renderRoute()}
			</div>
		</div>
	);
}

export function App(props: { initialUrl?: string | undefined }) {
	return (
		<ErrorBoundary>
			<RouterProvider initialUrl={props.initialUrl}>
				<AppShell />
			</RouterProvider>
		</ErrorBoundary>
	);
}
