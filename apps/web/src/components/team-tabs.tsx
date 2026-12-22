import "@bolt-issues/client/styles/team-tabs.css";
import { Link } from "@tanstack/solid-router";
import { Icon } from "./chrome";

export function TeamTabs(props: { team: string; labels?: boolean }) {
	return (
		<nav class="tabs" aria-label="Team views">
			<Link
				to="/$team"
				params={{ team: props.team }}
				search={{}}
				class="tab"
				activeOptions={{ exact: true }}
				data-current={props.labels ? "false" : "true"}
			>
				<Icon name="issue" /> Issues
			</Link>
			<Link
				to="/$team"
				params={{ team: props.team }}
				search={{ tab: "labels" }}
				class="tab"
				data-current={props.labels ? "true" : "false"}
			>
				<Icon name="label" /> Labels
			</Link>
		</nav>
	);
}
