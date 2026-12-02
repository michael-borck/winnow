import { zip } from './zip.js';

export interface DocxOptions {
  /** Document title for the file properties. Defaults to the first heading. */
  title?: string;
  createdAt?: Date;
}

interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
}

type Block =
  | { kind: 'heading'; level: number; runs: Run[] }
  | { kind: 'paragraph'; runs: Run[] }
  | { kind: 'quote'; runs: Run[] }
  | {
      kind: 'list';
      ordered: boolean;
      items: Array<{ level: number; runs: Run[] }>;
    };

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/**
 * Converts the Markdown Winnow writes into a Word document. It covers what
 * the draft writer produces: headings, bullet and numbered lists, paragraphs,
 * blockquotes and inline bold, italic and code. Anything else is kept as
 * plain text.
 */
export function markdownToDocx(markdown: string, options: DocxOptions = {}): Buffer {
  const blocks = parseBlocks(markdown);
  const title =
    options.title?.trim() || firstTitle(blocks) || 'Winnow draft';
  const createdAt = options.createdAt ?? new Date();

  const body = blocks.map(blockXml).join('');
  const document = `${XML_HEAD}<w:document xmlns:w="${W_NS}"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;

  return zip(
    [
      { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
      { name: '_rels/.rels', data: Buffer.from(rootRelationships, 'utf8') },
      { name: 'word/document.xml', data: Buffer.from(document, 'utf8') },
      { name: 'word/_rels/document.xml.rels', data: Buffer.from(documentRelationships, 'utf8') },
      { name: 'word/styles.xml', data: Buffer.from(styles, 'utf8') },
      { name: 'word/numbering.xml', data: Buffer.from(numbering, 'utf8') },
      { name: 'docProps/core.xml', data: Buffer.from(coreProperties(title, createdAt), 'utf8') },
      { name: 'docProps/app.xml', data: Buffer.from(appProperties, 'utf8') },
    ],
    createdAt,
  );
}

export function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  let list: Extract<Block, { kind: 'list' }> | null = null;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push({ kind: 'paragraph', runs: parseInline(paragraph.join(' ')) });
    paragraph = [];
  };
  const flushList = () => {
    if (list && list.items.length) blocks.push(list);
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({
        kind: 'heading',
        level: heading[1]!.length,
        runs: parseInline(heading[2]!),
      });
      continue;
    }

    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flushParagraph();
      const ordered = /\d/.test(item[2]!);
      if (!list || list.ordered !== ordered) {
        flushList();
        list = { kind: 'list', ordered, items: [] };
      }
      list.items.push({
        level: Math.min(2, Math.floor(item[1]!.length / 2)),
        runs: parseInline(item[3]!),
      });
      continue;
    }

    const quote = /^>\s?(.*)$/.exec(line);
    if (quote) {
      flushParagraph();
      flushList();
      blocks.push({ kind: 'quote', runs: parseInline(quote[1]!) });
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      flushParagraph();
      flushList();
      continue;
    }

    paragraph.push(line.trim());
  }
  flushParagraph();
  flushList();
  return blocks;
}

export function parseInline(text: string): Run[] {
  const runs: Run[] = [];
  let buffer = '';
  let bold = false;
  let italic = false;
  const push = () => {
    if (!buffer) return;
    const run: Run = { text: buffer };
    if (bold) run.bold = true;
    if (italic) run.italic = true;
    runs.push(run);
    buffer = '';
  };

  let i = 0;
  while (i < text.length) {
    const char = text[i]!;
    const previous = i > 0 ? text[i - 1]! : ' ';
    const next = text[i + 1] ?? '';

    if (char === '`' && next && !/\s/.test(next)) {
      const close = text.indexOf('`', i + 1);
      if (close !== -1) {
        push();
        const run: Run = { text: text.slice(i + 1, close), code: true };
        if (bold) run.bold = true;
        if (italic) run.italic = true;
        runs.push(run);
        i = close + 1;
        continue;
      }
    }

    if (text.startsWith('**', i) && next && !/\s/.test(next) && text.indexOf('**', i + 2) !== -1) {
      push();
      bold = !bold;
      i += 2;
      continue;
    }

    if (char === '*') {
      if (!italic && next && !/\s/.test(next) && closingStar(text, i + 1) !== -1) {
        push();
        italic = true;
        i += 1;
        continue;
      }
      if (italic && !/\s/.test(previous)) {
        push();
        italic = false;
        i += 1;
        continue;
      }
    }

    buffer += char;
    i += 1;
  }
  push();
  return runs;
}

