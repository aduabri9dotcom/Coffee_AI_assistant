import React from 'react';

interface RichTextProps {
  text: string;
  inverted?: boolean;
}

function renderInline(line: string, keyPrefix: string, inverted?: boolean): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong
          key={`${keyPrefix}-b-${idx}`}
          className={inverted ? 'font-semibold text-[#FFFDF9]' : 'font-semibold text-[#2B1D14]'}
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
  });
}

export function RichText({ text, inverted = false }: RichTextProps) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let listItems: string[] = [];
  let listType: 'ul' | 'ol' | null = null;

  const flushList = (keySeed: number) => {
    if (!listItems.length || !listType) return;
    if (listType === 'ul') {
      blocks.push(
        <ul key={`ul-${keySeed}`} className="my-2 ml-4 list-disc space-y-1.5">
          {listItems.map((item, i) => (
            <li key={`uli-${keySeed}-${i}`} className="leading-relaxed">
              {renderInline(item, `uli-${keySeed}-${i}`, inverted)}
            </li>
          ))}
        </ul>
      );
    } else {
      blocks.push(
        <ol key={`ol-${keySeed}`} className="my-2 ml-4 list-decimal space-y-1.5">
          {listItems.map((item, i) => (
            <li key={`oli-${keySeed}-${i}`} className="leading-relaxed">
              {renderInline(item, `oli-${keySeed}-${i}`, inverted)}
            </li>
          ))}
        </ol>
      );
    }
    listItems = [];
    listType = null;
  };

  lines.forEach((rawLine, index) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList(index);
      return;
    }

    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      if (listType !== 'ul') {
        flushList(index);
        listType = 'ul';
      }
      listItems.push(bulletMatch[1]);
      return;
    }

    const orderedMatch = trimmed.match(/^\d+[.)]\s+(.*)$/);
    if (orderedMatch) {
      if (listType !== 'ol') {
        flushList(index);
        listType = 'ol';
      }
      listItems.push(orderedMatch[1]);
      return;
    }

    flushList(index);

    const headingMatch = trimmed.match(/^#{1,3}\s+(.*)$/);
    if (headingMatch) {
      blocks.push(
        <p
          key={`h-${index}`}
          className={`mt-3 mb-1 font-semibold leading-snug ${inverted ? 'text-[#FFFDF9]' : 'text-[#2B1D14]'}`}
        >
          {renderInline(headingMatch[1], `h-${index}`, inverted)}
        </p>
      );
      return;
    }

    blocks.push(
      <p key={`p-${index}`} className="leading-relaxed not-first:mt-2">
        {renderInline(trimmed, `p-${index}`, inverted)}
      </p>
    );
  });

  flushList(lines.length);

  return <div className="text-[14.5px] leading-[1.6] break-words">{blocks}</div>;
}
