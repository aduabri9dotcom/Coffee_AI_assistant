import React from 'react';

interface RichTextProps {
  text: string;
  inverted?: boolean;
}

function toSafeHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function renderInline(line: string, keyPrefix: string, inverted?: boolean): React.ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g;
  const parts = line.split(tokenRegex);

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

    const linkMatch = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (linkMatch) {
      const safeUrl = toSafeHttpUrl(linkMatch[2]);
      if (safeUrl) {
        return (
          <a
            key={`${keyPrefix}-a-${idx}`}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={
              inverted
                ? 'underline decoration-[#E9DEC9]/70 underline-offset-2 text-[#FFFDF9] hover:text-[#E9DEC9]'
                : 'font-medium underline decoration-[#8B5A34]/60 underline-offset-2 text-[#5C3D28] hover:text-[#2B1D14]'
            }
          >
            {linkMatch[1]}
          </a>
        );
      }
      return <React.Fragment key={`${keyPrefix}-lt-${idx}`}>{linkMatch[1]}</React.Fragment>;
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
