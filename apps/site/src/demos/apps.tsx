import { createSignal, For, Show } from "solid-js";

const dishes = ["Ramen", "Tacos", "Falafel"];
const start = { Ramen: 2, Tacos: 3, Falafel: 1 } as Record<string, number>;

/** What's in the repository, beside the app it runs. */
export function AppsDemo() {
	const [mine, setMine] = createSignal<string>();
	const votes = (dish: string) => start[dish]! + (mine() === dish ? 1 : 0);
	return (
		<section class="demo" aria-label="Example app">
			<header>
				<span class="demo-place">Apps / Team lunch</span>
			</header>
			<div class="app">
				<div class="app-source">
					<h3>The repository</h3>
					<ul>
						<li>
							<code>public/index.html</code> The page
						</li>
						<li>
							<code>server/index.js</code> A server with its own
							SQLite database
						</li>
					</ul>
					<pre>
						<code>
							{
								'git commit -am "Add falafel"\ngit push origin HEAD:main'
							}
						</code>
					</pre>
					<p>The push is live. There is no build or deploy step.</p>
				</div>
				<div class="app-page">
					<h3>What's for lunch?</h3>
					<For each={dishes}>
						{(dish) => (
							<button
								type="button"
								aria-pressed={
									mine() === dish ? "true" : "false"
								}
								style={{ "--votes": votes(dish) }}
								onClick={() => setMine(dish)}
							>
								<span>{dish}</span>
								<span>{votes(dish)}</span>
							</button>
						)}
					</For>
				</div>
			</div>
			<footer>
				<span>
					Only people who can sign in to yours can open its apps.
				</span>
				<Show when={mine()}>
					<button type="button" onClick={() => setMine(undefined)}>
						Reset
					</button>
				</Show>
			</footer>
		</section>
	);
}
