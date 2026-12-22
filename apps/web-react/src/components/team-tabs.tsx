import "@bolt-issues/client/styles/team-tabs.css";
import { Link } from "../router";
import { Icon } from "./chrome";

export function TeamTabs(props: {
	team: string;
	labels?: boolean | undefined;
}) {
	return (
		<nav className="tabs" aria-label="Team views">
			<Link
				to={`/${props.team}`}
				className="tab"
				activeExact
				data-current={props.labels ? "false" : "true"}
			>
				<Icon name="issue" /> Issues
			</Link>
			<Link
				to={`/${props.team}/labels`}
				className="tab"
				data-current={props.labels ? "true" : "false"}
			>
				<Icon name="label" /> Labels
			</Link>
		</nav>
	);
}
