import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import type { ForceGraphMethods } from "react-force-graph-3d";
import { MultiDirectedGraph } from "graphology";
import Sigma from "sigma";
import {
  clusterPositions,
  colour,
  escapeMarkup,
  positions,
  fitGalaxyCamera,
} from "./model";
import type { CodeEdge, CodeNode, ViewState } from "./model";
import {
  availableGraphRect,
  displayNodeLabel,
  fitGraphCamera,
} from "./framing2d";
import type { DockedPanel } from "./framing2d";
const ForceGraph3D = lazy(() => import("./GalaxyCanvas"));
class GraphicsBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p className="canvas-note" role="alert">
        3D graphics are unavailable on this device. Switch to a 2D view or
        navigate with the entity list.
      </p>
    ) : (
      this.props.children
    );
  }
}
interface Props {
  nodes: CodeNode[];
  edges: CodeEdge[];
  state: ViewState;
  impact: Set<string>;
  onSelect: (id: string) => void;
  onCadence: (cadence: number) => void;
  communities: Map<string, string[]>;
}
export default function GraphCanvas({
  nodes,
  edges,
  state,
  impact,
  onSelect,
  onCadence,
  communities,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const galaxy = useRef<ForceGraphMethods | undefined>(undefined);
  const [galaxyReady, setGalaxyReady] = useState(false);
  const pickSphere = useRef<((x: number, y: number) => string | null) | null>(
    null,
  );
  const pointerGesture = useRef<{
    id: number;
    x: number;
    y: number;
    moved: number;
  } | null>(null);
  const handledPointer = useRef(-1);
  const renderer2D = useRef<Sigma | null>(null);
  const graph2D = useRef<MultiDirectedGraph | null>(null);
  const selectHandler = useRef(onSelect);
  const previousGraphKey = useRef("");
  const fitted2D = useRef<{ projection: string; area: string } | null>(null);
  const appliedPresentation = useRef<{
    renderer: Sigma;
    selected: string | null;
    theme: string;
    density: number;
    impact: Set<string>;
  } | null>(null);
  const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  const edgeById = useMemo(() => new Map(edges.map((edge) => [edge.id, edge])), [edges]);
  const nodeByIdRef = useRef(nodeById);
  const edgeByIdRef = useRef(edgeById);
  const presentation = useRef({ state, impact, nodeCount: nodes.length });
  nodeByIdRef.current = nodeById;
  edgeByIdRef.current = edgeById;
  presentation.current = { state, impact, nodeCount: nodes.length };
  const camera = useRef<{
    x: number;
    y: number;
    angle: number;
    ratio: number;
  } | null>(null);
  const [size, setSize] = useState({ width: innerWidth, height: innerHeight });
  const [error, setError] = useState("");
  const nodeKey = useMemo(
    () =>
      nodes
        .map((n) => `${n.id}:${n.label}:${n.kind}`)
        .sort()
        .join("\u0000"),
    [nodes],
  );
  const edgeKey = useMemo(
    () =>
      edges
        .map((e) => e.id)
        .sort()
        .join("\u0000"),
    [edges],
  );
  const isGalaxy = state.mode === "Galaxy";
  const layoutKey =
    state.mode === "Cluster"
      ? `cluster:${nodes
          .map((n) => `${n.id}:${communities.get(n.id)?.join(",") ?? ""}`)
          .sort()
          .join("|")}`
      : "radial";
  const layout = useMemo(
    () =>
      state.mode === "Cluster"
        ? clusterPositions(nodes, communities)
        : positions(nodes),
    [nodeKey, layoutKey],
  );
  const data3D = useMemo(
    () => ({
      nodes: nodes.map((n) => ({
        id: n.id,
        name: n.label,
        kind: n.kind,
        ...layout.get(n.id),
        fx: layout.get(n.id)!.x,
        fy: layout.get(n.id)!.y,
        fz: layout.get(n.id)!.z,
      })),
      links: edges.map((e) => ({ source: e.source, target: e.target })),
    }),
    [nodeKey, edgeKey, layoutKey],
  );
  useEffect(() => {
    if (!isGalaxy) return;
    let active = true;
    // Keep Three.js lazy for 2D-only sessions.
    void import("./picking").then(({ createSpherePicker }) => {
      if (active)
        pickSphere.current = createSpherePicker(
          () => galaxy.current,
          data3D.nodes,
          5,
        );
    });
    return () => {
      active = false;
      pickSphere.current = null;
      pointerGesture.current = null;
    };
  }, [isGalaxy, data3D]);
  useEffect(() => {
    selectHandler.current = onSelect;
  }, [onSelect]);
  const frameGalaxy = useCallback(() => {
    const current = galaxy.current;
    if (!current) return;
    const position = state.selected ? layout.get(state.selected) : null;
    if (position)
      current.cameraPosition(
        { x: position.x + 80, y: position.y + 40, z: position.z + 140 },
        position,
        0,
      );
    else {
      const camera = current.camera();
      const fov =
        "fov" in camera && typeof camera.fov === "number" ? camera.fov : 50;
      const fitted = fitGalaxyCamera(
        layout.values(),
        size.width / size.height,
        fov,
      );
      if (fitted) current.cameraPosition(fitted.position, fitted.target, 0);
    }
  }, [state.selected, layout, size.width, size.height]);
  useEffect(() => {
    if (!isGalaxy || !galaxyReady) return;
    const frame = requestAnimationFrame(frameGalaxy);
    return () => cancelAnimationFrame(frame);
  }, [isGalaxy, galaxyReady, frameGalaxy]);
  useEffect(() => {
    if (!isGalaxy) return;
    let frame = 0,
      started = 0,
      count = 0,
      cancelled = false;
    const sample = (time: number) => {
      if (cancelled) return;
      if (!started) started = time;
      count++;
      if (time - started >= 3000 && count >= 30) {
        onCadence(((count - 1) * 1000) / (time - started));
        return;
      }
      frame = requestAnimationFrame(sample);
    };
    frame = requestAnimationFrame(sample);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [isGalaxy, nodeKey, onCadence]);
  useEffect(() => {
    const resize = () => setSize({ width: innerWidth, height: innerHeight });
    addEventListener("resize", resize);
    return () => removeEventListener("resize", resize);
  }, []);
  useEffect(() => {
    if (isGalaxy || !host.current) return;
    const graph = new MultiDirectedGraph();
    for (const n of nodes)
      graph.addNode(n.id, {
        label: displayNodeLabel(n.label),
        ...layout.get(n.id),
        size: n.id === state.selected ? 10 : n.kind === "cluster" ? 8 : 5,
        color:
          n.id === state.selected
            ? "#f4d58e"
            : impact.has(n.id)
              ? "#df9b6c"
              : colour(n, state.theme),
        labelColor: state.theme === "dark" ? "#e4edf4" : "#1c3142",
        labelSize: 12,
        labelFont: "Segoe UI",
        labelVisibility:
          n.id === state.selected || nodes.length <= 24 ? "visible" : "auto",
      });
    for (const e of edges)
      graph.addDirectedEdgeWithKey(e.id, e.source, e.target, {
        size: 1,
        color:
          e.evidence.kind === "inferred"
            ? "#8b7952"
            : state.theme === "dark"
              ? "#415366"
              : "#8b9ba9",
      });
    let renderer: Sigma | undefined;
    try {
      renderer = new Sigma(graph, host.current, {
        settings: {
          // Radii and edge widths share the framing margins' screen units.
          // In layout units, a two-node fit expands a radius of 10 to hundreds of pixels.
          itemSizesReference: "screen",
          renderEdgeLabels: false,
          labelDensity:
            nodes.length <= 24 || state.density < 500 ? 1 : 0.15,
          labelRenderedSizeThreshold: nodes.length <= 24 ? 0 : 6,
          allowInvalidContainer: true,
        },
        nodeReducer: (id, attributes) => {
          const current = presentation.current;
          const node = nodeByIdRef.current.get(id);
          if (!node) return attributes;
          return {
            ...attributes,
            label: displayNodeLabel(node.label),
            // Sigma 4.0.6 masks the low alpha bit in packed colors, so opaque
            // fills need this correction before blending with the graph below.
            opacity: 255 / 254,
            size:
              id === current.state.selected
                ? 10
                : node.kind === "cluster"
                  ? 8
                  : 5,
            color:
              id === current.state.selected
                ? "#f4d58e"
                : current.impact.has(id)
                  ? "#df9b6c"
                  : colour(node, current.state.theme),
            labelColor:
              current.state.theme === "dark" ? "#e4edf4" : "#1c3142",
            labelVisibility:
              id === current.state.selected || current.nodeCount <= 24
                ? "visible"
                : "auto",
          };
        },
        edgeReducer: (id, attributes) => {
          const current = presentation.current;
          return {
            ...attributes,
            color:
              edgeByIdRef.current.get(id)?.evidence.kind === "inferred"
                ? "#8b7952"
                : current.state.theme === "dark"
                  ? "#415366"
                  : "#8b9ba9",
          };
        },
      });
      renderer.on("clickNode", ({ node }) => selectHandler.current(node));
      if (
        camera.current &&
        previousGraphKey.current === `${nodeKey}|${edgeKey}|${layoutKey}`
      )
        renderer.getCamera().setState(camera.current);
      previousGraphKey.current = `${nodeKey}|${edgeKey}|${layoutKey}`;
      renderer2D.current = renderer;
      graph2D.current = graph;
      // Construction already supplied these presentation attributes. Reapplying
      // four settings here would repeatedly rebuild Sigma's entire index.
      appliedPresentation.current = {
        renderer,
        selected: state.selected,
        theme: state.theme,
        density: state.density,
        impact,
      };
      setError("");
    } catch (e) {
      setError(
        `Graphics unavailable: ${e instanceof Error ? e.message : String(e)}. Use the entity list to navigate.`,
      );
    }
    return () => {
      if (renderer) {
        camera.current = renderer.getCamera().getState();
        renderer.kill();
      }
      renderer2D.current = null;
      graph2D.current = null;
      appliedPresentation.current = null;
    };
  }, [nodeKey, edgeKey, isGalaxy, layoutKey]);
  useEffect(() => {
    if (isGalaxy || !host.current) return;
    const element = host.current,
      main = element.closest("main");
    if (!main) return;
    let frame = 0,
      disposed = false;
    const observed = new WeakSet<Element>();
    const docks: [string, DockedPanel["dock"]][] = [
      [".left-island", "left"],
      [".detail", "right"],
      [".titlebar", "top"],
      [".modes", "top"],
      [".controls", "bottom"],
      [".graph-caption", "bottom"],
      [".restore", "top"],
    ];
    const projectionKey = `${nodeKey}|${edgeKey}|${layoutKey}`;
    const fit = () => {
      frame = 0;
      if (disposed) return;
      const renderer = renderer2D.current;
      if (!renderer) return;
      const bounds = element.getBoundingClientRect(),
        panels: DockedPanel[] = [];
      for (const [selector, dock] of docks)
        for (const panel of main.querySelectorAll(selector)) {
          if (!observed.has(panel)) {
            resize.observe(panel);
            observed.add(panel);
          }
          const r = panel.getBoundingClientRect();
          if (r.width && r.height)
            panels.push({
              dock,
              rect: {
                left: r.left - bounds.left,
                top: r.top - bounds.top,
                right: r.right - bounds.left,
                bottom: r.bottom - bounds.top,
              },
            });
        }
      const rect = availableGraphRect(bounds.width, bounds.height, panels);
      if (!rect) return;
      const area = JSON.stringify(rect);
      if (
        fitted2D.current?.projection === projectionKey &&
        fitted2D.current.area === area
      )
        return;
      renderer.resize();
      const camera = renderer.getCamera(),
        state = camera.getState();
      const text = document.createElement("canvas").getContext("2d");
      if (text) text.font = "normal 12px Segoe UI";
      const labelWidth =
        nodes.length <= 24
          ? Math.max(
              0,
              ...nodes.map(
                (node) =>
                  text?.measureText(displayNodeLabel(node.label)).width ??
                  Array.from(displayNodeLabel(node.label)).length * 12,
              ),
            )
          : 0;
      const fitted = fitGraphCamera(
        layout.values(),
        rect,
        state,
        {
          project: (point, current) =>
            renderer.graphToViewport(point, { cameraState: current }),
          framed: (point, current) =>
            renderer.viewportToFramedGraph(point, { cameraState: current }),
        },
        labelWidth,
      );
      if (fitted) {
        camera.setState(fitted);
        fitted2D.current = { projection: projectionKey, area };
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    const mutations = new MutationObserver(schedule);
    mutations.observe(main, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden"],
    });
    schedule();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [nodeKey, edgeKey, layoutKey, isGalaxy, layout]);
  useEffect(() => {
    const renderer = renderer2D.current,
      graph = graph2D.current;
    if (!renderer || !graph) return;
    const applied = appliedPresentation.current;
    if (
      applied?.renderer === renderer &&
      applied.selected === state.selected &&
      applied.theme === state.theme &&
      applied.density === state.density &&
      applied.impact === impact
    )
      return;
    // Batch presentation changes. Canonical graph facts and GPU contexts stay
    // intact; selection/highlighting does not reconstruct a renderer.
    renderer.setSettings({
      labelDensity: nodes.length <= 24 || state.density < 500 ? 1 : 0.15,
      labelRenderedSizeThreshold: nodes.length <= 24 ? 0 : 6,
    });
    renderer.refresh({ skipIndexation: true });
    appliedPresentation.current = {
      renderer,
      selected: state.selected,
      theme: state.theme,
      density: state.density,
      impact,
    };
  }, [
    nodeKey,
    edgeKey,
    layoutKey,
    isGalaxy,
    state.selected,
    state.theme,
    state.density,
    impact,
  ]);
  return (
    <div
      className="canvas-shell"
      aria-label={`${state.mode} graph`}
      data-testid="graph-canvas"
      data-mode={state.mode}
      data-nodes={nodes.length}
      data-cap={state.galaxyCap}
      data-level={state.level}
      data-layout={state.mode === "Cluster" ? "community" : "radial"}
      onPointerDownCapture={(event) => {
        if (
          !isGalaxy ||
          event.button !== 0 ||
          !(event.target instanceof HTMLCanvasElement)
        )
          return;
        pointerGesture.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          moved: 0,
        };
      }}
      onPointerMoveCapture={(event) => {
        const gesture = pointerGesture.current;
        if (gesture?.id === event.pointerId)
          gesture.moved = Math.max(
            gesture.moved,
            Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y),
          );
      }}
      onPointerCancelCapture={() => {
        pointerGesture.current = null;
      }}
      onPointerUpCapture={(event) => {
        const gesture = pointerGesture.current;
        pointerGesture.current = null;
        if (!gesture || gesture.id !== event.pointerId || event.button !== 0)
          return;
        const moved = Math.max(
          gesture.moved,
          Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y),
        );
        if (moved > 4) return; // Orbit/pan gestures must never select a sphere.
        const id = pickSphere.current?.(event.clientX, event.clientY);
        if (id) {
          handledPointer.current = event.timeStamp;
          selectHandler.current(id);
        }
      }}
    >
      {state.mode === "Galaxy" ? (
        <GraphicsBoundary>
          <Suspense
            fallback={<p className="canvas-note">Loading 3D renderer…</p>}
          >
            <ForceGraph3D
              graphRef={galaxy}
              onReady={setGalaxyReady}
              width={size.width}
              height={size.height}
              graphData={data3D}
              backgroundColor={state.theme === "dark" ? "#181b1e" : "#fafaf9"}
              nodeLabel={(node) => escapeMarkup(String(node.name))}
              nodeColor={(node) =>
                node.id === state.selected
                  ? "#f4d58e"
                  : impact.has(String(node.id))
                    ? "#df9b6c"
                    : colour(
                        { kind: String(node.kind) } as CodeNode,
                        state.theme,
                      )
              }
              nodeRelSize={5}
              nodeVal={1}
              linkColor={() => (state.theme === "dark" ? "#50657b" : "#92a1af")}
              linkOpacity={0.55}
              showNavInfo={false}
              enableNodeDrag={false}
              cooldownTicks={0}
              onEngineStop={frameGalaxy}
              onNodeClick={(node, event) => {
                if (event.timeStamp !== handledPointer.current)
                  selectHandler.current(String(node.id));
              }}
            />
          </Suspense>
        </GraphicsBoundary>
      ) : (
        <div ref={host} className="graph-2d" data-testid="sigma-canvas" />
      )}
      {error && state.mode !== "Galaxy" && (
        <p className="canvas-note" role="alert">
          {error}
        </p>
      )}
      <div className="graph-caption">
        {state.mode === "Cluster"
          ? state.locale === "zh"
            ? "结构集群布局 · 最近的已记录成员关系 · 未分配节点保持未分配"
            : "Structural community layout · nearest recorded memberships · unassigned stays unassigned"
          : state.mode === "Galaxy"
            ? state.locale === "zh" ? "拖动旋转 · 滚轮缩放" : "Drag to rotate · Scroll to zoom"
            : state.locale === "zh" ? "拖动平移 · 滚轮缩放 · 选择节点" : "Drag to pan · Scroll to zoom · Select a node"}
      </div>
    </div>
  );
}
