# Project site on GitHub Pages - design

## Intent

Liasse has no public page beyond its GitHub repository. A site at `https://wallforfry.github.io/liasse/` gives self-hosters a landing page that says what Liasse is and how to start, and puts the user documentation behind it in a readable, searchable form.

## Goals

- A landing page: a hero (name, the bold pitch of `README.md`, links to "Get started", the design and GitHub), the paragraph that opens `## Why` above one card per reason listed under it, the status of the project, then the body of `README.md` from `## Start in 5 minutes` on.
- The Mermaid diagrams of the published files drawn as diagrams, not shown as their source.
- The user documentation as pages, rendered from the Markdown files where they already live: `README.md`, `docs/deployment.md`, `docs/spec.md`, `eval/README.md`, `packages/sdk/README.md`, `CONTRIBUTING.md`.
- Local full-text search, navigation and a sidebar.
- Built on every pull request and every push to `main`, deployed on every push to `main`.

## Non-goals

- Screenshots, a demo instance, a blog, versioned docs, translations.
- Publishing internal documents: `AGENTS.md`, `CLAUDE.md`, `docs/superpowers/`, changelogs, the evaluation corpus.

## Anti-goals

- **Copied content.** The Markdown files of the repository stay the single source of truth. The only text written for the site is the name and the action labels of the hero and the navigation labels. The README reaches the landing page through VitePress file inclusion of its `status` and `landing` regions, and the hero, the lead and the cards are read from it at build time by `site/src/readme.ts`, never a copy: the build fails when the README loses its pitch, its lead paragraph or its reasons, or holds a list item under `## Why` of another shape.
- **Anything in the image.** The site is a private workspace package with dev dependencies only; the Docker image (`pnpm --filter @liasse/server...`) never sees it.
- **A broken link published.** The build fails on a dead link (VitePress default, kept).

## Approaches

1. **VitePress 1.6.4 (chosen).** Renders Markdown natively, maps files from anywhere in the repository to routes with `rewrites`, includes a file or a region of it with `@include`, has local search and static output. Measured alone with pnpm on macOS: 174 packages, 100 MB. It bundles `vite@5.4.21` next to the `vite ^8` of `apps/web`, a duplicate in development only. Picked over the `2.0.0-alpha.21` line, which shares Vite 8 but is an alpha.
2. **Astro 7.4.14 with Starlight.** More freedom on the landing page, but 361 packages and 166 MB measured the same way, content expected under `src/content/docs` (a custom loader to read the repository), and no simple equivalent of `@include` for the README.
3. **Vite + React on the stack of `apps/web`.** Same look as the app and no new framework, but routing, table of contents, search and static rendering would all be ours to write and maintain.

## Design

- **Package.** `site/`, `@liasse/site`, private, added to `pnpm-workspace.yaml`. Its dev dependencies: `vitepress@1.6.4`, the `vue` it installs (the compiled pages import `vue` from outside the package), `mermaid@12.4.1` (117 packages, 206 MB measured alone, loaded in the browser only by a page with a diagram) and the `jsdom` of `apps/web`, for the test that parses every diagram.
- **Diagrams.** A `mermaid` fence is rendered as an escaped `<pre class="mermaid-diagram" v-pre>` and drawn in the browser by the theme, in strict security mode, again on a change of theme. `site/src/diagram-syntax.test.ts` parses every diagram of the published files with Mermaid under a jsdom window, so a syntax error fails the tests instead of shipping Mermaid's error box.
- **Sources.** `srcDir` is the repository root; only the six files above and `site/index.md` become pages. Everything else is excluded explicitly, so a new Markdown file elsewhere is never published by accident.
- **Routes.** `/` (landing), `/deployment`, `/spec`, `/eval`, `/sdk`, `/contributing`, under the base `/liasse/`. `README.md` is included in the landing page rather than routed on its own.
- **Links.** A relative link between two published files resolves to the page of its target. A relative link to any other file of the repository (`.env.example`, `docker-compose.yml`, `examples/`, a design spec) is rewritten to its URL on GitHub at `main` (`blob` for a file, `tree` for a directory). The rewrite is a small markdown-it plugin with its own unit tests.
- **Logo and favicon.** `apps/web/public/favicon.svg`, referenced, not copied.
- **Scripts.** `pnpm site:dev` and `pnpm site:build` at the root. The package has no `build` script, so `pnpm build` and the four CI jobs stay as they are.
- **Workflow.** A `Site` job in `.github/workflows/ci.yml` builds the site on every pull request and push to `main`, Markdown-only ones included, and the `Checks` job that the ruleset of `main` requires needs it: the build fails on a link to any missing file, so any change can break it. `.github/workflows/pages.yml`, on a push to `main` and on `workflow_dispatch`, builds again and deploys with `actions/upload-pages-artifact` and `actions/deploy-pages` (`pages: write`, `id-token: write`).
- **Repository setting.** GitHub Pages must use "GitHub Actions" as its source. This is a repository setting, changed by the owner, not by the workflow.
- **Docs of the repository.** `AGENTS.md` gets `site/` in Layout and the two scripts in Commands; `README.md` links the site under its title.

## Left to the builder

- The tagline and the navigation labels.
- How the exclusion list of `srcDir` is expressed, as long as only the listed files are published.
- Where the link rewrite plugin and its tests live inside `site/`, and how they pass `pnpm lint` and `pnpm typecheck`.
- Prettier and Oxlint ignores for `site/.vitepress/cache` and `site/.vitepress/dist`.
