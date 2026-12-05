/**
 * The user's shuttle and tile answers (ADR 0002, Amendments, 2026-11-27), shared by the new-project
 * form, the RPC wizard, `tapeloop new`'s flags, /shuttle and tt_shuttle_choice: the choices, how
 * they are shown, and which answers are accepted.
 */
import {
  type LiveShuttle,
  liveNow,
  projectShuttle,
  templateLive,
  usefulness,
} from "../live/live.js";
import {
  asOfWords,
  closingWords,
  isFull,
  isReservedNow,
  otherNotes,
  pdkOutlook,
  pointToPage,
  readinessShuttleWords,
  releaseAt,
  reservedFor,
  shuttlePageWords,
  shuttleWords,
  tilesWords,
} from "../live/words.js";
import type { Template } from "../templates.js";
import type { ShuttleChoice, TileHold } from "./manifest.js";

/** The tile step's answers, each with its shorter whole forms (Choice.forms). */
export const TILE_CHOICES: readonly {
  value: TileHold;
  label: string;
  forms: readonly string[];
}[] = [
  { value: "none", label: "Not yet", forms: [] },
  {
    value: "workshop",
    label: "Yes, a workshop tile (a coupon from the workshop)",
    forms: ["Yes, a workshop tile", "Yes, workshop"],
  },
  { value: "prepurchase", label: "Yes, a tile I prepurchased", forms: ["Yes, prepurchased"] },
];

export const TILE_SHOWN: Record<TileHold, string> = {
  none: "no tile yet",
  workshop: "workshop tile",
  prepurchase: "prepurchased tile",
};

/**
 * A shuttle's status in a few words, for its choice: "89 tiles available", "no tiles for the
 * public; 90 held for workshops" (the held count whenever the API gives it; ADR 0011, Amendments,
 * 2026-12-05), "reserved for workshops" without counts, "full".
 */
export function shortStatus(s: LiveShuttle): string {
  if (s.tilesLeft !== undefined && s.tilesLeft > 0) return `${s.tilesLeft} tiles available`;
  if (isFull(s)) return "full";
  if (isReservedNow(s)) {
    const name = reservedFor(s);
    const held = s.tilesHeld ?? 0;
    if (s.tilesLeft === 0 && held > 0)
      return `no tiles for the public; ${held} held for ${name ?? "reservations"}`;
    return name ? `reserved for ${name}` : "reserved";
  }
  if (s.tilesLeft === 0) return "no tiles available to the public";
  return "open";
}

/**
 * shortStatus in fewer words, for a choice's shorter form where rows are short: "89 tiles", "90
 * held", "reserved", "full", "no public tiles", "open". The longer words are in the step's details
 * and its information view.
 */
export function briefStatus(s: LiveShuttle): string {
  if (s.tilesLeft !== undefined && s.tilesLeft > 0) return `${s.tilesLeft} tiles`;
  if (isFull(s)) return "full";
  if (isReservedNow(s)) {
    const held = s.tilesHeld ?? 0;
    return s.tilesLeft === 0 && held > 0 ? `${held} held` : "reserved";
  }
  if (s.tilesLeft === 0) return "no public tiles";
  return "open";
}

/** "Sunday 6 December, 04:00 SGT": a release time, without UTC. */
export function releaseWhen(at: string, now: Date): string {
  return closingWords({ id: "", state: "open", closesAt: at }, now, { short: true }).replace(
    /^closes (in \d+ days|tomorrow|today), /,
    "",
  );
}

/**
 * Why a shuttle answer is refused: "later", or a shuttle the chips page shows as open for the
 * template's PDK. Before the chips page has ever been read, any shuttle of the template's series.
 */
export function shuttleProblems(t: Template | undefined, value: string): string[] {
  if (value === "later") return [];
  if (!t) return [];
  const live = templateLive(t, liveNow());
  if (live.open.some((s) => s.id === value)) return [];
  const series = /^([a-z]+?)\d/.exec(t.pin.shuttle)?.[1];
  if (
    live.openAsOf.source !== "live" &&
    series &&
    value.startsWith(series) &&
    /^tt[a-z0-9]{1,16}$/.test(value)
  )
    return [];
  const open = live.open.map((s) => s.id);
  return [
    `${value} is not shown as open on tinytapeout.com/chips for ${t.pin.pdk}. Choose ${open.length ? `${open.join(", ")} or ` : ""}"later".`,
  ];
}

