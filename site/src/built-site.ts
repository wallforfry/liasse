import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAGES } from './pages.ts';
import { LEAD_CLASS } from './readme.ts';

interface Expectation {
  readonly what: string;
  readonly holds: (outDir: string) => boolean;
}

const htmlOf = (route: string): string => route.replace(/\.md$/, '.html');

const contains =
  (file: string, fragment: string) =>
  (outDir: string): boolean =>
    existsSync(join(outDir, file)) && readFileSync(join(outDir, file), 'utf8').includes(fragment);

const EXPECTATIONS: readonly Expectation[] = [
  ...PAGES.map((page) => ({
    what: `the page ${htmlOf(page.route)}`,
    holds: (outDir: string) => existsSync(join(outDir, htmlOf(page.route))),
  })),
  { what: 'the hero of the landing page', holds: contains('index.html', 'class="VPHero') },
  {
    // The target of "Get started": it is in the README, so it shows the include worked.
    what: 'the README on the landing page',
    holds: contains('index.html', 'id="start-in-5-minutes"'),
  },
  { what: 'the lead of the feature cards', holds: contains('index.html', `class="${LEAD_CLASS}"`) },
  { what: 'the feature cards', holds: contains('index.html', 'class="VPFeature') },
  { what: 'the status of the project', holds: contains('index.html', 'Status:') },
  { what: 'the diagrams of the design', holds: contains('spec.html', 'class="mermaid-diagram"') },
  { what: 'the hero image', holds: contains('index.html', 'class="VPImage image-src"') },
  { what: 'the favicon link', holds: contains('index.html', 'rel="icon"') },
  { what: 'the sidebar', holds: contains('deployment.html', 'class="VPSidebar"') },
  { what: 'the nav bar links', holds: contains('deployment.html', 'VPNavBarMenuLink') },
  { what: 'the header logo', holds: contains('deployment.html', 'class="VPImage logo"') },
  {
    what: 'the local search index',
    holds: (outDir) =>
      existsSync(join(outDir, 'assets/chunks')) &&
      readdirSync(join(outDir, 'assets/chunks')).some((file) =>
        file.startsWith('@localSearchIndex'),
      ),
  },
  { what: 'the favicon', holds: (outDir) => existsSync(join(outDir, 'favicon.svg')) },
];

/** What the site built in `outDir` lacks of what it must hold, empty when it holds it all. */
export const builtSiteGaps = (outDir: string): readonly string[] =>
  EXPECTATIONS.filter((expectation) => !expectation.holds(outDir)).map(
    (expectation) => expectation.what,
  );
