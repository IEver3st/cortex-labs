import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { stat } from "@tauri-apps/plugin-fs";
import { ImageOff } from "lucide-react";
import { inspectLiveryImage } from "../../lib/livery-image.js";

export function useLiveryImages(paths) {
  const [imageCache] = useState(() => new Map());
  const [, setVersion] = useState(0);
  const key = (paths || []).join("\n");
  useEffect(() => {
    let cancelled = false;
    const active = new Set(key ? key.split("\n") : []);
    for (const path of imageCache.keys()) if (!active.has(path)) imageCache.delete(path);
    (async () => {
      for (const path of active) {
        if (cancelled) return;
        let stamp = "";
        try {
          const info = await stat(path);
          if (cancelled) return;
          stamp = `${info.mtime?.getTime?.() ?? ""}:${info.size}`;
        } catch (error) {
          if (cancelled) return;
          imageCache.set(path, { status: "error", stamp: "", error: "the file is missing or cannot be read" });
          if (!cancelled) setVersion((value) => value + 1);
          continue;
        }
        const cached = imageCache.get(path);
        if (cached && cached.stamp === stamp && cached.status !== "loading") continue;
        imageCache.set(path, { status: "loading", stamp });
        if (!cancelled) setVersion((value) => value + 1);
        try {
          const image = await inspectLiveryImage(path);
          if (cancelled) return;
          imageCache.set(path, { status: "ready", stamp, ...image });
        } catch (error) {
          if (cancelled) return;
          imageCache.set(path, { status: "error", stamp, error: String(error?.message || error) });
        }
        if (!cancelled) setVersion((value) => value + 1);
      }
    })();
    return () => { cancelled = true; };
  }, [key, imageCache]);
  return (path) => imageCache.get(path) || { status: "loading" };
}

const dictionaryListeners = new Set();

export function notifyLiveryDictionariesChanged(modelPath) {
  for (const listener of dictionaryListeners) listener(modelPath);
}

export function useLiveryDictionaries(modelPath, enabled) {
  const [state, setState] = useState({ status: "idle", modelPath: "", list: [], error: "" });
  const [token, setToken] = useState(0);
  useEffect(() => {
    const listener = (changed) => {
      if (samePath(changed, modelPath)) setToken((value) => value + 1);
    };
    dictionaryListeners.add(listener);
    return () => dictionaryListeners.delete(listener);
  }, [modelPath]);
  useEffect(() => {
    if (!enabled || !modelPath) {
      setState({ status: "idle", modelPath: "", list: [], error: "" });
      return undefined;
    }
    let cancelled = false;
    setState((current) => ({
      status: "loading",
      modelPath,
      list: samePath(current.modelPath, modelPath) ? current.list : [],
      error: "",
    }));
    invoke("livery_dictionaries", { modelPath })
      .then((result) => { if (!cancelled) setState({ status: "ready", modelPath, list: result?.dictionaries || [], error: "" }); })
      .catch((error) => { if (!cancelled) setState({ status: "error", modelPath, list: [], error: String(error?.message || error) }); });
    return () => { cancelled = true; };
  }, [enabled, modelPath, token]);
  const reload = useCallback(() => setToken((value) => value + 1), []);
  return { ...state, reload };
}

function samePath(a, b) {
  return Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
}

export function Thumb({ image, label }) {
  if (image?.status === "ready" && image.thumb) return <img className="lv-liv-thumb" src={image.thumb} alt="" draggable={false} />;
  if (image?.status === "error") {
    return (
      <span className="lv-liv-thumb is-empty" title={`${label} could not be read`}>
        <ImageOff aria-hidden="true" />
      </span>
    );
  }
  return <span className="lv-liv-thumb is-loading" aria-hidden="true" />;
}
