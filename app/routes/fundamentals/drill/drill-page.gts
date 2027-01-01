import Component from "@glimmer/component";
import { hash } from "@ember/helper";
import { LinkTo } from "@ember/routing";
import { service } from "@ember/service";

import { Button } from "nvp.ui/button";
import { StatusBar } from "nvp.ui/status-bar";
import { ToggleButton } from "nvp.ui/toggle-button";

import { PageHeader } from "#components/page-header.gts";
import { Piano } from "#components/piano.gts";
import { RootMark } from "#components/root-mark.gts";
import { pitchClass } from "#utils/notes.ts";
import { describeRange } from "#utils/range.ts";
import { rootNames } from "#utils/theory.ts";

import { CircleOfFifths, isOrderId, ORDERS } from "./circle-of-fifths.gts";
import { type Drill, DRILLS, type Step } from "./drills.ts";
import { EvenTiming } from "./even-timing.gts";
import { ExerciseSheet } from "./exercise-sheet.gts";
import { HandOverlay } from "./hand-overlay.gts";
import { NoteStats } from "./note-stats.gts";
import { DrillSession } from "./session.ts";

import type DrillController from "./+controller.ts";
import type Owner from "@ember/owner";
import type AudioService from "#services/audio.ts";
import type KeyboardService from "#services/keyboard.ts";
import type MidiService from "#services/midi.ts";

const ROOTS = Array.from({ length: 12 }, (_, pitch) => ({
  pitch,
  name: rootNames(pitch),
}));

const HIDDEN = "?";

export interface Signature {
  Args: { drill: Drill; choices: DrillController };
}

export class DrillPage extends Component<Signature> {
  @service declare audio: AudioService;
  @service declare keyboard: KeyboardService;
  @service declare midi: MidiService;

  session: DrillSession;

  constructor(owner: Owner, args: Signature["Args"]) {
    super(owner, args);
    this.session = new DrillSession(this, args.drill, args.choices, {
      audio: this.audio,
      keyboard: this.keyboard,
      midi: this.midi,
    });
  }

  get hasItems() {
    return this.args.drill.items.length > 1;
  }

  /** Without a choice of drill, both extras go together */
  get extra() {
    return this.session.isRandom ? "Inversions, and intervals down" : this.args.drill.extra;
  }

  get canBeByEar() {
    return this.session.isRandom || this.args.drill.isByEar;
  }

  get canHaveKeySignature() {
    return this.session.isRandom || this.args.drill.hasKeySignature;
  }

  /** One note alone has no finger that is better than the others */
  get canHaveFingers() {
    return this.session.isRandom || this.args.drill.id !== "notes";
  }

  get hasHand() {
    return this.canHaveFingers && this.session.hand !== undefined;
  }

  get hasEvenTiming() {
    return this.session.isRandom || this.args.drill.hasEvenTiming;
  }

  get hasNoteStats() {
    return !this.session.isRandom && this.args.drill.id === "notes";
  }

  get canSpanKeyboard() {
    return !this.session.isRandom && this.args.drill.wholeKeyboardTask !== undefined;
  }

  get hasRoot() {
    return this.session.root !== undefined;
  }

  isAsked = (drill: Drill) => drill === this.session.drill;

  isOn = (name: string) => this.session.items.has(name);

  isChosenRoot = (pitch: number) => this.session.rootPitch === pitch;

  chooseRoot = (event: Event) => {
    if (!(event.target instanceof HTMLSelectElement)) return;

    const { value } = event.target;

    this.session.setRootPitch(value === "" ? undefined : Number(value));
  };

  chooseOrder = (event: Event) => {
    if (!(event.target instanceof HTMLSelectElement)) return;

    const { value } = event.target;

    if (isOrderId(value)) this.session.setCircleOrder(value);
  };

  isChosenHand = (hand: string) => this.session.hand === hand;

  chooseHand = (event: Event) => {
    if (!(event.target instanceof HTMLSelectElement)) return;

    const { value } = event.target;

    this.session.setHand(value === "left" || value === "right" ? value : undefined);
  };

  get steps() {
    const { start, steps } = this.session.page;

    return steps.map((step, offset) => ({ step, index: start + offset }));
  }

