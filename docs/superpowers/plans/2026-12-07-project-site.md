# Project site Implementation Plan

> **Superseded in part:** review moved the build of the site into a `Site` job of CI, required through `Checks`, and dropped the path filter; `pages.yml` only deploys. The design doc describes the result.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A VitePress site on GitHub Pages that renders the user documentation of the repository where it lives, behind a landing page.

**Architecture:** A private workspace package `site/` whose VitePress `srcDir` is the repository root. One table (`site/src/pages.ts`) names every published file and its route; the rewrites, the sidebar, the exclusion list and the link resolver all derive from it. A markdown-it core rule rewrites every relative link: to a route when its target is published, to GitHub otherwise.

**Tech Stack:** VitePress 1.6.4, markdown-it (through VitePress), Vitest, GitHub Actions Pages.

**Spec:** `docs/superpowers/specs/2026-12-07-project-site-design.md`

## Global Constraints

- `vitepress` pinned to `1.6.4`, and the `vue` it installs, the only dependencies of `site/`, dev dependencies: the compiled pages import `vue` from outside the package.
- `@liasse/site` is `private: true` and has no `build` script.
- Base `/liasse/`; GitHub URLs `https://github.com/wallforfry/liasse/blob/main/<path>` for a file, `/tree/main/<path>` for a directory.
- Published files: `README.md` (through the landing page), `docs/deployment.md`, `docs/spec.md`, `eval/README.md`, `packages/sdk/README.md`, `CONTRIBUTING.md`, `site/index.md`. No other Markdown file becomes a page.
- English everywhere; no `as`; named exports (the VitePress config's default export is the one exception the tool requires).

## Review Focus

- A link with an anchor to a published file (`docs/deployment.md#image`) keeps its anchor on the route.
- A link from a nested file (`eval/README.md` to `../docs/spec.md`) resolves from that file's directory.
- A link to a directory (`examples/`) goes to `tree`, not `blob`.
- Absolute URLs, `mailto:` and pure anchors (`#settings`) are left untouched.
- A link inside the README, included in `site/index.md`, resolves from the repository root: VitePress 1.6.4 resolves the links of an included file against the including page.

---

### Task 1: Package, page table and link resolver

**Files:**

- Create: `site/package.json`, `site/tsconfig.json`, `site/vitest.config.ts`
- Create: `site/src/pages.ts`, `site/src/links.ts`, `site/src/links.test.ts`
- Modify: `pnpm-workspace.yaml` (add `site`), `vitest.config.ts` (add `site` to `projects`), `package.json` (scripts `site:dev`, `site:build`)

**Interfaces:**

- Produces: `PAGES: readonly Page[]` with `Page = { source: string; route: string; title: string; linkBase?: string }` (`route` is the VitePress rewrite target, such as `deployment.md`; `linkBase` the directory relative links resolve from when it is not the source's own).
- Produces: `LINK_TARGETS: ReadonlyMap<string, string>`, repository path to site path (`docs/deployment.md` to `/deployment`, `README.md` to `/`).
- Produces: `resolveLink(href: string, from: string, isDirectory: (path: string) => boolean): string | undefined` in `links.ts`. `from` is the directory links resolve from; returns the new href, or `undefined` to leave it.

- [ ] **Step 1: Write `links.test.ts`**, one test per Review Focus line plus: `resolveLink('docs/deployment.md', '', …)` is `/deployment`; `resolveLink('.env.example', '', () => false)` is `https://github.com/wallforfry/liasse/blob/main/.env.example`; `resolveLink('examples/', '', () => true)` is `…/tree/main/examples`; `resolveLink('../README.md#start-in-5-minutes', 'docs', …)` is `/#start-in-5-minutes`; `https://…`, `mailto:…` and `#x` return `undefined`.
- [ ] **Step 2: Run** `pnpm vitest run --project site`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `pages.ts` and `links.ts` with `node:path/posix` (`join`, `normalize`).
- [ ] **Step 4: Run** `pnpm vitest run --project site`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(site): add the page table and the link resolver of the project site`.

### Task 2: VitePress configuration and landing page

**Files:**

- Create: `site/src/markdown-links.ts` (markdown-it plugin), `site/src/markdown-links.test.ts`
- Create: `site/src/sources.ts` (`unpublishedMarkdown(root: string): string[]`, from `git ls-files --cached --others --exclude-standard '*.md'` minus `PAGES`)
- Create: `site/.vitepress/config.ts`, `site/index.md`
- Modify: `README.md` (a `landing` region from the status line to the end), `.gitignore`, `.prettierignore`, `.oxlintrc.json` (ignore `site/.vitepress/cache` and `site/.vitepress/dist`)

**Interfaces:**

- Consumes: `PAGES`, `LINK_TARGETS`, `resolveLink`.
- Produces: `linkRewrite(md: MarkdownIt): void`, a core rule after `inline` that reads the source path from `env.relativePath` and rewrites the `href` of every `link_open` token.

- [ ] **Step 1: Write `markdown-links.test.ts`**: rendering `[a](docs/spec.md)` with `env.relativePath = 'CONTRIBUTING.md'` gives `href="/spec"`; with `env.relativePath = 'site/index.md'`, `[b](docs/spec.md)` also gives `/spec` (the `linkBase` of the landing page).
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Implement** the plugin, `sources.ts`, the config (`srcDir: '..'`, `base: '/liasse/'`, `cleanUrls: true`, `rewrites` from `PAGES`, `srcExclude` from `unpublishedMarkdown`, local search, sidebar from `PAGES`, logo and favicon from `apps/web/public/favicon.svg`) and `site/index.md` (home layout: hero name `Liasse`, tagline, actions "Get started" to `#start-in-5-minutes` and GitHub; then `<!--@include: ../README.md#landing-->`).
- [ ] **Step 4: Run** the tests, then `pnpm site:build`. Expected: PASS, and the build reports no dead link; `site/.vitepress/dist` holds `index.html`, `deployment.html`, `spec.html`, `eval.html`, `sdk.html`, `contributing.html` and no other page.
- [ ] **Step 5: Commit** `feat(site): render the documentation with VitePress behind a landing page`.

### Task 3: Deployment workflow and repository docs

**Files:**

- Create: `.github/workflows/pages.yml`
- Modify: `AGENTS.md` (Layout: `site/`; Commands: `pnpm site:dev`, `pnpm site:build`), `README.md` (site link under the title)

- [ ] **Step 1: Write the workflow**: a `build` job on `pull_request` and `push` to `main` filtered on `**/*.md`, `site/**`, `pnpm-lock.yaml`, `.github/workflows/pages.yml`, plus `workflow_dispatch`; it uploads `site/.vitepress/dist` with `actions/upload-pages-artifact`. A `deploy` job, only on `main` and `workflow_dispatch`, with `actions/deploy-pages`, `pages: write`, `id-token: write`, environment `github-pages`, concurrency group `pages`.
- [ ] **Step 2: Run** `pnpm lint`, `pnpm typecheck`, `pnpm vitest run --project site`, `pnpm site:build`. Expected: all pass.
- [ ] **Step 3: Commit** `ci(site): build the project site on pull requests and deploy it from main` and `docs: link the project site and describe its package`.
