import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Image as ImageIcon, Layers, Maximize2, MousePointerClick } from "lucide-react";
import {
  boxCorners,
  boxHandles,
  HANDLE_AXES,
  handleCursor,
  hitBox,
  itemBox,
  resizeFromHandle,
} from "../../../lib/livery-canvas-transform.js";
import "./LiveryCanvas.css";

const MIN_SCALE = 0.02;
const MAX_SCALE = 8;
const HANDLE_PX = 7;
const EDGE_HANDLE_PX = 6;
const ROTATE_GAP_PX = 26;
const CLICK_SLOP_PX = 4;

function hitItem(items, sheet, point) {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.hidden || item.locked || item.kind === "fill") continue;
    if (hitBox(itemBox(item, sheet), point)) return item;
  }
  return null;
}

function Selection({ item, sheet, scale }) {
  if (item.kind === "fill") return null;
  const box = itemBox(item, sheet);
  const locked = item.uvTransform.lockAspect !== false;
  const corners = boxCorners(box);
  const { corners: cornerHandles, edges: edgeHandles, topMid, rotate } = boxHandles(box, {
    lockAspect: locked,
    rotateGap: ROTATE_GAP_PX / scale,
  });
  const r = HANDLE_PX / scale;
  const er = EDGE_HANDLE_PX / scale;
  const stroke = 1.5 / scale;
  return (
    <g className={`lv-cv-selection ${item.locked ? "is-locked" : ""}`} style={{ "--lv-cv-stroke": `${stroke}px` }}>
      <polygon points={corners.map((corner) => `${corner.x},${corner.y}`).join(" ")} />
      {item.locked ? null : (
        <>
          <line x1={topMid.x} y1={topMid.y} x2={rotate.x} y2={rotate.y} />
          <circle className="lv-cv-handle" data-handle="rotate" cx={rotate.x} cy={rotate.y} r={r} />
          {edgeHandles.map((h) => (
            <rect
              key={h.id}
              className="lv-cv-handle is-edge"
              data-handle={h.id}
              x={h.x - er}
              y={h.y - er}
              width={er * 2}
              height={er * 2}
              style={{ cursor: handleCursor(h.id, box) }}
            />
          ))}
          {cornerHandles.map((h) => (
            <rect
              key={h.id}
              className="lv-cv-handle"
              data-handle={h.id}
              x={h.x - r}
              y={h.y - r}
              width={r * 2}
              height={r * 2}
              style={{ cursor: handleCursor(h.id, box) }}
            />
          ))}
        </>
      )}
    </g>
  );
}

