import { describe, expect, it } from 'vitest';
import { type EntryKind, type LinkResolution, resolveLink } from './links.ts';

const GITHUB = 'https://github.com/wallforfry/liasse';
const KEEP: LinkResolution = { kind: 'keep' };
const rewrite = (href: string): LinkResolution => ({ kind: 'rewrite', href });
const aFile = (): EntryKind => 'file';
const directories =
  (...paths: readonly string[]) =>
  (path: string): EntryKind =>
    paths.includes(path) ? 'directory' : 'file';
const nothing = (): undefined => undefined;

describe('resolveLink', () => {
  it('sends a link to a published file to its route', () => {
    expect(resolveLink('docs/deployment.md', '', aFile)).toEqual(rewrite('/deployment'));
    expect(resolveLink('packages/sdk/README.md', '', aFile)).toEqual(rewrite('/sdk'));
  });

  it('keeps the anchor of a link to a published file', () => {
    expect(resolveLink('docs/deployment.md#image', '', aFile)).toEqual(
      rewrite('/deployment#image'),
    );
    expect(resolveLink('../README.md#start-in-5-minutes', 'docs', aFile)).toEqual(
      rewrite('/#start-in-5-minutes'),
    );
  });

  it('resolves a link from the directory it is given', () => {
    expect(resolveLink('../docs/spec.md', 'eval', aFile)).toEqual(rewrite('/spec'));
    expect(resolveLink('spec.md#ingestion-sources', 'docs', aFile)).toEqual(
      rewrite('/spec#ingestion-sources'),
    );
  });

  it('sends a link to any other file to its page on GitHub', () => {
    expect(resolveLink('.env.example', '', aFile)).toEqual(
      rewrite(`${GITHUB}/blob/main/.env.example`),
    );
    expect(resolveLink('../docker-compose.yml', 'docs', aFile)).toEqual(
      rewrite(`${GITHUB}/blob/main/docker-compose.yml`),
    );
    expect(resolveLink('superpowers/specs/a.md#b', 'docs', aFile)).toEqual(
      rewrite(`${GITHUB}/blob/main/docs/superpowers/specs/a.md#b`),
    );
  });

  it('sends a link to a directory to its tree on GitHub', () => {
    expect(resolveLink('examples/', '', directories('examples'))).toEqual(
      rewrite(`${GITHUB}/tree/main/examples`),
    );
  });

  it('keeps absolute URLs, other schemes and anchors as written', () => {
    expect(resolveLink('https://ollama.com', '', aFile)).toEqual(KEEP);
    expect(resolveLink('mailto:someone@example.com', '', aFile)).toEqual(KEEP);
    expect(resolveLink('#settings', '', aFile)).toEqual(KEEP);
    expect(resolveLink('/liasse/spec', '', aFile)).toEqual(KEEP);
  });

  it('refuses a link to nothing in the repository, Markdown or not', () => {
    expect(resolveLink('deploymnet.md', 'docs', nothing)).toEqual({
      kind: 'missing',
      path: 'docs/deploymnet.md',
    });
    expect(resolveLink('./missing.yml#a', '', nothing)).toEqual({
      kind: 'missing',
      path: 'missing.yml',
    });
  });

  it('keeps a link that climbs out of the repository as written', () => {
    expect(resolveLink('../../elsewhere.md', 'docs', aFile)).toEqual(KEEP);
  });
});
