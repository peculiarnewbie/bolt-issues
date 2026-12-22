import { Link } from "@tanstack/solid-router";
import { For } from "solid-js";
import { repository, type Topic } from "../../guides";

const parts: {
	name: string;
	from: string;
	about: string;
	code: string;
	topic?: Topic;
	hash?: string;
	href?: string;
}[] = [
	{
		name: "The issue engine",
		from: "@kuau/core/issues",
		about: "Every issue operation as a function, inside your own Worker. You bring the D1 database, the sign-in and the rules. There is no server to run beside it.",
		code: `const issues = createIssues({
	db: env.ISSUES,
	authorize: (actor, permission) => allowed(actor, permission),
});

await issues.forActor(agent).claimIssue("WEB-1");`,
		topic: "embedding",
	},
	{
		name: "The sync cache",
		from: "@kuau/client/cache",
		about: "Edits that show at once and settle when the server answers. It has no framework, storage or network code in it.",
		code: `const cache = createIssueCache();
cache.apply(rowsFromYourServer);

const edit = cache.begin(id, { priority: 1 });
cache.visible(id); // already has the new priority
edit.confirm(version); // or edit.reject()`,
		topic: "embedding",
		hash: "use-the-cache-alone",
	},
	{
		name: "The components",
		from: "@kuau/ui",
		about: "The buttons, fields and dialogs the app is made of, for Solid 2 and StyleX. Change the theme with a few tokens.",
		code: `<Field label="Title" name="title" required />
<Button type="submit" variant="primary">
	Save
</Button>`,
		topic: "ui",
	},
	{
		name: "Your own sign-in",
		from: "@kuau/auth",
		about: "Keep the accounts your application already has. One adapter says who is asking and what role they have.",
		code: `return hostSignIn({ db, permissions }, {
	name: "ACME",
	issuer: "https://auth.example.com",
	identify: (request) => accountFrom(request),
	// ...roles, look-up and sign-in address
});`,
		topic: "auth",
		hash: "use-your-applications-accounts",
	},
	{
		name: "Your own frontend",
		from: "@kuau/client",
		about: "The web app is Solid. A second one in React runs on the same API and client, to show that yours can too.",
		code: `KUAU_UI=react bun run dev`,
		href: repository + "/tree/main/apps/web-react",
	},
];

export function Parts() {
	return (
		<section class="parts" aria-labelledby="parts-title">
			<h2 id="parts-title">Or take only a part</h2>
			<p class="section-intro">
				Use one of ours in a project of your own, or put yours in place
				of ours. These aren't on npm yet, so for now you pack them from
				the repository.
			</p>
			<For each={parts}>
				{(part) => (
					<article>
						<div>
							<h3>{part.name}</h3>
							<code>{part.from}</code>
							<p>{part.about}</p>
							{part.topic ? (
								<Link
									to="/docs/$topic"
									params={{ topic: part.topic }}
									{...(part.hash && { hash: part.hash })}
								>
									How to use it
								</Link>
							) : (
								<a href={part.href}>See its source</a>
							)}
						</div>
						<pre tabindex="0">
							<code>{part.code}</code>
						</pre>
					</article>
				)}
			</For>
		</section>
	);
}
