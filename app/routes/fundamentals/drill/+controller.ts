import { tracked } from "@glimmer/tracking";
import Controller from "@ember/controller";

import { readSetting, writeSetting } from "#utils/storage.ts";

/** The checkboxes that stay on for the next drill, and for the next visit */
const REMEMBERED = {
  isRandom: "random-fundamentals",
  isRandomInDrill: "random-in-drill",
  isCircle: "circle-of-fifths",
  isWholeKeyboard: "whole-keyboard",
  showsKeySignature: "key-signature",
} as const;

type Remembered = keyof typeof REMEMBERED;

const isBoolean = (value: unknown) => typeof value === "boolean";

/** Each drill has its own value */
const own = (as: string) => ({ as, type: "boolean" as const, scope: "model" });
/** All drills have the same value */
const shared = (as: string) => ({ as, type: "boolean" as const, scope: "controller" });

/** The checkboxes of a drill. They are in the URL, so that a reload keeps them. */
export default class DrillController extends Controller {
  queryParams = [
    {
      isRandom: shared("random"),
      isRandomInDrill: shared("random-in-drill"),
      isCircle: shared("circle"),
      isWholeKeyboard: shared("whole-keyboard"),
      showsKeySignature: shared("key-signature"),
      hasExtra: own("extra"),
      showsKeys: own("keys"),
      isByEar: own("by-ear"),
    },
  ];

  @tracked isRandom = false;
  @tracked isRandomInDrill = false;
  @tracked isCircle = false;
  @tracked isWholeKeyboard = false;
  @tracked hasExtra = false;
  @tracked showsKeys = false;
  @tracked showsKeySignature = false;
  @tracked isByEar = false;

  remember(name: Remembered, isOn: boolean) {
    this[name] = isOn;
    writeSetting(REMEMBERED[name], isOn);
  }

  #recall(name: Remembered) {
    this[name] ||= readSetting(REMEMBERED[name], false, isBoolean);
  }

  /** Adds what is remembered to what the URL turned on */
  restore() {
    this.#recall("isRandom");
    this.#recall("isWholeKeyboard");
    this.#recall("showsKeySignature");

    // only one of these two can be on, and the one in the URL wins
    if (!this.isRandomInDrill) this.#recall("isCircle");
    if (this.isCircle) this.isRandomInDrill = false;
    else this.#recall("isRandomInDrill");
  }
}
