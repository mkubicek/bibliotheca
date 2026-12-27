/**
 * Finds where quoted text went in a new version of a document, by comparing it
 * with the version the quote was taken from. A highlight in the wrong place is
 * worse than none, so anything in doubt stays unplaced.
 *
 * All comparison ignores whitespace, as the preview's annotation script does.
 */
import { setImmediate as nextTurn } from "node:timers/promises";

/** Surrounding text that must be unchanged for a quote to count as untouched. */
const CONTEXT = 32;
/** How much of the surrounding text is stored with a comment. */
const STORED = 120;
/** A shorter quote whose surroundings are all new is likely chance. */
const SHORT = 16;
/** Surrounding text compared to tell edited passages apart. */
const WINDOW = 64;
const NEAR = 16;
/** How alike two surroundings must be, from 0 (nothing shared) to 2. */
const ALIKE = 0.7;
/** A quote found more often than this is only followed if untouched. */
const COMMON = 64;
/** How long the event loop may be held before letting requests through. */
const SLICE_MS = 8;
/** How much text is searched between looks at the clock. */
const CHUNK = 1 << 18;

export interface Quote {
  quote: string;
  prefix: string;
  suffix: string;
}

export interface Anchor extends Quote {
  /** Identifies the version of the text the quote was taken from. */
  version: string | null;
}

const squeeze = (value: string) => value.replace(/\s+/g, "");

/**
 * Returns the anchors that can be placed in `after`, each with its new
 * surroundings. `before` supplies the text of an older version, and is asked at
 * most once per version and only for quotes that `after` still contains.
 */
export async function relocate<T extends Anchor>(
  anchors: T[],
  after: string,
  before: (version: string | null) => Promise<string | undefined>,
): Promise<T[]> {
  let resumed = performance.now();
  async function breathe() {
    if (performance.now() - resumed < SLICE_MS) return;
    await nextTurn();
    resumed = performance.now();
  }

  await breathe();
  const next = squeeze(after);
  await breathe();
  const wanted = anchors.map((anchor) => {
    const quote = squeeze(anchor.quote);
    const prefix = squeeze(anchor.prefix);
    const suffix = squeeze(anchor.suffix);
    const before = prefix.slice(-CONTEXT);
    const after = suffix.slice(0, CONTEXT);
    const passage = before + quote + after;
    const sides = [before + quote, quote + after] as const;
    const lead = before.length;
    return { anchor, quote, prefix, suffix, passage, sides, lead };
  });
  /** Where each quote is, alone and with its stored surroundings. */
  const search = (text: string, items: typeof wanted) =>
    findAll(
      text,
      items.flatMap((item) => [item.quote, item.passage, ...item.sides]),
      breathe,
    );
  const inNext = await search(next, wanted);
  await breathe();

  // A quote that is gone needs no look at what the text used to be.
  const versions = new Map<string | null, typeof wanted>();
  for (const item of wanted) {
    if (!inNext.get(item.quote)?.length) continue;
    const group = versions.get(item.anchor.version);
    if (group) group.push(item);
    else versions.set(item.anchor.version, [item]);
  }
  const unmoved: T[] = [];
  const placed: { anchor: T; start: number; length: number }[] = [];
  for (const [version, items] of versions) {
    const text = await before(version).catch(() => undefined);
    resumed = performance.now();
    const previous = text ? squeeze(text) : undefined;
    await breathe();
    // The same text again, so every comment is where it was.
    if (previous === next) {
      unmoved.push(...items.map((item) => item.anchor));
      continue;
    }
    const inPrevious = previous ? await search(previous, items) : undefined;
    const same = previous ? sharedEnds(previous, next) : undefined;
    for (const item of items) {
      await breathe();
      const now = inNext.get(item.quote)!;
      let start = surrounded(next, item, inNext.get(item.passage)!);
      if (previous) {
        const was = inPrevious!.get(item.quote)!;
        const from =
          was.length <= COMMON && now.length <= COMMON
            ? taken(previous, item, was)
            : null;
        if (from !== null)
          start = follow(previous, next, item.quote.length, from, {
            was,
            now,
            ...same!,
          });
        // Too common to tell apart, or not where it was said to be.
        else if (
          surrounded(previous, item, inPrevious!.get(item.passage)!) === null
        )
          start = null;
        else start ??= oneSided(item, inPrevious!, inNext);
      }
      if (start !== null)
        placed.push({
          anchor: item.anchor,
          start,
          length: item.quote.length,
        });
    }
  }
  if (!placed.length) return unmoved;
  await breathe();
  const origin = positions(after);
  return unmoved.concat(
    placed.map(({ anchor, start, length }) => ({
      ...anchor,
      ...quoteAt(after, origin, start, length),
    })),
  );
}

/** Where each character of the whitespace-free text is in the original. */
function positions(text: string) {
  const origin = new Int32Array(text.length);
  let length = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    // Printable ASCII is by far the commonest, and never whitespace.
    if ((code > 32 && code < 127) || !/\s/.test(text[index]))
      origin[length++] = index;
  }
  return origin;
}

