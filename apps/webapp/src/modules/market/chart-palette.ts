// Each reads on a light ground and a dark one at 3:1 or near it. The averages' six share a pane, so
// they are told apart by a colour-blind reader too, and none is the red or green of a candle.
const AMBER = "#d97706";

const BLUE = "#4f86f7";

const PURPLE = "#9333ea";

const TEAL = "#0d9488";

const FUCHSIA = "#e04fd0";

const BROWN = "#8a6d3b";

const CYAN = "#0891b2";

const SLATE = "#7d8ba0";

const ZINC = "#85858f";

/** One per period of `MOVING_AVERAGE_PERIODS`, in its groups and order. */
export const MOVING_AVERAGE_COLORS = {
  short: [AMBER, BLUE, PURPLE],
  long: [TEAL, FUCHSIA, BROWN],
};

export const LINE_COLORS = {
  bollinger: SLATE,
  fast: BLUE,
  slow: AMBER,
  oscillator: PURPLE,
  level: ZINC,
  /** Volume's 20-bar average, and a volume well over it. */
  average: ZINC,
  surge: AMBER,
  /** A volume profile's busiest slice and the densest trading under the close. */
  control: AMBER,
  vwap: CYAN,
  /** Who traded a listing beside foreigners and trusts, which take `fast` and `slow`. */
  dealer: CYAN,
  short: FUCHSIA,
  holding: SLATE,
};

/** A six-digit hex colour, as palettes and these constants are, at an opacity from 0 to 1. */
export const faded = (color: string, opacity: number) =>
  `${color}${Math.round(opacity * 255)
    .toString(16)
    .padStart(2, "0")}`;
