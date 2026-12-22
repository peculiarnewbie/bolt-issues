import { Link } from "@tanstack/solid-router";
import { repository } from "../../guides";
import { SiteFrame, SiteIcon } from "./frame";
import { Parts } from "./parts";
import { Picker } from "./picker";
import { Tour } from "./tour";
import "./landing.css";

export default function Landing() {
	return (
		<SiteFrame title="Developer tools for your own Cloudflare account">
			<main class="site-width landing">
				<div class="hero">
					<div>
						<h1>Developer tools for your own Cloudflare account</h1>
						<p>
							Issues, Git hosting, media and small apps, for
							people and their agents. You own the code, the data
							and the bill.
						</p>
						<div class="hero-links">
							<Link to="/docs">
								Get started <SiteIcon name="arrow" />
							</Link>
							<Link
								to="/docs/$topic"
								params={{ topic: "deploy" }}
							>
								<SiteIcon name="cloud" />
								Deploy it
							</Link>
						</div>
						<p class="hero-note">
							Kuau itself is free. You only pay Cloudflare for
							what it runs on, which is often nothing.{" "}
							<Link to="/pricing">See what it costs</Link>
						</p>
					</div>
					<Picker />
				</div>
				<Tour />
				<Parts />
				<section class="agents" aria-labelledby="agents-title">
					<div>
						<h2 id="agents-title">Agents use the same API</h2>
						<p>
							Give each agent a token of its own. The token says
							what it may do, and its name is on everything it
							writes.
						</p>
						<p>
							Each deployment describes itself at{" "}
							<code>/openapi.json</code> and{" "}
							<code>/llms.txt</code>.
						</p>
						<Link to="/docs/$topic" params={{ topic: "agents" }}>
							Connect an agent
						</Link>
					</div>
					<pre tabindex="0">
						<code>{`POST /api/v1/teams/WEB/next
Authorization: Bearer kuau_pat_...

{ "label": "Build agent" }

200 OK
{ "issue": {
    "key": "WEB-38",
    "title": "Add keyboard shortcuts to search",
    ...
} }`}</code>
					</pre>
				</section>
			</main>
			<footer class="site-width site-footer">
				<span>
					<a href={repository}>Source on GitHub</a>, MIT license
				</span>
				<span>Kuau is named after a bird.</span>
			</footer>
		</SiteFrame>
	);
}
