import { Link } from "../router";
import { Empty } from "../ui";

export function NotFoundPage() {
	return (
		<main className="panel">
			<div className="page-body">
				<Empty title="Page not found">
					<Link to="/" className="ui-button ui-button-primary">
						Go home
					</Link>
				</Empty>
			</div>
		</main>
	);
}
