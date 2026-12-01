import { useEffect, useLayoutEffect, useRef, useState, type RefObject, type PointerEvent } from 'react';
import type { Rect } from './photoGeometry';

export function fittedSize(w: number, h: number, areaW: number, areaH: number) {
  if (![w, h, areaW, areaH].every((n) => Number.isFinite(n) && n > 0)) return null;
  const ratio = Math.min(areaW / w, areaH / h, 1);
  return { width: w * ratio, height: h * ratio };
}
export function zoomScroll(
  size: { width: number; height: number },
  area: { width: number; height: number },
  old: number,
  next: number,
  scroll: { left: number; top: number },
  cursor: { x: number; y: number },
) {
  const axis = (length: number, available: number, before: number, point: number) => {
    const oldPad = Math.max(0, (available - length * old) / 2),
      newPad = Math.max(0, (available - length * next) / 2);
    const fraction = (before + point - oldPad) / (length * old);
    return Math.max(
      0,
      Math.min(Math.max(0, length * next - available), newPad + fraction * length * next - point),
    );
  };
  return {
    left: axis(size.width, area.width, scroll.left, cursor.x),
    top: axis(size.height, area.height, scroll.top, cursor.y),
  };
}
export function usePhotoZoom(
  viewport: RefObject<HTMLDivElement | null>,
  image: RefObject<HTMLImageElement | null>,
  ready: boolean,
  locked: boolean,
  drawing: boolean,
  marking: boolean,
) {
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const pending = useRef<{ left: number; top: number } | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const moved = useRef(false);
  useLayoutEffect(() => {
    const area = viewport.current,
      img = image.current;
    if (!ready || !area || !img) return;
    const measure = () =>
      setSize(fittedSize(img.naturalWidth, img.naturalHeight, area.clientWidth, area.clientHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [ready, viewport, image]);
  const change = (next: number, cursor?: { x: number; y: number }) => {
    const area = viewport.current;
    if (!area || locked || drawing) return;
    next = Math.max(1, Math.min(8, next));
    if (size)
      pending.current = zoomScroll(
        size,
        { width: area.clientWidth, height: area.clientHeight },
        zoom,
        next,
        { left: area.scrollLeft, top: area.scrollTop },
        cursor || { x: area.clientWidth / 2, y: area.clientHeight / 2 },
      );
    setZoom(next);
  };
  useLayoutEffect(() => {
    if (pending.current && viewport.current) {
      viewport.current.scrollLeft = pending.current.left;
      viewport.current.scrollTop = pending.current.top;
      pending.current = null;
    }
  }, [zoom, size, viewport]);
  useEffect(() => {
    const area = viewport.current;
    if (!area || !ready) return;
    const wheel = (event: WheelEvent) => {
      if ((event.target as Element)?.closest('.tag-popover') || locked || drawing) return;
      event.preventDefault();
      const r = area.getBoundingClientRect(),
        delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.clientHeight : 1);
      change(zoom * Math.exp(-delta * 0.0015), { x: event.clientX - r.left, y: event.clientY - r.top });
    };
    area.addEventListener('wheel', wheel, { passive: false });
    return () => area.removeEventListener('wheel', wheel);
  }, [ready, zoom, size, locked, drawing]);
  const down = (event: PointerEvent<HTMLDivElement>) => {
    const area = viewport.current;
    const control = (event.target as Element)?.closest('button,input,select,.tag-popover');
    if (
      !area ||
      zoom <= 1 ||
      locked ||
      drawing ||
      control ||
      !(event.button === 1 || (event.button === 0 && (event.altKey || !marking)))
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    moved.current = false;
    pan.current = { x: event.clientX, y: event.clientY, left: area.scrollLeft, top: area.scrollTop };
    area.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const area = viewport.current,
      p = pan.current;
    if (!area || !p) return;
    event.preventDefault();
    event.stopPropagation();
    if (Math.hypot(event.clientX - p.x, event.clientY - p.y) > 3) moved.current = true;
    area.scrollLeft = p.left - event.clientX + p.x;
    area.scrollTop = p.top - event.clientY + p.y;
  };
  const up = (event: PointerEvent<HTMLDivElement>) => {
    if (!pan.current) return;
    event.stopPropagation();
    pan.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return {
    zoom,
    size,
    change,
    down,
    move,
    up,
    click: (event: React.MouseEvent) => {
      if (moved.current) {
        event.preventDefault();
        event.stopPropagation();
        moved.current = false;
      }
    },
    focus: (rect: Rect) => {
      const area = viewport.current;
      if (!area || !size) return;
      area.scrollLeft = (rect.x + rect.w / 2) * size.width * zoom - area.clientWidth / 2;
      area.scrollTop = (rect.y + rect.h / 2) * size.height * zoom - area.clientHeight / 2;
    },
  };
}
