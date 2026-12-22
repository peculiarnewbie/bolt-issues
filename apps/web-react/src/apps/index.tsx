import { lazy, Suspense, type ReactNode } from "react";
import { registerModuleExtension } from "../modules";
import { Spinner } from "../ui";

const AppsPage = lazy(() =>
	import("./apps-page").then((mod) => ({ default: mod.AppsPage })),
);
const AppPage = lazy(() =>
	import("./app-page").then((mod) => ({ default: mod.AppPage })),
);
const VersionsPage = lazy(() =>
	import("./versions-page").then((mod) => ({ default: mod.VersionsPage })),
);

const loading = (page: ReactNode) => (
	<Suspense
		fallback={
			<main className="panel">
				<div className="page-body">
					<Spinner label="Loading apps" />
				</div>
			</main>
		}
	>
		{page}
	</Suspense>
);
const APP = /^\/apps\/([a-z][a-z0-9-]{0,62})(\/versions)?\/?$/;

export function registerAppsModule(): void {
	registerModuleExtension({
		module: "apps",
		navItems: [
			{
				id: "apps",
				module: "apps",
				label: "Apps",
				to: "/apps",
				icon: "apps",
				permission: "apps.read",
				match: (pathname) =>
					pathname === "/apps" || pathname.startsWith("/apps/"),
			},
		],
		routes: [
			{
				id: "apps",
				module: "apps",
				match: (pathname) => (/^\/apps\/?$/.test(pathname) ? {} : null),
				render: ({ me, navigate }) =>
					loading(<AppsPage me={me} navigate={navigate} />),
			},
			{
				id: "app",
				module: "apps",
				match(pathname) {
					const found = APP.exec(pathname);
					return found && !found[2] ? { app: found[1]! } : null;
				},
				render: ({ params, search }) =>
					loading(
						<AppPage
							key={params.app!}
							name={params.app!}
							version={search.get("version")}
						/>,
					),
			},
			{
				id: "app-versions",
				module: "apps",
				match(pathname) {
					const found = APP.exec(pathname);
					return found?.[2] ? { app: found[1]! } : null;
				},
				render: ({ params, navigate }) =>
					loading(
						<VersionsPage
							key={params.app!}
							name={params.app!}
							navigate={navigate}
						/>,
					),
			},
		],
	});
}
