import { useEffect, useRef, useState } from 'react';
import { Globe2, Scan } from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import land from './map-data/land.json';
import type { MapPoint } from './placeData';
import { addPin, drawAtlasNotes } from './atlas';
import { mark } from './letopis/Frame';
import './atlas.css';

function Compass() {
  return (
    <svg className="atlas-compass" viewBox="-40 -40 80 80" aria-hidden="true">
      <circle r="26" fill="#fff4d6" fillOpacity=".73" stroke="#a5713e" />
      <circle r="22" fill="none" stroke="#9e6031" strokeDasharray="1 3.32" strokeWidth="3" />
      {[45, 135, 225, 315, 0, 90, 180, 270].map((angle) => (
        <g key={angle} transform={`rotate(${angle}) scale(${angle % 90 ? 0.59 : 1})`}>
          <path d="M0 -30 L6 0 H-6 Z" fill="#f7cf84" stroke="#884629" strokeWidth=".8" />
          <path d="M0 -30 V0 H-6 Z" fill={angle === 0 ? '#9d2518' : '#82502c'} />
        </g>
      ))}
      <circle r="5" fill="#a13721" stroke="#ffe2a4" strokeWidth="2" />
      <text x="0" y="-31" textAnchor="middle" fill="#772b1a" fontSize="10" fontWeight="600">
        С
      </text>
    </svg>
  );
}

function fit(map: L.Map, points: MapPoint[]) {
  if (!points.length) {
    map.setView([50, 45], 3, { animate: false });
    return;
  }
  const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lon] as [number, number]));
  map.fitBounds(bounds, { padding: [48, 42], maxZoom: 7, animate: false });
}

export function MapCanvas({
  points = [],
  selected = '',
  onSelect,
  onPick,
  center,
  focusLabel,
  onReset,
}: {
  points?: MapPoint[];
  selected?: string;
  onSelect?: (id: string) => void;
  onPick?: (lat: number, lon: number) => void;
  center?: [number, number];
  focusLabel?: string;
  onReset?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const pins = useRef(new Map<string, L.Marker>());
  const fitted = useRef(false);
  const pick = useRef(onPick),
    select = useRef(onSelect);
  pick.current = onPick;
  select.current = onSelect;
  const [online, setOnline] = useState(false),
    [tileError, setTileError] = useState(false);
  const lookup =
    center && focusLabel
      ? { id: '__search__', lat: center[0], lon: center[1], title: focusLabel, label: focusLabel }
      : null;
  const all = lookup ? [lookup, ...points] : points;
  const active = lookup?.id || selected;
  const pointKey = JSON.stringify(all);
  const selectable = !!onSelect;
  useEffect(() => {
    const m = L.map(host.current!, {
      center: [50, 45],
      zoom: 3,
      minZoom: 2,
      maxZoom: 18,
      worldCopyJump: true,
      zoomControl: false,
    });
    map.current = m;
    fitted.current = false;
    L.control.zoom({ zoomInTitle: 'Приблизить', zoomOutTitle: 'Отдалить' }).addTo(m);
    L.control.scale({ imperial: false, maxWidth: 86 }).addTo(m);
    m.attributionControl.setPrefix(
      '<a href="https://leafletjs.com/" target="_blank" rel="noreferrer">Leaflet</a>',
    );
    m.createPane('atlas').setAttribute('aria-hidden', 'true');
    m.on('click', (e: L.LeafletMouseEvent) =>
      pick.current?.(e.latlng.lat, ((((e.latlng.lng + 180) % 360) + 360) % 360) - 180),
    );
    const observer = new ResizeObserver(() => m.invalidateSize({ animate: false }));
    observer.observe(host.current!);
    return () => {
      observer.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    const m = map.current!;
    if (!online) {
      const layer = L.geoJSON(land as any, {
        interactive: false,
        style: { color: '#ad8251', weight: 1.25, fillColor: '#f5e5bf', fillOpacity: 0.97 },
      }).addTo(m);
      const source = 'Natural Earth · Public domain';
      m.attributionControl.addAttribution(source);
      return () => {
        m.attributionControl.removeAttribution(source);
        layer.remove();
      };
    }
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
      referrerPolicy: 'strict-origin-when-cross-origin',
    });
    const failed = () => {
      setTileError(true);
      setOnline(false);
    };
    layer.on('tileerror', failed).addTo(m);
    return () => {
      layer.off('tileerror', failed);
      layer.remove();
    };
  }, [online]);
  useEffect(() => {
    const m = map.current!;
    const group = L.layerGroup().addTo(m);
    const entries = new Map<string, L.Marker>();
    for (const p of all) {
      const choose = selectable && p !== lookup ? (id: string) => select.current?.(id) : undefined;
      const pin = addPin(group, p, choose);
      pin.getElement()?.classList.toggle('lookup', p === lookup);
      entries.set(p.id, pin);
    }
    pins.current = entries;
    if (points.length && !center && (!pick.current || !fitted.current)) fit(m, points);
    fitted.current = true;
    return () => {
      group.remove();
      entries.clear();
    };
  }, [pointKey, selectable]);
  useEffect(() => {
    if (center) map.current?.setView(center, Math.max(7, map.current.getZoom()), { animate: false });
  }, [center]);
  useEffect(() => {
    const m = map.current!;
    pins.current.forEach((pin, id) => {
      const chosen = id === active;
      pin.getElement()?.classList.toggle('chosen', chosen);
      pin.setZIndexOffset(chosen ? 1000 : 0);
    });
    const point = pins.current.get(active);
    if (point && !lookup) m.panTo(point.getLatLng());
    const pane = m.getPane('atlas')!;
    const redraw = () => drawAtlasNotes(m, pane, all, active, online);
    redraw();
    m.on('moveend resize', redraw);
    return () => {
      m.off('moveend resize', redraw);
    };
  }, [active, pointKey, online, selectable]);
  return (
    <div className="map-shell">
      <div className="atlas-frame">
        <div
          ref={host}
          className={'family-map' + (onPick ? ' picking' : '') + (online ? ' detailed' : '')}
          role="region"
          aria-label="Карта семейной истории"
        />
        <Compass />
        {['nw', 'ne', 'se', 'sw'].map((side) => (
          <span key={side}>{mark('margin-corner', 'atlas-corner ' + side)}</span>
        ))}
      </div>
      <div className="map-controls">
        {onReset && (
          <button
            type="button"
            onClick={() => {
              onReset();
              if (map.current) fit(map.current, points);
            }}
          >
            <Scan size={16} />
            Общий вид
          </button>
        )}
        <button
          type="button"
          aria-pressed={online}
          onClick={() => {
            setTileError(false);
            setOnline(!online);
          }}
        >
          <Globe2 size={16} />
          {online ? 'Вернуть старинную карту' : 'Подробная карта · интернет'}
        </button>
        <span>
          {onPick ? 'Нажмите на карту, чтобы выбрать точку' : 'Нажмите на метку, чтобы открыть материалы'}
        </span>
      </div>
      {tileError && (
        <p role="status" className="muted">
          Подробная карта недоступна. Открыта карта из архива.
        </p>
      )}
    </div>
  );
}
