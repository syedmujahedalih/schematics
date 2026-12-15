import { z } from "zod";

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

export const diagram = z.strictObject({
  title: text(80),
  nodes: z.array(node).min(2).max(9).describe("First node is central, others clockwise from left."),
  steps: z.array(step).min(1).max(40)
});
export type Diagram = z.infer<typeof diagram>;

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

// Map the portable, editable scene to the same indexed geometry used by render.py.
export function normalize(scene: Diagram) {
  const indices = new Map(scene.nodes.map((item, index) => [item.id, index]));
  if (indices.size !== scene.nodes.length) throw new Error("Use distinct component IDs.");
  const nodes = scene.nodes.map(({ label, detail, icon }, index) => ({
    label, detail, icon: icon ?? (index === 0 ? "Orchestrator" : "Plan")
  }));
  const edges: number[][] = [];
  const pairs = new Map<string, number>();
  const steps = scene.steps.map(({ text, links }, index) => {
    const active = links.map(([from, to]) => {
      const a = indices.get(from);
      const b = indices.get(to);
      if (a === undefined || b === undefined || a === b) {
        throw new Error(`Step ${index + 1} needs two distinct, known components for each link.`);
      }
      const key = from + ":" + to;
      if (!pairs.has(key)) pairs.set(key, edges.push([a, b]) - 1);
      return pairs.get(key)!;
    });
    if (active.length !== new Set(active).size) throw new Error(`Duplicate link at step ${index + 1}.`);
    return { text, active };
  });
  if (new Set(edges.flat()).size !== nodes.length) throw new Error("Connect every component.");
  return { title: scene.title, nodes, edges, steps };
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
