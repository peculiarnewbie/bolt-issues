# @bolt-issues/ui

Small Solid 2 components for applications that use StyleX. The package ships
TypeScript and TSX source. The host owns routing, permissions, data and fonts.
There is no app provider, global reset or network request.

## Use in another app

This is a workspace package. To try it before a registry release, run
`bun pm pack --filename /tmp/ui.tgz` from the package directory, then
`bun add /tmp/ui.tgz` in the consuming app.

Use matching versions of `solid-js` and `@solidjs/web` with
`@stylexjs/stylex`. For a new Vite app, these versions work together.

```sh
bun add solid-js@2.0.5 @solidjs/web@2.0.5 @stylexjs/stylex@0.19.2
bun add -d vite@8.4.2 @babel/core@7.29.7 @solidjs/babel-plugin@2.0.4 @solidjs/vite-plugin@3.0.1 @stylexjs/unplugin@0.19.2
```

Configure the host's TSX compiler with
`"jsx": "preserve"` and `"jsxImportSource": "@solidjs/web"`. In Vite,
compile the library alongside the app. Run StyleX before Solid.

```ts
import solid from "@solidjs/vite-plugin";
import stylex from "@stylexjs/unplugin";

export default {
	optimizeDeps: { exclude: ["@bolt-issues/ui"] },
	plugins: [stylex.vite({ useCSSLayers: true }), solid()],
};
```

Load a stylesheet in the entry page so Vite includes the generated StyleX
rules in production. An existing app stylesheet works. For a new app,
import a CSS file with `:root { color-scheme: light dark; }`.

## Compose controls

```tsx
import { Button, Field, PageBar, Status, TextArea } from "@bolt-issues/ui";

function Editor() {
	return (
		<form method="post">
			<PageBar
				title="Draft"
				meta={<Status tone="info">Editing</Status>}
			/>
			<Field label="Title" name="title" required />
			<Field label="Notes" description="Visible to the team.">
				{(control) => <TextArea {...control} name="notes" rows={4} />}
			</Field>
			<Button type="submit" variant="primary">
				Save
			</Button>
		</form>
	);
}
```

- `Field` supports native form submission and controlled inputs with `value` and `onInput(value)`. Spread
  the supplied props on a custom control to connect its label, description,
  validation and focus behavior.
- `Button` defaults to `type="button"`. Pass `loading` for a form submission
  or return a promise from `onClick` to block repeated clicks. A disabled
  action stays focusable and can explain why with `disabledReason`.
  The host must enforce authorization on the server.
- `LinkButton` renders a document link. Pass a router link to `PageBar` as
  `parent` for in-app navigation and actions as children. Use
  `heading={false}` when the page already has an h1.
- `Card` groups content under an optional heading and accepts actions in
  `detail`. Set `flush` for edge-to-edge tables.
- `SearchField` accepts `label`, `value` and `onInput(value)`. A separate
  `placeholder` can show a keyboard shortcut.
- Mount `Dialog` inside `<Show>` while open. Supply a `title` and close it
  in `onDismiss`. Set `busy` while submitting to prevent dismissal.
- `Tag` labels an item. `Status` pairs text with a colored dot. Use
  `Empty` for an empty view, `Notice error` for an alert, and a labeled
  `Spinner` for a pending operation with no other label.

## Theme

The default palette follows the operating system. Apply a StyleX theme to
any ancestor to override selected tokens. Controls also accept `xstyle`
for individual adjustments.

```tsx
import * as stylex from "@stylexjs/stylex";
import { colors } from "@bolt-issues/ui/tokens.stylex";

const brand = stylex.createTheme(colors, {
	accent: "#2754cc",
	accentHover: "#2046a8",
	accentText: "#fff",
});

function App() {
	return (
		<main {...stylex.attrs(brand)}>
			<Editor />
		</main>
	);
}
```

## Verify the package

From the repository root, run `bun run test:ui` and
`bun run test:ui --minimum`. They install the packed archive in a temporary
project, type-check it, build production assets and exercise the controls
in Chromium. The second command uses the lowest declared peer versions.
Set `CHROMIUM_PATH` if the browser is outside your PATH.
