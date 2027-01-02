import Component from "@glimmer/component";

import { pitchName } from "#utils/notes.ts";
import { dateOf, shortDate } from "#utils/time.ts";

import { DayChart, lowestPercent } from "./day-chart.gts";
import {
  averageKeysAway,
  type Day,
  MOST_RECENT,
  percentRight,
  type Tally,
  tallyOf,
  tallyRecent,
  totalOf,
} from "./guesses.ts";

const PITCHES = Array.from({ length: 12 }, (_, pitch) => pitch);

/** Old guesses say little about which notes are hard now */
const RECENT_DAYS = 7;

const WIDTH = 320;
const HEIGHT = 76;
const LEFT = 36;
const TOP = 10;
const BOTTOM = 18;
const BASELINE = HEIGHT - BOTTOM;
const GAP = 4;

interface ChartSignature {
  Args: { label: string; days: readonly Day[] };
}

/** Which notes are hard to find */
class ByNote extends Component<ChartSignature> {
  get notes() {
    const days = this.args.days.slice(-RECENT_DAYS);
    const width = (WIDTH - LEFT) / PITCHES.length;

    return PITCHES.map((pitch) => {
      const tally = tallyOf(days, pitch);
      const percent = tally && percentRight(tally);
      // a note that was never right still shows that it was asked
      const height = Math.max(2, ((percent ?? 0) / 100) * (BASELINE - TOP));
      const name = pitchName(pitch);

      return {
        name,
        left: LEFT + pitch * width,
        fullWidth: width,
        center: LEFT + (pitch + 0.5) * width,
        bar: tally && {
          x: LEFT + pitch * width + GAP / 2,
          y: BASELINE - height,
          width: width - GAP,
          height,
        },
        text: tally
          ? `${name}: ${percent}%, ${tally.right} of ${tally.asked}`
          : `${name}: not asked`,
      };
    });
  }

  get label() {
    return `${this.args.label}. ${this.notes.map(({ text }) => text).join("; ")}`;
  }

  <template>
    <svg
      class="chart"
      viewBox="0 0 {{WIDTH}} {{HEIGHT}}"
      role="img"
      aria-label={{this.label}}
      data-test-note-stats-by-note
    >
      <line class="grid" x1={{LEFT}} x2={{WIDTH}} y1={{TOP}} y2={{TOP}} />
      <line class="grid" x1={{LEFT}} x2={{WIDTH}} y1={{BASELINE}} y2={{BASELINE}} />
      <text x={{LEFT}} y={{TOP}} dx="-4" dy="4" text-anchor="end">100%</text>
      <text x={{LEFT}} y={{BASELINE}} dx="-4" dy="4" text-anchor="end">0%</text>

