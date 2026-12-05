import { useCallback, useEffect, useRef, useState } from 'react';

export type View = { x: number; y: number; k: number };

const MIN_K = 0.05;
const MAX_K = 8;

const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));

/**
 * Pan and zoom for an element: drag or one-finger pan, wheel or pinch zoom
 * around the pointer, double-click/tap to zoom in. The view maps content
 * coordinates to screen as screen = content * k + (x, y).
 */
export function usePanZoom<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [animating, setAnimating] = useState(false);

  const zoomAt = useCallback((sx: number, sy: number, factor: number) => {
    setAnimating(false);
    setView((v) => {
      const k = clampK(v.k * factor);
      const f = k / v.k;
      return { k, x: sx - (sx - v.x) * f, y: sy - (sy - v.y) * f };
    });
  }, []);

  /**
   * Shows the content box (x, y, w, h) centred in the element, leaving
   * `inset` px free on each side for floating controls.
   */
  const fit = useCallback(
    (
      x: number,
      y: number,
      w: number,
      h: number,
      opts: { animate?: boolean; maxK?: number; inset?: { top: number; right: number; bottom: number; left: number } } = {},
    ) => {
      const el = ref.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const i = opts.inset ?? { top: 0, right: 0, bottom: 0, left: 0 };
      const aw = Math.max(r.width - i.left - i.right, r.width * 0.4);
      const ah = Math.max(r.height - i.top - i.bottom, r.height * 0.4);
      const k = clampK(Math.min(aw / w, ah / h, opts.maxK ?? MAX_K));
      setAnimating(!!opts.animate);
      setView({ k, x: i.left + aw / 2 - (x + w / 2) * k, y: i.top + ah / 2 - (y + h / 2) * k });
    },
    [],
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const pointers = new Map<number, { x: number; y: number }>();
    let last: { x: number; y: number; d: number } | null = null;
    let lastTap = 0;

    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const centre = () => {
      const ps = [...pointers.values()];
      const x = ps.reduce((t, p) => t + p.x, 0) / ps.length;
      const y = ps.reduce((t, p) => t + p.y, 0) / ps.length;
      const d = ps.length > 1 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) : 0;
      return { x, y, d };
    };

    const onDown = (e: PointerEvent) => {
      if ((e.target as Element).closest('[data-no-pan]')) return;
      pointers.set(e.pointerId, local(e));
      last = centre();
      el.setPointerCapture(e.pointerId);
      if (e.pointerType === 'touch' && pointers.size === 1) {
        const now = Date.now();
        if (now - lastTap < 300) zoomAt(last.x, last.y, 2);
        lastTap = now;
      }
    };
    const onMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, local(e));
      const c = centre();
      if (last) {
        const prev = last;
        setAnimating(false);
        setView((v) => {
          let { x, y, k } = v;
          x += c.x - prev.x;
          y += c.y - prev.y;
          if (c.d && prev.d) {
            const nk = clampK(k * (c.d / prev.d));
            const f = nk / k;
            x = c.x - (c.x - x) * f;
            y = c.y - (c.y - y) * f;
            k = nk;
          }
          return { x, y, k };
        });
      }
      last = c;
    };
    const onUp = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      last = pointers.size ? centre() : null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(p.x, p.y, Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    const onDbl = (e: MouseEvent) => {
      const p = local(e);
      zoomAt(p.x, p.y, e.shiftKey ? 0.5 : 2);
    };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('dblclick', onDbl);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('dblclick', onDbl);
    };
  }, [zoomAt]);

  const zoomBy = useCallback(
    (factor: number) => {
      const r = ref.current?.getBoundingClientRect();
      if (r) zoomAt(r.width / 2, r.height / 2, factor);
    },
    [zoomAt],
  );

  return { ref, view, animating, fit, zoomBy };
}
