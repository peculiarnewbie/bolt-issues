import { lazy, Suspense } from "react";
import { registerModuleExtension } from "../modules";
import { Spinner } from "../ui";

const MediaPage = lazy(() =>
	import("./media-page").then((mod) => ({ default: mod.MediaPage })),
);

export function registerMediaModule(): void {
	registerModuleExtension({
		module: "media",
		navItems: [
			{
				id: "media",
				module: "media",
				label: "Media",
				to: "/media",
				icon: "image",
				permission: "media.read",
			},
		],
		routes: [
			{
				id: "media",
				module: "media",
				match: (pathname) =>
					pathname.replace(/\/+$/, "") === "/media" ? {} : null,
				render: ({ me, search, navigate }) => (
					<Suspense
						fallback={
							<main className="panel">
								<div className="page-body">
									<Spinner label="Loading media" />
								</div>
							</main>
						}
					>
						<MediaPage
							me={me}
							folder={search.get("folder")}
							navigate={navigate}
						/>
					</Suspense>
				),
			},
		],
	});
}
