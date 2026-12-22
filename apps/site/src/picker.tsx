import { createSignal, For, Show } from "solid-js";
import { services, toggle, type Tool } from "./services";

const names: [Tool, string][] = [
	["issues", "Issues"],
	["git", "Git"],
	["media", "Media"],
	["apps", "Apps"],
];

/** Pick tools and see what a deployment makes in the account. */
export function Picker() {
	const [selected, setSelected] = createSignal<Tool[]>(["issues", "git"]);
	const has = (tool: Tool) => selected().includes(tool);
	const uses = (use: (typeof services)[number]["use"]) =>
		typeof use === "string"
			? [use]
			: names.flatMap(([tool]) => (has(tool) && use[tool]) || []);
	return (
		<section class="picker" aria-labelledby="picker-title">
			<h2 id="picker-title">Pick your tools</h2>
			<div class="picker-tools">
				<For each={names}>
					{([tool, name]) => (
						<label>
							<input
								type="checkbox"
								checked={has(tool)}
								onChange={() =>
									setSelected((now) => toggle(now, tool))
								}
							/>
							{name}
						</label>
					)}
				</For>
			</div>
			<div class="account">
				<h3>Your Cloudflare account</h3>
				<ul>
					<For each={services}>
						{(service) => (
							<li
								data-used={
									uses(service.use).length ? "yes" : "no"
								}
							>
								<strong>{service.name}</strong>
								<span>
									{uses(service.use).join(". ") || "Not used"}
								</span>
							</li>
						)}
					</For>
				</ul>
			</div>
			<p class="picker-setting">
				<code>KUAU_TOOLS={selected().join(",") || "none"}</code>
				<Show when={has("apps")}>
					<span>Apps need Git and the Workers Paid plan.</span>
				</Show>
			</p>
		</section>
	);
}
