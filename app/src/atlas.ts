import L from 'leaflet';
import towns from './map-data/places.json';
import type { MapPoint } from './placeData';

type Box = { left: number; right: number; top: number; bottom: number };
function intersects(a: Box, b: Box) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

// All annotations use projected coordinates. Give family places priority over town names.
export function drawAtlasNotes(
  map: L.Map,
  pane: HTMLElement,
  points: MapPoint[],
  selected: string,
  detailed: boolean,
) {
  const { x: width, y: height } = map.getSize();
  const origin = map.containerPointToLayerPoint([0, 0]);
  const layer = document.createElement('div');
  layer.className = 'atlas-notes leaflet-zoom-hide';
  L.DomUtil.setPosition(layer, origin);
  layer.style.width = width + 'px';
  layer.style.height = height + 'px';
  pane.replaceChildren(layer);
  if (!width || !height) return;
  const bounds = map.getBounds();
  const occupied: Box[] = [
    { left: 0, right: 64, top: 0, bottom: 114 },
    { left: width - 91, right: width, top: 0, bottom: 93 },
    { left: 0, right: width, top: height - 34, bottom: height },
  ];
  const active = points
    .filter((p) => bounds.contains([p.lat, p.lon]))
    .map((p) => ({ p, xy: map.latLngToContainerPoint([p.lat, p.lon]) }))
    .sort((a, b) => Number(b.p.id === selected) - Number(a.p.id === selected));
  for (const {
    xy: { x, y },
  } of active)
    occupied.push({ left: x - 13, right: x + 13, top: y - 16, bottom: y + 16 });

  const limit = Math.max(6, Math.min(70, Math.floor((width * height) / 9500)));
  let count = 0;
  function label(x: number, y: number, text: string, family: boolean) {
    if (count >= limit || !text) return;
    const el = L.DomUtil.create('span', family ? 'atlas-caption' : 'atlas-town', layer);
    el.textContent = text;
    const w = el.offsetWidth,
      h = el.offsetHeight;
    const pad = family ? 18 : 6;
    const choices = family
      ? [
          [x + pad, y - h / 2],
          [x - w - pad, y - h / 2],
          [x - w / 2, y + 20],
          [x - w / 2, y - h - 20],
        ]
      : [[x + pad, y - h / 2]];
    for (const [left, top] of choices) {
      const box = { left: left - 4, top: top - 3, right: left + w + 4, bottom: top + h + 3 };
      if (!family) box.left -= 10;
      if (
        box.left < 4 ||
        box.top < 4 ||
        box.right > width - 4 ||
        box.bottom > height - 4 ||
        occupied.some((area) => intersects(box, area))
      )
        continue;
      el.style.left = Math.round(left) + 'px';
      el.style.top = Math.round(top) + 'px';
      occupied.push(box);
      count++;
      return;
    }
    el.remove();
  }
  for (const { p, xy } of active) {
    if (p.label) label(xy.x, xy.y, p.label, true);
  }
  if (detailed) return;
  // Draw a modest graticule with spacing that follows the current zoom.
  const span = bounds.getEast() - bounds.getWest();
  const step =
    [
      0.0001, 0.00025, 0.0005, 0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30,
      45, 90,
    ].find((value) => value * width >= span * 90) || 90;
  for (let x = Math.ceil(bounds.getWest() / step) * step; x < bounds.getEast(); x += step) {
    const line = L.DomUtil.create('i', 'atlas-meridian', layer);
    line.style.left = map.latLngToContainerPoint([0, x]).x + 'px';
  }
  for (let y = Math.ceil(bounds.getSouth() / step) * step; y < bounds.getNorth(); y += step) {
    const line = L.DomUtil.create('i', 'atlas-parallel', layer);
    line.style.top = map.latLngToContainerPoint([y, 0]).y + 'px';
  }
  // The local Natural Earth file ends with the major cities.
  for (let i = towns.length - 1; i >= 0 && count < limit; i--) {
    const t = towns[i];
    if (!bounds.contains([t.lat, t.lon])) continue;
    const { x, y } = map.latLngToContainerPoint([t.lat, t.lon]);
    if (active.some(({ xy }) => Math.abs(x - xy.x) < 29 && Math.abs(y - xy.y) < 23)) continue;
    label(x, y, t.name, false);
  }
}

export function addPin(group: L.LayerGroup, point: MapPoint, choose?: (id: string) => void) {
  const text = document.createElement('span');
  text.textContent = point.title + (point.approximate ? ' · центр населённого пункта' : '');
  const icon = L.divIcon({
    className: 'atlas-pin' + (point.approximate ? ' approximate' : ''),
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    tooltipAnchor: [0, -13],
    html: '<span aria-hidden="true"></span>',
  });
  const marker = L.marker([point.lat, point.lon], {
    icon,
    keyboard: !!choose,
    interactive: !!choose,
    bubblingMouseEvents: false,
  }).addTo(group);
  const el = marker.getElement()!;
  if (choose) {
    el.setAttribute('aria-label', text.textContent);
    marker.bindTooltip(text, { direction: 'auto', className: 'atlas-tooltip' });
    marker.on('click', () => choose(point.id));
    el.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        L.DomEvent.stop(event);
        choose(point.id);
      }
    });
  } else {
    el.setAttribute('aria-hidden', 'true');
    el.style.pointerEvents = 'none';
  }
  return marker;
}