function SheetView({ canvas }) {
  const hostRef = useRef(null);
  const imageHostRef = useRef(null);
  const guideRef = useRef(null);
  const overlayRef = useRef(null);
  const outlineRef = useRef(null);
  const dragRef = useRef(null);
  const hoverFrame = useRef(0);
  const outlineFrame = useRef(0);
  const [view, setView] = useState({ scale: 0, x: 0, y: 0 });
  const [hostSize, setHostSize] = useState({ width: 0, height: 0 });
  const [themeTick, setThemeTick] = useState(0);
  const { sheet, doc } = canvas;
  const items = doc?.items || [];

  const hostZoom = (host) => (host?.offsetWidth ? host.getBoundingClientRect().width / host.offsetWidth || 1 : 1);

  const fit = useCallback(() => {
    const host = hostRef.current;
    if (!host) return;
    const width = host.clientWidth || host.getBoundingClientRect().width;
    const height = host.clientHeight || host.getBoundingClientRect().height;
    if (!width || !height) return;
    setHostSize((current) => (current.width === width && current.height === height ? current : { width, height }));
    const scale = Math.min(width / sheet.width, height / sheet.height) * 0.94;
    setView({ scale, x: (width - sheet.width * scale) / 2, y: (height - sheet.height * scale) / 2 });
  }, [sheet.width, sheet.height]);

  useLayoutEffect(() => {
    fit();
  }, [fit]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let first = true;
    const observer = new ResizeObserver(() => {
      const width = host.clientWidth || host.getBoundingClientRect().width;
      const height = host.clientHeight || host.getBoundingClientRect().height;
      if (width && height) {
        setHostSize((current) => (current.width === width && current.height === height ? current : { width, height }));
      }
      if (first) {
        first = false;
        return;
      }
      fit();
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [fit]);

  useEffect(() => {
    const target = imageHostRef.current;
    const image = canvas.previewCanvas();
    if (!target || !image) return undefined;
    target.appendChild(image);
    return () => {
      if (image.parentNode === target) target.removeChild(image);
    };
  }, [canvas.previewCanvas]);

  const showGuide = canvas.backdrop.mode !== "livery" && canvas.guide.on && Boolean(canvas.guide.bitmap);
  useEffect(() => {
    const element = guideRef.current;
    if (!element) return;
    if (!showGuide || !canvas.guide.bitmap) {
      if (element.width || element.height) {
        element.width = 0;
        element.height = 0;
      }
      return;
    }
    if (element.width !== sheet.width || element.height !== sheet.height) {
      element.width = sheet.width;
      element.height = sheet.height;
    }
    const context = element.getContext("2d");
    context.clearRect(0, 0, element.width, element.height);
    context.drawImage(canvas.guide.bitmap, 0, 0, element.width, element.height);
  }, [showGuide, canvas.guide.bitmap, sheet.width, sheet.height]);

  useEffect(() => {
    const element = overlayRef.current;
    if (!element) return;
    if (element.width !== sheet.width || element.height !== sheet.height) {
      element.width = sheet.width;
      element.height = sheet.height;
    }
    const context = element.getContext("2d");
    context.clearRect(0, 0, element.width, element.height);
    if (canvas.overlay.on && canvas.overlay.bitmap) context.drawImage(canvas.overlay.bitmap, 0, 0, element.width, element.height);
  }, [canvas.overlay, sheet.width, sheet.height]);

  // Crisp 1px screen-space UV island outlines drawn in a rAF so edges stay sharp
  // at any zoom level and Part Fill selections always highlight their target island.
  const selectedIsland = canvas.selected?.island || null;
  const selectedIsFill = canvas.selected?.kind === "fill";
  const focusIsland = canvas.hover?.island
    || (selectedIsland && (canvas.overlay.on || selectedIsFill) ? { mesh: selectedIsland.mesh, island: selectedIsland.index } : null);
  const focusKey = focusIsland ? `${focusIsland.mesh}#${focusIsland.island}` : "";

  useEffect(() => {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return undefined;
    const observer = new MutationObserver(() => setThemeTick((v) => v + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    cancelAnimationFrame(outlineFrame.current);
    outlineFrame.current = requestAnimationFrame(() => {
      const element = outlineRef.current;
      const host = hostRef.current;
      if (!element || !host) return;
      const cssW = hostSize.width || host.clientWidth || 0;
      const cssH = hostSize.height || host.clientHeight || 0;
      if (!cssW || !cssH || !view.scale) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const pxW = Math.max(1, Math.round(cssW * dpr));
      const pxH = Math.max(1, Math.round(cssH * dpr));
      if (element.width !== pxW || element.height !== pxH) {
        element.width = pxW;
        element.height = pxH;
      }
      const context = element.getContext("2d");
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, cssW, cssH);

      if (canvas.model.status !== "ready") return;
      const drawAll = canvas.overlay.on;
      if (!drawAll && !focusIsland) return;

      const styles = getComputedStyle(host);
      const fgColor = styles.getPropertyValue("--mg-fg").trim() || "#ffffff";
      const focusColor = styles.getPropertyValue("--cx-invert-bg").trim() || fgColor;
      const sx = sheet.width * view.scale;
      const sy = sheet.height * view.scale;
      const ox = view.x;
      const oy = view.y;

      let focusedEdges = null;
      if (drawAll) {
        context.beginPath();
        for (const mesh of canvas.model.meshes.values()) {
          for (const island of mesh.islands) {
            const edges = island.edges;
            if (!edges || !edges.length) continue;
            if (focusIsland && focusIsland.mesh === mesh.key && focusIsland.island === island.index) {
              focusedEdges = edges;
              continue;
            }
            for (let i = 0; i + 3 < edges.length; i += 4) {
              context.moveTo(ox + edges[i] * sx, oy + edges[i + 1] * sy);
              context.lineTo(ox + edges[i + 2] * sx, oy + edges[i + 3] * sy);
            }
          }
        }
        context.save();
        context.strokeStyle = fgColor;
        context.globalAlpha = 0.42;
        context.lineWidth = 1;
        context.stroke();
        context.restore();
      } else if (focusIsland) {
        const mesh = canvas.model.meshes.get(focusIsland.mesh);
        focusedEdges = mesh?.islands?.[focusIsland.island]?.edges || null;
      }

      if (focusedEdges && focusedEdges.length) {
        context.beginPath();
        for (let i = 0; i + 3 < focusedEdges.length; i += 4) {
          context.moveTo(ox + focusedEdges[i] * sx, oy + focusedEdges[i + 1] * sy);
          context.lineTo(ox + focusedEdges[i + 2] * sx, oy + focusedEdges[i + 3] * sy);
        }
        context.save();
        context.strokeStyle = focusColor;
        context.globalAlpha = 0.92;
        context.lineWidth = 1.75;
        context.stroke();
        context.restore();
      }
    });
    return () => cancelAnimationFrame(outlineFrame.current);
  }, [canvas.model, canvas.overlay.on, focusKey, view, sheet.width, sheet.height, hostSize.width, hostSize.height, themeTick]);

  useEffect(() => () => {
    cancelAnimationFrame(hoverFrame.current);
    cancelAnimationFrame(outlineFrame.current);
  }, []);

  const sheetPoint = useCallback((event) => {
    const host = hostRef.current;
    const zoom = hostZoom(host);
    const rect = host.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / zoom - view.x) / view.scale,
      y: ((event.clientY - rect.top) / zoom - view.y) / view.scale,
    };
  }, [view]);

  const onWheel = useCallback((event) => {
    if (!view.scale) return;
    const host = hostRef.current;
    const zoom = hostZoom(host);
    const rect = host.getBoundingClientRect();
    const px = (event.clientX - rect.left) / zoom;
    const py = (event.clientY - rect.top) / zoom;
    const factor = Math.exp(-event.deltaY * 0.0015);
    setView((current) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current.scale * factor));
      const ratio = scale / current.scale;
      return { scale, x: px - (px - current.x) * ratio, y: py - (py - current.y) * ratio };
    });
  }, [view.scale]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const listener = (event) => {
      event.preventDefault();
      onWheel(event);
    };
    host.addEventListener("wheel", listener, { passive: false });
    return () => host.removeEventListener("wheel", listener);
  }, [onWheel]);

  const onPointerDown = (event) => {
    if (event.button !== 0 && event.button !== 1) return;
    hostRef.current.focus({ preventScroll: true });
    const point = sheetPoint(event);
    const handle = event.target?.dataset?.handle;
    const selected = canvas.selected;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (event.button === 1 || event.altKey) {
      dragRef.current = { kind: "pan", startX: event.clientX, startY: event.clientY, view, moved: false };
      return;
    }
    if (handle && selected && !selected.locked && selected.kind !== "fill") {
      const box = itemBox(selected, sheet);
      dragRef.current = {
        kind: handle,
        id: selected.id,
        isTwin: Boolean(selected.symmetry),
        box,
        start: point,
        startAngle: Math.atan2(point.y - box.cy, point.x - box.cx),
        transform: selected.uvTransform,
        moved: false,
      };
      return;
    }
    const hit = canvas.placing ? null : hitItem(items, sheet, point);
    if (hit) {
      canvas.select(hit.id);
      dragRef.current = { kind: "move", id: hit.id, start: point, transform: hit.uvTransform, startX: event.clientX, startY: event.clientY, moved: false };
      return;
    }
    dragRef.current = { kind: "pan", startX: event.clientX, startY: event.clientY, view, moved: false, click: point };
  };

  const onPointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag) {
      if (canvas.placing) {
        const point = sheetPoint(event);
        cancelAnimationFrame(hoverFrame.current);
        hoverFrame.current = requestAnimationFrame(() => canvas.hoverSheet(point.x, point.y));
      }
      return;
    }
    if (drag.kind === "pan") {
      const zoom = hostZoom(hostRef.current);
      const dx = (event.clientX - drag.startX) / zoom;
      const dy = (event.clientY - drag.startY) / zoom;
      if (Math.hypot(dx, dy) > CLICK_SLOP_PX) drag.moved = true;
      if (drag.moved) setView({ ...drag.view, x: drag.view.x + dx, y: drag.view.y + dy });
      return;
    }
    const point = sheetPoint(event);
    if (!drag.moved && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) * view.scale < CLICK_SLOP_PX) return;
    drag.moved = true;
    const t = drag.transform;
    if (drag.kind === "move") {
      canvas.update(drag.id, (item) => ({ ...item, uvTransform: { ...t, u: t.u + (point.x - drag.start.x) / sheet.width, v: t.v + (point.y - drag.start.y) / sheet.height } }), `drag:${drag.id}`);
      return;
    }
    if (HANDLE_AXES[drag.kind]) {
      const [hx, hy] = HANDLE_AXES[drag.kind];
      const corner = hx !== 0 && hy !== 0;
      const locked = t.lockAspect !== false;
      const proportional = corner
        ? (drag.isTwin ? locked : (locked ? !event.shiftKey : event.shiftKey))
        : false;
      const fromCenter = event.ctrlKey || event.metaKey;
      const resized = resizeFromHandle(drag.box, drag.kind, point, {
        proportional,
        fromCenter,
        minSize: 4,
        maxSize: Math.max(sheet.width, sheet.height) * 4,
      });
      if (!resized) return;
      const nextLockAspect = !drag.isTwin && locked && corner && event.shiftKey ? false : t.lockAspect;
      canvas.update(
        drag.id,
        (item) => ({
          ...item,
          uvTransform: {
            ...t,
            u: resized.cx / sheet.width,
            v: resized.cy / sheet.height,
            width: resized.w / sheet.width,
            height: resized.h / sheet.height,
            lockAspect: nextLockAspect,
          },
        }),
        `scale:${drag.id}`,
      );
      return;
    }
    if (drag.kind === "rotate") {
      let rotation = t.rotation + Math.atan2(point.y - drag.box.cy, point.x - drag.box.cx) - drag.startAngle;
      if (event.shiftKey) rotation = Math.round(rotation / (Math.PI / 12)) * (Math.PI / 12);
      canvas.update(drag.id, (item) => ({ ...item, uvTransform: { ...t, rotation } }), `rotate:${drag.id}`);
    }
  };

  const onPointerUp = (event) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!drag || drag.kind !== "pan" || drag.moved || !drag.click) return;
    if (canvas.placing) canvas.placeOnSheet(drag.click.x, drag.click.y);
    else canvas.selectAtSheetPoint(drag.click.x, drag.click.y);
  };

  const onKeyDown = (event) => {
    if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      fit();
    }
  };

  const transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale || 0.0001})`;
  const hover = canvas.hover;
  const guideAvailable = canvas.backdrop.mode !== "livery" && canvas.base.status === "ready";
  const guideActive = guideAvailable && canvas.guide.on;
  const guideTitle = canvas.backdrop.mode === "livery"
    ? "Switch Backdrop to Clear or Colour to show the loaded image as a sheet-only guide"
    : !canvas.base.path
      ? "Choose a template or image in the Livery step to show it as a sheet-only guide"
      : canvas.base.status !== "ready"
        ? "Waiting for the guide image to finish loading"
        : "Show the loaded image on the sheet only (never on the vehicle or in exports)";

  return (
    <div className="lv-cv-sheet-pane">
      <div
        ref={hostRef}
        className={`lv-cv-sheet ${canvas.placing ? "is-placing" : ""}`}
        tabIndex={0}
        role="application"
        aria-label="Livery sheet. Drag to move items, drag handles to resize or rotate, Alt-drag or middle-drag to pan, scroll to zoom, F to fit."
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { dragRef.current = null; }}
        onPointerLeave={() => { if (canvas.placing) canvas.clearHover(); }}
        onKeyDown={onKeyDown}
      >
        <div className="lv-cv-paper" style={{ width: sheet.width, height: sheet.height, transform }}>
          <div className="lv-cv-image-host" ref={imageHostRef} />
          <canvas
            ref={guideRef}
            className="lv-cv-guide"
            style={{ opacity: showGuide ? canvas.guide.opacity : 0 }}
            aria-hidden="true"
          />
          <canvas ref={overlayRef} className="lv-cv-islands" aria-hidden="true" />
        </div>
        <canvas ref={outlineRef} className="lv-cv-outlines" aria-hidden="true" />
        <div className="lv-cv-paper lv-cv-svg-paper" style={{ width: sheet.width, height: sheet.height, transform }}>
          <svg className="lv-cv-svg" viewBox={`0 0 ${sheet.width} ${sheet.height}`} width={sheet.width} height={sheet.height} aria-hidden="true">
            {canvas.selected && !canvas.selected.hidden && view.scale ? <Selection item={canvas.selected} sheet={sheet} scale={view.scale} /> : null}
          </svg>
        </div>
      </div>

      <div className="lv-cv-sheet-bar">
        <span className="lv-cv-sheet-size">{`${sheet.width} × ${sheet.height}`}</span>
        <button
          type="button"
          className={`lv-cv-bar-btn ${guideActive ? "is-on" : ""}`}
          aria-pressed={guideActive}
          disabled={!guideAvailable}
          onClick={() => canvas.setGuideOn(!canvas.guide.on)}
          title={guideTitle}
        >
          <ImageIcon aria-hidden="true" />
          Guide
        </button>
        <button type="button" className={`lv-cv-bar-btn ${canvas.overlay.on ? "is-on" : ""}`} aria-pressed={canvas.overlay.on}
          onClick={() => canvas.setOverlayOn(!canvas.overlay.on)} title="Show the livery's parts and UV outlines on the sheet">
          <Layers aria-hidden="true" />
          Parts
        </button>
        <button type="button" className="lv-cv-bar-btn" onClick={fit} title="Fit the sheet (F)">
          <Maximize2 aria-hidden="true" />
          Fit
        </button>
      </div>

      {canvas.placing ? (
        <div className={`lv-slip lv-cv-place-slip ${hover?.level === "refuse" ? "is-refuse" : hover?.level === "warn" ? "is-warn" : ""}`} role="status">
          <MousePointerClick aria-hidden="true" />
          <span>{hover?.text || (canvas.placing.kind === "fill" ? "Click a part to fill it. Esc stops." : "Click a part to place it. Esc cancels.")}</span>
        </div>
      ) : null}
    </div>
  );
}

export default function LiveryCanvasStage({ canvas, children }) {
  const mode = canvas?.engaged ? canvas.stage : "model";
  return (
    <div className="lv-cv-stage" data-mode={mode}>
      <div className="lv-cv-model">
        {children}
        {canvas?.engaged && canvas.placing && mode !== "sheet" ? (
          <div className={`lv-slip lv-cv-place-slip is-model ${canvas.hover?.level === "refuse" ? "is-refuse" : canvas.hover?.level === "warn" ? "is-warn" : ""}`} role="status">
            <MousePointerClick aria-hidden="true" />
            <span>{canvas.hover?.text || (canvas.placing.kind === "fill" ? "Click a part on the vehicle to fill it. Esc stops." : "Click the vehicle to place it. Esc cancels.")}</span>
          </div>
        ) : null}
      </div>
      {mode !== "model" ? <SheetView canvas={canvas} /> : null}
    </div>
  );
}
