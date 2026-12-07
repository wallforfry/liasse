import { describe, expect, it } from 'vitest';
import { resolveLink } from './links.ts';

const GITHUB = 'https://github.com/wallforfry/liasse';
const noDirectory = (): boolean => false;
const directories =
  (...paths: readonly string[]) =>
  (path: string): boolean =>
    paths.includes(path);

describe('resolveLink', () => {
  it('sends a link to a published file to its route', () => {
    expect(resolveLink('docs/deployment.md', '', noDirectory)).toBe('/deployment');
    expect(resolveLink('packages/sdk/README.md', '', noDirectory)).toBe('/sdk');
  });

  it('keeps the anchor of a link to a published file', () => {
    expect(resolveLink('docs/deployment.md#image', '', noDirectory)).toBe('/deployment#image');
    expect(resolveLink('../README.md#start-in-5-minutes', 'docs', noDirectory)).toBe(
      '/#start-in-5-minutes',
    );
  });

  it('resolves a link from the directory it is given', () => {
    expect(resolveLink('../docs/spec.md', 'eval', noDirectory)).toBe('/spec');
    expect(resolveLink('spec.md#ingestion-sources', 'docs', noDirectory)).toBe(
      '/spec#ingestion-sources',
    );
  });

  it('sends a link to any other file to its page on GitHub', () => {
    expect(resolveLink('.env.example', '', noDirectory)).toBe(`${GITHUB}/blob/main/.env.example`);
    expect(resolveLink('../docker-compose.yml', 'docs', noDirectory)).toBe(
      `${GITHUB}/blob/main/docker-compose.yml`,
    );
    expect(resolveLink('superpowers/specs/a.md#b', 'docs', noDirectory)).toBe(
      `${GITHUB}/blob/main/docs/superpowers/specs/a.md#b`,
    );
  });

  it('sends a link to a directory to its tree on GitHub', () => {
    expect(resolveLink('examples/', '', directories('examples'))).toBe(
      `${GITHUB}/tree/main/examples`,
    );
  });

  it('leaves absolute URLs, other schemes and anchors alone', () => {
    expect(resolveLink('https://ollama.com', '', noDirectory)).toBeUndefined();
    expect(resolveLink('mailto:someone@example.com', '', noDirectory)).toBeUndefined();
    expect(resolveLink('#settings', '', noDirectory)).toBeUndefined();
    expect(resolveLink('/liasse/spec', '', noDirectory)).toBeUndefined();
  });

  it('leaves a link that climbs out of the repository alone', () => {
    expect(resolveLink('../../elsewhere.md', 'docs', noDirectory)).toBeUndefined();
  });
});
