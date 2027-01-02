import {
  click,
  currentURL,
  fillIn,
  find,
  findAll,
  focus,
  settled,
  visit,
  waitFor,
  waitUntil,
} from "@ember/test-helpers";
import { module, test } from "qunit";
import { setupApplicationTest } from "ember-qunit";

import { setupController } from "#test-helpers/midi.ts";

const TITLE = "[data-test-title]";

function control(selector: string, text: string) {
  const match = findAll(selector).find((element) => element.textContent.trim() === text);

  if (!match) throw new Error(`No ${selector}: ${text}`);

  return match;
}

const checkbox = (text: string) => {
  const input = control("label", text).querySelector("input");

  if (!input) throw new Error(`No checkbox: ${text}`);

  return input;
};

const litKeys = () =>
  findAll("[data-state='waiting']").map((key) => Number(key.getAttribute("data-midi")));

module("Application | fundamentals", function (hooks) {
  setupApplicationTest(hooks);

  const controller = setupController(hooks);

  test("a drill waits for all keys of a chord, and then asks the next one", async function (assert) {
    await visit("/");
    await click(control("a", "Fundamentals"));
    assert.strictEqual(currentURL(), "/fundamentals/intervals");

    await click(control("a", "Chords"));
    assert.strictEqual(currentURL(), "/fundamentals/chords");

    await click(checkbox("Random from this drill"));
    await click(checkbox("Show the keys"));

    const title = document.querySelector(TITLE)?.textContent;
    const keys = litKeys();

    assert.strictEqual(keys.length, 3, "a triad");

    for (const key of keys) {
      assert.dom(TITLE).hasText(title?.trim() ?? "");
      await controller.press(key);
    }

    assert.dom(".score, main").includesText("1 of 1 without a mistake");

    // held keys do not light up, and the next chord can have some of them
    for (const key of keys) await controller.release(key);

    await waitUntil(() => document.querySelector(TITLE)?.textContent !== title);
    assert.strictEqual(litKeys().length, 3, "there is a new question");
  });

  test("an exercise repeats until it is skipped", async function (assert) {
    await visit("/fundamentals/chords");
    await click(checkbox("Show the keys"));

    const title = find(TITLE)?.textContent.trim() ?? "";
    const keys = litKeys();

    for (let answered = 1; answered <= 3; answered++) {
      for (const key of keys) await controller.press(key);
      assert.dom("main").includesText(`${answered} of ${answered} without a mistake`);
      assert.deepEqual(litKeys(), [], "the keys are still down");
      for (const key of keys) await controller.release(key);

      // no waiting: the next round is there at once
      assert.dom(TITLE).hasText(title);
      assert.deepEqual(litKeys(), keys, "the same keys again");
    }

    await click(control("button", "Skip"));
    assert.notStrictEqual(find(TITLE)?.textContent.trim(), title);

    await click(checkbox("Random from this drill"));
    await visit("/fundamentals/scales");
    assert.dom(checkbox("Random from this drill")).isChecked("it is remembered");
  });

  test("a scale repeats without a break, but its last key has to be pressed again", async function (assert) {
    await visit("/fundamentals/scales");
    await fillIn("select", "0");
    await click(checkbox("Show the keys"));

    const [root = 0] = litKeys();
    const up = [0, 2, 4, 5, 7, 9, 11, 12].map((keys) => root + keys);
    const scale = [...up, ...up.slice(0, -1).toReversed()];

    for (const key of scale.slice(0, -1)) {
      await controller.press(key);
      await controller.release(key);
    }

    await controller.press(root);
    assert.dom("main").includesText("1 of 1 without a mistake");
    assert.dom("li[data-past]").doesNotExist("the held key is not the first one of the next round");

    await controller.release(root);

    for (const key of scale) {
      await controller.press(key);
      await controller.release(key);
    }

    assert.dom("main").includesText("2 of 2 without a mistake");
  });

  test("a scale has a score for even timing, also compared with other days", async function (assert) {
    const C_MAJOR = [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0];
    const KEY = "midi-keyboard-practice:evenness";
    const score = (name: string) => `[data-test-timing-${name}]`;
    let time = 1000;
    const play = async (gaps: number[]) => {
      const [root = 0] = litKeys();

      for (const [index, keys] of C_MAJOR.entries()) {
        const key = root + keys;

        await controller.press(key, time);
        await controller.release(key, time + 50);
        time += gaps[index % gaps.length] ?? 0;
      }
    };

    localStorage.setItem(
      KEY,
      JSON.stringify({ "C major": [{ date: "2026-01-31", percents: [60, 70] }] }),
    );

    await visit("/fundamentals/scales");
    await fillIn("select", "0");
    await click(checkbox("Show the keys"));
    assert.dom(score("score")).includesText("–");

    await play([200]);
    assert.dom(score("title")).hasText("Even timing: C major");
    assert.dom(score("score")).includesText("100%");
    assert.dom(score("last")).includesText("70%");
    assert.dom(score("before")).includesText("Jan 31").includesText("65%");

    time += 60_000;
    await play([320, 480]);
    assert.dom(score("score")).includesText("80%", "a rest between two scales does not count");
    assert.dom(score("last")).includesText("100%");
    assert.dom(score("today")).includesText("90%");
    assert.dom(score("chart")).hasAria("label", /Jan 31: 65%, .*: 90%$/);

    await fillIn("select", "2");
    assert.dom(score("title")).includesText("C major", "it stays until the next scale is done");

    await visit("/fundamentals/chords");
    assert.dom("[data-test-timing]").doesNotExist();

    await visit("/fundamentals/scales");
    await fillIn("select", "0");
    await click(checkbox("Show the keys"));
    await play([200]);
    assert.dom(score("last")).includesText("80%", "it is remembered");
  });

  test("a key that is down too long after the next one costs points, and shows", async function (assert) {
    const C_MAJOR = [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0];
    const FEEDBACK = "[data-test-feedback]";
    const OVERLAPS = "[data-test-timing-overlaps]";
    const score = "[data-test-timing-score]";
    let time = 1000;

    await visit("/fundamentals/scales");
    await fillIn("select", "0");
    await click(checkbox("Show the keys"));

    const [root = 0] = litKeys();
    /** `overlapOf` is how long each key stays down after the next one */
    const play = async (overlapOf: (index: number) => number) => {
      const start = time;
      const events = C_MAJOR.flatMap((keys, index) => [
        { at: start + index * 200, key: root + keys, isPress: true },
        { at: start + (index + 1) * 200 + overlapOf(index), key: root + keys, isPress: false },
      ]).toSorted((a, b) => a.at - b.at);

      for (const { at, key, isPress } of events) {
        await (isPress ? controller.press(key, at) : controller.release(key, at));
        time = at + 1000;
      }
    };

    await play(() => 50);
    assert.dom(score).includesText("100%", "short overlaps are smooth playing");
    assert.dom(OVERLAPS).hasText("No overlaps");

    // the last one is only known when the scale is already done
    await play((index) => (index === 2 || index === 13 ? 80 : -20));
    assert.dom(score).includesText("85%", "2 of 14");
    assert.dom(OVERLAPS).hasText(/^2 overlaps: E\d → F\d, D\d → C\d$/);

    await controller.press(root, time);
    await controller.press(root + 2, time + 200);
    assert.dom(FEEDBACK).hasText("");
    await controller.release(root, time + 300);
    assert.dom(FEEDBACK).hasText(/^C\d was still down after you pressed D\d/);
    assert.dom("li[data-overlap]").exists({ count: 1 }).hasText(/C/);
  });

  test("the gaps of the last scale stay, and show what uneven timing costs", async function (assert) {
    const C_MAJOR = [0, 2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0];
    const GAPS = "[data-test-timing-gaps]";
    const COST = "[data-test-timing-cost]";
    const score = "[data-test-timing-score]";
    let time = 1000;

    await visit("/fundamentals/scales");
    await fillIn("select", "0");
    await click(checkbox("Show the keys"));
    assert.dom(GAPS).doesNotExist();

    const [root = 0] = litKeys();
    const press = async (key: number, gap: number) => {
      await controller.press(key, time);
      await controller.release(key, time + 50);
      time += gap;
    };

    for (const [index, key] of C_MAJOR.entries()) {
      await press(root + key, index % 2 ? 480 : 320);
    }

    assert.dom(score).includesText("80%");
    assert.dom(COST).hasText("Uneven gaps cost 20%, and overlaps cost 0%.");
    assert
      .dom(GAPS)
      .hasAria("label", /C\d to D\d: 20% shorter, D\d to E\d: 20% longer/)
      .hasAria("label", /D\d to C\d: 20% longer$/);
    assert.dom(`${GAPS} [data-uneven]`).exists({ count: 14 });

    await press(root, 200);
    await press(root + 2, 200);
    assert.dom(score).includesText("80%", "the next scale does not clear it");
    assert.dom(`${GAPS} [data-uneven]`).exists({ count: 14 });

    for (const key of C_MAJOR.slice(2)) await press(root + key, 200);

    assert.dom(score).includesText("100%");
    assert.dom(`${GAPS} [data-uneven]`).doesNotExist("the next result replaces it");
  });

  test("a scale can go over the whole keyboard, and shows in parts", async function (assert) {
    const WHOLE = "Whole keyboard";
    const SHEET = "[data-test-sheet]";
    const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];
    const up = Array.from({ length: 4 }, (_, octave) =>
      C_MAJOR.map((keys) => 36 + octave * 12 + keys),
    ).flat();
    const scale = [...up, 84, ...up.toReversed()];
    const notes = () => findAll("main li").map((note) => note.textContent.trim().replace(/R$/, ""));
    const keyboard = this.owner.lookup("service:keyboard");

    keyboard.setRange(36, 84);
    await visit("/fundamentals/scales");
    await fillIn("select", "0");
    await click(checkbox("Show the keys"));
    await click(checkbox(WHOLE));
    await waitFor(`${SHEET} svg`);
    assert.dom(TITLE).hasText("C major, 4 octaves");
    assert.dom("[data-test-task]").includesText("highest root on your keyboard");

    const all = [...scale];
    const lit: number[] = [];
    let time = 1000;

    const playNext = async (count: number) => {
      for (const key of scale.splice(0, count)) {
        lit.push(...litKeys());
        await controller.press(key, time);
        await controller.release(key, time + 50);
        time += 200;
      }
    };
    const partsOf = () => [notes().at(0), notes().at(-1), notes().length];

    await playNext(13);
    assert.deepEqual(partsOf(), ["C2", "C4", 15], "the first part");
    await playNext(1);
    assert.deepEqual(
      partsOf(),
      ["C4", "C6", 15],
      "the last note is the first one of the next part",
    );
    assert.dom("main li:first-child").hasAttribute("data-current");
    assert.dom(`${SHEET} .vf-stavenote`).exists({ count: 15 });
    await playNext(14);
    assert.deepEqual(partsOf(), ["C6", "C4", 15], "the way down");
    assert.dom(`${SHEET} .vf-stavenote`).exists({ count: 15 });
    await playNext(29);
    assert.deepEqual(lit, all);

    assert.dom("main").includesText("1 of 1 without a mistake");
    assert.dom("[data-test-timing-title]").hasText("Even timing: C major, 4 octaves");
    assert.dom("[data-test-timing-score]").includesText("100%");
    assert.dom("[data-test-timing-gaps] g").exists({ count: 56 });
    assert.dom(TITLE).hasText("C major, 4 octaves", "it repeats");

    keyboard.setRange(36, 96);
    await settled();
    assert.dom(TITLE).hasText("C major, 5 octaves", "it follows the keyboard");

    await visit("/fundamentals/arpeggios");
    assert.false(findAll("label").some((label) => label.textContent.trim() === WHOLE));

    await visit("/fundamentals/scales");
    assert.dom(checkbox(WHOLE)).isChecked("it is remembered");
    await click(checkbox(WHOLE));
    assert.dom(TITLE).doesNotIncludeText("octaves");
  });

  test("a scale that was paused has no score for even timing", async function (assert) {
    await visit("/fundamentals/scales");
    await fillIn("select", "0");
    await click(checkbox("Show the keys"));

    const [root = 0] = litKeys();

    await controller.press(root);
    await controller.release(root);
    await click(control("button", "MIDI"));

    const closed = new Promise((resolve) =>
      find("dialog[open]")?.addEventListener("close", resolve, { once: true }),
    );

    await click("dialog[open] [aria-label='Close']");
    await closed;

    for (const keys of [2, 4, 5, 7, 9, 11, 12, 11, 9, 7, 5, 4, 2, 0]) {
      await controller.press(root + keys);
      await controller.release(root + keys);
    }

    assert.dom("main").includesText("1 of 1 without a mistake");
    assert.dom("[data-test-timing-score]").includesText("–");
  });

  test("by ear, the name stays when the exercise repeats", async function (assert) {
    await visit("/fundamentals/chords");
    await fillIn("select", "0");
    await click(checkbox("By ear"));
    await click(checkbox("Show the keys"));
    assert.dom(TITLE).hasText(/^\s*Lowest note/);

    for (const key of litKeys()) await controller.press(key);
    assert.dom(TITLE).hasText(/^\s*C (major|minor)\s*$/);
  });

  test("the root is marked in every octave", async function (assert) {
    const roots = () =>
      new Set(
        findAll("[data-midi][data-root]").map((key) => Number(key.getAttribute("data-midi")) % 12),
      );
    const noteRoots = () => findAll("main li [data-root]").length;

    await visit("/fundamentals/notes");
    assert.deepEqual([...roots()], [], "a note to find has no root");

    await visit("/fundamentals/scales");
    await fillIn("select", "3");
    assert.deepEqual([...roots()], [3]);
    assert.dom("[data-midi='51']").hasAria("label", "D♯3, root");
    assert.dom("[data-midi='63']").hasAttribute("data-root");
    assert.strictEqual(noteRoots(), 3, "the first, the highest, and the last note");

    await visit("/fundamentals/progressions");
    await fillIn("select", "0");
    assert.deepEqual([...roots()], [0]);
    assert.strictEqual(noteRoots(), 0, "the names are hidden");
    await click(checkbox("Show the keys"));
    assert.strictEqual(noteRoots(), 4, "one in each chord");

    for (const key of litKeys()) await controller.press(key);
    assert.deepEqual([...roots()], [5], "the root of the second chord, which is F");
  });

  test("by ear, the root of an inversion is a part of the answer", async function (assert) {
    await visit("/fundamentals/chords");
    await click(checkbox("By ear"));
    assert.dom("[data-midi][data-root]").exists();
    await click(checkbox("Inversions"));
    assert.dom("[data-midi][data-root]").doesNotExist();
  });

  test("the exercise shows as sheet music, with or without the keys", async function (assert) {
    const SHEET = "[data-test-sheet]";
    const band = () => document.querySelector(SHEET)?.previousElementSibling?.getAttribute("style");
    const rootMarks = () => findAll(`${SHEET} .vf-root`).length;

    await visit("/fundamentals/scales");
    await fillIn("select", "2");
    await waitFor(`${SHEET} svg`);
    assert.dom(`${SHEET} .vf-stavenote`).exists({ count: 15 });
    assert.strictEqual(rootMarks(), 3);
    assert.deepEqual(litKeys(), [], "the keys stay hidden");

    await click(checkbox("Show the keys"));

    const start = band();

    for (const key of litKeys()) await controller.press(key);
    assert.notStrictEqual(band(), start, "the band moves to the next note");

    await visit("/fundamentals/progressions");
    await waitFor(`${SHEET} svg`);
    assert.dom(`${SHEET} .vf-stavenote`).exists({ count: 4 });
    assert.strictEqual(rootMarks(), 4, "one in each chord");
  });

  test("the flats are on the notes, or in the key signature", async function (assert) {
    const SHEET = "[data-test-sheet]";
    const FLAT = "\uE260";
    const flats = () => {
      const all = findAll(`${SHEET} text`).filter((text) => text.textContent.includes(FLAT));
      const onNotes = all.filter((text) => text.closest(".vf-stavenote")).length;

      return { onNotes, inKey: all.length - onNotes };
    };

    await visit("/fundamentals/scales");
    await fillIn("select", "8");
    await waitFor(`${SHEET} svg`);

    const title = find(TITLE)?.textContent.trim();

    assert.strictEqual(title, "A♭ major");
    assert.dom(checkbox("Key signature")).isNotChecked();
    assert.deepEqual(flats(), { onNotes: 9, inKey: 0 }, "5 on the way up, and 4 on the way down");

    await click(checkbox("Key signature"));
    assert.deepEqual(flats(), { onNotes: 0, inKey: 4 });
    assert.dom(TITLE).hasText(title ?? "", "the exercise stays");

    await visit("/fundamentals/chords");
    assert.dom("main").exists();
    assert.false(
      findAll("label").some((label) => label.textContent.trim() === "Key signature"),
      "a chord is in no key",
    );

    await visit("/fundamentals/progressions");
    assert.dom(checkbox("Key signature")).isChecked("it is remembered");
  });

  test("a sharp or a flat does not move its note", async function (assert) {
    const SHEET = "[data-test-sheet]";
    const staff = () => find(`${SHEET} svg`)?.getBoundingClientRect() ?? new DOMRect();
    // the sign is a part of the element, to the left of the note
    const noteXs = () =>
      findAll(`${SHEET} .vf-notehead`).map(
        (note) => note.getBoundingClientRect().right - staff().left,
      );
    const isClose = (a = NaN, b = NaN) => Math.abs(a - b) < 0.5;
    const askFor = async (pitch: string, title: string) => {
      await fillIn("select", pitch);

      for (let tries = 0; tries < 200; tries++) {
        if (find(TITLE)?.textContent.trim() === title) return;
        await click(control("button", "Skip"));
      }

      throw new Error(`Never asked: ${title}`);
    };

    await visit("/fundamentals/notes");
    await waitFor(`${SHEET} svg`);

    await askFor("0", "C4");

    const [natural] = noteXs();
    const { width } = staff();

    await askFor("1", "C♯4 or D♭4");

    const [sharp] = noteXs();

    assert.true(isClose(natural, sharp), `${natural} and ${sharp}`);
    assert.strictEqual(staff().width, width, "the staff has the same size");

    await visit("/fundamentals/scales");
    await fillIn("select", "8");
    await waitFor(`${SHEET} svg`);

    const wayUp = noteXs().slice(0, 8);
    const gaps = wayUp.slice(1).map((x, index) => x - (wayUp[index] ?? 0));

    assert.strictEqual(gaps.length, 7);
    assert.true(
      gaps.every((gap) => isClose(gap, gaps[0])),
      `the same distance between all notes: ${gaps.join(", ")}`,
    );
  });

  test("the staff has one size for all notes", async function (assert) {
    const SHEET = "[data-test-sheet] svg";
    const widths = new Map<string, number>();

    await visit("/fundamentals/notes");
    await waitFor(SHEET);

    for (let asked = 0; asked < 60; asked++) {
      const title = find(TITLE)?.textContent.trim() ?? "";

      widths.set(title, find(SHEET)?.getBoundingClientRect().width ?? 0);
      await click(control("button", "Skip"));
    }

    assert.true(widths.size > 10, `${widths.size} different notes`);
    assert.strictEqual(new Set(widths.values()).size, 1, [...widths].join(" "));
  });

  test("by ear, the sheet music shows only with the keys, or after the answer", async function (assert) {
    const SHEET = "[data-test-sheet]";

    await visit("/fundamentals/chords");
    await click(checkbox("By ear"));
    assert.dom(SHEET).doesNotExist();

    await click(checkbox("Show the keys"));
    assert.dom(SHEET).exists();

    const keys = litKeys();

    await click(checkbox("Show the keys"));
    assert.dom(SHEET).doesNotExist();

    for (const key of keys) await controller.press(key);
    assert.dom(SHEET).exists();
  });

  test("the keys light up after three mistakes", async function (assert) {
    await visit("/fundamentals/notes");
    await fillIn("select", "0");
    assert.dom(TITLE).hasText(/^\s*C\d\s*$/);

    for (const wrong of [61, 63, 66]) {
      assert.deepEqual(litKeys(), []);
      await controller.press(wrong);
      await controller.release(wrong);
    }

    const [key = 0] = litKeys();

    assert.strictEqual(key % 12, 0);
    await controller.press(key);
    assert.dom("main").includesText("0 of 1 without a mistake");
  });

  test("a wrong chord gets its name", async function (assert) {
    const FEEDBACK = "[data-test-feedback]";
    const play = async (...keys: number[]) => {
      for (const key of keys) await controller.press(key);
      for (const key of keys) await controller.release(key);
    };

    await visit("/fundamentals/chords");
    await click(control("button", "Minor"));
    await fillIn("select", "0");
    assert.dom(TITLE).hasText("C major");
    assert.dom(FEEDBACK).hasText("");

    await play(60, 63, 67);
    assert.dom(FEEDBACK).hasText("No, that's C minor, not C major");

    await play(57, 60, 64);
    assert.dom(FEEDBACK).hasText("No, that's A minor, not C major");

    await play(64, 67, 72);
    assert.dom(FEEDBACK).hasText("No, that's C major, 1st inversion, not C major");

    await play(60, 61, 62);
    assert.dom(FEEDBACK).hasText("No, that's C4 + C♯4 + D4, not C major");

    // the same chord in another octave is right
    await play(72, 76, 79);
    assert.dom(FEEDBACK).hasText("");
    assert.dom("main").includesText("0 of 1 without a mistake");
  });

  test("moving one finger fixes a wrong chord", async function (assert) {
    await visit("/fundamentals/chords");
    await click(control("button", "Minor"));
    await fillIn("select", "0");

    for (const key of [60, 63, 67]) await controller.press(key);
    await controller.release(63);
    await controller.press(64);

    assert.dom("main").includesText("0 of 1 without a mistake");
  });

  test("a chord with too few keys gets its name too", async function (assert) {
    await visit("/fundamentals/chords");
    await click(control("button", "Dominant 7"));
    await click(control("button", "Major"));
    await click(control("button", "Minor"));
    await fillIn("select", "0");

    for (const key of [60, 64, 67]) await controller.press(key);
    assert.dom("[data-test-feedback]").hasText("", "there can be more keys to come");
    await controller.release(60);

    assert.dom("[data-test-feedback]").hasText("No, that's C major, not C dominant 7");
  });

  test("by ear, a wrong chord does not give the answer away", async function (assert) {
    await visit("/fundamentals/chords");
    await click(control("button", "Minor"));
    await fillIn("select", "0");
    await click(checkbox("By ear"));

    for (const key of [60, 63, 67]) await controller.press(key);

    assert.dom("[data-test-feedback]").hasText("No, that's C minor");
  });

  test("by ear, the name shows only after the answer", async function (assert) {
    await visit("/fundamentals/scales");
    await click(checkbox("Show the keys"));
    await click(checkbox("By ear"));
    assert.dom(TITLE).hasText(/^\s*Starts on/);

    for (let step = 0; step < 15; step++) {
      const [key = 0] = litKeys();

      await controller.press(key);
      await controller.release(key);
    }

    assert.dom(TITLE).hasText(/ major\s*$/);
  });

  test("by ear, a note has no notation, and another one follows", async function (assert) {
    const HIDDEN = "Which note is it?";
    const SHEET = "[data-test-sheet]";

    await visit("/fundamentals/notes");
    await waitFor(`${SHEET} svg`);
    await click(checkbox("Circle of fifths"));
    await click(checkbox("By ear"));

    assert.dom("select").doesNotExist("the note can not be chosen");
    assert.dom("main").doesNotIncludeText("Repeats until you skip it");

    for (let answered = 1; answered <= 2; answered++) {
      assert.dom(TITLE).hasText(HIDDEN);
      assert.dom(SHEET).doesNotExist();
      assert.dom("main li").hasText("?");

      // three mistakes light up the key. The lowest key can be the right one.
      for (let key = 48; litKeys().length === 0 && find(TITLE)?.textContent.trim() === HIDDEN;) {
        await controller.press(key);
        await controller.release(key);
        key++;
      }

      for (const key of litKeys()) {
        assert.dom(TITLE).hasText(HIDDEN, "the help does not name the note");
        await controller.press(key);
        await controller.release(key);
      }

      assert.dom("main").includesText(`of ${answered} without a mistake`);
      assert.dom(TITLE).doesNotIncludeText(HIDDEN, "the name shows after the answer");
      assert.dom(SHEET).doesNotExist("the staff stays hidden");

      await waitUntil(() => find(TITLE)?.textContent.trim() === HIDDEN);
    }
  });

  test("notes by ear have stats over time, apart from the ones by name", async function (assert) {
    const stat = (name: string) => `[data-test-note-stats-${name}]`;
    const isFound = () => find(TITLE)?.textContent.trim() !== "Which note is it?";

    localStorage.setItem(
      "midi-keyboard-practice:note-guesses",
      JSON.stringify({
        ear: [{ date: "2026-01-31", notes: { 0: { asked: 4, right: 1, keysAway: 10 } } }],
      }),
    );

    await visit("/fundamentals/notes");
    assert.dom("[data-test-note-stats]").includesText("by name");
    assert.dom(stat("right")).hasText(/^\s*Right\s+–\s+–\s+–\s*$/);

    await click(checkbox("By ear"));
    assert.dom("[data-test-note-stats]").includesText("by ear").includesText("Jan 31");
    assert.dom(stat("right")).hasText(/^\s*Points\s+–\s+–\s+25%\s*$/);
    assert.dom(stat("away")).hasText(/away\s+–\s+–\s+2\.5\s*$/);
    assert.dom(stat("by-note")).hasAria("label", /C: 25%, 1 of 4; C♯: not asked/);

    // below all notes that the drill asks
    await controller.press(21);
    await controller.release(21);
    assert.dom(stat("notes")).hasText(/^\s*Notes\s+–\s+–\s+4\s*$/, "a change now is a hint");

    await controller.press(22);
    await controller.release(22);
    await controller.press(23);
    await controller.release(23);

    const [note = 0] = litKeys();

    await controller.press(note);
    await controller.release(note);
    assert.true(isFound());
    assert.dom(stat("notes")).hasText(/^\s*Notes\s+1\s+1\s+4\s*$/);
    assert.dom(stat("right")).hasText(/^\s*Points\s+0%\s+0%\s+25%\s*$/, "the answer was lit");
    assert.dom(stat("away")).includesText(`${note - 21}.0`, "of the first guess");
    assert.dom(stat("right-chart")).hasAria("label", /Jan 31: 25%, .*: 0%$/);
    assert.dom(stat("away-chart")).hasAria("label", /Jan 31: 2\.5, /);

    await waitUntil(() => !isFound());
    await click(control("button", "Skip"));
    assert.dom(stat("notes")).hasText(/^\s*Notes\s+1\s+1\s+4\s*$/, "skipped without a guess");

    await controller.press(21);
    await click(control("button", "Skip"));
    assert.dom(stat("notes")).hasText(/^\s*Notes\s+2\s+2\s+4\s*$/, "skipped after a wrong guess");

    await visit("/fundamentals/chords");
    assert.dom("[data-test-note-stats]").doesNotExist();

    await visit("/fundamentals/notes");
    await click(checkbox("By ear"));
    assert.dom(stat("notes")).hasText(/^\s*Notes\s+2\s+2\s+4\s*$/, "it is remembered");
  });

  test("a later guess has fewer points by ear, and none by name", async function (assert) {
    const RIGHT = "[data-test-note-stats-right]";
    const findAfter = async (mistakes: number) => {
      for (let i = 0; i < mistakes; i++) {
        await controller.press(21);
        await controller.release(21);
      }

      // the only way for a test to know the note
      await click(checkbox("Show the keys"));

      const [note = 0] = litKeys();

      await click(checkbox("Show the keys"));
      await controller.press(note);
      await controller.release(note);
    };

    await visit("/fundamentals/notes");
    await findAfter(1);
    assert.dom(RIGHT).hasText(/^\s*Right\s+0%\s+0%/);

    await click(checkbox("By ear"));
    await findAfter(1);
    assert.dom(RIGHT).hasText(/^\s*Points\s+50%\s+50%/);

    await waitUntil(() => find(TITLE)?.textContent.trim() === "Which note is it?");
    await findAfter(2);
    assert.dom(RIGHT).hasText(/^\s*Points\s+38%\s+38%/, "the average of 50% and 25%");
  });

  test("a note whose answer is known does not count as a guess", async function (assert) {
    const NOTES = "[data-test-note-stats-notes]";
    const press = async (key: number) => {
      await controller.press(key);
      await controller.release(key);
    };

    await visit("/fundamentals/notes");
    await click(checkbox("Show the keys"));

    const [note = 0] = litKeys();

    await press(note);
    await click(checkbox("Show the keys"));
    await press(note);
    assert.dom("main").includesText("2 of 2 without a mistake");
    assert.dom(NOTES).hasText(/^\s*Notes\s+–\s+–\s+–\s*$/, "it was lit, and then it was a repeat");
  });

  test("it says how many mistakes are left before the answer lights up", async function (assert) {
    const HELP = "[data-test-help]";

    await visit("/fundamentals/notes");

    for (const text of ["after 3 mistakes", "after 2 more mistakes", "after 1 more mistake."]) {
      assert.dom(HELP).includesText(text);
      assert.deepEqual(litKeys(), []);
      await controller.press(21);
      await controller.release(21);
    }

    assert.dom(HELP).includesText("The answer is lit");
    assert.strictEqual(litKeys().length, 1);

    for (const key of litKeys()) await controller.press(key);
    assert.dom(HELP).includesText("after 3 mistakes");

    await click(checkbox("Show the keys"));
    assert.dom(HELP).hasText("");
  });

  test("a white key never covers the black keys", async function (assert) {
    const layerOf = (midi: number) => {
      const key = find(`[data-midi='${midi}']`);

      return key ? Number(getComputedStyle(key).zIndex) : NaN;
    };

    await visit("/fundamentals/notes");
    await click("[data-midi='62']");
    assert.dom("[data-midi='62']").isNotFocused("a click leaves no ring");

    await focus("[data-midi='62']");
    assert.dom("[data-midi='62']").isFocused();
    assert.true(layerOf(62) < layerOf(61), "also with the focus");
  });

  test("random exercises come from all drills", async function (assert) {
    const RANDOM = "Random from all drills";
    const current = () => find("nav [aria-current]")?.textContent.trim();

    await visit("/fundamentals/scales");
    assert.dom(checkbox(RANDOM)).isNotChecked();
    assert.strictEqual(current(), "Scales");

    await click(checkbox(RANDOM));
    assert.dom("select:not([data-test-hand-choice])").doesNotExist("the root is random too");

    const seen = new Set<string | undefined>();

    // the chance to miss a drill is less than one in a million
    for (let i = 0; i < 100 && seen.size < 6; i++) {
      seen.add(current());
      assert.dom("[data-test-task] strong").hasText(`${current()}:`);
      await click(control("button", "Skip"));
    }

    assert.strictEqual(seen.size, 6);

    await click(checkbox("By ear"));

    for (let i = 0; i < 20; i++) {
      assert.notStrictEqual(current(), "Progressions", "only what can be heard");
      await click(control("button", "Skip"));
    }

    await visit("/");
    await visit("/fundamentals/scales");
    assert.dom(checkbox(RANDOM)).isChecked("it is remembered");

    await click(control("nav a", "Scales"));
    assert.dom(checkbox(RANDOM)).isNotChecked("a drill turns it off");
    assert.strictEqual(current(), "Scales");
  });

  test("the circle of fifths adds a sharp or a flat each time", async function (assert) {
    const CIRCLE = "[aria-label='Circle of fifths']";
    const current = () => find(`${CIRCLE} [aria-current]`)?.textContent.trim();
    const playScale = async () => {
      for (let step = 0; step < 15; step++) {
        const [key = 0] = litKeys();

        await controller.press(key);
        await controller.release(key);
      }
    };

    await visit("/fundamentals/scales");
    await click(checkbox("Random from this drill"));
    await click(checkbox("Show the keys"));
    assert.dom(CIRCLE).doesNotExist();

    await click(checkbox("Circle of fifths"));
    assert.dom(checkbox("Random from this drill")).isNotChecked("only one of them is on");
    assert.dom(TITLE).hasText("C major");
    assert.strictEqual(current(), "C");

    await playScale();
    await waitUntil(() => find(TITLE)?.textContent.trim() === "G major");
    assert.strictEqual(current(), "G");

    const titles: (string | undefined)[] = [];

    for (let skipped = 0; skipped < 11; skipped++) {
      await click(control("button", "Skip"));
      titles.push(find(TITLE)?.textContent.trim().replace(" major", ""));
    }

    assert.deepEqual(titles, ["F", "D", "B♭", "A", "E♭", "E", "A♭", "B", "D♭", "F♯", "C"]);

    await click(control(`${CIRCLE} button`, "D♯ / E♭"));
    assert.dom(TITLE).hasText("E♭ major");

    await visit("/fundamentals/chords");
    assert.dom(checkbox("Circle of fifths")).isChecked("it is remembered");

    const chords = [find(TITLE)?.textContent.trim()];

    for (let skipped = 0; skipped < 3; skipped++) {
      await click(control("button", "Skip"));
      chords.push(find(TITLE)?.textContent.trim());
    }

    assert.deepEqual(chords, ["C major", "C minor", "G major", "G minor"]);

    await click(checkbox("Random from this drill"));
    assert.dom(CIRCLE).doesNotExist();
  });

  test("the order of the circle of fifths can be changed", async function (assert) {
    const next = async (count: number) => {
      const titles: (string | undefined)[] = [];

      for (let skipped = 0; skipped < count; skipped++) {
        await click(control("button", "Skip"));
        titles.push(find(TITLE)?.textContent.trim().replace(" major", ""));
      }

      return titles;
    };

    await visit("/fundamentals/scales");
    await click(checkbox("Circle of fifths"));
    assert.dom("select").hasValue("alternate");

    await fillIn("select", "fifths");
    assert.dom(TITLE).hasText("C major", "the exercise stays");
    assert.deepEqual(await next(3), ["G", "D", "A"]);

    await fillIn("select", "fourths");
    assert.deepEqual(await next(5), ["D", "G", "C", "F", "B♭"], "goes on from the current root");

    await visit("/fundamentals/arpeggios");
    assert.dom("select").hasValue("fourths", "it is remembered");
  });

  test("a random exercise is followed by another one, with the same score", async function (assert) {
    await visit("/fundamentals/notes");
    await click(checkbox("Random from all drills"));
    await click(checkbox("Show the keys"));

    for (let answered = 1; answered <= 2; answered++) {
      const title = find(TITLE)?.textContent;

      while (
        !find("main")?.textContent.replaceAll(/\s+/g, " ").includes(`of ${answered} without`)
      ) {
        const keys = litKeys();

        for (const key of keys) await controller.press(key);
        for (const key of keys) await controller.release(key);
      }

      await waitUntil(() => find(TITLE)?.textContent !== title);
    }

    assert.dom("main").includesText("2 of 2 without a mistake");
    assert.dom(checkbox("Show the keys")).isChecked();
  });

  test("a hand shows which finger plays each key", async function (assert) {
    const HAND = "[data-test-hand]";
    const CHOICE = "[data-test-hand-choice]";
    const playing = () =>
      findAll(`${HAND} [data-playing]`).map((finger) => Number(finger.getAttribute("data-finger")));
    /** How far the finger is from the middle of the key */
    const offset = (finger: number, midi: number) => {
      const tip = find(`${HAND} [data-finger='${finger}'] rect`)?.getBoundingClientRect();
      const key = find(`[data-midi='${midi}']`)?.getBoundingClientRect();

      if (!tip || !key) return NaN;

      return Math.abs(tip.left + tip.width / 2 - key.left - key.width / 2);
    };

    await visit("/fundamentals/scales");
    await fillIn("select", "0");
    assert.dom(`${CHOICE} option:checked`).hasText("Hidden", "the default");
    assert.dom(HAND).doesNotExist();

    await fillIn(CHOICE, "right");
    assert.dom(checkbox("Show the keys")).isChecked("the hand needs the keys");
    await waitFor(`${HAND} [data-playing]`);

    const [root = 0] = litKeys();

    assert.deepEqual(playing(), [1]);
    assert.true(offset(1, root) < 1, "the thumb is on the root");
    assert.true(offset(3, root + 4) < 1, "the third finger waits on its key");
    assert.dom(HAND).hasAria("label", /^Right hand: finger 1 on C\d$/);
    assert.dom("main li [aria-label='finger 3']").exists();

    for (const keys of [0, 2, 4]) {
      await controller.press(root + keys);
      await controller.release(root + keys);
    }

    assert.deepEqual(playing(), [1], "the thumb went under");
    assert.true(offset(1, root + 5) < 1);

    await fillIn(CHOICE, "left");
    assert.dom(HAND).hasAria("label", /^Left hand: finger 2 on F\d$/);

    await click(checkbox("Show the keys"));
    assert.dom(HAND).doesNotExist("the fingers give away the keys");

    await visit("/fundamentals/chords");
    assert.dom(CHOICE).hasValue("left", "it is remembered");
    await click(checkbox("Show the keys"));
    await waitFor(`${HAND} [data-playing]`);
    assert.deepEqual(playing(), [1, 3, 5]);

    await visit("/fundamentals/notes");
    await click(checkbox("Show the keys"));
    assert.dom(CHOICE).doesNotExist();
    assert.dom(HAND).doesNotExist();
  });

  const isOn = (text: string) => checkbox(text).checked;
  const urlChoices = () => [...new URL(currentURL(), location.origin).searchParams.keys()].sort();

  for (const [drill, choices] of Object.entries({
    notes: { "Show the keys": "keys", "By ear": "by-ear" },
    intervals: { "Downward too": "extra", "Random from this drill": "random-in-drill" },
    chords: { Inversions: "extra", "Circle of fifths": "circle" },
    scales: { "Whole keyboard": "whole-keyboard", "Key signature": "key-signature" },
    arpeggios: { "Random from all drills": "random", "Show the keys": "keys" },
    progressions: { "Key signature": "key-signature", "Circle of fifths": "circle" },
  })) {
    test(`the URL of ${drill} has its checkboxes`, async function (assert) {
      await visit(`/fundamentals/${drill}`);

      for (const label of Object.keys(choices)) await click(checkbox(label));

      assert.deepEqual(urlChoices(), Object.values(choices).sort());

      const url = currentURL();

      for (const label of Object.keys(choices)) await click(checkbox(label));

      assert.strictEqual(currentURL(), `/fundamentals/${drill}`, "all are off");

      await visit("/");
      await visit(url);

      for (const label of Object.keys(choices)) assert.true(isOn(label), label);

      assert.strictEqual(currentURL(), url);
    });
  }

  test("the next drill keeps only the checkboxes that are remembered", async function (assert) {
    await visit("/fundamentals/chords");
    await click(checkbox("Inversions"));
    await click(checkbox("Circle of fifths"));

    await click(control("nav a", "Intervals"));
    assert.strictEqual(currentURL(), "/fundamentals/intervals?circle=true");
    assert.false(isOn("Downward too"));

    await click(checkbox("Circle of fifths"));
    await click(control("nav a", "Chords"));
    assert.strictEqual(currentURL(), "/fundamentals/chords?extra=true", "its own choice is back");

    for (const drill of ["Chords", "Scales"]) {
      await click(checkbox("Random from all drills"));
      assert.true(urlChoices().includes("random"));
      await click(control("nav a", drill));
      assert.false(urlChoices().includes("random"));
      assert.false(isOn("Random from all drills"));
    }

    await click(checkbox("Key signature"));
    await visit("/");
    await visit("/fundamentals/scales");
    assert.strictEqual(currentURL(), "/fundamentals/scales?key-signature=true");
  });

  test("the URL wins over a remembered checkbox that excludes it", async function (assert) {
    await visit("/fundamentals/scales");
    await click(checkbox("Circle of fifths"));
    await visit("/");
    await visit("/fundamentals/scales?random-in-drill=true");
    assert.true(isOn("Random from this drill"));
    assert.false(isOn("Circle of fifths"));
  });
});
