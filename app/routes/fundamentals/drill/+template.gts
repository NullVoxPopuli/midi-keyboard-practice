import { pageTitle } from "ember-page-title";

import { DrillPage } from "./drill-page.gts";

import type DrillController from "./+controller.ts";
import type { Drill } from "./drills.ts";
import type { TOC } from "@ember/component/template-only";

// A page keeps the choices and the score of one drill, so another drill gets a new page.
const only = (drill: Drill | undefined) => (drill ? [drill] : []);

<template>
  {{#each (only @model) key="id" as |drill|}}
    {{pageTitle drill.name}}

    <DrillPage @drill={{drill}} @choices={{@controller}} />
  {{/each}}
</template> satisfies TOC<{ Args: { model: Drill | undefined; controller: DrillController } }>;
