/** The tabs and choices share a hit area and type size across panes. */
export const SEGMENT =
  "h-7 rounded-lg px-2.5 text-[0.8125rem] whitespace-nowrap";

export const SEGMENT_CHOICE = `${SEGMENT} text-muted data-selected:bg-segment data-selected:text-foreground`;

/** A choice as words alone, for what narrows or parts a page, since there the fill marks its tab. */
export const WORD_CHOICE =
  "h-7 w-auto min-w-0 rounded-md px-1 text-[0.8125rem] whitespace-nowrap text-muted data-hovered:bg-transparent data-hovered:text-foreground data-selected:bg-transparent data-selected:font-semibold data-selected:text-foreground";
