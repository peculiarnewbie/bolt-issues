import "@fontsource-variable/geist";
import { render } from "@solidjs/web";
import { createRouter, RouterProvider } from "@tanstack/solid-router";
import { routeTree } from "./routeTree.gen";
import "./site.css";

const router = createRouter({ routeTree, defaultPreload: "intent" });

declare module "@tanstack/solid-router" {
	interface Register {
		router: typeof router;
	}
}

render(
	() => <RouterProvider router={router} />,
	document.getElementById("app")!,
);
