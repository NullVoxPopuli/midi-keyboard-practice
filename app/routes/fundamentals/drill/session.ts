import { cached, tracked } from "@glimmer/tracking";
import { associateDestroyableChild, registerDestructor } from "@ember/destroyable";
import { trackedMap, trackedSet } from "@ember/reactive/collections";

import { noteName, pitchClass } from "#utils/notes.ts";
import { readSetting, writeSetting } from "#utils/storage.ts";
import { nameKeys } from "#utils/theory.ts";

import { isOrderId, nextRoot, type OrderId } from "./circle-of-fifths.gts";
import { type Drill, DRILLS, isPlayable, type Question, questionsFor } from "./drills.ts";
import { addScore, changesOf, evennessOf, LONGEST_OVERLAP_MS, timingScoreOf } from "./evenness.ts";
import { fingersFor, type Hand, placeHand } from "./fingering.ts";
import { addGuess, addRecent, type Mode, pointsFor, readHistory, readRecent } from "./guesses.ts";

import type DrillController from "./+controller.ts";
import type { Timing } from "./even-timing.gts";
import type AudioService from "#services/audio.ts";
import type KeyboardService from "#services/keyboard.ts";
import type MidiService from "#services/midi.ts";
import type { NoteRange } from "#utils/range.ts";
import type { Voice } from "#utils/synth.ts";

/** Long enough to see that the last question is done */
const NEXT_QUESTION_MS = 250;
/** By ear, there is also a title to read, and the next question makes a sound */
const NEXT_QUESTION_BY_EAR_MS = 700;

/** After this many wrong keys, the right ones light up */
const MISTAKES_BEFORE_HELP = 3;

const CIRCLE_ORDER_KEY = "circle-order";
const HAND_KEY = "hand";
const isHand = (value: unknown) => value === "left" || value === "right";

const MIDDLE_C = 60;

const SECONDS_PER_STEP = 0.4;
const SECONDS_PER_CHORD = 0.9;

interface Services {
  audio: AudioService;
  keyboard: KeyboardService;
  midi: MidiService;
}

/** The wrong chord that the user played */
interface WrongChord {
  /** "C minor", or the names of the keys when they are no chord that has a name here */
  played: string;
  /** What it had to be */
  wanted: string;
  /** The right chord, but not the right keys, such as with one note an octave away */
  isOnlyMisplaced: boolean;
}

/** How far the user is in one question */
class Progress {
  readonly drill: Drill;
  /** The user already played this question, and plays it again */
  readonly isRepeat: boolean;
  readonly #keyboard: KeyboardService;

  @tracked question: Question;
  @tracked step = 0;
  @tracked mistakes = 0;
  /** Mistakes since the last step that was right */
  @tracked mistakesInStep = 0;
  @tracked wrongChord: WrongChord | undefined;
  /** The keys of the current step that were already pressed */
  pressed = trackedSet<number>();
  /** The first key that the user pressed, unless the answer was on the screen */
  guess: number | undefined;

  /** When the right key of each step went down */
  #times: number[] = [];
  #wasPaused = false;
  /** The right keys that are still down, and when the key after them went down */
  #sounding = new Map<number, { step: number; nextAt?: number }>();
  /** The steps whose key was still down too long after the next one */
  overlaps = trackedSet<number>();
  /** The keys that went down in this step, and are still down */
  #down = new Set<number>();
  /** A wrong chord is one mistake, and not one for each of its keys */
  #isCounted = false;
  #isRejected = false;

  constructor(drill: Drill, question: Question, keyboard: KeyboardService, isRepeat = false) {
    this.drill = drill;
    this.isRepeat = isRepeat;
    this.question = question;
    this.#keyboard = keyboard;
  }

  get isDone() {
    return this.step >= this.question.steps.length;
  }

  get missing() {
    return this.#keys.filter((key) => !this.pressed.has(key));
  }

  /** From 0 to 100. A pause is not a part of the timing, so then there is none. */
  get timingScore() {
    return this.#wasPaused ? undefined : timingScoreOf(this.#times, this.overlaps.size);
  }

