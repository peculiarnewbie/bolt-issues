import { Outlet, createRootRoute, useLocation } from "@tanstack/solid-router";
import { Show } from "solid-js";
import * as stylex from "@stylexjs/stylex";
import { Button, Notice } from "@bolt-issues/ui";
import { colors, edge, font, shape, tone } from "@bolt-issues/ui/tokens.stylex";
import { me } from "../session";
import { Sidebar } from "../components/sidebar";
import { collapsed } from "../components/chrome";

const styles = stylex.create({
	shell: {
		minHeight: "100dvh",
		fontFamily: font.sans,
		fontSize: font.bodySize,
		lineHeight: font.bodyLine,
		fontWeight: font.weightRegular,
		letterSpacing: font.bodyTracking,
		color: colors.text,
		backgroundColor: colors.base,
		"--canvas": colors.canvas,
		"--text": colors.text,
		"--muted": colors.muted,
		"--title-size": font.titleSize,
		"--title-line": font.titleLine,
		"--title-tracking": font.titleTracking,
		"--heading-size": font.headingSize,
		"--rule": colors.border,
		"--hover": colors.hover,
		"--surface": colors.surfaceMuted,
		"--focus": colors.focus,
		"--frame": shape.frame,
		"--panel-edge": edge.panel,
		"--mono": font.mono,
		"--quiet": colors.faint,
		"--fill": colors.surface,
		"--selected": colors.active,
		"--field": colors.field,
		"--accent": colors.accent,
		"--on-accent": colors.accentText,
		"--control": edge.control,
		"--hairline": edge.hairline,
		"--success": tone.successText,
		"--danger": tone.dangerText,
	},
});
function Root() {
	const location = useLocation();
	const signedIn = () =>
		!!me() &&
		!/^\/(?:sign-in|welcome|docs(?:\/.*)?)\/?$/.test(location().pathname);
	return (
		<div {...stylex.attrs(styles.shell)}>
			<div
				class={signedIn() ? "workspace" : "visitor"}
				data-collapsed={collapsed() || undefined}
			>
				<Show when={signedIn()}>
					<Sidebar />
				</Show>
				<Outlet />
			</div>
		</div>
	);
}
function Failed(props: { error: unknown }) {
	return (
		<main class="editor">
			<Notice error>Something went wrong. {String(props.error)}</Notice>
			<Button onClick={() => window.location.reload()}>Reload</Button>
		</main>
	);
}

export const Route = createRootRoute({
	component: Root,
	errorComponent: Failed,
});
