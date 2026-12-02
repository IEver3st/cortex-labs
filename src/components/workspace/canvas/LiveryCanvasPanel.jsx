import { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronsRight,
  CircleAlert,
  Copy,
  Download,
  Equal,
  Eye,
  EyeOff,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Grid2x2,
  Grid3x3,
  ImagePlus,
  Link2,
  Lock,
  LockOpen,
  Minus,
  PackageOpen,
  PaintBucket,
  Ratio,
  Redo2,
  Save,
  Scan,
  Square,
  Trash2,
  Type,
  Undo2,
  Unlink,
  X,
} from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui/select";
import { Toggle } from "../../ui/toggle";
import { ColorLine, Slider } from "../parts";
import LiveryWriteDialog from "../LiveryWriteDialog";
import { CANVAS_FONTS, itemMeters } from "../../../lib/livery-canvas.js";
import { PATTERN_KINDS, SHAPE_DEFAULTS, SHAPE_KINDS, SHAPE_PARAM_LIMITS } from "../../../lib/livery-canvas-shapes.js";
import { MAX_SKEW_DEG } from "../../../lib/livery-canvas-transform.js";
import { islandPlacementIssue } from "../../../lib/livery-canvas-geometry.js";
import { fileNameOf } from "../../../lib/livery-set.js";
import "./LiveryCanvas.css";

const SHAPE_META = {
  stripe: { label: "Stripes", icon: Equal },
  band: { label: "Band", icon: Minus },
  chevron: { label: "Chevrons", icon: ChevronsRight },
  outline: { label: "Outline", icon: Square },
  battenburg: { label: "Battenburg", icon: Grid2x2 },
  check: { label: "Check", icon: Grid3x3 },
};

const PARAM_META = {
  count: { label: "Count", step: 1, format: (value) => `${value}` },
  gap: { label: "Gap", step: 0.05, format: (value) => value.toFixed(2) },
  slant: { label: "Slant", step: 1, format: (value) => `${Math.round(value)}°` },
  thickness: { label: "Thickness", step: 0.01, format: (value) => `${Math.round(value * 100)}%` },
  angle: { label: "Angle", step: 1, format: (value) => `${Math.round(value)}°` },
  rows: { label: "Rows", step: 1, format: (value) => `${value}` },
  cellAspect: { label: "Block shape", step: 0.05, format: (value) => `${value.toFixed(2)} : 1` },
  phase: { label: "Offset", step: 0.05, format: (value) => `${Math.round(value * 100)}%` },
};

const KIND_ICON = { image: ImagePlus, text: Type, fill: PaintBucket };
const DEFAULT_FONT = { id: CANVAS_FONTS[0].id, family: CANVAS_FONTS[0].family, weight: CANVAS_FONTS[0].weight, style: CANVAS_FONTS[0].style };

const toDegrees = (radians) => (radians * 180) / Math.PI;
const toRadians = (degrees) => (degrees * Math.PI) / 180;

function FontSelect({ value, onChange, onPickFile, id, disabled = false }) {
  const current = value?.path ? "file" : value?.id || CANVAS_FONTS[0].id;
  return (
    <Select
      value={current}
      disabled={disabled}
      onValueChange={async (next) => {
        if (next === "pick") {
          const font = await onPickFile();
          if (font) onChange(font);
          return;
        }
        if (next === "file") return;
        const font = CANVAS_FONTS.find((entry) => entry.id === next);
        if (font) onChange({ id: font.id, family: font.family, weight: font.weight, style: font.style });
      }}
    >
      <SelectTrigger className="lv-select" id={id} aria-label="Font" disabled={disabled}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="lv-select-content">
        {CANVAS_FONTS.map((font) => <SelectItem key={font.id} value={font.id}>{font.label}</SelectItem>)}
        {value?.path ? <SelectItem value="file">{fileNameOf(value.path)}</SelectItem> : null}
        <SelectItem value="pick">Your font file…</SelectItem>
      </SelectContent>
    </Select>
  );
}

function Note({ tone = "", children }) {
  return (
    <p className={`lv-slot-note ${tone ? `is-${tone}` : ""}`}>
      {tone === "warn" || tone === "error" ? <CircleAlert aria-hidden="true" className="lv-cv-note-icon" /> : null}
      <span>{children}</span>
    </p>
  );
}

function placingLabel(placing) {
  if (placing.name) return placing.name;
  if (placing.kind === "fill") return "a part fill";
  if (placing.kind === "text") return `“${placing.source.text}”`;
  if (placing.kind === "shape") return SHAPE_META[placing.shape].label.toLowerCase();
  return fileNameOf(placing.source.path);
}

