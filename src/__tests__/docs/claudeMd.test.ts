import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * `CLAUDE.md` is loaded whole into every agent session of this repository and re-read on every
 * model call, so it holds rules and pointers only; how a part is built and why lives in `docs/`.
 * These tests keep it short and keep its pointers true.
 */
const root = path.resolve(__dirname, '../../..');
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');

const claude = read('CLAUDE.md');
const docsFiles = readdirSync(path.join(root, 'docs')).filter((name) => name.endsWith('.md'));
/** The reference files `CLAUDE.md` sends a reader to, one per area. */
const REFERENCE = ['pages.md', 'design.md', 'server.md', 'analysis.md', 'ui.md', 'privacy.md', 'testing.md'];
/** A numbered privacy invariant cited from the code as «invariant N». */
const INVARIANTS = 5;

function pointers(text: string): string[] {
  return Array.from(text.matchAll(/`(docs\/[\w./-]+\.md)`/g), (match) => match[1]);
}

function headings(text: string): string[] {
  return Array.from(text.matchAll(/^#{2,3} (.+)$/gm), (match) => match[1]);
}

describe('CLAUDE.md', () => {
  it('stays under 20 KB', () => {
    expect(Buffer.byteLength(claude, 'utf8')).toBeLessThanOrEqual(20_000);
  });

  it('points only at files that exist', () => {
    const named = pointers(claude);
    expect(named.length).toBeGreaterThan(0);
    for (const file of named) {
      expect(docsFiles, file).toContain(file.slice('docs/'.length));
    }
  });

  it('names every reference file of docs/', () => {
    for (const file of REFERENCE) {
      expect(docsFiles).toContain(file);
      expect(claude, file).toContain(`\`docs/${file}\``);
    }
  });

  it('keeps the privacy invariants numbered as the code cites them', () => {
    const section = claude.slice(claude.indexOf('## Privacy invariants'), claude.indexOf('## Testing'));
    const numbers = Array.from(section.matchAll(/^(\d+)\. /gm), (match) => Number(match[1]));
    const expected = Array.from({ length: INVARIANTS }, (_, index) => index + 1);
    expect(numbers).toEqual(expected);
    const full = Array.from(read('docs/privacy.md').matchAll(/^(\d+)\. /gm), (match) => Number(match[1]));
    expect(full).toEqual(expected);
  });
});

describe('docs/', () => {
  it('has every file named in CLAUDE.md or in docs/testing.md', () => {
    const index = claude + read('docs/testing.md');
    for (const file of docsFiles) {
      expect(index, file).toContain(`docs/${file}`);
    }
  });

  it('cross-references only headings that exist', () => {
    // «`docs/x.md`, «Heading»» and «`docs/x.md` («Heading»)» name a heading of that file.
    const sources = ['CLAUDE.md', ...REFERENCE.map((file) => `docs/${file}`)];
    let checked = 0;
    for (const source of sources) {
      for (const match of read(source).matchAll(/`docs\/([\w-]+\.md)`(?:, | \()«([^»]+)»/g)) {
        expect(headings(read(`docs/${match[1]}`)), `${source} → docs/${match[1]} «${match[2]}»`).toContain(match[2]);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
