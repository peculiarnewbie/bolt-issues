import { createSignal, For, Show } from "solid-js";
import { SiteIcon } from "./frame";
import { modules, services, toggle, type Tool } from "./services";
import "./picker.css";

/** The services one tool brings, or the ones every deployment has. */
const brings = (tool?: Tool) =>
	services.flatMap(({ name, use }) => {
		const why =
			typeof use === "string"
				? !tool && use
				: tool !== undefined && use[tool];
		return why ? [{ name, why }] : [];
	});

/**
 * Tools as cartridges in a base. Each carries its own Cloudflare services,
 * so taking one out visibly takes them along.
 */
export function Picker() {
	const [selected, setSelected] = createSignal<Tool[]>(["issues", "git"]);
	// The first two plug themselves in, until someone takes over.
	const [intro, setIntro] = createSignal(true);
	// Set when one choice moves two: Git goes in before Apps, and out after.
	const [second, setSecond] = createSignal<Tool>();
	const has = (tool: Tool) => selected().includes(tool);
	const flip = (tool: Tool) => {
		const next = toggle(selected(), tool);
		const both = has("git") !== next.includes("git");
		setSecond(
			both && has("apps") !== next.includes("apps")
				? next.includes("apps")
					? "apps"
					: "git"
				: undefined,
		);
		setIntro(false);
		setSelected(next);
	};
	return (
		<section
			class="picker"
			aria-labelledby="picker-title"
			data-intro={intro() ? "yes" : "no"}
		>
			<h2 id="picker-title">Plug in what you need</h2>
			<div class="rack">
				<For each={modules}>
					{({ tool, name, icon }, i) => (
						<label
							class="module"
							data-tool={tool}
							data-on={has(tool) ? "yes" : "no"}
							data-second={second() === tool ? "yes" : "no"}
							style={{ "--place": i() }}
						>
							<span class="module-body">
								<span class="module-top">
									<SiteIcon name={icon} />
									<input
										type="checkbox"
										aria-label={name}
										aria-describedby={"brings-" + tool}
										checked={has(tool)}
										onChange={() => flip(tool)}
									/>
								</span>
								<strong class="module-name">{name}</strong>
								<span
									class="module-services"
									id={"brings-" + tool}
								>
									<For each={brings(tool)}>
										{(service, i) => (
											<span style={{ "--row": i() }}>
												<b>{service.name}</b>{" "}
												{service.why}
											</span>
										)}
									</For>
								</span>
							</span>
						</label>
					)}
				</For>
			</div>
			<div class="base">
				<div class="sockets" aria-hidden="true">
					<For each={modules}>
						{({ tool }) => (
							<i
								data-tool={tool}
								data-on={has(tool) ? "yes" : "no"}
							/>
						)}
					</For>
				</div>
				<h3>Your Cloudflare account</h3>
				<ul>
					<For each={brings()}>
						{(service) => (
							<li>
								<b>{service.name}</b> {service.why}
							</li>
						)}
					</For>
				</ul>
				<code>KUAU_TOOLS={selected().join(",") || "none"}</code>
			</div>
			<p class="picker-note" aria-live="polite">
				<Show
					when={has("apps")}
					fallback="Take one out and its services go with it."
				>
					Apps live in Git repositories, and need the Workers Paid
					plan.
				</Show>
			</p>
		</section>
	);
}