function BackdropSection({ canvas }) {
  const { backdrop, base, guide } = canvas;
  const showGuideOpacity = backdrop.mode !== "livery" && base.status === "ready" && guide.on;
  return (
    <div className="lv-cv-backdrop">
      <span className="cx-label">Backdrop</span>
      <div className="lv-seg" role="radiogroup" aria-label="Backdrop">
        {[
          ["livery", "Livery", "Draw the canvas over the loaded livery texture"],
          ["clear", "Clear", "Transparent sheet: the vehicle's paint shows through, and any loaded image stays a sheet-only guide"],
          ["color", "Colour", "Solid colour backdrop: any loaded image stays a sheet-only guide"],
        ].map(([mode, label, title]) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={backdrop.mode === mode}
            className={`lv-seg-btn ${backdrop.mode === mode ? "is-on" : ""}`}
            onClick={() => canvas.setBackdrop({ mode })}
            title={title}
          >
            {label}
          </button>
        ))}
      </div>
      {backdrop.mode === "color" ? (
        <ColorLine
          label="Backdrop colour"
          value={backdrop.color}
          onChange={(color) => canvas.setBackdrop({ color }, "backdrop:color")}
          onReset={() => canvas.setBackdrop({ color: "#ffffff" })}
        />
      ) : null}
      {showGuideOpacity ? (
        <Slider
          id="lv-cv-guide-opacity"
          label="Guide opacity"
          value={Math.round(guide.opacity * 100)}
          min={5}
          max={100}
          step={5}
          format={(value) => `${Math.round(value)}%`}
          onChange={(value) => canvas.setGuideOpacity(value / 100)}
        />
      ) : null}
    </div>
  );
}

