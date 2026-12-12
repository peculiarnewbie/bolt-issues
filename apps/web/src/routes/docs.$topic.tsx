import { createFileRoute } from "@tanstack/solid-router";
import { Guides } from "../site/guides";
export const Route = createFileRoute("/docs/$topic")({
	caseSensitive: true,
	component: Guide,
});
function Guide() {
	const params = Route.useParams();
	return <Guides topic={params().topic} />;
}
