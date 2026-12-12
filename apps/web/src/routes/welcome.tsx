import { createFileRoute } from "@tanstack/solid-router";
import Landing from "../site/landing";
export const Route = createFileRoute("/welcome")({
	caseSensitive: true,
	component: Landing,
});
