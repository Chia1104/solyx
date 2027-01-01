import { createContext, memo, useContext, useState } from "react";

/** Whether the reply around a part is still being written. */
export const ReplyStreaming = createContext(false);

const STAGGER_MS = 10;

// However much arrives at once, all of it shows within this long.
const MAX_DELAY_MS = 320;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Text that came in one update. Each character fades in, and then the text is plain again. */
const Arrival = memo(function Arrival({ text }: { text: string }) {
  const [settled, setSettled] = useState(false);

  if (settled) return text;

  const characters = [...graphemes.segment(text)];

  return characters.map(({ segment }, index) => (
    <span
      key={index}
      className="animate-[fade-in_240ms_var(--ease-out-quint)_both]"
      style={{
        animationDelay: `${Math.min(index * STAGGER_MS, MAX_DELAY_MS)}ms`,
      }}
      onAnimationEnd={
        index === characters.length - 1 ? () => setSettled(true) : undefined
      }>
      {segment}
    </span>
  ));
});

/** How many characters the two texts share from their start. */
function sharedLength(a: string, b: string): number {
  let length = 0;

  while (length < a.length && a[length] === b[length]) length++;

  return length;
}

function ArrivingText({ text }: { text: string }) {
  const [shown, setShown] = useState({ text, starts: [0] });

  if (shown.text !== text) {
    const kept = sharedLength(shown.text, text);

    setShown({
      text,
      starts: [...shown.starts.filter((start) => start < kept), kept],
    });
  }

  return shown.starts.map((start, index) => (
    <Arrival
      key={start}
      text={shown.text.slice(start, shown.starts[index + 1])}
    />
  ));
}

/** A reply's text. Chinese puts no spaces between words, so what arrives fades in by the character. */
export function ReplyText({ children }: { children: string }) {
  return useContext(ReplyStreaming) ? (
    <ArrivingText text={children} />
  ) : (
    children
  );
}
