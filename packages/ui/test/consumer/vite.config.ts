import solid from "@solidjs/vite-plugin";
import stylex from "@stylexjs/unplugin";

export default {
	// Compile the package’s TSX and StyleX in the same pass as the app.
	optimizeDeps: { exclude: ["@bolt-issues/ui"] },
	plugins: [stylex.vite({ useCSSLayers: true }), solid()],
};
