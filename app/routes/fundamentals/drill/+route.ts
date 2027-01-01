import Route from "@ember/routing/route";
import { service } from "@ember/service";

import { DRILLS } from "./drills.ts";

import type DrillController from "./+controller.ts";
import type { Drill } from "./drills.ts";
import type RouterService from "@ember/routing/router-service";
import type Transition from "@ember/routing/transition";

export default class DrillRoute extends Route {
  @service declare router: RouterService;

  // a checkbox is no page to go back to
  queryParams = {
    isRandom: { replace: true },
    isRandomInDrill: { replace: true },
    isCircle: { replace: true },
    isWholeKeyboard: { replace: true },
    hasExtra: { replace: true },
    showsKeys: { replace: true },
    showsKeySignature: { replace: true },
    isByEar: { replace: true },
  };

  model({ drill_id }: { drill_id: string }) {
    const drill = DRILLS.find((candidate) => candidate.id === drill_id);

    if (!drill) this.router.replaceWith("fundamentals");

    return drill;
  }

  setupController(controller: DrillController, drill: Drill | undefined, transition: Transition) {
    super.setupController(controller, drill, transition);
    controller.restore();

    // when the app opens at a URL, Ember does not write to it, and what is remembered would be missing
    if (!transition.urlMethod) transition.method("replace");
  }
}
