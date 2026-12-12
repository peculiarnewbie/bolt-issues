import { createFileRoute } from "@tanstack/solid-router";
import { Guides } from "../site/guides";
export const Route = createFileRoute("/docs/")({
	caseSensitive: true,
	component: Introduction,
});
function Introduction() {
	return <Guides topic="start" />;
}
