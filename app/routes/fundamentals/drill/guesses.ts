import { pitchClass } from "#utils/notes.ts";
import { readSetting, writeSetting } from "#utils/storage.ts";
import { dateOf } from "#utils/time.ts";

const HISTORY_KEY = "note-guesses";
const RECENT_KEY = "recent-note-guesses";

export const MOST_RECENT = 10;

/** By ear is much harder than from a name, so one average of both says nothing */
export type Mode = "ear" | "name";

export interface Tally {
  asked: number;
  /** In points, and 1 is a note that was right at the first guess */
  right: number;
  /** How many keys the first guesses were away from the note, added up */
  keysAway: number;
}

export interface Day {
  date: string;
  /** By pitch class: 0 is C */
  notes: Readonly<Record<string, Tally>>;
}

export type History = Readonly<Partial<Record<Mode, readonly Day[]>>>;

/** One tally for each of the last notes. The newest is at the end. */
export type Recent = Readonly<Partial<Record<Mode, readonly Tally[]>>>;

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const isCount = (value: unknown) => typeof value === "number" && value >= 0;

const isTally = (value: unknown): value is Tally =>
  isObject(value) &&
  "asked" in value &&
  isCount(value.asked) &&
  value.asked !== 0 &&
  "right" in value &&
  isCount(value.right) &&
  "keysAway" in value &&
  isCount(value.keysAway);

const isDay = (value: unknown): value is Day =>
  isObject(value) &&
  "date" in value &&
  typeof value.date === "string" &&
  !Number.isNaN(Date.parse(value.date)) &&
  "notes" in value &&
  isObject(value.notes) &&
  Object.values(value.notes).length > 0 &&
  Object.values(value.notes).every(isTally);

const isHistory = (value: unknown): value is History =>
  isObject(value) && Object.values(value).every((days) => Array.isArray(days) && days.every(isDay));

const isRecent = (value: unknown): value is Recent =>
  isObject(value) &&
  Object.values(value).every((guesses) => Array.isArray(guesses) && guesses.every(isTally));

export const readRecent = () => readSetting<Recent>(RECENT_KEY, {}, isRecent);

export const readHistory = () => readSetting<History>(HISTORY_KEY, {}, isHistory);

const NOTHING: Tally = { asked: 0, right: 0, keysAway: 0 };

const add = (a: Tally, b: Tally): Tally => ({
  asked: a.asked + b.asked,
  right: a.right + b.right,
  keysAway: a.keysAway + b.keysAway,
});

/** By ear, the user narrows the note down, so a later guess is still worth something */
export const pointsFor = (mode: Mode, wrongGuesses: number) =>
  mode === "ear" ? 0.5 ** wrongGuesses : Number(wrongGuesses === 0);

/** How the user found one note, or did not find it */
export interface Answer {
  note: number;
  firstGuess: number;
  points: number;
}

const toTally = ({ note, firstGuess, points }: Answer): Tally => ({
  asked: 1,
  right: points,
  keysAway: Math.abs(firstGuess - note),
});

export const tallyRecent = (guesses: readonly Tally[]) => guesses.reduce(add, NOTHING);

export const totalOf = (day: Day) => Object.values(day.notes).reduce(add, NOTHING);

/** Undefined for a note that was not asked on these days */
export const tallyOf = (days: readonly Day[], pitch: number) =>
  days
    .flatMap((day) => day.notes[pitch] ?? [])
    .reduce<Tally | undefined>((sum, tally) => add(sum ?? NOTHING, tally), undefined);

export const percentRight = ({ asked, right }: Tally) => Math.round((right / asked) * 100);

/** With one decimal */
export const averageKeysAway = ({ asked, keysAway }: Tally) =>
  Math.round((keysAway / asked) * 10) / 10;

/** Remembers how the user found a note, and returns all days */
export function addGuess(mode: Mode, answer: Answer, now = new Date()): History {
  // read again each time, because another tab can have new guesses
  const history = readHistory();
  const days = history[mode] ?? [];
  const date = dateOf(now);
  const last = days.at(-1);
  const isSameDay = last?.date === date;
  const notes = isSameDay ? last.notes : {};
  const pitch = pitchClass(answer.note);
  const tally = add(notes[pitch] ?? NOTHING, toTally(answer));
  const updated = {
    ...history,
    [mode]: [
      ...(isSameDay ? days.slice(0, -1) : days),
      { date, notes: { ...notes, [pitch]: tally } },
    ],
  };

  writeSetting(HISTORY_KEY, updated);

  return updated;
}

/** The days do not know the order of their guesses, so the last ones are kept apart */
export function addRecent(mode: Mode, answer: Answer): Recent {
  const recent = readRecent();
  const guesses = [...(recent[mode] ?? []), toTally(answer)].slice(-MOST_RECENT);
  const updated = { ...recent, [mode]: guesses };

  writeSetting(RECENT_KEY, updated);

  return updated;
}