      {{#each this.notes key="name" as |note|}}
        <g class="pitch">
          <title>{{note.text}}</title>
          <rect class="area" x={{note.left}} y="0" width={{note.fullWidth}} height={{HEIGHT}} />
          {{#if note.bar}}
            <rect
              class="bar"
              x={{note.bar.x}}
              y={{note.bar.y}}
              width={{note.bar.width}}
              height={{note.bar.height}}
            />
          {{/if}}
          <text x={{note.center}} y={{HEIGHT}} dy="-4" text-anchor="middle">{{note.name}}</text>
        </g>
      {{/each}}
    </svg>

    <style scoped>
      .chart {
        display: block;
        width: 100%;
      }

      .grid {
        stroke: var(--app-line);
      }

      .chart text {
        fill: currentColor;
        font-size: 11px;
        opacity: 0.75;
        pointer-events: none;
      }

      .area {
        fill: transparent;
      }

      .bar {
        fill: var(--app-accent);
      }

      .pitch:hover .bar {
        fill: var(--color-text);
      }
    </style>
  </template>
}

const summaryOf = (total: Tally | undefined) => {
  if (!total?.asked) return { notes: "–", right: "–", keysAway: "–" };

  return {
    notes: `${total.asked}`,
    right: `${percentRight(total)}%`,
    keysAway: averageKeysAway(total).toFixed(1),
  };
};

export interface Signature {
  Args: { days: readonly Day[]; recent: readonly Tally[]; isByEar: boolean };
}

/** How good the guesses for each note were, and if that gets better */
export class NoteStats extends Component<Signature> {
  get #today() {
    const last = this.args.days.at(-1);

    return last?.date === dateOf(new Date()) ? last : undefined;
  }

  get #dayBefore() {
    return this.args.days.at(this.#today ? -2 : -1);
  }

  get recent() {
    return summaryOf(tallyRecent(this.args.recent));
  }

  get today() {
    return summaryOf(this.#today && totalOf(this.#today));
  }

  get before() {
    const day = this.#dayBefore;

    return { name: day ? shortDate(day.date) : "Day before", ...summaryOf(day && totalOf(day)) };
  }

  /** By ear, later guesses have points too, so "right" is not the word */
  get rightLabel() {
    return this.args.isByEar ? "Points" : "Right";
  }

  get hasTrend() {
    return this.args.days.length > 1;
  }

  get right() {
    return this.args.days.map((day) => ({ date: day.date, value: percentRight(totalOf(day)) }));
  }

  get keysAway() {
    return this.args.days.map((day) => ({ date: day.date, value: averageKeysAway(totalOf(day)) }));
  }

  get mostKeysAway() {
    return Math.max(1, ...this.keysAway.map(({ value }) => Math.ceil(value)));
  }

  <template>
    <section class="stats" aria-labelledby="note-stats" data-test-note-stats>
      <h2 id="note-stats">{{if @isByEar "Notes by ear" "First guess, by name"}}</h2>

      <table>
        <thead>
          <tr>
            <td></td>
            <th scope="col">Last {{MOST_RECENT}}</th>
            <th scope="col">Today</th>
            <th scope="col">{{this.before.name}}</th>
          </tr>
        </thead>
        <tbody>
          <tr data-test-note-stats-right>
            <th scope="row">{{this.rightLabel}}</th>
            <td>{{this.recent.right}}</td>
            <td>{{this.today.right}}</td>
            <td>{{this.before.right}}</td>
          </tr>
          <tr data-test-note-stats-away>
            <th scope="row">{{if @isByEar "First guess, keys away" "Keys away, on average"}}</th>
            <td>{{this.recent.keysAway}}</td>
            <td>{{this.today.keysAway}}</td>
            <td>{{this.before.keysAway}}</td>
          </tr>
          <tr data-test-note-stats-notes>
            <th scope="row">Notes</th>
            <td>{{this.recent.notes}}</td>
            <td>{{this.today.notes}}</td>
            <td>{{this.before.notes}}</td>
          </tr>
        </tbody>
      </table>

      {{#if @days.length}}
        <h3>{{this.rightLabel}}, by note, in the last {{RECENT_DAYS}} days of practice</h3>
        <ByNote @label="{{this.rightLabel}}, by note" @days={{@days}} />
      {{/if}}

      {{#if this.hasTrend}}
        <h3>{{this.rightLabel}}, by day</h3>
        <DayChart
          @label="{{this.rightLabel}}, by day"
          @days={{this.right}}
          @low={{lowestPercent this.right}}
          @high={{100}}
          @unit="%"
          data-test-note-stats-right-chart
        />
        <h3>{{if @isByEar "First guess, keys away" "Keys away"}}, by day (lower is better)</h3>
        <DayChart
          @label="Keys away on average, by day"
          @days={{this.keysAway}}
          @low={{0}}
          @high={{this.mostKeysAway}}
          data-test-note-stats-away-chart
        />
      {{else if @days.length}}
        <p>Practice on another day to see if you improve.</p>
      {{else if @isByEar}}
        <p>The first guess has full points. Each wrong guess halves them.</p>
      {{else}}
        <p>Only the first key that you press for a note counts.</p>
      {{/if}}
    </section>

    <style scoped>
      .stats {
        flex: none;
        display: grid;
        gap: 0.35rem;
        width: 24rem;
        padding: 0.6rem 1rem;
        border: 1px solid var(--app-line);
        border-radius: 0.5rem;
      }

      h2,
      h3,
      p {
        margin: 0;
      }

      h2 {
        font-size: 1rem;
      }

      h3,
      th,
      p {
        font-size: 0.8rem;
        font-weight: normal;
        opacity: 0.75;
      }

      table {
        border-collapse: collapse;
        font-variant-numeric: tabular-nums;
      }

      th,
      td {
        padding: 0.1rem 0;
        text-align: right;
      }

      th[scope="row"] {
        text-align: left;
      }

      td {
        font-weight: 700;
      }
    </style>
  </template>
}
