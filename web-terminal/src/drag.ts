/**
 * Dragging a panel away with the finger: the drawer to the left, a sheet down. The panel
 * follows the finger; let go far enough (or flicked) it goes, else it eases back.
 */
export interface DragAway {
  axis: 'x' | 'y';
  /** The way it leaves along the axis: 1 right / down, -1 left / up. */
  sign: 1 | -1;
  /** Only a drag that starts on one of these moves it (a selector); all of it otherwise. */
  from?: string;
  /** How far gone it is (0…1), for the backdrop. */
  onMove?: (gone: number) => void;
  /** Let go past the point of no return: put it away (the panel is still where it was dropped). */
  onAway: () => void;
}

const SLOP = 10; // px before it's a drag, not a tap or a scroll

export function dragAway(el: HTMLElement, o: DragAway) {
  let id = -1;
  let start = 0, cross = 0, at = 0, lastT = 0, speed = 0;
  let dragging = false;
  const along = (e: PointerEvent) => (o.axis === 'x' ? e.clientX : e.clientY);
  const across = (e: PointerEvent) => (o.axis === 'x' ? e.clientY : e.clientX);
  const size = () => Math.max(1, o.axis === 'x' ? el.offsetWidth : el.offsetHeight);
  const place = (px: number) => {
    el.style.transform = px ? `translate${o.axis.toUpperCase()}(${(px * o.sign).toFixed(1)}px)` : '';
    o.onMove?.(Math.min(1, px / size()));
  };

  el.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || (o.from && !(e.target as Element).closest(o.from))) return;
    id = e.pointerId;
    start = along(e);
    cross = across(e);
    at = speed = 0;
    lastT = e.timeStamp;
    dragging = false;
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    if (!dragging) {
      const side = Math.abs(across(e) - cross);
      if (side > SLOP && side > Math.abs(along(e) - start)) id = -1; // a scroll
      if (id < 0 || (along(e) - start) * o.sign < SLOP) return;
      dragging = true;
      start += SLOP * o.sign; // (from here: no jump by the distance that made it a drag)
      el.setPointerCapture(id);
      el.style.transition = 'none';
    }
    const px = Math.max(0, (along(e) - start) * o.sign);
    speed = 0.7 * ((px - at) / Math.max(1, e.timeStamp - lastT)) + 0.3 * speed;
    at = px;
    lastT = e.timeStamp;
    place(px);
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== id) return;
    id = -1;
    if (!dragging) return;
    dragging = false;
    if (e.timeStamp - lastT > 80) speed = 0; // the finger had stopped
    if (e.type === 'pointerup' && (at > size() * 0.35 || speed > 0.5)) {
      el.style.transition = '';
      o.onAway();
      return;
    }
    el.style.transition = 'transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1)';
    place(0);
    window.setTimeout(() => {
      if (!dragging) el.style.transition = '';
    }, 260);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
}