/**
 * A choice from flags or a tool's arguments: undefined when neither is given; the shuttle defaults
 * to "later" and the tile to "none". Problems when either is refused.
 */
export function choiceFromAnswers(
  t: Template,
  shuttle: string | undefined,
  tile: string | undefined,
): { choice?: Omit<ShuttleChoice, "chosen">; problems: string[] } {
  if (shuttle === undefined && tile === undefined) return { problems: [] };
  const s = shuttle ?? "later";
  const k = tile ?? "none";
  const problems = [
    ...shuttleProblems(t, s),
    ...(TILE_CHOICES.some((c) => c.value === k)
      ? []
      : [`Unknown tile answer "${k}": use ${TILE_CHOICES.map((c) => c.value).join(", ")}.`]),
  ];
  return problems.length ? { problems } : { choice: { shuttle: s, tile: k as TileHold }, problems };
}

/**
 * What the Shuttle step (and /shuttle) shows under its choices for the highlighted one: its tiles,
 * when it closes, its own page when the details are only there, the chips page's other notes, and
 * how old the values are. For "Decide later", what stands in.
 */
export function shuttleDetail(t: Template, value: string, now: Date = liveNow()): string[] {
  const live = templateLive(t, now);
  if (value === "later") {
    // Say what the stand-in is when it is no place to submit to now (ttsky26d after it closed).
    const own = live.shuttle.value;
    const state =
      own.state === "closed" || own.state === "future" || (own.state === "open" && isFull(own))
        ? `, which ${own.state === "future" ? "is " : ""}${shuttleWords(own, now)}`
        : "";
    return [
      `Until you choose, TapeLoop uses the template's own shuttle, ${t.pin.shuttle}${state}.`,
      "You can choose one at any time, here or with /shuttle.",
    ];
  }
  const s = live.open.find((x) => x.id === value);
  if (!s) return [`${value}: not shown as open on tinytapeout.com/chips.`];
  const asOf = asOfWords(live.openAsOf, now);
  // The API's counts win: say so when the chips page still marks a full shuttle reserved.
  const name = reservedFor(s);
  const marked =
    isFull(s) && s.reserved
      ? [
          `tinytapeout.com/chips still marks it reserved${name ? ` for ${name}` : ""}, but Tiny Tapeout's shuttle API counts every tile taken.`,
        ]
      : [];
  return [
    `${s.id}: ${tilesWords(s, now) || "open"}`,
    ...marked,
    closingWords(s, now).replace(/^c/, "C"),
    ...(pointToPage(s) ? [`Its reservations are listed at ${shuttlePageWords(s.id)}.`] : []),
    ...otherNotes(s),
    ...(asOf ? [`(${asOf})`] : []),
  ];
}

/**
 * What the Tile step says for an answer, given the shuttle chosen: calm for a reserved shuttle,
 * nothing about tiles left with a tile held.
 */
