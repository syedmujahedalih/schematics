import * as z from "zod";

const id = z.string().max(32).regex(/^[a-z][a-z0-9-]*$/);
const text = (limit: number) => z.string().trim().min(1).max(limit);
const node = z.strictObject({
  id,
  label: text(18),
  detail: text(320),
  icon: z.enum([
    "Orchestrator", "Plan", "Build", "Test", "Review", "Deploy", "Monitor",
    "Queue", "Prefill", "Stream", "Evaluate", "Papers", "Web", "Query", "Report"
  ]).optional()
});
const MAX_STEP_TEXT = 220;
const step = z.strictObject({
  text: text(MAX_STEP_TEXT),
  links: z.array(z.array(id).length(2)).min(1).max(12)
    .describe("Directed [from, to] pairs that run concurrently.")
});

const presentation = z.strictObject({
  view: z.enum(["layered", "isometric"]).describe("Choose layered for parallel branches, stages, or hierarchies. Choose isometric to emphasize components and handoffs."),
  layers: z.array(z.array(id).min(1).max(3)).min(2).max(9)
    .describe("Rows in top-to-bottom order, each listing component IDs from left to right. Include every component once."),
  annotations: z.array(z.strictObject({
    node: id,
    caption: text(44),
    emphasis: z.enum(["fixed", "adapted"]).optional(),
    matrices: z.array(z.strictObject({
      label: text(8),
      rows: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
      columns: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
    })).min(1).max(2).optional()
      .describe("Supply matrix shapes when they explain an operation. Use stated dimensions or identify an illustrative size in the narration.")
  })).max(9).optional()
});

export const hubDiagram = z.strictObject({
  title: text(80),
  nodes: z.array(node).min(2).max(9).describe("First node is central, others clockwise from left."),
  steps: z.array(step).min(1).max(40),
  presentation: presentation.optional()
    .describe("Choose the view and meaningful geometry from the question before rendering. Omit for a topology view.")
});

// The layered "stack" layout: storeys of a grid with one column per item, a row of
// chips on the floor under the columns, an optional panel of slots, and components
// placed around it. Columns and slots count from 0; layers count from 1, bottom up.
const column = z.number().int().min(0).max(31);
const span = z.array(column).length(2).describe("Inclusive [first, last] column range.");
const color = z.enum(["amber", "teal", "coral", "blue", "violet", "slate"]);
const paint = z.strictObject({
  cells: span.optional().describe("Columns of the layer strips to paint."),
  layers: z.array(z.number().int().min(1).max(6)).length(2).optional()
    .describe("Inclusive [first, last] layers for cells. Defaults to every layer."),
  base: span.optional().describe("Columns of the floor row to paint."),
  slots: z.array(column).min(1).max(32).optional().describe("Slots of the panel to paint."),
  tags: z.array(text(4)).max(32).optional().describe("Short tag for each painted slot."),
  state: id.describe("A state id from stack.states, or clear to empty the cells.")
});
const stack = z.strictObject({
  layers: z.array(text(14)).min(1).max(6).describe("Layer names from the bottom up."),
  columns: z.number().int().min(1).max(32),
  group: z.number().int().min(1).max(16).optional().describe("Columns per group, drawn with a gap."),
  groupLabel: text(10).optional().describe("Word for a group, numbered from 0 under the floor row."),
  lanes: z.array(text(3)).min(1).max(3).optional().describe("Short names of the parallel strips in each layer."),
  states: z.array(z.strictObject({
    id, label: text(40), color, outline: z.boolean().optional()
  })).min(1).max(6),
  slots: z.number().int().min(1).max(32).optional().describe("Size of the slot panel."),
  start: z.array(paint).max(12).optional().describe("Paint applied before the first step."),
  transcript: id.optional().describe("Component under which each step's say text accumulates.")
});
const stackNode = node.extend({
  place: z.enum(["left", "right", "front", "stack", "cells", "pool"]).optional()
    .describe("Floor side, the layer stack, its cell strips or the slot panel. Defaults to left."),
  layer: z.number().int().min(1).max(6).optional().describe("With place stack, one layer's block."),
  kind: z.enum(["module", "table", "note"]).optional(),
  header: z.array(text(8)).min(1).max(3).optional().describe("Column names for a table.")
});
const stackStep = z.strictObject({
  text: text(MAX_STEP_TEXT),
  links: z.array(z.array(id).min(2).max(3).refine(
    link => link.length === 2 || link[2] === "blocked",
    "A third link item must be blocked."
  )).min(1).max(12)
    .describe("Directed [from, to] pairs that run concurrently. Add \"blocked\" to show a stalled transfer."),
  phase: text(24).optional(),
  paint: z.array(paint).max(12).optional(),
  fill: z.enum(["up", "down"]).optional().describe("Animate this step's cell paint layer by layer."),
  pulse: span.optional().describe("Columns whose cells are read."),
  focus: span.optional().describe("Columns being worked on."),
  enter: span.optional().describe("Columns entering the bottom layer from the floor row."),
  exit: column.optional().describe("Column whose result leaves the top layer."),
  rows: z.record(id, z.array(z.array(text(10)).min(1).max(3)).max(6)).optional()
    .describe("Replacement rows for table components, by id."),
  say: text(24).optional().describe("Text appended under the transcript component.")
});
export const stackDiagram = z.strictObject({
  title: text(80),
  layout: z.literal("stack"),
  stack,
  nodes: z.array(stackNode).min(2).max(12),
  steps: z.array(stackStep).min(1).max(40)
});

