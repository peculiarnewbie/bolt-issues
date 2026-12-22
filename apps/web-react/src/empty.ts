import "./empty.css";

// This build has no router, issue store or live sessions. Deep links also
// land here while all tools are disabled.
document.getElementById("app")!.innerHTML = `
	<main class="empty-install">
		<div class="install-name">Developer tools</div>
		<h1>No tools enabled</h1>
		<p>This Worker is ready. To try Issues locally, run the following
		command from the repository root.</p>
		<pre><code>KUAU_TOOLS=issues KUAU_UI=react bun run dev</code></pre>
		<p>For an existing installation, rebuild the app and Worker together
		with <code>KUAU_TOOLS=issues</code>. Keep the same D1 database to
		reconnect to your data.</p>
	</main>`;
