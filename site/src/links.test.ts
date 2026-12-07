import { describe, expect, it } from 'vitest';
import { type EntryKind, resolveLink } from './links.ts';

const GITHUB = 'https://github.com/wallforfry/liasse';
const aFile = (): EntryKind => 'file';
const directories =
  (...paths: readonly string[]) =>
  (path: string): EntryKind =>
    paths.includes(path) ? 'directory' : 'file';
const nothing = (): undefined => undefined;

describe('resolveLink', () => {
  it('sends a link to a published file to its route', () => {
    expect(resolveLink('docs/deployment.md', '', aFile)).toBe('/deployment');
    expect(resolveLink('packages/sdk/README.md', '', aFile)).toBe('/sdk');
  });

  it('keeps the anchor of a link to a published file', () => {
    expect(resolveLink('docs/deployment.md#image', '', aFile)).toBe('/deployment#image');
    expect(resolveLink('../README.md#start-in-5-minutes', 'docs', aFile)).toBe(
      '/#start-in-5-minutes',
    );
  });

  it('resolves a link from the directory it is given', () => {
    expect(resolveLink('../docs/spec.md', 'eval', aFile)).toBe('/spec');
    expect(resolveLink('spec.md#ingestion-sources', 'docs', aFile)).toBe('/spec#ingestion-sources');
  });

  it('sends a link to any other file to its page on GitHub', () => {
    expect(resolveLink('.env.example', '', aFile)).toBe(`${GITHUB}/blob/main/.env.example`);
    expect(resolveLink('../docker-compose.yml', 'docs', aFile)).toBe(
      `${GITHUB}/blob/main/docker-compose.yml`,
    );
    expect(resolveLink('superpowers/specs/a.md#b', 'docs', aFile)).toBe(
      `${GITHUB}/blob/main/docs/superpowers/specs/a.md#b`,
    );
  });

  it('sends a link to a directory to its tree on GitHub', () => {
    expect(resolveLink('examples/', '', directories('examples'))).toBe(
      `${GITHUB}/tree/main/examples`,
    );
  });

  it('leaves absolute URLs, other schemes and anchors alone', () => {
    expect(resolveLink('https://ollama.com', '', aFile)).toBeUndefined();
    expect(resolveLink('mailto:someone@example.com', '', aFile)).toBeUndefined();
    expect(resolveLink('#settings', '', aFile)).toBeUndefined();
    expect(resolveLink('/liasse/spec', '', aFile)).toBeUndefined();
  });

  it('leaves a link to nothing in the repository for VitePress to report', () => {
    expect(resolveLink('deploymnet.md', 'docs', nothing)).toBeUndefined();
    expect(resolveLink('./does-not-exist.md#a', '', nothing)).toBeUndefined();
  });

  it('leaves a link that climbs out of the repository alone', () => {
    expect(resolveLink('../../elsewhere.md', 'docs', aFile)).toBeUndefined();
  });
});