export const diagram = z.union([hubDiagram, stackDiagram]);
export type Diagram = z.infer<typeof diagram>;
type Stack = z.infer<typeof stackDiagram>;
type Paint = z.infer<typeof paint>;

export const edit = z.strictObject({
  scene: diagram,
  node: id,
  label: text(18).optional(),
  detail: text(320).optional()
});

export const retry = z.strictObject({
  scene: diagram,
  first: z.number().int().min(1).max(40).describe("First step in a failed round trip, counting from one."),
  last: z.number().int().min(1).max(40).describe("Last step in the round trip, inclusive."),
  retries: z.number().int().min(1).max(5)
});

// Map the portable, editable scene to the indexed geometry the viewer draws.
export function normalize(scene: Diagram) {
  return "layout" in scene ? normalizeStack(scene) : normalizeHub(scene);
}

function normalizeHub(scene: z.infer<typeof hubDiagram>) {
  const indices = new Map(scene.nodes.map((item, index) => [item.id, index]));
  if (indices.size !== scene.nodes.length) throw new Error("Use distinct component IDs.");
  const nodes = scene.nodes.map(({ label, detail, icon }, index) => ({
    label, detail, icon: icon ?? (index === 0 ? "Orchestrator" : "Plan")
  }));
  const { edges, steps: linked } = linkSteps(scene.steps, indices, nodes.length);
  const steps = linked.map(({ text, active }) => ({ text, active }));
  if (!scene.presentation) return { title: scene.title, nodes, edges, steps };

  const { view, layers, annotations = [] } = scene.presentation;
  const order = layers.flat();
  if (order.length !== nodes.length || new Set(order).size !== nodes.length || order.some(id => !indices.has(id))) {
    throw new Error("List every component exactly once in the presentation layers.");
  }
  const annotationIds = annotations.map(annotation => annotation.node);
  if (new Set(annotationIds).size !== annotationIds.length || annotationIds.some(id => !indices.has(id))) {
    throw new Error("Give each presentation annotation a distinct, known component.");
  }
  return {
    title: scene.title, nodes, edges, steps,
    presentation: {
      view,
      layers: layers.map(layer => layer.map(id => indices.get(id)!)),
      annotations: annotations.map(({ node, ...annotation }) => ({ node: indices.get(node)!, ...annotation }))
    }
  };
}