export function tileNote(
  t: Template,
  shuttle: string | undefined,
  tile: string,
  now: Date = liveNow(),
): string[] {
  if (tile !== "none")
    return [
      shuttle && shuttle !== "later"
        ? `With a ${TILE_SHOWN[tile as TileHold]} on ${shuttle}, TapeLoop shows no warnings about tiles left on it.`
        : `With a ${TILE_SHOWN[tile as TileHold]}, TapeLoop shows no warnings about tiles left.`,
      // Tiny Tapeout's FAQ (2026-12-02): redeemed items cannot move to another shuttle, and a
      // reservation's coupon must be redeemed before the reservation ends (data/shuttle-help.json).
      ...(tile === "workshop"
        ? [
            shuttle && shuttle !== "later"
              ? `Redeem the coupon on ${shuttle} early, before any reservation for it ends: redeemed tiles cannot move to another shuttle.`
              : "Redeem the coupon early, on the shuttle you will submit to, before any reservation for it ends: redeemed tiles cannot move to another shuttle.",
          ]
        : []),
    ];
  if (!shuttle || shuttle === "later") return [];
  const s = templateLive(t, now).open.find((x) => x.id === shuttle);
  if (!s) return [];
  if (isFull(s))
    return [
      `${shuttle} is full: all ${s.tilesTotal} tiles taken. Without a tile, a project cannot be added to it.`,
    ];
  if (isReservedNow(s)) {
    const name = reservedFor(s);
    const release = releaseAt(s);
    const held = s.tilesHeld ?? 0;
    return [
      s.tilesLeft === 0 && held > 0
        ? `${shuttle} has no tiles for the public: ${held} are held for ${name ?? "reservations"}.`
        : `${shuttle} is reserved${name ? ` for ${name}` : ""}.`,
      release
        ? `Unused tiles are released ${releaseWhen(release, now)}; if any are left, you can get one then.`
        : `Tiny Tapeout gives no release time for it; its reservations are listed at ${shuttlePageWords(shuttle)}.`,
    ];
  }
  if (s.tilesLeft !== undefined && s.tilesLeft > 0)
    return [`${shuttle} has ${s.tilesLeft} tile${s.tilesLeft === 1 ? "" : "s"} available now.`];
  if (s.tilesLeft === 0)
    return [
      `${shuttle} has no tiles available to the public now; tiles may be held for workshops.`,
    ];
  return [];
}

/**
 * The line above the Shuttle step's list (and /shuttle's) when no open shuttle on the PDK has a tile
 * for the public (ADR 0011, Amendments, 2026-12-05): the newcomer line, or that none is open and the
 * next one. Undefined when one has public tiles: the list's labels say so.
 */
export function shuttleStepHeading(t: Template, now: Date = liveNow()): string | undefined {
  const live = templateLive(t, now);
  if (live.open.length > 0 && !live.open.every((s) => usefulness(s) >= 2)) return undefined;
  return pdkOutlook(t.pin.pdk, live, now) || undefined;
}

/**
 * The shuttle choices for a template: the open shuttles, most useful first, then "Decide later".
 * Each has its shorter whole forms, one per level (Choice.forms): the shuttle with its status in
 * fewer words, then its name alone.
 */
export function shuttleChoicesFor(
  t: Template,
  now: Date = liveNow(),
): { value: string; label: string; forms: readonly string[] }[] {
  return [
    ...templateLive(t, now).open.map((s) => ({
      value: s.id,
      label: `${s.id} · ${shortStatus(s)}`,
      forms: [`${s.id} · ${briefStatus(s)}`, s.id],
    })),
    { value: "later", label: "Decide later", forms: [] },
  ];
}

/**
 * The one note about the shuttle a project is created for (the one given with --shuttle, else the
 * template's), for `tapeloop new` with every flag and print and JSON /new-project (ADR 0011,
 * Amendments, 2026-12-05): closed, or, without a tile, full or with no tiles for the public; then
 * what a person can aim for on the PDK (pdkOutlook). Nothing with a tile held on an open shuttle.
 */
export function creationShuttleNote(
  t: Template,
  args: { shuttle?: string | undefined; tile?: string | undefined },
  now: Date = liveNow(),
): { text: string; level: "warning" | "info" } | undefined {
  const picked = choiceFromAnswers(t, args.shuttle, args.tile);
  const choice = picked.choice ? { ...picked.choice, chosen: "" } : undefined;
  const ps = projectShuttle(t, choice, now);
  const s = ps.live.value;
  if (ps.live.source === "none") return undefined;
  const live = templateLive(t, now);
  if (s.state === "closed") {
    const outlook = pdkOutlook(t.pin.pdk, live, now);
    return {
      level: "warning",
      text: `Shuttle ${ps.id} ${shuttleWords(s, now)}: a project made now cannot be submitted to it.${outlook ? ` ${outlook}` : ""}`,
    };
  }
  const note = readinessShuttleWords(ps, now);
  if (!note) return undefined;
  // The release is said once: when the note already gives it, the outlook leaves it out.
  const outlook = pdkOutlook(t.pin.pdk, live, now, {
    release: !note.includes("unused tiles are released"),
  });
  return {
    level: isFull(s) ? "warning" : "info",
    text: `Shuttle ${note}.${outlook ? ` ${outlook}` : ""}`,
  };
}
