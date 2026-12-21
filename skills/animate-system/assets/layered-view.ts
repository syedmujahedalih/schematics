import {
  BoxGeometry, Color, ConeGeometry, CylinderGeometry, Group, Matrix4, Mesh, MeshBasicMaterial,
  OrthographicCamera, Scene, Vector3, WebGLRenderer, type BufferGeometry
} from "three";
import type { ViewerScene } from "../../../server/render-html.js";

type Presentation = Extract<ViewerScene, {presentation: object}>["presentation"];
type Matrix = NonNullable<Presentation["annotations"][number]["matrices"]>[number];
type Solid = Mesh<BufferGeometry, MeshBasicMaterial | MeshBasicMaterial[]>;
type Tone = "neutral" | "fixed" | "adapted";
type Point = [x: number, y: number];

const palette = {
  light: {
    neutral: ["#c3d9df", "#395f6d"], fixed: ["#bbcee8", "#345f94"],
    adapted: ["#ead0e2", "#8e4169"], line: "#64828d", signal: "#007d65", return: "#964169"
  },
  dark: {
    neutral: ["#415d6d", "#a8d7e6"], fixed: ["#435c80", "#a2c9ff"],
    adapted: ["#754b69", "#f5b3d9"], line: "#658390", signal: "#63f2c2", return: "#eda0cf"
  }
} as const;
const tones = ["neutral", "fixed", "adapted"] as const;
const laneGap = 3.15;
const layerGap = 2.2;

function darkTheme() {
  const theme = document.documentElement.dataset.theme;
  return theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
}

function projectMeshes(
  context: CanvasRenderingContext2D, scene: Scene, camera: OrthographicCamera, width: number, height: number
) {
  // Project the same Three.js meshes in hosts where a WebGL context is unavailable.
  scene.updateMatrixWorld(true);
  const transform = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const faces: { points: Vector3[]; depth: number; material: MeshBasicMaterial }[] = [];
  scene.traverseVisible(object => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Solid;
    const position = mesh.geometry.getAttribute("position");
    const index = mesh.geometry.index;
    const projection = new Matrix4().multiplyMatrices(transform, mesh.matrixWorld);
    const projected = Array.from({length: position.count}, (_, i) =>
      new Vector3(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(projection));
    const groups = Array.isArray(mesh.material)
      ? mesh.geometry.groups : [{start: 0, count: index?.count ?? position.count, materialIndex: 0}];
    for (const {start, count, materialIndex} of groups) {
      const material = Array.isArray(mesh.material) ? mesh.material[materialIndex!] : mesh.material;
      for (let i = start; i + 2 < start + count; i += 3) {
        const vertices = [i, i + 1, i + 2].map(j => projected[index ? index.getX(j) : j]);
        const [a, b, c] = vertices;
        if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) <= 0) continue;
        faces.push({points: vertices, depth: (a.z + b.z + c.z) / 3, material});
      }
    }
  });
  faces.sort((a, b) => b.depth - a.depth);
  context.clearRect(0, 0, width, height);
  for (const {points, material} of faces) {
    context.fillStyle = material.color.getStyle();
    context.globalAlpha = material.opacity;
    context.beginPath();
    for (const point of points) context.lineTo((point.x + 1) * width / 2, (1 - point.y) * height / 2);
    context.closePath();
    context.fill();
  }
  context.globalAlpha = 1;
}