/** The stored form: the text as it stands, with what surrounds it. */
function quoteAt(
  text: string,
  origin: Int32Array,
  at: number,
  length: number,
): Quote {
  const start = origin[at];
  const end = origin[at + length - 1] + 1;
  return {
    quote: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - STORED), start),
    suffix: text.slice(end, end + STORED),
  };
}

interface Wanted extends Quote {
  passage: string;
  /** The quote with what was before it, and with what was after it. */
  sides: readonly [string, string];
  /** How much of the passage comes before the quote. */
  lead: number;
}

/** The only place with the stored surroundings intact on both sides. */
function surrounded(
  text: string,
  { prefix, suffix, passage, lead }: Wanted,
  places: number[],
) {
  if (places.length !== 1) return null;
  const [at] = places;
  // No stored context means the quote stood at that edge of the text.
  if (!prefix && at !== 0) return null;
  if (!suffix && at + passage.length !== text.length) return null;
  return at + lead;
}

/**
 * Where one side of the stored surroundings is intact, in a combination with the
 * quote that was the only one before and is the only one now. No older copy can
 * be taken this way, however common the quote itself is.
 */
function oneSided(
  { quote, sides, lead }: Wanted,
  inPrevious: Map<string, number[]>,
  inNext: Map<string, number[]>,
) {
  const found = sides.flatMap((side, index) => {
    const places = inNext.get(side)!;
    const sole = places.length === 1 && inPrevious.get(side)!.length === 1;
    if (!sole || side.length - quote.length < SHORT) return [];
    return [places[0] + (index === 0 ? lead : 0)];
  });
  // Each side may point somewhere else; then neither is believed.
  return found.length && found.every((at) => at === found[0]) ? found[0] : null;
}

interface Places {
  /** Where the quote was, and where it now is. */
  was: number[];
  now: number[];
  /** Length of the unchanged start and end of the two texts. */
  head: number;
  tail: number;
}

/** Where the quote taken from `from` in `previous` now is in `next`. */
function follow(
  previous: string,
  next: string,
  length: number,
  from: number,
  { was, now, head, tail }: Places,
): number | null {
  // Nothing before it, or nothing after it, has changed at all. This has no
  // uniqueness check, so the unchanged stretch has to reach well past it.
  if (Math.min(from + length + STORED, previous.length) <= head) return from;
  if (Math.max(from - STORED, 0) >= previous.length - tail)
    return from + next.length - previous.length;

  // Its passage is intact, here or elsewhere, and there is only one of it.
  for (const around of [CONTEXT, 8 * CONTEXT, 64 * CONTEXT]) {
    const left = Math.min(from, around);
    const passage = previous.slice(from - left, from + length + around);
    const holds = (text: string) => (at: number) =>
      at >= left && text.startsWith(passage, at - left);
    const intact = now.filter(holds(next));
    if (!intact.length) break;
    if (intact.length === 1 && was.filter(holds(previous)).length === 1)
      return intact[0];
  }

  return edited(previous, next, length, from, was, now);
}

/** Which occurrence the stored context points at, if it points at only one. */
function taken(text: string, { quote, prefix, suffix }: Quote, was: number[]) {
  let best = -1;
  let found: number | null = null;
  for (const at of was) {
    let score = 0;
    for (let i = 1; i <= Math.min(at, prefix.length); i += 1, score += 1)
      if (text[at - i] !== prefix[prefix.length - i]) break;
    const end = at + quote.length;
    for (let i = 0; i < suffix.length; i += 1, score += 1)
      if (text[end + i] !== suffix[i]) break;
    if (score > best) [best, found] = [score, at];
    else if (score === best) found = null;
  }
  return found;
}

/**
 * The surroundings changed. Every other copy that existed before may claim the
 * place it resembles most, so that an unrelated copy is never taken; what is
 * left is text that is new, or an edited form of the quoted passage.
 */
function edited(
  previous: string,
  next: string,
  length: number,
  from: number,
  was: number[],
  now: number[],
) {
  // The text right next to the quote counts for more than what is further off,
  // which a sentence and its neighbour largely share.
  const alike = (size: number, old: number, at: number) =>
    shared(
      previous.slice(Math.max(0, old - size), old),
      next.slice(Math.max(0, at - 2 * size), at),
    ) +
    shared(
      previous.slice(old + length, old + length + size),
      next.slice(at + length, at + length + 2 * size),
    );
  const resemblance = (old: number, at: number) =>
    (alike(WINDOW, old, at) + alike(NEAR, old, at)) / 2;
  const rivals = was.filter((old) => old !== from);
  const bests = new Map<number, number>();
  const bestOf = (old: number) => {
    let best = bests.get(old);
    if (best === undefined) {
      best = Math.max(...now.map((at) => resemblance(old, at)));
      bests.set(old, best);
    }
    return best;
  };
  const claimed = (at: number, score: number) =>
    rivals.some((old) => {
      const theirs = resemblance(old, at);
      return theirs >= score && theirs >= bestOf(old);
    });

  const ranked = now
    .map((at) => ({ at, score: resemblance(from, at) }))
    .sort((a, b) => b.score - a.score);
  let found: { at: number; score: number } | undefined;
  for (const place of ranked) {
    if (found && place.score < found.score) break;
    if (claimed(place.at, place.score)) continue;
    // Two places as good as each other: no telling which.
    if (found) return null;
    found = place;
  }
  if (!found) return null;
  const unmistakable = length >= SHORT && was.length === 1 && now.length === 1;
  return found.score >= ALIKE || unmistakable ? found.at : null;
}