function linkSteps(list: { text: string; links: string[][] }[], indices: Map<string, number>, count: number) {
  const edges: number[][] = [];
  const pairs = new Map<string, number>();
  const steps = list.map(({ text, links }, index) => {
    const blocked: number[] = [];
    const active = links.map(([from, to, state]) => {
      const a = indices.get(from);
      const b = indices.get(to);
      if (a === undefined || b === undefined || a === b) {
        throw new Error(`Step ${index + 1} needs two distinct, known components for each link.`);
      }
      const key = from + ":" + to;
      if (!pairs.has(key)) pairs.set(key, edges.push([a, b]) - 1);
      if (state) blocked.push(pairs.get(key)!);
      return pairs.get(key)!;
    });
    if (active.length !== new Set(active).size) throw new Error(`Duplicate link at step ${index + 1}.`);
    return { text, active, blocked };
  });
  if (new Set(edges.flat()).size !== count) throw new Error("Connect every component.");
  return { edges, steps };
}

// Floor positions available on each side of the stack.
export const FLOOR_SLOTS = { left: 6, right: 4, front: 4 } as const;

function normalizeStack(scene: Stack) {
  const { stack } = scene;
  const indices = new Map(scene.nodes.map((item, index) => [item.id, index]));
  if (indices.size !== scene.nodes.length) throw new Error("Use distinct component IDs.");
  const states = new Map(stack.states.map((item, index) => [item.id, index]));
  if (states.size !== stack.states.length || states.has("clear")) {
    throw new Error("Use distinct state IDs other than clear.");
  }
  const columns = stack.columns, layers = stack.layers.length;
  const range = (pair: number[] | undefined, limit: number, where: string, what = "column") => {
    if (pair && (pair[0] > pair[1] || pair[1] >= limit)) {
      throw new Error(`${where}: use a ${what} range [first, last] within 0 to ${limit - 1}.`);
    }
  };
  const nodes = scene.nodes.map(({ label, detail, icon, place, layer, kind, header }) => ({
    label, detail, icon: icon ?? "Plan", place: place ?? "left",
    ...(layer ? { layer } : {}), kind: kind ?? "module", ...(header ? { header } : {})
  }));
  const counts: Record<string, number> = {};
  const used = new Set<string>();
  nodes.forEach((item, index) => {
    const where = `Component ${scene.nodes[index].id}`;
    counts[item.place] = (counts[item.place] ?? 0) + 1;
    if (item.layer !== undefined && (item.place !== "stack" || item.layer > layers)) {
      throw new Error(`${where}: layer needs place stack and a layer from 1 to ${layers}.`);
    }
    if (item.place === "stack") {
      const key = String(item.layer ?? "all");
      if (used.has(key)) throw new Error(`${where}: each layer, and the whole stack, takes one component.`);
      used.add(key);
    }
    if (item.kind !== "module" && !["left", "right", "front"].includes(item.place)) {
      throw new Error(`${where}: tables and notes go on the floor.`);
    }
    if (item.header && item.kind !== "table") throw new Error(`${where}: header needs kind table.`);
  });
  // The slot panel takes the front's two outer positions.
  const front = counts.pool ? FLOOR_SLOTS.front - 2 : FLOOR_SLOTS.front;
  for (const [place, limit] of Object.entries({ ...FLOOR_SLOTS, front, cells: 1, pool: 1 })) {
    if ((counts[place] ?? 0) > limit) throw new Error(`Place at most ${limit} components on ${place}.`);
  }
  if (!!counts.pool !== !!stack.slots) throw new Error("A slot panel needs stack.slots and one component with place pool.");
  if (stack.groupLabel && !stack.group) throw new Error("groupLabel needs group.");
  const checkPaint = (list: Paint[] | undefined, where: string) => (list ?? []).map(item => {
    const targets = [item.cells, item.base, item.slots].filter(Boolean).length;
    if (targets !== 1) throw new Error(`${where}: each paint needs exactly one of cells, base or slots.`);
    if (item.state !== "clear" && !states.has(item.state)) throw new Error(`${where}: unknown state ${item.state}.`);
    range(item.cells, columns, where);
    range(item.base, columns, where);
    if (item.layers && !item.cells) throw new Error(`${where}: layers go with cells.`);
    range(item.layers?.map(n => n - 1), layers, where, "layer");
    if (item.slots?.some(n => n >= (stack.slots ?? 0))) throw new Error(`${where}: slot outside the panel.`);
    if (item.tags && item.tags.length !== item.slots?.length) throw new Error(`${where}: give one tag per slot.`);
    return { ...item, state: item.state === "clear" ? -1 : states.get(item.state)! };
  });
  const tables = new Set(scene.nodes.filter((item, index) => nodes[index].kind === "table").map(item => item.id));
  if (stack.transcript && !indices.has(stack.transcript)) throw new Error("transcript needs a known component.");
  const { edges, steps } = linkSteps(scene.steps, indices, nodes.length);
  return {
    title: scene.title,
    layout: "stack" as const,
    stack: {
      layers: stack.layers, columns, group: stack.group ?? columns,
      ...(stack.groupLabel ? { groupLabel: stack.groupLabel } : {}),
      lanes: stack.lanes ?? [""], states: stack.states, slots: stack.slots ?? 0,
      start: checkPaint(stack.start, "stack.start"),
      transcript: stack.transcript ? indices.get(stack.transcript)! : -1
    },
    nodes, edges,
    steps: scene.steps.map((item, index) => {
      const where = `Step ${index + 1}`;
      for (const key of ["pulse", "focus", "enter"] as const) range(item[key], columns, where);
      if (item.exit !== undefined && item.exit >= columns) throw new Error(`${where}: exit outside the columns.`);
      const rows = Object.entries(item.rows ?? {}).map(([key, value]) => {
        if (!tables.has(key)) throw new Error(`${where}: rows need a table component, not ${key}.`);
        return [indices.get(key)!, value] as const;
      });
      if (item.say && !stack.transcript) throw new Error(`${where}: say needs stack.transcript.`);
      const { links, rows: _, paint: list, ...rest } = item;
      return {
        ...rest, active: steps[index].active, blocked: steps[index].blocked,
        paint: checkPaint(list, where), rows: Object.fromEntries(rows)
      };
    })
  };
}

