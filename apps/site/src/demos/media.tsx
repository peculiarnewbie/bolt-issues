import { Button } from "@kuau/ui";
import { createSignal, For, Show } from "solid-js";

const files = [
	{ name: "hero.png", type: "Image", size: "412 KB" },
	{ name: "intro.mp4", type: "Video", size: "84 MB" },
	{ name: "brand.woff2", type: "Font", size: "38 KB" },
];
const versions = ["01kd4s8m", "01kd6vqp", "01kd9b2x", "01kdczft"];

/** One address follows the latest upload, the other never changes. */
export function MediaDemo() {
	const [file, setFile] = createSignal(files[0]!);
	const [uploads, setUploads] = createSignal<Record<string, number>>({});
	const count = (name: string) => uploads()[name] ?? 0;
	const kept = () => versions.slice(0, count(file().name) + 1).reverse();
	const base = () => "/media/web/" + file().name;
	return (
		<section class="demo" aria-label="Example media folder">
			<header>
				<span class="demo-place">Media / web</span>
			</header>
			<div class="media">
				<ul>
					<For each={files}>
						{(item) => (
							<li>
								<button
									type="button"
									aria-pressed={
										item === file() ? "true" : "false"
									}
									onClick={() => setFile(item)}
								>
									<strong>{item.name}</strong>
									<span>
										{item.type}, {item.size}
									</span>
								</button>
							</li>
						)}
					</For>
				</ul>
				<dl>
					<dt>Always the latest upload</dt>
					<dd>
						<code>{base()}</code>
					</dd>
					<dt>
						{kept().length === 1
							? "This upload, forever"
							: "Each upload, forever"}
					</dt>
					<For each={kept()}>
						{(version) => (
							<dd>
								<code>
									{base()}?v={version}…
								</code>
							</dd>
						)}
					</For>
				</dl>
			</div>
			<footer>
				<span>Upload again and the first address follows it.</span>
				<Show
					when={count(file().name) < versions.length - 1}
					fallback={
						<button type="button" onClick={() => setUploads({})}>
							Reset
						</button>
					}
				>
					<Button
						size="small"
						onClick={() => {
							const { name } = file();
							setUploads((now) => ({
								...now,
								[name]: (now[name] ?? 0) + 1,
							}));
						}}
					>
						Upload a new version
					</Button>
				</Show>
			</footer>
		</section>
	);
}
