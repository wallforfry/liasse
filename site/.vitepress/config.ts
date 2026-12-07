import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMarkdownRenderer, defineConfig } from 'vitepress';
import { builtSiteGaps } from '../src/built-site.ts';
import { linkRewrite } from '../src/markdown-links.ts';
import { mermaidFences } from '../src/markdown-mermaid.ts';
import { DOCUMENTATION, GITHUB_REPOSITORY, LANDING, PAGES } from '../src/pages.ts';
import { landingOf } from '../src/readme.ts';
import { publishedPagesMismatch, unpublishedMarkdown } from '../src/sources.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const VUE = dirname(createRequire(import.meta.url).resolve('vue/package.json'));
const BASE = '/liasse/';
const LOGO = 'favicon.svg';
const README = join(ROOT, 'README.md');

const configureMarkdown = (md: Parameters<typeof mermaidFences>[0]): void => {
  linkRewrite(ROOT)(md);
  mermaidFences(md);
};

const LANDING_CONTENT = landingOf(readFileSync(README, 'utf8'));
const inlineMarkdown = await createMarkdownRenderer(ROOT, { config: configureMarkdown });
const renderInline = (markdown: string): string =>
  inlineMarkdown.renderInline(markdown, { path: README });

const HERO = {
  name: 'Liasse',
  text: LANDING_CONTENT.text,
  tagline: renderInline(LANDING_CONTENT.tagline),
  image: { src: `/${LOGO}`, alt: 'Liasse' },
  actions: [
    { theme: 'brand', text: 'Get started', link: '/#start-in-5-minutes' },
    { theme: 'alt', text: 'Read the design', link: '/spec' },
    { theme: 'alt', text: 'View on GitHub', link: GITHUB_REPOSITORY },
  ],
};

const FEATURES = LANDING_CONTENT.reasons.map((reason) => ({
  title: reason.title,
  details: renderInline(reason.details),
}));

const link = (route: string): string => `/${route.replace(/\.md$/, '')}`;

// oxlint-disable-next-line import/no-default-export -- VitePress loads its configuration as the default export.
export default defineConfig({
  title: 'Liasse',
  description: LANDING_CONTENT.text,
  lang: 'en',
  base: BASE,
  srcDir: '..',
  srcExclude: unpublishedMarkdown(ROOT),
  rewrites: Object.fromEntries(PAGES.map((page) => [page.source, page.route])),
  cleanUrls: true,
  // The quick start points at the server it just started.
  ignoreDeadLinks: 'localhostLinks',
  lastUpdated: false,
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: `${BASE}${LOGO}` }]],
  vite: {
    publicDir: fileURLToPath(new URL('../../apps/web/public', import.meta.url)),
    // The pages live outside this package, where pnpm installs no `vue` to resolve from.
    resolve: { alias: [{ find: /^vue(?=$|\/)/, replacement: VUE }] },
  },
  markdown: { config: configureMarkdown },
  transformPageData: (pageData) =>
    pageData.filePath === LANDING.source
      ? {
          frontmatter: {
            ...pageData.frontmatter,
            hero: HERO,
            lead: renderInline(LANDING_CONTENT.lead),
            features: FEATURES,
          },
        }
      : undefined,
  buildEnd: (siteConfig) => {
    const mismatch = publishedPagesMismatch(siteConfig.pages);
    if (mismatch !== undefined) {
      throw new Error(`The site publishes other pages than site/src/pages.ts names: ${mismatch}`);
    }
    const gaps = builtSiteGaps(siteConfig.outDir);
    if (gaps.length > 0) {
      throw new Error(`The built site lacks ${gaps.join(', ')}`);
    }
  },
  themeConfig: {
    logo: `/${LOGO}`,
    nav: [
      { text: 'Get started', link: '/#start-in-5-minutes' },
      { text: 'Deployment', link: '/deployment' },
      { text: 'Releases', link: `${GITHUB_REPOSITORY}/releases` },
    ],
    sidebar: [
      {
        text: 'Documentation',
        items: DOCUMENTATION.map((page) => ({ text: page.title, link: link(page.route) })),
      },
    ],
    socialLinks: [{ icon: 'github', link: GITHUB_REPOSITORY }],
    search: { provider: 'local' },
    editLink: { pattern: `${GITHUB_REPOSITORY}/edit/main/:path` },
    footer: { message: 'Released under the AGPL-3.0 license.' },
  },
});
