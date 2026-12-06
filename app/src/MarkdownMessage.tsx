import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  // Match inline code, links, bold, italic
  const tokenRe = /(`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\)|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const tok = match[0];
    const k = `${keyPrefix}-${idx++}`;

    if (tok.startsWith('`') && tok.endsWith('`')) {
      parts.push(
        <code
          key={k}
          className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-amber-300"
        >
          {tok.slice(1, -1)}
        </code>
      );
    } else if (tok.startsWith('[')) {
      const m = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (m) {
        parts.push(
          <a
            key={k}
            href={m[2]}
            target="_blank"
            rel="noreferrer"
            className="text-amber-400 underline decoration-amber-400/50 hover:text-amber-300"
          >
            {m[1]}
          </a>
        );
      } else {
        parts.push(tok);
      }
    } else if ((tok.startsWith('**') && tok.endsWith('**')) || (tok.startsWith('__') && tok.endsWith('__'))) {
      parts.push(
        <strong key={k} className="font-semibold text-slate-50">
          {renderInline(tok.slice(2, -2), k)}
        </strong>
      );
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      parts.push(
        <em key={k} className="italic text-slate-200">
          {renderInline(tok.slice(1, -1), k)}
        </em>
      );
    } else {
      parts.push(tok);
    }

    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }).catch(() => {});
  };

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-white/[0.1] bg-[#070A12]">
      <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#0E1526] px-2.5 py-1 text-[10px] text-slate-400">
        <span className="font-mono uppercase">{lang || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 hover:text-white"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-slate-200">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export default function MarkdownMessage({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let keyCounter = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```(\w*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].match(/^```\s*$/)) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      blocks.push(<CodeBlock key={`b-${keyCounter++}`} lang={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push(<hr key={`b-${keyCounter++}`} className="my-2 border-white/[0.08]" />);
      i++;
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const cls =
        level === 1
          ? 'text-sm font-bold text-amber-300 mt-2.5 mb-1'
          : level === 2
            ? 'text-[13px] font-bold text-amber-300 mt-2 mb-1'
            : 'text-xs font-semibold text-slate-100 mt-1.5 mb-0.5';
      blocks.push(
        <div key={`b-${keyCounter++}`} className={cls}>
          {renderInline(hMatch[2], `h-${keyCounter}`)}
        </div>
      );
      i++;
      continue;
    }

    // Blockquote
    if (line.trimStart().startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('> ')) {
        quoteLines.push(lines[i].trimStart().slice(2));
        i++;
      }
      blocks.push(
        <blockquote
          key={`b-${keyCounter++}`}
          className="my-1.5 border-l-2 border-amber-500/60 bg-amber-500/[0.06] pl-2.5 py-1 text-slate-300 rounded-r"
        >
          {renderInline(quoteLines.join(' '), `q-${keyCounter}`)}
        </blockquote>
      );
      continue;
    }

    // Table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1])) {
      const parseRow = (r: string) =>
        r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const headers = parseRow(line);
      i += 2; // skip header and separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`b-${keyCounter++}`} className="my-2 overflow-x-auto rounded-lg border border-white/[0.1]">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="bg-[#0E1526] text-left text-amber-300">
                {headers.map((h, ci) => (
                  <th key={ci} className="border-b border-white/[0.08] px-2.5 py-1.5 font-semibold">
                    {renderInline(h, `th-${keyCounter}-${ci}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri} className="border-b border-white/[0.05] last:border-b-0">
                  {row.map((cell, ci) => (
                    <td key={ci} className="px-2.5 py-1.5 text-slate-300">
                      {renderInline(cell, `td-${keyCounter}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: { indent: number; text: string }[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const m = lines[i].match(/^(\s*)[-*•]\s+(.+)$/);
        if (m) items.push({ indent: m[1].length, text: m[2] });
        i++;
      }
      blocks.push(
        <ul key={`b-${keyCounter++}`} className="my-1.5 space-y-1 pl-4 list-disc marker:text-amber-400">
          {items.map((item, idx) => (
            <li key={idx} className={item.indent >= 2 ? 'ml-3 text-slate-300' : 'text-slate-200'}>
              {renderInline(item.text, `ul-${keyCounter}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const m = lines[i].match(/^\s*\d+\.\s+(.+)$/);
        if (m) items.push(m[1]);
        i++;
      }
      blocks.push(
        <ol key={`b-${keyCounter++}`} className="my-1.5 space-y-1 pl-4 list-decimal marker:text-amber-400">
          {items.map((item, idx) => (
            <li key={idx} className="text-slate-200">
              {renderInline(item, `ol-${keyCounter}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (collect contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].match(/^```/) &&
      !lines[i].match(/^(#{1,4})\s+/) &&
      !lines[i].trimStart().startsWith('> ') &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^(\*{3,}|-{3,}|_{3,})\s*$/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`b-${keyCounter++}`} className="my-1 leading-relaxed text-slate-200">
        {renderInline(paraLines.join(' '), `p-${keyCounter}`)}
      </p>
    );
  }

  return <div className="space-y-0.5 text-xs leading-relaxed select-text">{blocks}</div>;
}