export function mountLayeredDiagram(
  stage: HTMLElement, data: ViewerScene, presentation: Presentation, select: (index: number) => void
) {
  const canvas = stage.querySelector("canvas")!;
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 100);
  camera.position.set(13, 13, 13);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const toward = new Vector3().setFromMatrixColumn(camera.matrixWorld, 2);
  const world = (x: number, y: number, depth = 0) =>
    new Vector3().addScaledVector(right, x).addScaledVector(up, y).addScaledVector(toward, depth);
  const axes = new Vector3(0, 1, 0);
  const box = new BoxGeometry(1, 1, 1);
  const cylinder = new CylinderGeometry(1, 1, 1, 6);
  const arrow = new ConeGeometry(1, 1, 8);
  const materials = new Set<MeshBasicMaterial>();
  const material = () => {
    const value = new MeshBasicMaterial();
    materials.add(value);
    return value;
  };
  const finishes = Object.fromEntries(tones.map(tone => [tone, {
    slab: Array.from({length: 6}, material), plate: Array.from({length: 6}, material), grid: material()
  }])) as Record<Tone, {slab: MeshBasicMaterial[]; plate: MeshBasicMaterial[]; grid: MeshBasicMaterial}>;
  const annotations = new Map(presentation.annotations.map(item => [item.node, item]));
  const nodes: {button: HTMLButtonElement; x: number; y: number; row: number}[] = [];
  const rowCount = presentation.layers.length;
  const columnCount = Math.max(...presentation.layers.map(row => row.length));
  const widthUnits = (columnCount - 1) * laneGap + 4.25;
  const face = new Color();

  function slab(group: Group, width: number, height: number, depth: number, finish: MeshBasicMaterial | MeshBasicMaterial[], y: number) {
    const mesh = new Mesh(box, finish);
    mesh.scale.set(width, height, depth);
    mesh.position.y = y;
    group.add(mesh);
    return mesh;
  }

  function matrixStack(group: Group, matrices: Matrix[], finish: (typeof finishes)[Tone]) {
    for (const [index, matrix] of matrices.entries()) {
      const horizontal = Math.max(-1, Math.min(1, Math.log2(matrix.columns / matrix.rows) / 6));
      const maxSize = matrices.length === 1 ? 1.25 : 1.08;
      const columns = Math.min(matrix.columns, horizontal < -.4 ? 3 : 7);
      const rows = Math.min(matrix.rows, horizontal > .4 ? 3 : 7);
      const width = maxSize * (1 - Math.max(0, -horizontal) * .58);
      const depth = maxSize * (1 - Math.max(0, horizontal) * .58);
      const layer = new Group();
      layer.position.copy(right).multiplyScalar((index - (matrices.length - 1) / 2) * 1.03);
      group.add(layer);
      slab(layer, width, .1, depth, finish.plate, .21);
      for (let col = 1; col < columns; col++) {
        slab(layer, .017, .008, depth, finish.grid, .265).position.x = (col / columns - .5) * width;
      }
      for (let row = 1; row < rows; row++) {
        slab(layer, width, .008, .017, finish.grid, .265).position.z = (row / rows - .5) * depth;
      }
    }
  }

  for (const [row, layer] of presentation.layers.entries()) {
    const labels = document.createElement("div");
    labels.className = "layer";
    for (const [column, index] of layer.entries()) {
      const annotation = annotations.get(index);
      const tone = annotation?.emphasis ?? "neutral";
      const x = (column - (layer.length - 1) / 2) * laneGap;
      const y = ((rowCount - 1) / 2 - row) * layerGap + .26;
      const group = new Group();
      group.position.copy(world(x, y, .38));
      slab(group, 1.83, .16, 1.36, finishes[tone].slab, 0);
      if (annotation?.matrices?.length) {
        matrixStack(group, annotation.matrices, finishes[tone]);
      } else {
        slab(group, 1.61, .055, 1.14, finishes[tone].plate, .105);
      }
      scene.add(group);
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = data.nodes[index].label;
      button.dataset.emphasis = tone;
      if (annotation) {
        const caption = document.createElement("small");
        caption.textContent = annotation.caption;
        button.append(caption);
      }
      if (annotation?.matrices) {
        const dimensions = document.createElement("small");
        dimensions.textContent = annotation.matrices
          .map(matrix => `${matrix.label} ${matrix.rows}×${matrix.columns}`).join(" · ");
        button.append(dimensions);
      }
      button.onclick = () => select(index);
      nodes[index] = {button, x, y, row};
      labels.append(button);
    }
    stage.append(labels);
  }

  function edgeMesh(from: Vector3, to: Vector3, geometry: BufferGeometry, radius: number, finish: MeshBasicMaterial) {
    const delta = to.clone().sub(from);
    const length = delta.length();
    if (length < .001) return;
    const mesh = new Mesh(geometry, finish);
    mesh.scale.set(radius, length, radius);
    mesh.quaternion.setFromUnitVectors(axes, delta.normalize());
    mesh.position.copy(from).lerp(to, .5);
    scene.add(mesh);
  }

  const edges = data.edges.map(([source, target], index) => {
    const a = nodes[source];
    const b = nodes[target];
    const backwards = a.row > b.row;
    const finish = material();
    finish.transparent = true;
    finish.depthWrite = false;
    let route: Point[];
    if (a.row === b.row) {
      const direction = Math.sign(b.x - a.x);
      route = [[a.x + 1.03 * direction, a.y], [b.x - 1.03 * direction, b.y]];
    } else if (b.row === a.row + 1) {
      const fromY = a.y - 1;
      const toY = b.y + .5;
      const turn = (fromY + toY) / 2;
      const targetX = b.x + Math.max(-.26, Math.min(.26, a.x - b.x));
      route = [[a.x, fromY], [a.x, turn], [targetX, turn], [targetX, toY]];
    } else {
      const rail = widthUnits / 2 - .25 - index % 3 * .12;
      route = [[a.x + 1.03, a.y], [rail, a.y], [rail, b.y], [b.x + 1.03, b.y]];
    }
    const path = route.map(([x, y]) => world(x, y, -.28));
    for (let segment = 1; segment < path.length; segment++) {
      const start = path[segment - 1];
      const end = path[segment];
      if (!backwards) edgeMesh(start, end, cylinder, .024, finish);
      else {
        const pieces = Math.min(18, Math.max(1, Math.ceil(start.distanceTo(end) / .21)));
        for (let piece = 0; piece < pieces; piece++) {
          edgeMesh(start.clone().lerp(end, piece / pieces),
            start.clone().lerp(end, (piece + .61) / pieces), cylinder, .022, finish);
        }
      }
    }
    const tip = path[path.length - 1];
    const previous = path[path.length - 2];
    if (previous.distanceTo(tip) > .05) {
      const start = tip.clone().lerp(previous, Math.min(1, .18 / previous.distanceTo(tip)));
      edgeMesh(start, tip, arrow, .084, finish);
    }
    return {finish, backwards};
  });

  let initialized = false;
  let renderer: WebGLRenderer | undefined;
  let software: HTMLCanvasElement | undefined;
  let active = new Set<number>();
  let previousTheme: boolean | undefined;

  function getSoftwareCanvas() {
    if (!software) {
      software = document.createElement("canvas");
      software.setAttribute("aria-hidden", "true");
      stage.prepend(software);
    }
    return software;
  }

  function draw() {
    if (stage.hidden || !stage.clientWidth) return;
    const width = stage.clientWidth;
    const scale = Math.min(69, width / widthUnits);
    const maxLabelWidth = Math.min(laneGap * scale - 6, 176);
    let bottomLabelHeight = 0;
    for (const node of nodes) {
      node.button.style.maxWidth = `${maxLabelWidth}px`;
      if (node.row === rowCount - 1) bottomLabelHeight = Math.max(bottomLabelHeight, node.button.offsetHeight);
    }
    const labelDepth = ((rowCount - 1) / 2 * layerGap + .21) * scale;
    const height = Math.ceil(Math.max((rowCount * layerGap + .18) * scale, 2 * (labelDepth + bottomLabelHeight + 6)));
    if (stage.style.height !== `${height}px`) stage.style.height = `${height}px`;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    camera.left = -width / (2 * scale);
    camera.right = -camera.left;
    camera.top = height / (2 * scale);
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();

    const dark = darkTheme();
    const colors = palette[dark ? "dark" : "light"];
    if (previousTheme !== dark) {
      for (const tone of tones) {
        const [body, ink] = colors[tone];
        const finish = finishes[tone];
        finish.slab.forEach((side, index) => side.color.copy(face.set(body).multiplyScalar([.64,.7,.94,.5,.8,.74][index])));
        finish.plate.forEach((side, index) => side.color.copy(face.set(ink).multiplyScalar([.65,.72,1,.5,.82,.75][index])));
        finish.grid.color.copy(face.set(body));
      }
      previousTheme = dark;
    }
    for (const [index, edge] of edges.entries()) {
      const shown = active.has(index);
      edge.finish.color.set(shown ? (edge.backwards ? colors.return : colors.signal) : colors.line);
      edge.finish.opacity = shown ? 1 : .24;
    }

    for (const node of nodes) {
      const label = world(node.x, node.y - .47).project(camera);
      node.button.style.left = `${(label.x + 1) * width / 2}px`;
      node.button.style.top = `${(1 - label.y) * height / 2}px`;
    }

    if (!initialized) {
      initialized = true;
      try {
        const context = canvas.getContext("webgl2", {antialias:true, alpha:true, preserveDrawingBuffer:true});
        if (context) renderer = new WebGLRenderer({canvas, context, alpha:true, antialias:true});
      } catch {
        // Some hosts expose WebGL2 but block GPU initialization.
      }
    }
    if (renderer && !renderer.getContext().isContextLost()) {
      canvas.hidden = false;
      if (software) software.hidden = true;
      renderer.setPixelRatio(dpr);
      renderer.setSize(width, height, false);
      renderer.render(scene, camera);
    } else {
      canvas.hidden = true;
      const surface = getSoftwareCanvas();
      surface.hidden = false;
      surface.width = Math.round(width * dpr);
      surface.height = Math.round(height * dpr);
      const context = surface.getContext("2d");
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      projectMeshes(context, scene, camera, width, height);
    }
  }

  function onContextLost(event: Event) {
    event.preventDefault();
    draw();
  }

  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", draw);
  const observer = new ResizeObserver(draw);
  observer.observe(stage);
  return {
    draw,
    sync(edgeIndices: number[], tracing: boolean, selection: number) {
      active = new Set(tracing ? edgeIndices : []);
      const activeNodes = new Set([...active].flatMap(index => data.edges[index]));
      nodes.forEach(({button}, index) => {
        button.classList.toggle("active", activeNodes.has(index));
        button.setAttribute("aria-pressed", String(index === selection));
      });
      draw();
    },
    dispose() {
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", draw);
      renderer?.dispose();
      for (const geometry of [box, cylinder, arrow]) geometry.dispose();
      materials.forEach(finish => finish.dispose());
      stage.querySelectorAll(".layer").forEach(layer => layer.remove());
      software?.remove();
      canvas.hidden = false;
    }
  };
}
