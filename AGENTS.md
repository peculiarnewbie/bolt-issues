# AGENTS.md

Guidance for agents working in this repository. Read
[docs/architecture.md](docs/architecture.md) first.

## Ground rules

- **Cloudflare only.** Workers, D1, Durable Objects, R2, Workflows,
  Containers, Artifacts. Don't add another runtime or host.
- **No Effect.** The server is Elysia 2 with TypeBox `t`. Plain
  `async`/`await` and thrown errors elsewhere.
- **Modules stay optional.** Code under `modules/` imports only the ports
  in `packages/core`, never another module. A module is on when its
  bindings exist; the app must work with every module off.
- **Speed is a feature.** Read "Speed rules" before touching the web app or
  the sync path.
- **No product-specific names.** This is a general product: no company,
  game or internal project names in code, docs, fixtures or examples. Use
  `ACME`, `WEB`, `Jane` and the like.

## Tooling

- Bun workspaces. `bun install` at the root.
- `bun run dev` starts the local deployment: the Worker under `cf dev` on
  :8787 (local D1 and Durable Objects) and the app under Vite on :5173,
  which proxies `/api`. Open :5173. Every localhost request is a local
  admin (`LOCAL_SIGN_IN` in `apps/worker/.dev.vars`, never deployed).
- `apps/site` is the public site, static and deployed on its own. A
  deployment has no public pages: signed out, it shows sign-in.
  `bun run test:site` tries the site in a browser.
- `bun check` type-checks, `bun test` runs unit tests, `bun fmt` formats
  (tabs, 80 columns, semicolons). They're Bun's own commands: don't add
  root scripts with those names.
- `bun run build` builds the app, then the Worker. `bun run --cwd
apps/worker deploy:dry-run` checks a deploy without an account.
- **Elysia is compiled ahead of time** (`apps/worker/scripts/build.mjs`):
  workerd forbids generating code at runtime. The script writes the routes
  and the entry for the tools in `KUAU_TOOLS` to `apps/worker/dist`, and
  the compiler imports those routes under Bun, so nothing they import may
  import a `cloudflare:*` module at runtime, and routes are built once
  at module load. Handlers reach bindings through `services()`, never
  while routes are being built. `src/worker.ts` holds the
  Cloudflare imports.
- `modules/apps/src/runner.ts` imports `cloudflare:workers`, so only
  `apps/worker/src/app-runner.ts` may import it, never a route.
- A new tool needs a part in `apps/worker/src/parts`, its routes in
  `src/app.ts` and `scripts/build.mjs`, its binding in
  `cloudflare.config.ts` and its operations in `scripts/operations.json`.
- Cloudflare config lives in `apps/worker/cloudflare.config.ts`; deploy
  with `cf`. After editing it, run `bun run cf:config` to regenerate
  `wrangler.jsonc` (never edit that by hand).
- After changing a `*-sql.ts` schema, run `bun run generate` in that
  package. It writes drizzle-kit's SQL and `src/migrations.generated.ts`,
  which the Worker applies itself.
- Pin `elysia` and `@elysia/*` to exact versions.

## API rules

- Every route declares itself with `op({ id, summary, description,
permission, agent })`. `id` is a stable `operationId`; renaming it
  breaks agents.
- Reads are `GET`, writes are never `GET`.
- Path, query and body field names are unique within an operation.
- Descriptions are written for agents: what it does, when to use it, what
  to call next.
- Errors are problem details whose `detail` tells the caller what to do.
- `/api/v1` changes are additive.
- A handler never returns a bare `null`: Elysia sends it as an empty
  body. Wrap it (`{ view: null }`).

## Data rules

- D1 allows 100 bound parameters per statement. Chunk `IN (...)` lists at 50.
- A write that changes a team's issues bumps the team's `version` and
  stamps the rows in the same `batch`. A delete writes a tombstone.
- Drizzle schemas live in `*-sql.ts`. Generate migrations with
  `drizzle-kit generate`, read the SQL, never edit it by hand.

## Speed rules

- Lists paint from the client store; never wait on the network to draw
  rows the store already has.
- Patch the store field by field. Don't replace arrays or rows that
  didn't change.
- A route's config (`validateSearch`, `loader`, `beforeLoad`) imports only
  small, dependency-free modules: it ships on every page.
- Root and layout loaders make no network calls on client navigation.
- Links to app routes use the router's `<Link>`, never a bare `<a>`.
- Long lists are virtual. Format dates with `Intl`.
- Providers that only some pages need live in those pages.