  get evenness() {
    return evennessOf(this.#times);
  }

  /** From each key to the next one */
  get gaps() {
    return (changesOf(this.#times) ?? []).map((change, step) => {
      const { held, next } = this.namesFrom(step);

      return { from: held, to: next, change };
    });
  }

  /** False when it is not known yet if a key that is down overlaps too long */
  get isTimingKnown() {
    return [...this.#sounding.values()].every(
      ({ step, nextAt }) => nextAt === undefined || this.overlaps.has(step),
    );
  }

  /** The names of a key, and of the key after it */
  namesFrom(step: number) {
    const nameOf = (index: number) => this.question.steps[index]?.names[0] ?? "";

    return { held: nameOf(step), next: nameOf(step + 1) };
  }

  #findOverlaps(time: number) {
    for (const { step, nextAt = time } of this.#sounding.values()) {
      if (time - nextAt > LONGEST_OVERLAP_MS) this.overlaps.add(step);
    }
  }

  get #keys() {
    return this.question.steps[this.step]?.keys ?? [];
  }

  pause() {
    this.#wasPaused ||= this.#times.length > 0;
  }

  press(key: number, time: number) {
    if (this.step === 0 && this.pressed.size === 0 && this.#down.size === 0) this.#moveTo(key);

    const keys = this.#keys;
    const isRight = keys.includes(key);

    if (keys.length === 1) {
      if (isRight) {
        this.#findOverlaps(time);
        for (const sounding of this.#sounding.values()) sounding.nextAt ??= time;
        this.#sounding.set(key, { step: this.step });
        this.#times.push(time);
        this.#finishStep();
      } else {
        this.#countMistake();
      }

      return isRight ? "hit" : "wrong";
    }

    this.#down.add(key);

    const hasWrongKey = [...this.#down].some((down) => !keys.includes(down));

    if (!hasWrongKey) {
      // all that are down, so that the user can fix a chord by moving one finger
      for (const down of this.#down) this.pressed.add(down);
      if (this.missing.length === 0) this.#finishStep();

      return "hit";
    }

    const played = new Set([...this.pressed, ...this.#down]);

    this.pressed.clear();
    if (!this.#isCounted) this.#countMistake();
    this.#isCounted = true;
    if (played.size >= keys.length) this.#reject([...played]);

    return isRight ? "hit" : "wrong";
  }

  release(key: number, time: number) {
    if (this.#sounding.has(key)) this.#findOverlaps(time);
    this.#sounding.delete(key);

    if (!this.#down.has(key)) return;

    // all keys were right, but the user lets go of a chord that has too few of them
    if (this.#down.size >= 3 && !this.#isRejected) {
      if (!this.#isCounted) this.#countMistake();
      this.#reject([...new Set([...this.pressed, ...this.#down])]);
      this.pressed.clear();
    }

    this.#down.delete(key);

    if (this.#down.size === 0) {
      this.#isCounted = false;
      this.#isRejected = false;
    }
  }

  /** The first key decides the octave, when the question leaves it open */
  #moveTo(key: number) {
    const { question } = this;

    if (!question.move || this.#keys.includes(key)) return;

    const same = this.#keys.find((wanted) => wanted % 12 === key % 12);

    if (same === undefined) return;

    const moved = question.move(key - same);

    if (isPlayable(moved, this.#keyboard.range)) this.question = moved;
  }

  #finishStep() {
    this.pressed.clear();
    this.#down.clear();
    this.#isCounted = false;
    this.#isRejected = false;
    this.mistakesInStep = 0;
    this.wrongChord = undefined;
    this.step++;
  }

  #countMistake() {
    this.mistakes++;
    this.mistakesInStep++;
  }

  #reject(keys: number[]) {
    this.#isRejected = true;

    const wanted = this.question.steps[this.step]?.chord ?? "";
    const name = nameKeys(keys);

    this.wrongChord = {
      played:
        name ??
        keys
          .toSorted((a, b) => a - b)
          .map(noteName)
          .join(" + "),
      wanted,
      isOnlyMisplaced: name !== undefined && name === nameKeys(this.#keys),
    };
  }
}

/**
 * Asks a question, waits for the right keys, and asks it again until the user skips it.
 *
 * When the user wants random questions, it goes on to another one from this drill, or from all.
 * On the circle of fifths, it asks all that the user picked for one root, and then for the next.
 */
export class DrillSession {
  /** The drill of this page */
  readonly #own: Drill;
  readonly #choices: DrillController;
  readonly #services: Services;

  /** The names of the kinds of questions that are on */
  items: Set<string>;

  @tracked circleOrder = readSetting<OrderId>(CIRCLE_ORDER_KEY, "alternate", isOrderId);
  /** On the circle, which kind of question to ask for this root */
  @tracked private kind = 0;
  @tracked rootPitch: number | undefined;
  /** The hand to show the fingers of */
  @tracked hand = readSetting<Hand | undefined>(HAND_KEY, undefined, isHand);
  @tracked isPaused = false;

  @tracked answered = 0;
  @tracked answeredWithoutMistake = 0;
  /** Of the last exercise that needs even timing. It stays when the next one is asked. */
  @tracked timing: Timing | undefined;

  @tracked private guesses = readHistory();
  @tracked private recent = readRecent();

  /** A new value asks a new question */
  @tracked private turn = 0;

  /** The question to ask again in this turn */
  #repeated: { drill: Drill; question: Question; keyboard: NoteRange } | undefined;

  /** It is done, but a key that is still down can be an overlap */
  #unscored: Progress | undefined;

  #lastTitle = "";
  #held = trackedMap<number, "hit" | "wrong">();
  /** The sounds of the answer, when the user listens to it */
  #answer: Voice[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(parent: object, drill: Drill, choices: DrillController, services: Services) {
    this.#own = drill;
    this.#choices = choices;
    this.items = trackedSet(drill.start);
    this.#services = services;
    if (choices.isCircle) this.rootPitch = 0;

    const stopListening = services.midi.listen({ press: this.#press, release: this.#release });

    associateDestroyableChild(parent, this);
    registerDestructor(this, () => {
      stopListening();
      clearTimeout(this.#timer);
      services.audio.stopAll();
    });
  }

  /** Goes on to a random question from all drills */
  get isRandom() {
    return this.#choices.isRandom;
  }

  /** Goes on to a random question from this drill */
  get isRandomInDrill() {
    return this.#choices.isRandomInDrill;
  }

  get hasExtra() {
    return this.#choices.hasExtra;
  }

  get showsKeys() {
    return this.#choices.showsKeys;
  }

  /** Without it, each note on the sheet has its own sharp or flat */
  get showsKeySignature() {
    return this.#choices.showsKeySignature;
  }

  get isByEar() {
    return this.#choices.isByEar;
  }

  #kindsFor(rootPitch: number | undefined) {
    return questionsFor({
      drill: this.#own,
      items: this.items,
      hasExtra: this.hasExtra,
      rootPitch,
      keyboard: this.#services.keyboard.range,
      isWholeKeyboard: this.isWholeKeyboard,
    });
  }

  @cached
  private get questions() {
    const { isRandom, hasExtra } = this;
    const keyboard = this.#services.keyboard.range;

    if (!isRandom) {
      const rootPitch = this.isNoteByEar ? undefined : this.rootPitch;

      return [{ drill: this.#own, kinds: this.#kindsFor(rootPitch) }];
    }

    return DRILLS.filter((drill) => drill.isByEar || !this.isByEar)
      .map((drill) => {
        const items = new Set(drill.items.map((item) => item.name));

        return {
          drill,
          kinds: questionsFor({ drill, items, hasExtra, rootPitch: undefined, keyboard }),
        };
      })
      .filter(({ kinds }) => kinds.length > 0);
  }

  /** The questions go over all octaves of the keyboard */
  get isWholeKeyboard() {
    return (
      this.#choices.isWholeKeyboard && !this.isRandom && this.#own.wholeKeyboardTask !== undefined
    );
  }

  /** The note is the whole answer, so a chosen note, the circle, or a repeat would give it away */
  get isNoteByEar() {
    return this.isByEar && !this.isRandom && this.#own.id === "notes";
  }

  /** Goes on to the next root on the circle of fifths */
  get isCircle() {
    return this.#choices.isCircle && !this.isRandom && !this.isNoteByEar;
  }

  /** The same question comes again until the user skips it */
  get isRepeating() {
    return !this.isRandom && !this.isRandomInDrill && !this.isCircle && !this.isNoteByEar;
  }

  /** The drill of the question */
  get drill() {
    return this.progress?.drill ?? this.#own;
  }

  /**
   * Picks a question, and keeps it until the turn, the choices, or the keyboard change.
   * It is undefined when nothing that was chosen fits on the keyboard.
   */
  @cached
  get progress() {
    void this.turn;

    const { keyboard } = this.#services;
    const repeated = this.#repeated;

    if (repeated && this.#canRepeat(repeated)) {
      return new Progress(repeated.drill, repeated.question, keyboard, true);
    }

    if (this.isCircle) {
      const question = closestToMiddle(this.questions[0]?.kinds[this.kind]);

      return question && new Progress(this.#own, question, keyboard);
    }

    const from = pick(this.questions);
    let question = pick(pick(from?.kinds));

    // two times the same question looks like nothing happened
    for (let i = 0; i < 10 && question?.title === this.#lastTitle; i++) {
      question = pick(pick(from?.kinds));
    }

    if (!from || !question) return;

    this.#lastTitle = question.title;

    return new Progress(from.drill, question, keyboard);
  }

  #canRepeat({ question, keyboard }: { question: Question; keyboard: NoteRange }) {
    const { range } = this.#services.keyboard;

    // on another keyboard, the scale has other octaves
    return this.isWholeKeyboard ? keyboard === range : isPlayable(question, range);
  }

  get question() {
    return this.progress?.question;
  }

  get task() {
    return (this.isWholeKeyboard && this.drill.wholeKeyboardTask) || this.drill.task;
  }

  /** The part of the question to show now, because a long one does not fit on the screen */
  @cached
  get page() {
    const { steps = [], stepsPerPage = steps.length } = this.question ?? {};
    const step = Math.min(this.progress?.step ?? 0, steps.length - 2);
    const start = Math.max(0, Math.floor(step / stepsPerPage)) * stepsPerPage;

    return { start, steps: steps.slice(start, start + stepsPerPage + 1) };
  }

  /** All questions that the drill of this question can ask */
  get alternatives() {
    return this.questions.find(({ drill }) => drill === this.drill)?.kinds.flat() ?? [];
  }

  /** By ear, the title is the answer, so it shows only when the user found it */
  get isTitleHidden() {
    const { progress } = this;

    return this.isByEar && this.drill.isByEar && !progress?.isDone && !progress?.isRepeat;
  }

  /** By ear, the sheet is the answer too, unless the user asked to see the keys */
  get isSheetShown() {
    // a single note is only for the ear, also after the answer
    if (this.isByEar && this.drill.id === "notes") return false;

    return this.showsKeys || !this.isTitleHidden;
  }

  /** False when the user has to find the root by ear */
  get isRootShown() {
    return !(this.isTitleHidden && this.hasExtra && this.drill.hidesRoot);
  }

  /** The pitch class of the root in the current step */
  get root() {
    const { progress } = this;

    if (!progress || !this.isRootShown) return;

    const { steps } = progress.question;

    return (steps[progress.step] ?? steps.at(-1))?.root;
  }

  isRoot = (midi: number) => pitchClass(midi) === this.root;

  /** What was wrong with the last chord, or with the last key of a scale */
  get feedback() {
    const { progress } = this;
    const wrongChord = progress?.wrongChord;
    const overlap = [...(progress?.overlaps ?? [])].at(-1);

    if (progress?.drill.hasEvenTiming && overlap !== undefined) {
      const { held, next } = progress.namesFrom(overlap);

      return `${held} was still down after you pressed ${next}. Let go of it sooner.`;
    }

    if (!wrongChord) return;

    const { played, wanted, isOnlyMisplaced } = wrongChord;

    if (isOnlyMisplaced) {
      const hint =
        progress.step > 0 ? "Stay near the chord before." : "Play the keys close together.";

      return `That's ${played}, but with other keys. ${hint}`;
    }

    // by ear, the name of the chord is the answer
    return this.isTitleHidden ? `No, that's ${played}` : `No, that's ${played}, not ${wanted}`;
  }

  get #mistakesLeft() {
    return Math.max(0, MISTAKES_BEFORE_HELP - (this.progress?.mistakesInStep ?? 0));
  }

  get isHelping() {
    return this.showsKeys || this.#mistakesLeft === 0;
  }

  /** When the right keys light up */
  get help() {
    const left = this.#mistakesLeft;

    if (this.showsKeys) return;
    if (left === 0) return "The answer is lit on the piano. Play it to go on.";
    if (left === MISTAKES_BEFORE_HELP) return `The answer lights up after ${left} mistakes.`;

    return `The answer lights up after ${left} more ${left === 1 ? "mistake" : "mistakes"}.`;
  }

  get #mode(): Mode {
    return this.isByEar ? "ear" : "name";
  }

  /** The days that the user practiced notes, by ear or by name */
  get noteDays() {
    return this.guesses[this.#mode] ?? [];
  }

  get recentGuesses() {
    return this.recent[this.#mode] ?? [];
  }

  /** For each step, in the order of its keys */
  @cached
  get fingers() {
    const { question, hand } = this;

    return question && hand ? fingersFor(question, hand) : [];
  }

  /** The fingers give away the keys, so they show only as help */
  @cached
  get placedHand() {
    const { progress, hand, fingers } = this;

    if (!progress || !hand || !this.isHelping || fingers.length === 0) return;

    const { steps } = progress.question;

    return {
      hand,
      placed: placeHand(steps, fingers, Math.min(progress.step, steps.length - 1), hand),
    };
  }

  /* Choices ---------------------------------------------------------------- */

  toggleItem = (name: string) => {
    // with nothing to ask there is no drill
    if (this.items.has(name) && this.items.size === 1) return;

    if (this.items.has(name)) this.items.delete(name);
    else this.items.add(name);

    this.kind = 0;
    this.next();
  };

  toggleRandom = () => {
    this.#choices.remember("isRandom", !this.isRandom);
    this.next();
  };

  toggleRandomInDrill = () => {
    this.#choices.remember("isRandomInDrill", !this.isRandomInDrill);
    if (this.isRandomInDrill) this.#choices.remember("isCircle", false);
  };

  toggleCircle = () => {
    this.#choices.remember("isCircle", !this.#choices.isCircle);
    if (!this.#choices.isCircle) return;

    this.#choices.remember("isRandomInDrill", false);
    this.setRootPitch(this.rootPitch ?? 0);
  };

  setCircleOrder = (order: OrderId) => {
    this.circleOrder = order;
    writeSetting(CIRCLE_ORDER_KEY, order);
  };

  /** Goes back to the questions of one drill */
  stopRandom = () => {
    if (this.isRandom) this.toggleRandom();
  };

  toggleExtra = () => {
    this.#choices.hasExtra = !this.hasExtra;
    this.kind = 0;
    this.next();
  };

  setRootPitch = (pitch: number | undefined) => {
    this.rootPitch = pitch;
    this.kind = 0;
    this.next();
  };

  toggleShowsKeys = () => {
    this.#choices.showsKeys = !this.showsKeys;
  };

  setHand = (hand: Hand | undefined) => {
    this.hand = hand;
    writeSetting(HAND_KEY, hand ?? null);
    // without the keys there is no hand to see
    if (hand) this.#choices.showsKeys = true;
  };

  toggleKeySignature = () => {
    this.#choices.remember("showsKeySignature", !this.showsKeySignature);
  };

  toggleWholeKeyboard = () => {
    this.#choices.remember("isWholeKeyboard", !this.#choices.isWholeKeyboard);
    this.next();
  };

  toggleByEar = () => {
    this.#choices.isByEar = !this.isByEar;
    this.next();
  };

  pause = () => {
    this.isPaused = true;
    this.progress?.pause();
  };

  resume = () => {
    this.isPaused = false;
  };

  /* Questions -------------------------------------------------------------- */

  /** Goes on, after an answer or without one */
  advance = () => {
    const { progress } = this;

    // a wrong guess counts too when the user gives up
    if (progress && !progress.isDone) this.#saveGuess(progress, 0);
    if (this.isCircle) this.#moveOnCircle();
    this.next();
  };

  #saveGuess({ drill, question, guess }: Progress, points: number) {
    const note = question.steps[0]?.keys[0];

    if (drill.id !== "notes" || note === undefined || guess === undefined) return;

    const answer = { note, firstGuess: guess, points };

    this.guesses = addGuess(this.#mode, answer);
    this.recent = addRecent(this.#mode, answer);
  }

  #moveOnCircle() {
    if (this.kind + 1 < this.#kindsFor(this.rootPitch).length) {
      this.kind++;

      return;
    }

    let root = nextRoot(this.rootPitch ?? 0, this.circleOrder);

    // a small keyboard does not have room for every root
    while (root !== this.rootPitch && this.#kindsFor(root).length === 0) {
      root = nextRoot(root, this.circleOrder);
    }

    this.rootPitch = root;
    this.kind = 0;
  }

  /** Another question */
  next = () => {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#stopAnswer();
    this.#repeated = undefined;
    this.turn++;

    if (this.isByEar && this.drill.isByEar) this.hear();
  };

  /** Starts at once, so that the user can play it again and again without a break */
  #repeat({ drill, question }: Progress) {
    this.#repeated = { drill, question, keyboard: this.#services.keyboard.range };
    this.turn++;
  }

  /** Not all sounds, because the user can still hold the last key */
  #stopAnswer() {
    for (const voice of this.#answer) voice.stop();
    this.#answer = [];
  }

  /** Plays the answer */
  hear = () => {
    const { audio } = this.#services;
    const steps = this.question?.steps ?? [];
    const isChords = steps.length > 1 && steps.some((step) => step.keys.length > 1);
    const seconds = isChords || steps.length === 1 ? SECONDS_PER_CHORD : SECONDS_PER_STEP;

    this.#stopAnswer();

    const synth = audio.wake();

    steps.forEach((step, index) => {
      for (const key of step.keys) {
        const voice = synth.play(key, 0.6, index * seconds);

        voice.stop((index + 1) * seconds);
        this.#answer.push(voice);
      }
    });
  };

  #press = (midi: number, velocity: number, time: number) => {
    this.#services.audio.pressKey(midi, velocity);

    const { progress } = this;

    if (this.isPaused || !progress || progress.isDone) return;

    // in a repeat, the user already knows the key
    if (progress.mistakes === 0 && !progress.isRepeat && !this.showsKeys) progress.guess ??= midi;

    // the step that is done resets the help
    const wasHelping = this.isHelping;

    this.#held.set(midi, progress.press(midi, time));

    if (!progress.isDone) return;

    this.answered++;
    if (progress.mistakes === 0) this.answeredWithoutMistake++;
    this.#saveGuess(progress, wasHelping ? 0 : pointsFor(this.#mode, progress.mistakes));
    this.#unscored = progress;
    this.#scoreTiming();

    if (this.isRepeating) {
      this.#repeat(progress);
    } else {
      const isByEar = this.isByEar && this.drill.isByEar;

      this.#timer = setTimeout(this.advance, isByEar ? NEXT_QUESTION_BY_EAR_MS : NEXT_QUESTION_MS);
    }
  };

  #scoreTiming() {
    const done = this.#unscored;

    if (!done?.isTimingKnown) return;

    this.#unscored = undefined;

    const { drill, question, timingScore, evenness, gaps, overlaps } = done;

    if (!drill.hasEvenTiming || timingScore === undefined || evenness === undefined) return;

    this.timing = {
      title: question.title,
      days: addScore(question.title, timingScore),
      gaps,
      cost: { uneven: 100 - evenness, overlaps: evenness - timingScore },
      overlaps: [...overlaps].map((step) => done.namesFrom(step)),
    };
  }

  #release = (midi: number, time: number) => {
    this.#services.audio.releaseKey(midi);
    this.#held.delete(midi);
    this.#unscored?.release(midi, time);
    this.#scoreTiming();
    this.progress?.release(midi, time);
  };

  keyState = (midi: number) => {
    const held = this.#held.get(midi);

    if (held) return held;
    if (this.progress?.pressed.has(midi)) return "hit";
    if (this.isHelping && this.progress?.missing.includes(midi)) return "waiting";
  };
}

function pick<Item>(items: readonly Item[] | undefined): Item | undefined {
  return items?.[Math.floor(Math.random() * items.length)];
}

/** Without this, the next root can be some octaves away */
function closestToMiddle(questions: readonly Question[] | undefined) {
  const distance = ({ steps }: Question) => Math.abs((steps[0]?.keys[0] ?? 0) - MIDDLE_C);

  return questions?.toSorted((a, b) => distance(a) - distance(b))[0];
}