function AddSection({ canvas }) {
  const [text, setText] = useState("");
  const [font, setFont] = useState(DEFAULT_FONT);
  const [color, setColor] = useState("#ffffff");
  const placing = canvas.placing;
  const filling = placing?.kind === "fill" && !placing.kit;
  return (
    <div className="lv-cv-block">
      <span className="cx-label">Add</span>
      <div className="lv-cv-add-row">
        <button type="button" className="cx-btn lv-cv-add" onClick={canvas.pickImage} disabled={Boolean(canvas.busy)} title="Place a PNG, JPG, WebP or SVG of your own">
          <ImagePlus aria-hidden="true" />
          Image…
        </button>
        <button
          type="button"
          className={`cx-btn lv-cv-add ${filling ? "is-on" : ""}`}
          aria-pressed={filling}
          onClick={() => (filling ? canvas.cancelPlacing() : canvas.startFill())}
          disabled={Boolean(canvas.busy)}
          title="Fill a vehicle part with a solid colour"
        >
          <PaintBucket aria-hidden="true" />
          Fill part
        </button>
        <button type="button" className="cx-btn lv-cv-add" onClick={canvas.openKit} title="Place a decal set you saved from another vehicle">
          <PackageOpen aria-hidden="true" />
          Decal set…
        </button>
      </div>
      <div className="lv-cv-shapes" role="group" aria-label="Shapes">
        {SHAPE_KINDS.map((shape) => {
          const meta = SHAPE_META[shape];
          const Icon = meta.icon;
          const on = placing?.kind === "shape" && placing.shape === shape;
          return (
            <button key={shape} type="button" className={`lv-cv-shape ${on ? "is-on" : ""}`} aria-pressed={on}
              onClick={() => (on ? canvas.cancelPlacing() : canvas.startShape(shape))}
              title={PATTERN_KINDS.includes(shape) ? `${meta.label}: fills the part you click` : `Place ${meta.label.toLowerCase()}`}>
              <Icon aria-hidden="true" />
              <span>{meta.label}</span>
            </button>
          );
        })}
      </div>
      <form
        className="lv-cv-text-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) canvas.startText({ text: text.trim(), font, color, letterSpacing: 0 });
        }}
      >
        <input className="lv-liv-input lv-cv-text-input" value={text} maxLength={200} placeholder="Text, such as POLICE" spellCheck={false}
          onChange={(event) => setText(event.target.value)} aria-label="Text to place" />
        <div className="lv-cv-text-row">
          <FontSelect value={font} onChange={setFont} onPickFile={canvas.pickFont} id="lv-cv-add-font" />
          <button type="submit" className="cx-btn" disabled={!text.trim() || Boolean(canvas.busy)}>
            <Type aria-hidden="true" />
            Place
          </button>
        </div>
        <ColorLine label="Text colour" value={color} onChange={setColor} onReset={() => setColor("#ffffff")} />
      </form>
      {placing ? (
        <div className="lv-cv-placing-stack">
          <div className="lv-cv-placing" role="status">
            <span>
              {placing.total ? `${placing.kit}: ${placing.step} of ${placing.total}. ` : ""}
              {filling
                ? `Click parts on the vehicle${canvas.stage === "model" ? "" : " or the sheet"} to fill them. Esc stops.`
                : `Click a part on the vehicle${canvas.stage === "model" ? "" : " or the sheet"} to place ${placingLabel(placing)}.`}
            </span>
            <button type="button" className="lv-link" onClick={canvas.cancelPlacing}>{filling ? "Done" : "Cancel"}</button>
          </div>
          {filling ? (
            <ColorLine
              label="Fill colour"
              value={placing.source.color}
              onChange={canvas.setFillColor}
              onReset={() => canvas.setFillColor("#ffffff")}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ItemRow({ canvas, item, index, count }) {
  const selected = canvas.selectedId === item.id;
  const Icon = item.kind === "shape" ? SHAPE_META[item.source.shape].icon : KIND_ICON[item.kind];
  const clipped = canvas.preview.clipped[item.id];
  const missing = item.kind === "image" && canvas.sources[item.source.path]?.error;
  const missingPart = item.kind === "fill" && (
    (canvas.model.status === "ready" && (!item.island || !canvas.islandInfo(item.island.mesh, item.island.index)))
    || canvas.model.status === "none"
    || canvas.model.status === "error"
  );
  const label = canvas.itemLabel(item);
  return (
    <li className={`lv-cv-row ${selected ? "is-selected" : ""} ${item.hidden ? "is-hidden" : ""}`}>
      <button type="button" className="lv-cv-row-main" onClick={() => canvas.select(selected ? null : item.id)} aria-pressed={selected}>
        <Icon aria-hidden="true" className="lv-cv-row-icon" />
        <span className="lv-cv-row-name">{label}</span>
        {item.kind === "fill" ? <span className="lv-cv-row-swatch" style={{ background: item.source.color }} aria-hidden="true" /> : null}
        {item.symmetry ? <Link2 aria-label="Linked to the other side" className="lv-cv-row-flag" /> : null}
        {missing ? <CircleAlert aria-label="Image missing" className="lv-cv-row-flag is-error" /> : missingPart ? <CircleAlert aria-label="Part unavailable on this vehicle" className="lv-cv-row-flag is-warn" /> : clipped ? <CircleAlert aria-label="Partly cut off" className="lv-cv-row-flag is-warn" /> : null}
      </button>
      <button type="button" className="cx-icon-btn" onClick={() => canvas.update(item.id, { hidden: !item.hidden })}
        aria-label={item.hidden ? `Show ${label}` : `Hide ${label}`} title={item.hidden ? "Show" : "Hide"}>
        {item.hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
      </button>
      <button type="button" className="cx-icon-btn" onClick={() => canvas.update(item.id, { locked: !item.locked })}
        aria-label={item.locked ? `Unlock ${label}` : `Lock ${label}`} title={item.locked ? "Unlock" : "Lock"}>
        {item.locked ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />}
      </button>
      {selected ? (
        <span className="lv-cv-row-order">
          <button type="button" className="cx-icon-btn" disabled={index === count - 1} onClick={() => canvas.reorder(item.id, 1)} aria-label="Bring forward" title="Bring forward">
            <ArrowUp aria-hidden="true" />
          </button>
          <button type="button" className="cx-icon-btn" disabled={index === 0} onClick={() => canvas.reorder(item.id, -1)} aria-label="Send backward" title="Send backward">
            <ArrowDown aria-hidden="true" />
          </button>
        </span>
      ) : null}
    </li>
  );
}

function SizeControls({ canvas, item, disabled = false }) {
  const meters = itemMeters(item);
  const t = item.uvTransform;
  const locked = t.lockAspect !== false;

  const setWidth = (nextWidthUv) => canvas.update(item.id, (current) => {
    const ct = current.uvTransform;
    if (ct.lockAspect !== false) {
      const ratio = nextWidthUv / Math.max(1e-6, ct.width);
      return { ...current, uvTransform: { ...ct, width: nextWidthUv, height: ct.height * ratio } };
    }
    return { ...current, uvTransform: { ...ct, width: nextWidthUv } };
  }, `size-w:${item.id}`);

  const setHeight = (nextHeightUv) => canvas.update(item.id, (current) => {
    const ct = current.uvTransform;
    if (ct.lockAspect !== false) {
      const ratio = nextHeightUv / Math.max(1e-6, ct.height);
      return { ...current, uvTransform: { ...ct, width: ct.width * ratio, height: nextHeightUv } };
    }
    return { ...current, uvTransform: { ...ct, height: nextHeightUv } };
  }, `size-h:${item.id}`);

  const toggleLock = () => canvas.setLockAspect(item.id, !locked);

  const ppu = item.anchor?.ppu || 0;
  const anchorW = item.anchor?.sheet?.[0] || canvas.sheet.width;
  const anchorH = item.anchor?.sheet?.[1] || canvas.sheet.height;

  return (
    <div className="lv-cv-size">
      <div className="lv-cv-size-head">
        <span className="cx-label">Size</span>
        <button
          type="button"
          className={`lv-cv-lock-btn ${locked ? "is-on" : ""}`}
          aria-pressed={locked}
          disabled={disabled}
          onClick={toggleLock}
          title={locked
            ? "Proportions locked. Click to stretch width and height independently, or Shift-drag a corner."
            : "Free stretch enabled. Click to lock proportions."}
        >
          <Ratio aria-hidden="true" />
          <span>{locked ? "Lock aspect" : "Free stretch"}</span>
        </button>
      </div>
      {meters ? (
        <>
          <Slider
            id={`lv-cv-width-${item.id}`}
            label="Width"
            value={Math.min(4, Math.max(0.05, meters.width))}
            min={0.05}
            max={4}
            step={0.01}
            format={(value) => `${value.toFixed(2)} m`}
            onChange={(value) => setWidth((value * ppu) / anchorW)}
          />
          <Slider
            id={`lv-cv-height-${item.id}`}
            label="Height"
            value={Math.min(4, Math.max(0.05, meters.height))}
            min={0.05}
            max={4}
            step={0.01}
            format={(value) => `${value.toFixed(2)} m`}
            onChange={(value) => setHeight((value * ppu) / anchorH)}
          />
        </>
      ) : (
        <>
          <Slider
            id={`lv-cv-width-${item.id}`}
            label="Width"
            value={Math.min(100, Math.max(1, t.width * 100))}
            min={1}
            max={100}
            step={0.5}
            format={(value) => `${value.toFixed(1)}%`}
            onChange={(value) => setWidth(value / 100)}
          />
          <Slider
            id={`lv-cv-height-${item.id}`}
            label="Height"
            value={Math.min(100, Math.max(1, t.height * 100))}
            min={1}
            max={100}
            step={0.5}
            format={(value) => `${value.toFixed(1)}%`}
            onChange={(value) => setHeight(value / 100)}
          />
        </>
      )}
    </div>
  );
}

function ItemInspector({ canvas, item }) {
  const t = item.uvTransform;
  const isFill = item.kind === "fill";
  const linked = Boolean(item.symmetry);
  const island = item.island ? canvas.islandInfo(item.island.mesh, item.island.index) : null;
  const issue = islandPlacementIssue(island, item.kind);
  const clipped = isFill ? 0 : canvas.preview.clipped[item.id];
  const hasTwin = canvas.doc.items.some((entry) => entry.symmetry?.of === item.id);
  const original = linked ? canvas.doc.items.find((entry) => entry.id === item.symmetry.of) : null;
  const shape = item.kind === "shape" ? item.source.shape : null;
  const setSource = (patch, key) => canvas.update(item.id, (current) => ({ ...current, source: { ...current.source, ...patch } }), key);
  const skewDeg = Math.round(toDegrees(t.skew || 0));

  return (
    <div className="lv-cv-block lv-cv-inspector">
      <div className="lv-cv-inspector-head">
        <span className="cx-label">{canvas.itemLabel(item)}</span>
        <button type="button" className="cx-icon-btn" onClick={() => canvas.select(null)} aria-label="Deselect" title="Deselect (Esc)">
          <X aria-hidden="true" />
        </button>
      </div>

      {issue.text ? <Note tone="warn">{issue.text}</Note> : null}
      {isFill && (canvas.model.status === "none" || canvas.model.status === "error" || (canvas.model.status === "ready" && !island)) ? (
        <Note tone="warn">This fill's part isn't available on this vehicle, so it can't be drawn or exported. Remove it or place it again.</Note>
      ) : null}
      {!item.island ? <Note>Not on a livery part, so it isn't clipped and won't follow a part.</Note> : null}
      {clipped ? <Note tone="warn">{`${Math.round(clipped * 100)}% of it falls outside its part and is cut off. Canvas doesn't carry items across UV seams; place a second copy on the neighbouring part if it must continue.`}</Note> : null}
      {original ? <Note>{`Follows ${canvas.itemLabel(original)} on the other side${item.symmetry.mode === "mirrored" ? " as a mirror image" : ""}. Unlink to change this side only.`}</Note> : null}

      {isFill ? (
        <ColorLine
          label="Fill colour"
          value={item.source.color}
          onChange={(color) => setSource({ color }, `color:${item.id}`)}
          onReset={() => setSource({ color: "#ffffff" })}
          disabled={linked}
        />
      ) : null}

      {item.kind === "text" ? (
        <>
          <TextField key={item.id} item={item} canvas={canvas} disabled={linked} />
          <FontSelect value={item.source.font} onChange={(font) => canvas.updateText(item.id, { font })} onPickFile={canvas.pickFont} id={`lv-cv-font-${item.id}`} disabled={linked} />
          <ColorLine label="Colour" value={item.source.color} onChange={(color) => setSource({ color }, `color:${item.id}`)} onReset={() => setSource({ color: "#ffffff" })} disabled={linked} />
          <Slider id={`lv-cv-spacing-${item.id}`} label="Letter spacing" value={item.source.letterSpacing} min={-0.2} max={1} step={0.01}
            disabled={linked} format={(value) => `${Math.round(value * 100)}%`} onChange={(value) => canvas.updateText(item.id, { letterSpacing: value })} />
        </>
      ) : null}

      {shape ? (
        <>
          <ColorLine label={PATTERN_KINDS.includes(shape) ? "First colour" : "Colour"} value={item.source.color} onChange={(color) => setSource({ color }, `color:${item.id}`)} onReset={() => setSource({ color: "#ffffff" })} disabled={linked} />
          {PATTERN_KINDS.includes(shape) ? (
            <ColorLine label="Second colour" value={item.source.color2 || "#1d3f9e"} onChange={(color2) => setSource({ color2 }, `color2:${item.id}`)} onReset={() => setSource({ color2: "#1d3f9e" })} disabled={linked} />
          ) : null}
          {Object.keys(SHAPE_DEFAULTS[shape]).map((param) => {
            const [min, max] = SHAPE_PARAM_LIMITS[param];
            const meta = PARAM_META[param];
            return (
              <Slider key={param} id={`lv-cv-${param}-${item.id}`} label={meta.label} value={item.source.params[param]} min={min} max={max} step={meta.step}
                disabled={linked} format={meta.format} onChange={(value) => setSource({ params: { ...item.source.params, [param]: value } }, `${param}:${item.id}`)} />
            );
          })}
        </>
      ) : null}

      {!isFill ? (
        <>
          <SizeControls canvas={canvas} item={item} disabled={linked} />
          <Slider id={`lv-cv-rotation-${item.id}`} label="Rotation" value={Math.round(toDegrees(t.rotation))} min={-180} max={180} step={1}
            format={(value) => `${Math.round(value)}°`} onChange={(value) => canvas.update(item.id, (current) => ({ ...current, uvTransform: { ...current.uvTransform, rotation: toRadians(value) } }), `rotation:${item.id}`)} />
          <Slider id={`lv-cv-skew-${item.id}`} label="Skew" value={skewDeg} min={-MAX_SKEW_DEG} max={MAX_SKEW_DEG} step={1}
            disabled={linked} format={(value) => `${Math.round(value)}°`} onChange={(value) => canvas.update(item.id, (current) => ({ ...current, uvTransform: { ...current.uvTransform, skew: toRadians(value) } }), `skew:${item.id}`)} />
        </>
      ) : null}

      <Slider id={`lv-cv-opacity-${item.id}`} label="Opacity" value={Math.round(item.opacity * 100)} min={0} max={100} step={1}
        disabled={linked} format={(value) => `${Math.round(value)}%`} onChange={(value) => canvas.update(item.id, { opacity: value / 100 }, `opacity:${item.id}`)} />

      <div className="lv-cv-toggles">
        <div className="lv-seg" role="radiogroup" aria-label="Blend">
          {[["normal", "Normal"], ["multiply", "Multiply"]].map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={item.blend === value} className={`lv-seg-btn ${item.blend === value ? "is-on" : ""}`}
              onClick={() => canvas.update(item.id, { blend: value })} disabled={linked}>
              {label}
            </button>
          ))}
        </div>
        {!isFill ? (
          <div className="lv-seg lv-cv-item-opts" role="group" aria-label="Item options">
            <button type="button" className={`lv-seg-btn ${item.clip ? "is-on" : ""}`} aria-pressed={item.clip} disabled={linked || !item.island}
              onClick={() => canvas.update(item.id, { clip: !item.clip })} title="Cut the item to its part's edges">
              Clip to part
            </button>
            <button
              type="button"
              className={`lv-seg-btn lv-cv-flip-btn ${t.flipX ? "is-on" : ""}`}
              aria-pressed={t.flipX}
              aria-label="Flip left to right"
              onClick={() => canvas.update(item.id, (current) => ({ ...current, uvTransform: { ...current.uvTransform, flipX: !current.uvTransform.flipX } }))}
              title="Flip left to right"
            >
              <FlipHorizontal2 aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`lv-seg-btn lv-cv-flip-btn ${t.flipY ? "is-on" : ""}`}
              aria-pressed={t.flipY}
              aria-label="Flip top to bottom"
              disabled={linked}
              onClick={() => canvas.update(item.id, (current) => ({ ...current, uvTransform: { ...current.uvTransform, flipY: !current.uvTransform.flipY } }))}
              title={linked ? "Unlink to flip this side on its own" : "Flip top to bottom"}
            >
              <FlipVertical2 aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      <div className="lv-cv-actions">
        {!isFill ? (
          <button type="button" className="cx-btn" onClick={() => canvas.fitToPart(item.id)} disabled={!item.island} title="Stretch it over its whole part, lined up with the vehicle">
            <Scan aria-hidden="true" />
            Fit to part
          </button>
        ) : null}
        {linked ? (
          <>
            <button type="button" className="cx-btn" onClick={() => canvas.remirror(item.id)} title="Place it again from the original's position">
              <Link2 aria-hidden="true" />
              Re-mirror
            </button>
            <button type="button" className="cx-btn" onClick={() => canvas.unlink(item.id)} title="Stop following the original so this side can differ">
              <Unlink aria-hidden="true" />
              Unlink
            </button>
          </>
        ) : (
          <>
            <button type="button" className="cx-btn" onClick={() => canvas.mirror(item.id, "readable")} disabled={!item.anchor}
              title={isFill
                ? (hasTwin ? "Update the fill on the matching part on the other side" : "Fill the matching part on the other side too")
                : (hasTwin ? "Move the other side's copy to match" : "Copy it to the matching spot on the other side, reading the right way")}>
              <Link2 aria-hidden="true" />
              {hasTwin ? "Update other side" : "Other side"}
            </button>
            {!isFill ? (
              <button type="button" className="cx-btn" onClick={() => canvas.mirror(item.id, "mirrored")} disabled={!item.anchor || item.kind === "text"}
                title={item.kind === "text" ? "Text would read backwards" : "Copy it to the other side as a mirror image, so it points the same way along the vehicle"}>
                <FlipHorizontal2 aria-hidden="true" />
                Mirror image
              </button>
            ) : null}
            {hasTwin ? (
              <button type="button" className="cx-btn" onClick={() => canvas.unlinkTwins(item.id)} title="Unlink the copy on the other side so both sides can differ">
                <Unlink aria-hidden="true" />
                Unlink other side
              </button>
            ) : null}
          </>
        )}
        <button type="button" className="cx-btn" onClick={() => canvas.duplicate(item.id)} title="Duplicate">
          <Copy aria-hidden="true" />
          Duplicate
        </button>
        <button type="button" className="cx-btn is-danger" onClick={() => canvas.remove([item.id])} title="Delete (Del)">
          <Trash2 aria-hidden="true" />
          Delete
        </button>
      </div>
    </div>
  );
}

function TextField({ item, canvas, disabled }) {
  const committed = item.source.text;
  const [draft, setDraft] = useState(committed);
  useEffect(() => {
    setDraft((current) => (current.trim() ? committed : current));
  }, [committed]);
  return (
    <input className="lv-liv-input" value={draft} maxLength={200} spellCheck={false} aria-label="Text" disabled={disabled}
      onChange={(event) => {
        setDraft(event.target.value);
        canvas.updateText(item.id, { text: event.target.value });
      }}
      onBlur={() => setDraft(committed)} />
  );
}

function OutputSection({ canvas, s }) {
  const mode = canvas.backdrop.mode;
  const owned = canvas.base.classification.owned;
  const canWriteBackdrop = mode !== "livery" || owned;
  const layersBlocked = canvas.outputBlocker(false);
  const flatBlocked = canvas.outputBlocker(true);
  const slots = canvas.slots;
  const [slot, setSlot] = useState("");
  const chosen = slots.find((entry) => String(entry.number) === slot)
    || slots.find((entry) => entry.number === canvas.base.slot)
    || slots[0] || null;
  const number = chosen ? chosen.number : null;
  const planned = number != null
    ? canvas.slotPlan(number)
    : { blocked: "This vehicle has no liveries in its own dictionaries yet. Add one in the list above, then write the canvas over it." };
  const hasItems = Boolean(canvas.doc.items.length);
  const writable = Boolean(s.isTauriRuntime && /\.yft$/i.test(s.modelPath || ""));
  const flatTooltip = flatBlocked || (
    mode === "clear" ? "Same as PNG while Backdrop is Clear (items on transparency)"
      : mode === "color" ? "The canvas flattened onto the solid backdrop colour"
        : "The canvas flattened onto your base"
  );
  const psdTooltip = layersBlocked || (
    mode === "color"
      ? "One raster layer per item plus the solid backdrop layer. Text is exported as pixels"
      : "One raster layer per item. Text is exported as pixels"
  );
  const replaceTooltip = planned.blocked || flatBlocked || (
    mode === "clear" ? `Replace livery ${number} with the transparent canvas`
      : mode === "color" ? `Replace livery ${number} with the canvas over the solid backdrop colour`
        : `Replace livery ${number} with the canvas over your base`
  );
  return (
    <div className="lv-cv-block">
      <span className="cx-label">Export</span>
      <div className="lv-cv-actions">
        <button type="button" className="cx-btn" onClick={() => canvas.runExport("stack")} disabled={Boolean(layersBlocked || canvas.busy)} title={layersBlocked || "The canvas alone, on transparency, to put over a base in your editor"}>
          <Download aria-hidden="true" />
          PNG
        </button>
        <button type="button" className="cx-btn" onClick={() => canvas.runExport("psd")} disabled={Boolean(layersBlocked || canvas.busy)} title={psdTooltip}>
          <Download aria-hidden="true" />
          Layered PSD
        </button>
        <button type="button" className="cx-btn" onClick={() => canvas.runExport("flat")} disabled={Boolean(flatBlocked || canvas.busy)}
          title={flatTooltip}>
          <Download aria-hidden="true" />
          Flattened PNG
        </button>
      </div>
      <div className="lv-cv-actions">
        <button type="button" className="cx-btn" onClick={canvas.saveCanvas} title="Save the canvas as a file you can open again">
          <Save aria-hidden="true" />
          Save canvas…
        </button>
        <button type="button" className="cx-btn" onClick={canvas.openCanvas} title="Open a saved canvas">
          <FolderOpen aria-hidden="true" />
          Open canvas…
        </button>
        <button type="button" className="cx-btn" onClick={() => canvas.saveKit(canvas.selectedId ? [canvas.selectedId] : [])} disabled={!hasItems}
          title={canvas.selectedId ? "Save the selected item as a decal set for other vehicles" : "Save every item as a decal set for other vehicles"}>
          <PackageOpen aria-hidden="true" />
          {canvas.selectedId ? "Save item as decal set…" : "Save decal set…"}
        </button>
      </div>

      {writable ? (
        <>
          <span className="cx-label lv-cv-write-label">Write into the vehicle</span>
          {slots.length ? (
            <div className="lv-cv-write-row">
              <Select value={String(number)} onValueChange={setSlot}>
                <SelectTrigger className="lv-select" aria-label="Livery to replace">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="lv-select-content">
                  {slots.map((entry) => <SelectItem key={entry.number} value={String(entry.number)}>{`Livery ${entry.number}`}</SelectItem>)}
                </SelectContent>
              </Select>
              <button type="button" className="cx-btn is-primary" disabled={Boolean(planned.blocked || flatBlocked || canvas.busy)} onClick={() => canvas.openWrite(number)}
                title={replaceTooltip}>
                <Download aria-hidden="true" />
                {`Replace livery ${number}…`}
              </button>
            </div>
          ) : null}
          {canWriteBackdrop && planned.blocked ? <Note>{planned.blocked}</Note>
            : canWriteBackdrop && (hasItems || mode === "color") && flatBlocked ? <Note tone="warn">{flatBlocked}</Note> : null}
        </>
      ) : null}

      {canvas.writeDialog ? (
        <LiveryWriteDialog
          s={s}
          plan={canvas.writeDialog.plan}
          items={canvas.writeDialog.items}
          build={canvas.buildForWrite}
          onClose={canvas.closeWrite}
          onWritten={canvas.afterWrite}
        />
      ) : null}
    </div>
  );
}

export default function LiveryCanvasPanel({ canvas, s }) {
  if (!canvas?.available) return null;
  if (!canvas.engaged) {
    return (
      <section className="lv-group lv-cv-panel" aria-labelledby="lv-cv-title">
        <div className="lv-group-head">
          <h3 className="lv-group-title" id="lv-cv-title">Canvas</h3>
        </div>
        <p className="lv-cv-intro">Fill parts, place your own images, text and stripes on the vehicle, and see them on the model and the flat sheet as you go. Nothing is written until you export or replace a livery.</p>
        <div className="lv-cv-actions">
          <button type="button" className="cx-btn is-primary" onClick={canvas.start}>Start a canvas</button>
          <button type="button" className="cx-btn" onClick={canvas.openCanvas}>
            <FolderOpen aria-hidden="true" />
            Open canvas…
          </button>
        </div>
      </section>
    );
  }

  const { doc, model, base, backdrop } = canvas;
  const items = doc.items;
  let baseNote = null;
  if (backdrop.mode === "livery") {
    baseNote = base.status === "error" ? { tone: "error", text: base.error }
      : base.classification.kind === "none" ? { tone: "warn", text: "No base yet: preview a livery above, choose one in the Livery step, or switch Backdrop to Clear or Colour." }
        : base.classification.owned ? { tone: "", text: `Base: ${base.classification.label}` }
          : { tone: "warn", text: base.classification.reason };
  } else if (base.status === "error") {
    baseNote = { tone: "error", text: base.error };
  } else if (base.path) {
    baseNote = { tone: "", text: `Guide: ${fileNameOf(base.path)}. Shown on the sheet only, never on the vehicle or in exports.` };
  } else if (!canvas.slots.length) {
    baseNote = { tone: "", text: `Using a ${canvas.sheet.width} × ${canvas.sheet.height} ${backdrop.mode === "clear" ? "transparent" : "solid colour"} sheet.` };
  }
  const modelTone = model.status === "error" || model.status === "none" ? "warn" : model.status === "loading" ? "busy" : "";

  return (
    <section className="lv-group lv-cv-panel" aria-labelledby="lv-cv-title">
      <div className="lv-group-head">
        <h3 className="lv-group-title" id="lv-cv-title">Canvas</h3>
        <span className="lv-cv-head-tools">
          <button type="button" className="cx-icon-btn" onClick={canvas.undo} disabled={!canvas.history.canUndo} aria-label="Undo" title="Undo (Ctrl+Z)">
            <Undo2 aria-hidden="true" />
          </button>
          <button type="button" className="cx-icon-btn" onClick={canvas.redo} disabled={!canvas.history.canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)">
            <Redo2 aria-hidden="true" />
          </button>
          <button type="button" className="cx-icon-btn" onClick={canvas.close} aria-label="Close the canvas" title="Close the canvas and clear it from this vehicle">
            <X aria-hidden="true" />
          </button>
        </span>
      </div>

      {model.text ? <Note tone={modelTone}>{model.text}</Note> : null}
      {model.problems.slice(0, 3).map((problem) => <Note key={problem} tone="warn">{problem}</Note>)}
      {baseNote ? <Note tone={baseNote.tone}>{baseNote.text}</Note> : null}
      {canvas.preview.error ? <Note tone="error">{canvas.preview.error}</Note> : null}

      <BackdropSection canvas={canvas} />

      <div className="lv-cv-check">
        <span>Show on the vehicle</span>
        <Toggle checked={canvas.showOnModel} onChange={canvas.setShowOnModel} ariaLabel="Show the canvas on the vehicle" />
      </div>

      <AddSection canvas={canvas} />

      {canvas.notice ? (
        <p className={`lv-slot-note ${canvas.notice.tone ? `is-${canvas.notice.tone}` : ""}`} role="status">
          <span>{canvas.notice.text}</span>
          <button type="button" className="cx-icon-btn lv-cv-notice-close" onClick={canvas.clearNotice} aria-label="Dismiss">
            <X aria-hidden="true" />
          </button>
        </p>
      ) : null}
      {canvas.busy ? <Note tone="busy">{canvas.busy}</Note> : null}

      {canvas.missing.length ? (
        <div className="lv-cv-block">
          <span className="cx-label">Missing files</span>
          <ul className="lv-cv-missing">
            {canvas.missing.map((entry) => (
              <li key={`${entry.kind}:${entry.path}`}>
                <span className="lv-cv-missing-name" title={`${entry.path}: ${entry.error}`}>{fileNameOf(entry.path)}</span>
                <button type="button" className="lv-link" onClick={() => canvas.locate(entry)}>Locate…</button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {items.length ? (
        <div className="lv-cv-block">
          <span className="cx-label">{`Items · ${items.length}`}</span>
          <ul className="lv-cv-rows" aria-label="Canvas items, top first">
            {[...items].reverse().map((item, reversedIndex) => (
              <ItemRow key={item.id} canvas={canvas} item={item} index={items.length - 1 - reversedIndex} count={items.length} />
            ))}
          </ul>
        </div>
      ) : <p className="lv-cv-intro">Fill a part or add an image, text or shape, then click where it goes on the vehicle or the sheet.</p>}

      {canvas.selected ? <ItemInspector canvas={canvas} item={canvas.selected} /> : null}

      <OutputSection canvas={canvas} s={s} />
    </section>
  );
}
