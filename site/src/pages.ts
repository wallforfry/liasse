export interface Page {
  /** Path of the Markdown file, from the repository root. */
  readonly source: string;
  /** Path of the page, from the site root, as VitePress `rewrites` expects it. */
  readonly route: string;
  readonly title: string;
  /** Directory relative links of the page resolve from, when it is not the directory of `source`. */
  readonly linkBase?: string;
}

export const GITHUB_REPOSITORY = 'https://github.com/wallforfry/liasse';

export const LANDING: Page = {
  source: 'site/index.md',
  route: 'index.md',
  title: 'Home',
  // The landing page includes the README, and VitePress 1.6.4 resolves the links of an included
  // file against the including page: they are written from the root.
  linkBase: '',
};

export const DOCUMENTATION: readonly Page[] = [
  { source: 'docs/deployment.md', route: 'deployment.md', title: 'Deployment' },
  { source: 'docs/spec.md', route: 'spec.md', title: 'Design' },
  { source: 'packages/sdk/README.md', route: 'sdk.md', title: 'TypeScript SDK' },
  { source: 'eval/README.md', route: 'eval.md', title: 'Evaluation' },
  { source: 'CONTRIBUTING.md', route: 'contributing.md', title: 'Contributing' },
];

export const PAGES: readonly Page[] = [LANDING, ...DOCUMENTATION];

/** The file whose content the landing page shows, and which has no page of its own. */
const LANDING_CONTENT = 'README.md';

const sitePath = (route: string): string =>
  `/${route.replace(/(^|\/)index\.md$/, '').replace(/\.md$/, '')}`;

/** Every file a link can reach on the site, by its path from the repository root. */
export const LINK_TARGETS: ReadonlyMap<string, string> = new Map([
  [LANDING_CONTENT, sitePath(LANDING.route)],
  ...PAGES.map((page): [string, string] => [page.source, sitePath(page.route)]),
]);
