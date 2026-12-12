import { render } from "@solidjs/web";
import { RouterProvider, createRouter } from "@tanstack/solid-router";
import { routeTree } from "./routeTree.gen";
import "./styles.css";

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
