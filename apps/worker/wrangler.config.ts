import { selectUi } from "../selection.ts";

// Settings `cf` has no field for, read by `cf build` and carried into the
// generated wrangler.jsonc.
const ui = selectUi(process.env.KUAU_UI);

export default {
	assetsDirectory: ui === "react" ? "../web-react/dist" : "../web/dist",
};
