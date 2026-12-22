import { createRootRoute, Link, Outlet } from "@tanstack/solid-router";
import { SiteFrame } from "../frame";

export const Route = createRootRoute({
	component: Outlet,
	notFoundComponent: () => (
		<SiteFrame title="Page not found">
			<main class="site-width missing">
				<h1>Page not found</h1>
				<Link to="/">Go to the start</Link>
			</main>
		</SiteFrame>
	),
});