  isPast = (index: number) => index < (this.session.progress?.step ?? 0);

  isOverlap = (index: number) =>
    Boolean(this.session.drill.hasEvenTiming && this.session.progress?.overlaps.has(index));

  isCurrent = (index: number) => index === this.session.progress?.step;

  /** The names of keys are the answer, so they show after the step, or as help */
  notesOf = (step: Step, index: number) => {
    const isShown = this.isPast(index) || (this.session.isHelping && !this.session.isTitleHidden);
    const isRoot = (key: number) => pitchClass(key) === step.root;

    if (isShown) {
      const fingers = this.session.fingers[index];

      return step.names.map((name, i) => ({
        name,
        isRoot: isRoot(step.keys[i] ?? -1),
        finger: fingers?.[i],
      }));
    }

    // in a scale, the place of the root is no secret, but in a chord it is a part of the answer
    return [
      { name: HIDDEN, isRoot: step.keys.length === 1 && step.keys.some(isRoot), finger: undefined },
    ];
  };

  <template>
    <div class="page">
      <PageHeader @onKeyboardOpen={{this.session.pause}} @onKeyboardClose={{this.session.resume}} />

      <nav class="drills" aria-label="Drills">
        {{#each this.drills key="id" as |drill|}}
          <LinkTo
            @route="fundamentals.drill"
            @model={{drill.id}}
            @query={{hash isRandom=false}}
            class="nvp__button drill"
            aria-current={{if (this.isAsked drill) "true"}}
            {{on "click" this.session.stopRandom}}
          >
            {{drill.name}}
          </LinkTo>
        {{/each}}
      </nav>

      <div class="choices">
        {{#if this.session.isRandom}}
          <p class="hint">Exercises from all drills, with any root. Pick a drill to practice only
            that one.</p>
        {{else if this.hasItems}}
          <div class="items" role="group" aria-label="What to practice">
            {{#each @drill.items as |item|}}
              <ToggleButton
                @pressed={{this.isOn item.name}}
                @onClick={{fn this.session.toggleItem item.name}}
              >{{item.name}}</ToggleButton>
            {{/each}}
          </div>
        {{/if}}

        <div class="switches">
          <label>
            <input
              type="checkbox"
              checked={{this.session.isRandom}}
              {{on "change" this.session.toggleRandom}}
            />
            Random from all drills
          </label>

          {{#unless (or this.session.isRandom this.session.isNoteByEar)}}
            <label>
              <input
                type="checkbox"
                checked={{this.session.isRandomInDrill}}
                {{on "change" this.session.toggleRandomInDrill}}
              />
              Random from this drill
            </label>

            <label>
              <input
                type="checkbox"
                checked={{this.session.isCircle}}
                {{on "change" this.session.toggleCircle}}
              />
              Circle of fifths
            </label>
          {{/unless}}

          {{#if this.session.isCircle}}
            <label>
              Order
              <select {{on "change" this.chooseOrder}}>
                {{#each this.orders as |order|}}
                  <option value={{order.id}} selected={{eq order.id this.session.circleOrder}}>
                    {{order.name}}
                  </option>
                {{/each}}
              </select>
            </label>
          {{else if (not (or this.session.isRandom this.session.isNoteByEar))}}
            <label>
              {{if (eq @drill.id "notes") "Note" "Root"}}
              <select {{on "change" this.chooseRoot}}>
                <option value="">Any</option>
                {{#each this.roots as |root|}}
                  <option value={{root.pitch}} selected={{this.isChosenRoot root.pitch}}>
                    {{root.name}}
                  </option>
                {{/each}}
              </select>
            </label>
          {{/if}}

          {{#if this.canSpanKeyboard}}
            <label>
              <input
                type="checkbox"
                checked={{this.session.isWholeKeyboard}}
                {{on "change" this.session.toggleWholeKeyboard}}
              />
              Whole keyboard
            </label>
          {{/if}}

          {{#if this.extra}}
            <label>
              <input
                type="checkbox"
                checked={{this.session.hasExtra}}
                {{on "change" this.session.toggleExtra}}
              />
              {{this.extra}}
            </label>
          {{/if}}

          <label>
            <input
              type="checkbox"
              checked={{this.session.showsKeys}}
              {{on "change" this.session.toggleShowsKeys}}
            />
            Show the keys
          </label>

          {{#if this.canHaveFingers}}
            <label>
              Fingers
              <select data-test-hand-choice {{on "change" this.chooseHand}}>
                <option value="">Hidden</option>
                <option value="left" selected={{this.isChosenHand "left"}}>Left hand</option>
                <option value="right" selected={{this.isChosenHand "right"}}>Right hand</option>
              </select>
            </label>
          {{/if}}

          {{#if this.canHaveKeySignature}}
            <label>
              <input
                type="checkbox"
                checked={{this.session.showsKeySignature}}
                {{on "change" this.session.toggleKeySignature}}
              />
              Key signature
            </label>
          {{/if}}

          {{#if this.canBeByEar}}
            <label>
              <input
                type="checkbox"
                checked={{this.session.isByEar}}
                {{on "change" this.session.toggleByEar}}
              />
              By ear
            </label>
          {{/if}}
        </div>
      </div>

      <div class="stage">
        {{#if this.session.isCircle}}
          <CircleOfFifths
            @root={{this.session.rootPitch}}
            @onChoose={{this.session.setRootPitch}}
          />
        {{/if}}

        <main class="question">
          {{#if this.session.question}}
            <p class="task" data-test-task>
              {{! "C major" can be a chord or a scale }}
              {{#if this.session.isRandom}}<strong>{{this.session.drill.name}}:</strong>{{/if}}
              {{this.session.task}}
            </p>

            <h1 class="title" data-test-title>
              {{if
                this.session.isTitleHidden
                this.session.question.clue
                this.session.question.title
              }}
            </h1>

            <ol class="steps" aria-label="What to play">
              {{#each this.steps key="index" as |shown|}}
                <li
                  class="step"
                  data-past={{this.isPast shown.index}}
                  data-current={{this.isCurrent shown.index}}
                  data-overlap={{this.isOverlap shown.index}}
                >
                  {{#if shown.step.label}}<span>{{shown.step.label}}:</span>{{/if}}
                  {{#each (this.notesOf shown.step shown.index) as |note|}}
                    <span class="note" data-root={{note.isRoot}}>
                      {{~note.name~}}
                      {{~#if note.isRoot}}<RootMark />{{/if~}}
                      {{~#if note.finger}}
                        <span class="finger" role="img" aria-label="finger {{note.finger}}">
                          {{~note.finger~}}
                        </span>
                      {{/if~}}
                    </span>
                  {{/each}}
                </li>
              {{/each}}
            </ol>

            {{! Always there, so that screen readers read it and the page does not move }}
            <p class="feedback" role="status" data-test-feedback>{{this.session.feedback}}</p>
            <p class="help" role="status" data-test-help>{{this.session.help}}</p>

            <div class="actions">
              <Button @onClick={{this.session.hear}}>Hear it</Button>
              <Button @onClick={{this.session.advance}}>Skip</Button>
              {{#if this.hasRoot}}
                <p class="legend"><RootMark /> Root note</p>
              {{/if}}
            </div>

            <p class="score">
              {{this.session.answeredWithoutMistake}}
              of
              {{this.session.answered}}
              without a mistake{{if this.session.isRepeating ". Repeats until you skip it."}}
            </p>
          {{else}}
            <StatusBar @variant="error">
              Nothing that you picked fits on your keyboard ({{describeRange this.keyboard.range}}).
              Pick something smaller, or another root.
            </StatusBar>
          {{/if}}
        </main>

        {{#if this.hasEvenTiming}}
          <EvenTiming @timing={{this.session.timing}} />
        {{/if}}

        {{#if this.hasNoteStats}}
          <NoteStats
            @days={{this.session.noteDays}}
            @recent={{this.session.recentGuesses}}
            @isByEar={{this.session.isByEar}}
          />
        {{/if}}
      </div>

      {{#if (and this.session.question (not this.session.isNoteByEar))}}
        <ExerciseSheet @session={{this.session}} />
      {{/if}}

      <div class="keys {{if this.hasHand 'has-hand'}}">
        <Piano
          @keys={{this.keyboard.range}}
          @reach={{this.keyboard.range}}
          @keyState={{this.session.keyState}}
          @isRoot={{this.session.isRoot}}
          @onPress={{this.midi.press}}
          @onRelease={{this.midi.release}}
        />
        {{#if this.session.placedHand}}
          <HandOverlay
            @hand={{this.session.placedHand.hand}}
            @placed={{this.session.placedHand.placed}}
            @keys={{this.keyboard.range}}
          />
        {{/if}}
      </div>
    </div>

    <style scoped>
      .page {
        display: flex;
        flex-direction: column;
        gap: 0.6rem;
        min-height: 100dvh;
      }

      .drills,
      .choices {
        padding-inline: 2rem;
      }

      .drills,
      .items,
      .switches,
      .steps,
      .actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
      }

      .drill {
        text-decoration: none;
      }

      .drill[aria-current] {
        border-color: var(--app-accent);
        color: var(--app-accent);
      }

      .choices {
        display: grid;
        gap: 1rem;
      }

      .switches {
        gap: 0.5rem 1rem;
      }

      .switches select {
        margin-left: 0.25rem;
        padding: 0.25rem;
        border: 1px solid var(--app-line);
        border-radius: 0.25rem;
        background: var(--app-panel);
        color: inherit;
        font: inherit;
      }

      .stage {
        flex: 1;
        display: flex;
        align-items: center;
        gap: 1rem;
        padding-inline: 2rem;
      }

      .question {
        flex: 1;
        display: grid;
        align-content: center;
        justify-items: center;
        gap: 0.5rem;
      }

      .hint {
        margin: 0;
        /* as high as the buttons that it replaces */
        line-height: 2.1rem;
      }

      .task,
      .title,
      .score,
      .steps {
        margin: 0;
      }

      .task,
      .score {
        opacity: 0.75;
      }

      .title {
        font-size: 3rem;
        color: var(--app-accent);
        text-shadow: 0 0 1.5rem color-mix(in oklab, var(--app-accent) 60%, transparent);
      }

      .feedback {
        min-height: 2rem;
        margin: 0;
        font-size: 1.35rem;
        font-weight: 600;
        color: var(--color-danger);
      }

      .help {
        min-height: 1.5rem;
        margin: 0;
        line-height: 1.5rem;
      }

      .steps {
        justify-content: center;
        max-width: 75rem;
        padding: 0;
        list-style: none;
      }

      .step {
        min-width: 2.75rem;
        padding: 0.35rem 0.6rem;
        border: 1px solid var(--app-line);
        border-radius: 0.25rem;
        display: flex;
        justify-content: center;
        align-items: center;
        gap: 0.4rem;
      }

      .note {
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
      }

      .note[data-root] {
        color: var(--app-root);
        font-weight: 700;
      }

      .finger {
        padding-inline: 0.3rem;
        border-radius: 0.5rem;
        background: color-mix(in oklab, currentcolor 20%, transparent);
        font-size: 0.8rem;
        font-weight: 700;
      }

      .legend {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        margin: 0;
        color: var(--app-root);
      }

      .step[data-current] {
        border-color: var(--app-accent-2);
        box-shadow: 0 0 0.75rem var(--app-accent-2);
      }

      .step[data-past] {
        border-color: #3dffa0;
        color: #3dffa0;
      }

      .step[data-overlap] {
        border: 1px dashed #ffc24d;
        color: #ffc24d;
      }

      .keys {
        position: relative;
        /* so that the sheet fits on a laptop too */
        height: clamp(8rem, calc(60vh - 22rem), 16rem);
        border-top: 3px solid var(--app-accent-2);
      }

      /* room for the palm, also while the hand is hidden, so that the piano does not move */
      .has-hand {
        --palm: clamp(3rem, calc(40vh - 19rem), 7rem);

        margin-bottom: var(--palm);
        clip-path: inset(-2rem 0 calc(-1 * var(--palm)));
      }
    </style>
  </template>

  drills = DRILLS;
  orders = ORDERS;
  roots = ROOTS;
}
