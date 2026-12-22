import { Button } from "@kuau/ui";
import { createSignal, For, Show } from "solid-js";
import { SiteIcon } from "../frame";

const diff: [string, string][] = [
	[" ", "export function openIssue(key: string) {"],
	["-", '	navigate("/issue/" + key);'],
	["+", '	navigate("/issue/" + key, { state: { from: filter() } });'],
	[" ", "}"],
	[" ", ""],
	[" ", "export function goBack() {"],
	["-", '	navigate("/" + team());'],
	["+", '	navigate("/" + team(), { search: history.state.from });'],
	[" ", "}"],
];

const steps = ["open", "approved", "merged"] as const;

/** A pull request pushed by an agent, for the visitor to approve and merge. */
export function GitDemo() {
	const [step, setStep] = createSignal<(typeof steps)[number]>("open");
	return (
		<section class="demo" aria-label="Example pull request">
			<header>
				<span class="demo-place">web / Pull requests / 3</span>
				<span class="pr-state" data-state={step()}>
					<SiteIcon name="branch" />
					{step() === "merged" ? "Merged" : "Open"}
				</span>
			</header>
			<div class="pr">
				<div class="pr-change">
					<h3>Keep the filter when going back</h3>
					<p>
						Build agent pushed 1 commit to{" "}
						<code>refs/pr/3/head</code>
					</p>
					<pre aria-label="Changes to src/navigation.ts">
						<For each={diff}>
							{([sign, code]) => (
								<span
									data-line={
										sign === "+"
											? "add"
											: sign === "-"
												? "cut"
												: undefined
									}
								>
									{sign + " " + code + "\n"}
								</span>
							)}
						</For>
					</pre>
				</div>
				<div class="pr-ready">
					<ul>
						<li data-ok="yes">Check "test" passed</li>
						<li data-ok={step() === "open" ? "no" : "yes"}>
							{step() === "open" ? "0 of 1" : "1 of 1"} approvals
						</li>
						<li data-ok="yes">No conflicts with main</li>
					</ul>
					<Show
						when={step() !== "merged"}
						fallback={<p>Merged into main in the Worker.</p>}
					>
						<Show
							when={step() === "approved"}
							fallback={
								<Button
									variant="primary"
									onClick={() => {
										setStep("approved");
									}}
								>
									Approve
								</Button>
							}
						>
							<Button
								variant="primary"
								onClick={() => {
									setStep("merged");
								}}
							>
								Merge
							</Button>
						</Show>
					</Show>
				</div>
			</div>
			<footer>
				<span>
					Whoever pushed a change can't approve it, person or agent.
				</span>
				<Show when={step() !== "open"}>
					<button type="button" onClick={() => setStep("open")}>
						Reset
					</button>
				</Show>
			</footer>
		</section>
	);
}
