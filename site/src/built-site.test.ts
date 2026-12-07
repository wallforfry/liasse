import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { builtSiteGaps } from './built-site.ts';

const COMPLETE: Readonly<Record<string, string>> = {
  'index.html':
    '<link rel="icon"><div class="VPHero has-image"><img class="VPImage image-src"></div>' +
    '<p class="landing-lead">Lead</p><article class="VPFeature"></article><p>Status: early</p>' +
    '<h2 id="start-in-5-minutes">Start</h2>',
  'deployment.html':
    '<img class="VPImage logo"><a class="VPNavBarMenuLink"></a><aside class="VPSidebar"></aside>',
  'spec.html': '<pre class="mermaid-diagram" v-pre>flowchart LR</pre>',
  'sdk.html': '',
  'eval.html': '',
  'contributing.html': '',
  'favicon.svg': '<svg/>',
  'assets/chunks/@localSearchIndexroot.abc.js': '',
};

const outDirs: string[] = [];

const siteWith = (files: Readonly<Record<string, string>>): string => {
  const outDir = mkdtempSync(join(tmpdir(), 'liasse-site-dist-'));
  outDirs.push(outDir);
  Object.entries(files).forEach(([file, content]) => {
    mkdirSync(dirname(join(outDir, file)), { recursive: true });
    writeFileSync(join(outDir, file), content);
  });
  return outDir;
};

const without = (...files: readonly string[]): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(COMPLETE).filter(([file]) => !files.includes(file)));

afterEach(() => {
  outDirs.splice(0).forEach((outDir) => {
    rmSync(outDir, { recursive: true, force: true });
  });
});

describe('builtSiteGaps', () => {
  it('finds nothing missing in a complete site', () => {
    expect(builtSiteGaps(siteWith(COMPLETE))).toEqual([]);
  });

  it('names a missing page, what it held, the favicon and the search index', () => {
    expect(
      builtSiteGaps(
        siteWith(without('spec.html', 'favicon.svg', 'assets/chunks/@localSearchIndexroot.abc.js')),
      ),
    ).toEqual([
      'the page spec.html',
      'the diagrams of the design',
      'the local search index',
      'the favicon',
    ]);
  });

  it('names a landing page without its hero, the README, the hero image or the favicon link', () => {
    expect(builtSiteGaps(siteWith({ ...COMPLETE, 'index.html': '<p>Liasse</p>' }))).toEqual([
      'the hero of the landing page',
      'the README on the landing page',
      'the lead of the feature cards',
      'the feature cards',
      'the status of the project',
      'the hero image',
      'the favicon link',
    ]);
  });

  it('names a design without its diagrams', () => {
    expect(
      builtSiteGaps(siteWith({ ...COMPLETE, 'spec.html': '<pre>flowchart LR</pre>' })),
    ).toEqual(['the diagrams of the design']);
  });

  it('names a page without the sidebar, the nav bar links or the header logo', () => {
    expect(builtSiteGaps(siteWith({ ...COMPLETE, 'deployment.html': '<p></p>' }))).toEqual([
      'the sidebar',
      'the nav bar links',
      'the header logo',
    ]);
  });
});
