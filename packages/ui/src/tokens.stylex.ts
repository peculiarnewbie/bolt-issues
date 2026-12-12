import * as stylex from "@stylexjs/stylex";

export const colors = stylex.defineVars({
	base: {
		default: "oklch(0.985 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.134 0 0)",
	},
	canvas: {
		default: "oklch(1 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.2 0 0)",
	},
	surface: {
		default: "oklch(0.979 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.226 0 0)",
	},
	active: {
		default: "oklch(0 0 0 / 0.08)",
		"@media (prefers-color-scheme: dark)": "oklch(1 0 0 / 0.1)",
	},
	surfaceMuted: {
		default: "oklch(0.964 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.248 0 0)",
	},
	raised: {
		default: "oklch(1 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.26 0 0)",
	},
	field: {
		default: "oklch(1 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.218 0 0)",
	},
	text: {
		default: "oklch(0.2 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.985 0 0)",
	},
	muted: {
		default: "oklch(0.446 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.757 0 0)",
	},
	faint: {
		default: "oklch(0.51 0 0)",
		"@media (prefers-color-scheme: dark)": "oklch(0.673 0 0)",
	},
	border: {
		default: "oklch(0 0 0 / 0.09)",
		"@media (prefers-color-scheme: dark)": "oklch(1 0 0 / 0.09)",
	},
	hover: {
		default: "oklch(0 0 0 / 0.04)",
		"@media (prefers-color-scheme: dark)": "oklch(1 0 0 / 0.06)",
	},
	accent: {
		default: "#45649f",
		"@media (prefers-color-scheme: dark)": "#9eb9ed",
	},
	accentHover: {
		default: "#38558c",
		"@media (prefers-color-scheme: dark)": "#b3c9f1",
	},
	accentText: {
		default: "#fff",
		"@media (prefers-color-scheme: dark)": "#142039",
	},
	focus: {
		default: "#5778b5",
		"@media (prefers-color-scheme: dark)": "#93afe3",
	},
});

export const tone = stylex.defineVars({
	infoText: {
		default: "oklch(0.4 0.11 235)",
		"@media (prefers-color-scheme: dark)": "oklch(0.901 0.058 230.902)",
	},
	successText: {
		default: "oklch(0.45 0.14 145)",
		"@media (prefers-color-scheme: dark)": "oklch(0.84 0.14 145)",
	},
	warningText: {
		default: "oklch(0.45 0.09 75)",
		"@media (prefers-color-scheme: dark)": "oklch(0.924 0.12 95.746)",
	},
	warningSurface: {
		default: "oklch(0.93 0.07 90)",
		"@media (prefers-color-scheme: dark)": "oklch(0.34 0.06 80)",
	},
	dangerText: {
		default: "oklch(0.42 0.17 15)",
		"@media (prefers-color-scheme: dark)": "oklch(0.81 0.117 11.638)",
	},
	dangerSurface: {
		default: "oklch(0.93 0.04 25)",
		"@media (prefers-color-scheme: dark)": "oklch(0.32 0.06 25)",
	},
	dangerBorder: {
		default: "oklch(0.68 0.13 25)",
		"@media (prefers-color-scheme: dark)": "oklch(0.5 0.12 25)",
	},
});

export const font = stylex.defineVars({
	sans: '"Inter", ui-sans-serif, system-ui, "Segoe UI", sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji"',
	mono: '"IBM Plex Mono", ui-monospace, "Cascadia Mono", Consolas, monospace',
	bodySize: "13px",
	bodyLine: "20px",
	bodyTracking: "-0.003em",
	smallSize: "12px",
	smallLine: "16px",
	microSize: "11px",
	titleSize: "20px",
	titleLine: "28px",
	titleTracking: "-0.015em",
	headingSize: "15px",
	weightRegular: "440",
	labelWeight: "530",
	headingWeight: "600",
});

export const size = stylex.defineVars({
	controlSmall: "24px",
	controlMedium: "28px",
	controlLarge: "32px",
	bar: "44px",
});

export const space = stylex.defineVars({
	xs: "4px",
	tight: "6px",
	sm: "8px",
	md: "12px",
	lg: "16px",
	xl: "24px",
});

export const shape = stylex.defineVars({
	control: "6px",
	frame: "10px",
	panel: "8px",
	tag: "2px",
});

export const edge = stylex.defineVars({
	control: {
		default:
			"0 1px 1.5px oklch(0 0 0 / 0.1), 0 0 0 0.5px oklch(0 0 0 / 0.22)",
		"@media (prefers-color-scheme: dark)":
			"0 1px 2px oklch(0 0 0 / 0.3), 0 0 0 0.5px oklch(1 0 0 / 0.22), inset 0 0.5px 0 oklch(1 0 0 / 0.07)",
	},
	primary: {
		default:
			"inset 0 0 0 1px oklch(0 0 0 / 0.12), 0 1px 2px oklch(0 0 0 / 0.1)",
		"@media (prefers-color-scheme: dark)": "0 1px 2px oklch(0 0 0 / 0.5)",
	},
	hairline: {
		default: "0 0 0 0.5px oklch(0 0 0 / 0.16)",
		"@media (prefers-color-scheme: dark)":
			"0 0 0 0.5px oklch(1 0 0 / 0.16)",
	},
	panel: {
		default:
			"0 2px 4px oklch(0 0 0 / 0.04), 0 1px 2px -1px oklch(0 0 0 / 0.08), 0 0 0 0.5px oklch(0 0 0 / 0.16)",
		"@media (prefers-color-scheme: dark)":
			"0 2px 4px oklch(0 0 0 / 0.3), 0 0 0 0.5px oklch(1 0 0 / 0.16), inset 0 0.5px 0 oklch(1 0 0 / 0.06)",
	},
});
