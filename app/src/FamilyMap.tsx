import { useEffect, useMemo, useState } from 'react';
import { counted } from './letopis/model';
import { mark } from './letopis/Frame';
import { MapPin, Search, ChevronRight, Plus, X, MapPinOff } from 'lucide-react';
import { useArchive } from './context';
import { familyEvents } from './eventData';
import { Empty } from './components';
import { api, type Item } from './api';
import { materialPlaces, isPhoto, isVideo, isDocument } from './materials';

export { eventPoint, findPlaces, type MapPoint } from './placeData';
import { eventPoint, findPlaces, placeKey, type MapPoint } from './placeData';
export { MapCanvas } from './MapCanvas';
import { MapCanvas } from './MapCanvas';
export type Settlement = {
  name: string;
  lat: number;
  lon: number;
  country: string;
  region?: string;
  district?: string;
  kind?: string;
  id?: number;
};
export function PlaceSearch({ onChoose }: { onChoose: (p: Settlement) => void }) {
  const { archive } = useArchive();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Settlement[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState('');
  const known: Settlement[] = [...archive.data.media, ...(archive.data.events || [])]
    .filter((m) => m.place && typeof m.latitude === 'number' && typeof m.longitude === 'number')
    .map((m) => ({ name: m.place, lat: m.latitude, lon: m.longitude, country: 'Место из семейного архива' }));
  const local: Settlement[] = [
    ...known.filter(
      (p) =>
        query.trim().length > 1 &&
        query
          .toLowerCase()
          .split(/\s+/)
          .every((q) => p.name.toLowerCase().includes(q)),
    ),
    ...findPlaces(query),
  ];
  const matches = [...results, ...local]
    .filter((p, i, all) => all.findIndex((x) => x.lat === p.lat && x.lon === p.lon) === i)
    .slice(0, 40);
  useEffect(() => {
    let live = true;
    setResults([]);
    setError('');
    if (query.trim().length < 2) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const timer = setTimeout(
      () =>
        api<Settlement[]>('search_places', { query })
          .then((rows) => {
            if (live) setResults(Array.isArray(rows) ? rows : []);
          })
          .catch(() => {
            if (live)
              setError('Полный справочник недоступен. Проверьте наличие places.sqlite рядом с программой.');
          })
          .finally(() => {
            if (live) setLoading(false);
          }),
      200,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  return (
    <div className="place-search">
      <label className="search">
        <Search size={16} />
        <input
          aria-label="Найти город, село или деревню"
          placeholder="Город, село, деревня — можно добавить район…"
          maxLength={160}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (matches[0]) {
                onChoose(matches[0]);
                setQuery('');
              }
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              setQuery('');
            }
          }}
        />
      </label>
      {query && (
        <div className="place-results">
          {matches.map((p) => (
            <button
              type="button"
              key={`${p.lat}:${p.lon}`}
              onClick={() => {
                onChoose(p);
                setQuery('');
              }}
            >
              <MapPin size={15} />
              <span>
                {p.name}
                <small>{[p.kind, p.district, p.region, p.country].filter(Boolean).join(' · ')}</small>
              </span>
            </button>
          ))}
          {loading && <p role="status">Поиск в справочнике…</p>}
          {error && <p role="status">{error}</p>}
          {!loading && !matches.length && (
            <p>
              {query.trim().length < 2
                ? 'Введите хотя бы две буквы.'
                : 'Населённый пункт не найден. Уточните район или выберите точку на карте вручную.'}
            </p>
          )}
        </div>
      )}
      <small className="place-attribution">
        Локальный справочник{' '}
        <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
          GeoNames
        </a>{' '}
        ·{' '}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
          CC BY 4.0
        </a>
      </small>
    </div>
  );
}
function describe(place: { events: Item[]; photos: Item[]; videos: Item[]; documents: Item[] }) {
  return [
    place.events.length && counted(place.events.length, 'событие', 'события', 'событий'),
    place.photos.length && counted(place.photos.length, 'фотография', 'фотографии', 'фотографий'),
    place.videos.length && place.videos.length + ' видео',
    place.documents.length && counted(place.documents.length, 'документ', 'документа', 'документов'),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function FamilyMap() {
  const { archive, event: openEvent, browse, photo } = useArchive();
  const [selected, setSelected] = useState(''),
    [query, setQuery] = useState(''),
    [center, setCenter] = useState<[number, number]>(),
    [focusLabel, setFocusLabel] = useState('');
  const reset = () => {
    setSelected('');
    setCenter(undefined);
    setFocusLabel('');
  };
  const groups = useMemo(() => materialPlaces(archive.data, query), [archive.data, query]);
  const points = groups.flatMap((g) =>
    g.point
      ? [
          {
            ...g.point,
            label: g.title.split(',')[0],
            title: [g.title, describe(g)].join(' · '),
          },
        ]
      : [],
  );
  const choose = (key: string) => {
    const group = groups.find((g) => g.key === key);
    if (!group) return;
    setCenter(undefined);
    setFocusLabel('');
    setSelected(key);
    browse?.({ kind: 'place', key, title: group.title, query });
  };
  const missing = useMemo(() => {
    const media = archive.data.media.filter((m) => !placeKey(m));
    return {
      events: familyEvents(archive.data).filter((e) => !placeKey(e)),
      photos: media.filter(isPhoto),
      videos: media.filter(isVideo),
      documents: media.filter(isDocument),
    };
  }, [archive.data]);
  const missingSummary = describe(missing);
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">География семьи</div>
          <h1>Карта</h1>
          <p>Места жизни, семейные события и фотографии</p>
        </div>
        <button className="primary" onClick={() => openEvent?.('new')}>
          <Plus size={17} />
          Добавить событие
        </button>
      </div>
      <div className="map-page-layout">
        <section aria-label="Карта и поиск мест">
          <PlaceSearch
            onChoose={(p) => {
              const key = placeKey({ id: 'city', latitude: p.lat, longitude: p.lon });
              if (groups.some((g) => g.key === key)) choose(key);
              else {
                setSelected('');
                setFocusLabel(p.name);
              }
              setCenter([p.lat, p.lon]);
            }}
          />
          <MapCanvas
            points={points}
            selected={selected}
            center={center}
            focusLabel={focusLabel}
            onReset={reset}
            onSelect={choose}
          />
          {focusLabel && (
            <p className="atlas-hint" role="status">
              Найдено место «{focusLabel}». По выбранным условиям здесь пока нет материалов.
            </p>
          )}
          <div className="atlas-key">
            <span>
              <i />
              Точное место
            </span>
            <span>
              <i className="approximate" />
              Центр населённого пункта
            </span>
          </div>
        </section>
        <aside className="map-event-list" aria-label="Указатель мест">
          <h2>{mark('rosette', 'atlas-rosette')}Места семьи</h2>
          <div className="atlas-filter">
            <Search size={17} />
            <input
              aria-label="Найти материалы на карте"
              placeholder="Место, событие, фото или человек…"
              value={query}
              onChange={(e) => {
                reset();
                setQuery(e.target.value);
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="Сбросить поиск"
                onClick={() => {
                  reset();
                  setQuery('');
                }}
              >
                <X size={16} />
              </button>
            )}
          </div>
          <small role="status">
            {counted(points.length, 'место', 'места', 'мест')} на карте
            {groups.length > points.length && ' · без координат — ' + (groups.length - points.length)}
          </small>
          <div className="atlas-register">
            {groups.map((g) => (
              <button
                key={g.key}
                className={'map-event-row' + (selected === g.key ? ' selected' : '')}
                aria-current={selected === g.key ? 'location' : undefined}
                onClick={() => choose(g.key)}
              >
                {g.point ? <MapPin size={18} /> : <MapPinOff size={18} />}
                <span>
                  <strong>{g.title}</strong>
                  <small>
                    {describe(g)}
                    {!g.point && ' · без координат'}
                  </small>
                </span>
                <ChevronRight size={15} />
              </button>
            ))}
            {!groups.length && (
              <Empty>
                {query
                  ? 'По вашему запросу ничего не найдено.'
                  : 'Укажите место в фотографии или событии, и оно появится здесь.'}
              </Empty>
            )}
            {missingSummary && !query && (
              <details className="unlocated-materials">
                <summary>
                  Без места<small>{missingSummary}</small>
                </summary>
                {missing.events.map((e) => (
                  <button key={'event:' + e.id} onClick={() => openEvent?.(e.id)}>
                    {e.title}
                  </button>
                ))}
                {[...missing.photos, ...missing.videos, ...missing.documents].map((m) => (
                  <button key={m.id} onClick={() => photo(m.id)}>
                    {m.title || 'Без названия'}
                  </button>
                ))}
              </details>
            )}
          </div>
        </aside>
      </div>
    </>
  );
}
