// A sentence with each cell address drawn as the Mock's `.ref` chip (spec cold-read-design,
// Requirement 34, criterion 7). The text content of the result is the input text, unchanged: the chips
// only wrap the addresses in spans. An address is a sheet name (plain, or in single quotes with
// doubled apostrophes), "!", and one cell or a range of two cells.

import { Fragment } from 'react';

const REF = /(?:'(?:[^']|'')+'|[\p{L}\p{Nd}_]+)!\$?[A-Za-z]{1,3}\$?[1-9][0-9]{0,6}(?::\$?[A-Za-z]{1,3}\$?[1-9][0-9]{0,6})?/gu;

/** The pieces of the text: plain strings and the addresses found in it, in order. */
export function splitRefs(text: string): { text: string; ref: boolean }[] {
  const out: { text: string; ref: boolean }[] = [];
  let at = 0;
  for (const match of text.matchAll(REF)) {
    const start = match.index ?? 0;
    if (start > at) out.push({ text: text.slice(at, start), ref: false });
    out.push({ text: match[0], ref: true });
    at = start + match[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), ref: false });
  return out;
}

export function RefText({ text }: { text: string }): React.JSX.Element {
  return (
    <>
      {splitRefs(text).map((piece, i) =>
        piece.ref ? (
          <span key={i} className="ref">
            {piece.text}
          </span>
        ) : (
          <Fragment key={i}>{piece.text}</Fragment>
        ),
      )}
    </>
  );
}
