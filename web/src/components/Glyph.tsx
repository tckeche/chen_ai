export type GlyphName = "check" | "cross" | "bang" | "clock" | "dash" | "dot" | "skip" | "live" | "chevron" | "upload" | "close";

const PATHS: Record<GlyphName, React.ReactNode> = {
  check: <path d="M3 8.5 6.5 12 13 4.5" />,
  cross: <path d="M4 4l8 8M12 4l-8 8" />,
  bang: (
    <>
      <path d="M8 3v6.2" />
      <path d="M8 12.4v.6" />
    </>
  ),
  clock: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3.3l2.2 1.4" />
    </>
  ),
  dash: <path d="M4 8h8" />,
  dot: <circle cx="8" cy="8" r="2.4" fill="currentColor" stroke="none" />,
  skip: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M4.2 11.8l7.6-7.6" />
    </>
  ),
  live: (
    <>
      <circle cx="8" cy="8" r="5.5" opacity="0.35" />
      <path className="glyph-spin" d="M8 2.5a5.5 5.5 0 0 1 5.5 5.5" />
    </>
  ),
  chevron: <path d="M6 3.5 10.5 8 6 12.5" />,
  upload: (
    <>
      <path d="M8 11V3.5" />
      <path d="M4.8 6.4 8 3.2l3.2 3.2" />
      <path d="M3 12.8h10" />
    </>
  ),
  close: <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />,
};

/** Small stroked marks. Decorative: the word next to it carries the meaning. */
export function Glyph({ name, size = 16 }: { name: GlyphName; size?: number }) {
  return (
    <svg
      className={`glyph glyph-${name}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="square"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
