# The public site

What Kuau is, an example of each tool to try, and the guides. It's only for
this project: a deployment of the tools doesn't include it and doesn't need it.

It's static files on a Worker of its own, with no code, database or sign-in.

```sh
bun run --cwd apps/site dev   # http://localhost:5174
bun run test:site             # builds it and tries it in a browser
```

The guides are the Markdown files listed in [guides.ts](../guides.ts). Each
deployment also serves them as plain text for agents, from `/llms.txt`.

## Deploy it

Sign in with `bun run cf auth login`, then look at the dry run first:

```sh
export KUAU_SITE_HOST=kuau.example.com
bun run --cwd apps/site build
cd apps/site
bun run cf deploy --dry-run
bun run cf deploy
```

`KUAU_SITE_HOST` is a hostname in a zone on the same account that nothing else
uses. Without it the site is at its `workers.dev` address.
