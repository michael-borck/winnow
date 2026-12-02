import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { markdownToDocx, parseBlocks, parseInline } from '../src/export/docx.js';
import { crc32 } from '../src/export/zip.js';

function readEntries(archive: Buffer): Map<string, Buffer> {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(0);
  const count = archive.readUInt16LE(end + 10);
  const directoryOffset = archive.readUInt32LE(end + 16);
  const entries = new Map<string, Buffer>();
  let cursor = directoryOffset;

  for (let index = 0; index < count; index += 1) {
    expect(archive.readUInt32LE(cursor)).toBe(0x02014b50);
    const method = archive.readUInt16LE(cursor + 10);
    const crc = archive.readUInt32LE(cursor + 16);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const size = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const name = archive
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8');

    expect(archive.readUInt32LE(localOffset)).toBe(0x04034b50);
    const dataStart =
      localOffset +
      30 +
      archive.readUInt16LE(localOffset + 26) +
      archive.readUInt16LE(localOffset + 28);
    const data = archive.subarray(dataStart, dataStart + compressedSize);
    const inflated = method === 8 ? inflateRawSync(data) : data;
    expect(inflated.length).toBe(size);
    expect(crc32(inflated)).toBe(crc);
    entries.set(name, inflated);

    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

describe('markdown to docx', () => {
  it('writes a zip with the parts Word needs', () => {
    const archive = markdownToDocx('# Title\n\nA paragraph.');
    expect(archive.subarray(0, 2).toString('latin1')).toBe('PK');
    const entries = readEntries(archive);
    expect([...entries.keys()].sort()).toEqual(
      [
        '[Content_Types].xml',
        '_rels/.rels',
        'docProps/app.xml',
        'docProps/core.xml',
        'word/_rels/document.xml.rels',
        'word/document.xml',
        'word/numbering.xml',
        'word/styles.xml',
      ].sort(),
    );
    expect(entries.get('docProps/core.xml')!.toString('utf8')).toContain(
      '<dc:title>Title</dc:title>',
    );
  });

  it('renders headings, lists and inline styles', () => {
    const document = readEntries(
      markdownToDocx(
        [
          '# Review',
          '',
          '*Status line*',
          '',
          '## Argument map',
          '',
          '- Supports: **5**',
          '- Opposes: 1',
          '  - Nested point',
          '',
          '1. First',
          '2. Second',
          '',
          'A quote from "Ågerfalk" & Kühl (2022) with `code`.',
          '',
          '> Blockquote text',
        ].join('\n'),
      ),
    )
      .get('word/document.xml')!
      .toString('utf8');

    expect(document).toContain('<w:pStyle w:val="Heading1"/>');
    expect(document).toContain('<w:pStyle w:val="Heading2"/>');
    expect(document).toContain('<w:pStyle w:val="Quote"/>');
    expect(document.match(/<w:numId w:val="1"\/>/g)).toHaveLength(3);
    expect(document.match(/<w:numId w:val="2"\/>/g)).toHaveLength(2);
    expect(document).toContain('<w:ilvl w:val="1"/>');
    expect(document).toContain('<w:rPr><w:b/><w:bCs/></w:rPr><w:t xml:space="preserve">5</w:t>');
    expect(document).toContain('<w:rPr><w:i/><w:iCs/></w:rPr><w:t xml:space="preserve">Status line</w:t>');
    expect(document).toContain('<w:rStyle w:val="CodeChar"/>');
    expect(document).toContain('&quot;Ågerfalk&quot; &amp; Kühl (2022)');
    expect(document).toContain('Blockquote text');
  });

  it('keeps unmatched markers as plain text', () => {
    expect(parseInline('5 * 3 = 15')).toEqual([{ text: '5 * 3 = 15' }]);
    expect(parseInline('a * b and c * d')).toEqual([
      { text: 'a * b and c * d' },
    ]);
    expect(parseInline('stars *alone* here')).toEqual([
      { text: 'stars ' },
      { text: 'alone', italic: true },
      { text: ' here' },
    ]);
  });

  it('converts the worked example without losing sections', () => {
    const markdown = readFileSync(
      new URL(
        '../../../docs/examples/ai-not-is/drafts/argument-model-gemma4.md',
        import.meta.url,
      ),
      'utf8',
    );
    const blocks = parseBlocks(markdown);
    expect(blocks.filter((block) => block.kind === 'heading' && block.level === 2)).toHaveLength(8);
    expect(blocks.some((block) => block.kind === 'list')).toBe(true);

    const document = readEntries(markdownToDocx(markdown))
      .get('word/document.xml')!
      .toString('utf8');
    expect(document).toContain('Argument map');
    expect(document).toContain('Counter-evidence');
    expect(document).toContain('Kühl et al., 2022');
  });
});