/** The share of the old text's three-letter runs that the new text also has. */
function shared(old: string, now: string) {
  const a = old.toLowerCase();
  const b = now.toLowerCase();
  if (a.length < 3) return Number(a ? b.includes(a) : !b);
  let found = 0;
  for (let i = 0; i + 3 <= a.length; i += 1)
    if (b.includes(a.slice(i, i + 3))) found += 1;
  return found / (a.length - 2);
}

/** How many characters two texts have in common at the start and at the end. */
function sharedEnds(a: string, b: string) {
  const limit = Math.min(a.length, b.length);
  const STEP = 4096;
  let head = 0;
  while (
    head + STEP <= limit &&
    a.slice(head, head + STEP) === b.slice(head, head + STEP)
  )
    head += STEP;
  while (head < limit && a[head] === b[head]) head += 1;
  let tail = 0;
  while (
    tail + STEP <= limit &&
    a.slice(a.length - tail - STEP, a.length - tail) ===
      b.slice(b.length - tail - STEP, b.length - tail)
  )
    tail += STEP;
  while (tail < limit && a[a.length - 1 - tail] === b[b.length - 1 - tail])
    tail += 1;
  return { head, tail };
}

/** Characters of a needle that are hashed to find it. */
const SEED = 8;
/** How much of the text is read to learn which seeds are common in it. */
const SAMPLE = 1 << 16;

/** A hash of the last eight characters fed to it. */
function seedHash() {
  let low = 0;
  let high = 0;
  return (from: string, index: number) => {
    high = (high << 8) | (low >>> 24);
    low = (low << 8) | (from.charCodeAt(index) & 0xff);
    return Math.imul(high, 0x9e3779b1) ^ low;
  };
}

/** Spreads hashes over the slots of a small table. */
const slot = (hash: number) => Math.imul(hash, 0x85ebca6b) >>> 16;

/**
 * For each needle, the stretch of it to search by: the one rarest among the
 * other needles and in the text. Quotes often start alike, or with common words.
 */
function rarestSeeds(text: string, needles: string[]) {
  // Stretches sharing a slot are counted together, which only blurs the choice.
  const seen = new Uint32Array(1 << 16);
  const stretches = needles.map((needle) => {
    const read = seedHash();
    const hashes: number[] = [];
    for (let i = 0; i < Math.min(needle.length, 128); i += 1) {
      const hash = read(needle, i);
      if (i < SEED - 1) continue;
      hashes.push(hash);
      seen[slot(hash)] += 1;
    }
    return { needle, hashes };
  });
  const read = seedHash();
  for (let index = 0; index < Math.min(text.length, SAMPLE); index += 1)
    seen[slot(read(text, index))] += 1;
  return stretches.map(({ needle, hashes }) => {
    let offset = 0;
    for (let i = 1; i < hashes.length; i += 1)
      if (seen[slot(hashes[i])] < seen[slot(hashes[offset])]) offset = i;
    return { needle, offset, hash: hashes[offset] };
  });
}

/**
 * Where each needle starts in the text, reading it once however many needles
 * there are. A list stops growing once it shows the needle is too common to
 * tell its places apart.
 */
async function findAll(
  text: string,
  needles: string[],
  breathe: () => Promise<void>,
) {
  const found = new Map<string, number[]>();
  const long: string[] = [];
  for (const needle of new Set(needles)) {
    const places: number[] = [];
    found.set(needle, places);
    if (needle.length >= SEED) long.push(needle);
    else if (needle) {
      let at = text.indexOf(needle);
      while (at >= 0 && places.length <= COMMON) {
        places.push(at);
        at = text.indexOf(needle, at + 1);
      }
    }
  }
  if (!long.length) return found;

  const seeds = new Map<number, ReturnType<typeof rarestSeeds>>();
  const present = new Uint8Array(1 << 16);
  for (const seed of rarestSeeds(text, long)) {
    present[slot(seed.hash)] = 1;
    const group = seeds.get(seed.hash);
    if (group) group.push(seed);
    else seeds.set(seed.hash, [seed]);
  }
  const read = seedHash();
  for (let done = 0; done < text.length; done += CHUNK) {
    await breathe();
    const end = Math.min(done + CHUNK, text.length);
    for (let index = done; index < end; index += 1) {
      const hash = read(text, index);
      if (!present[slot(hash)]) continue;
      for (const { needle, offset } of seeds.get(hash) ?? []) {
        const places = found.get(needle)!;
        const at = index - SEED + 1 - offset;
        if (at >= 0 && places.length <= COMMON && text.startsWith(needle, at))
          places.push(at);
      }
    }
  }
  return found;
}
