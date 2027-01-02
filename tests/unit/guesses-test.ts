import { module, test } from "qunit";

import {
  addGuess,
  addRecent,
  averageKeysAway,
  percentRight,
  pointsFor,
  readHistory,
  readRecent,
  tallyOf,
  tallyRecent,
  totalOf,
} from "#app/routes/fundamentals/drill/guesses.ts";
import { setupController } from "#test-helpers/midi.ts";

const answer = (note: number, firstGuess: number) => ({
  note,
  firstGuess,
  points: note === firstGuess ? 1 : 0,
});

module("Unit | guesses", function (hooks) {
  setupController(hooks);

  test("guesses are kept by day and by note, and by ear apart from by name", function (assert) {
    const monday = new Date(2027, 0, 4, 23, 59);
    const tuesday = new Date(2027, 0, 5, 0, 1);

    addGuess("ear", answer(60, 60), monday);
    addGuess("ear", answer(72, 67), monday);
    addGuess("ear", answer(62, 65), monday);
    addGuess("name", answer(60, 61), monday);
    addGuess("ear", answer(60, 60), tuesday);

    const history = readHistory();
    const days = history.ear ?? [];

    assert.deepEqual(
      days.map(({ date }) => date),
      ["2027-01-04", "2027-01-05"],
    );
    assert.deepEqual(days.map(totalOf), [
      { asked: 3, right: 1, keysAway: 8 },
      { asked: 1, right: 1, keysAway: 0 },
    ]);
    assert.deepEqual(days.map(totalOf).map(percentRight), [33, 100]);
    assert.deepEqual(days.map(totalOf).map(averageKeysAway), [2.7, 0]);
    assert.deepEqual(tallyOf(days, 0), { asked: 3, right: 2, keysAway: 5 }, "C, in all octaves");
    assert.strictEqual(tallyOf(days, 1), undefined);
    assert.strictEqual(history.name?.length, 1);
  });

  test("by ear, each wrong guess halves the points", function (assert) {
    const points = (mode: "ear" | "name") => [0, 1, 2].map((wrong) => pointsFor(mode, wrong));

    assert.deepEqual(points("ear"), [1, 0.5, 0.25]);
    assert.deepEqual(points("name"), [1, 0, 0]);
  });

  test("only the last 10 guesses are recent", function (assert) {
    addRecent("name", answer(60, 61));
    addRecent("ear", answer(60, 90));
    for (let i = 0; i < 8; i++) addRecent("ear", answer(60, 60));
    addRecent("ear", answer(60, 57));
    assert.deepEqual(tallyRecent(readRecent().ear ?? []), { asked: 10, right: 8, keysAway: 33 });

    addRecent("ear", answer(60, 62));
    assert.deepEqual(tallyRecent(readRecent().ear ?? []), { asked: 10, right: 8, keysAway: 5 });
    assert.deepEqual(readRecent().name, [{ asked: 1, right: 0, keysAway: 1 }]);

    localStorage.setItem("midi-keyboard-practice:recent-note-guesses", '{"ear":["x"]}');
    assert.deepEqual(readRecent(), {}, "not valid");
  });

  test("saved guesses that are not valid are ignored", function (assert) {
    for (const saved of ['{"ear":[{"date":"2027-01-04","notes":{}}]}', '{"ear":4}', "[1]"]) {
      localStorage.setItem("midi-keyboard-practice:note-guesses", saved);
      assert.deepEqual(readHistory(), {}, saved);
    }
  });
});