function firstTitle(blocks: Block[]): string | undefined {
  const heading = blocks.find(
    (block): block is Extract<Block, { kind: 'heading' }> =>
      block.kind === 'heading' && block.level === 1,
  );
  return heading?.runs.map((run) => run.text).join('');
}

function closingStar(text: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] !== '*') continue;
    const before = text[i - 1] ?? '';
    const after = text[i + 1] ?? '';
    if (before && !/\s/.test(before) && (after === '' || /[\s.,;:!?)\]]/.test(after))) {
      return i;
    }
  }
  return -1;
}

function blockXml(block: Block): string {
  if (block.kind === 'list') {
    return block.items
      .map(
        (item) =>
          `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${item.level}"/><w:numId w:val="${block.ordered ? 2 : 1}"/></w:numPr></w:pPr>${runsXml(item.runs)}</w:p>`,
      )
      .join('');
  }
  const runs = runsXml(block.runs);
  if (block.kind === 'heading') {
    const style = `Heading${Math.min(Math.max(block.level, 1), 3)}`;
    return `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr>${runs}</w:p>`;
  }
  if (block.kind === 'quote') {
    return `<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr>${runs}</w:p>`;
  }
  return `<w:p>${runs}</w:p>`;
}

function runsXml(runs: Run[]): string {
  return runs
    .map((run) => {
      const properties: string[] = [];
      if (run.code) properties.push('<w:rStyle w:val="CodeChar"/>');
      if (run.bold) properties.push('<w:b/>', '<w:bCs/>');
      if (run.italic) properties.push('<w:i/>', '<w:iCs/>');
      const rpr = properties.length ? `<w:rPr>${properties.join('')}</w:rPr>` : '';
      return `<w:r>${rpr}<w:t xml:space="preserve">${escapeXml(run.text)}</w:t></w:r>`;
    })
    .join('');
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\u0000/g, '');
}

function coreProperties(title: string, createdAt: Date): string {
  const stamp = createdAt.toISOString().replace(/\.\d{3}Z$/, 'Z');
  return `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(title)}</dc:title><dc:creator>Winnow</dc:creator><cp:lastModifiedBy>Winnow</cp:lastModifiedBy><dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`;
}

const appProperties = `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Winnow</Application></Properties>`;

const contentTypes = `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;

const rootRelationships = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;

const documentRelationships = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`;

const styles = `${XML_HEAD}<w:styles xmlns:w="${W_NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="200"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="2"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="120"/><w:ind w:left="720"/></w:pPr><w:rPr><w:i/><w:iCs/><w:color w:val="444444"/></w:rPr></w:style><w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style></w:styles>`;

function levelXml(
  level: number,
  format: 'bullet' | 'decimal',
  text: string,
): string {
  const indent = 720 + level * 720;
  return `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${indent}" w:hanging="360"/></w:pPr></w:lvl>`;
}

const numbering = `${XML_HEAD}<w:numbering xmlns:w="${W_NS}"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levelXml(0, 'bullet', '\u2022')}${levelXml(1, 'bullet', '\u25e6')}${levelXml(2, 'bullet', '\u25aa')}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levelXml(0, 'decimal', '%1.')}${levelXml(1, 'decimal', '%2.')}${levelXml(2, 'decimal', '%3.')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