export function update({ scene, node, label, detail }: z.infer<typeof edit>): Diagram {
  const target = scene.nodes.find(item => item.id === node);
  if (!target || !(label || detail)) throw new Error("Select an existing node and provide a label or detail.");
  return {
    ...scene,
    nodes: scene.nodes.map(item => item === target
      ? { ...item, label: label ?? item.label, detail: detail ?? item.detail }
      : item)
  };
}

function retryText(original: string, attempt: number): string {
  const message = `Retry ${attempt} · ${original}`;
  if (message.length <= MAX_STEP_TEXT) return message;

  // Zod counts UTF-16 code units. Avoid splitting a surrogate pair at the cutoff.
  const excerpt = message.slice(0, MAX_STEP_TEXT - 1).replace(/[\uD800-\uDBFF]$/, "");
  return excerpt.trimEnd() + "…";
}

export function simulate({ scene, first, last, retries }: z.infer<typeof retry>): Diagram {
  if (first > last || last > scene.steps.length) throw new Error("Select a valid inclusive step range.");
  const range = scene.steps.slice(first - 1, last);
  const added = Array.from({ length: retries }, (_, i) =>
    range.map(step => ({ ...step, text: retryText(step.text, i + 1) }))
  ).flat();
  return diagram.parse({
    ...scene,
    steps: [...scene.steps.slice(0, last), ...added, ...scene.steps.slice(last)]
  });
}
