import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as Pointer,
} from 'react';
import { treeLayout } from '../treeLayout';
import { fullName, years } from '../api';
import { counted, shortName } from './model';
import { icons, mark, Lineage, Portrait, useBook } from './Frame';
const branches = [
  ['all', 'Весь род'],
  ['family', 'Близкие'],
  ['ancestors', 'Предки'],
  ['descendants', 'Потомки'],
  ['kin', 'Братья и сёстры'],
];
type XY = { x: number; y: number };
type View = XY & { scale: number };
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(n, min));
const px = (value: number) => value + 'px';
const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: XY, b: XY) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function BookTree() {
  const { data, person, current, select, title, editor, navigate, theme, changeTheme, immersed, immerse } =
    useBook();
  const [mode, setMode] = useState(data.people.length > 14 ? 'family' : 'all');
  const [menu, setMenu] = useState(false);
  const [size, resize] = useState({ w: 1080, h: 720 });
  const [centered, center] = useState(false);
  const [view, setView] = useState<View>();
  // A search result or a relative opened from a card can change the center while zoomed.
  const lastCurrent = useRef(current);
  useLayoutEffect(() => {
    if (lastCurrent.current !== current) {
      lastCurrent.current = current;
      center(true);
      setView(undefined);
    }
  }, [current]);
  const surface = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, XY>());
  const moved = useRef(false);
  const start = useRef<XY>({ x: 0, y: 0 });
  const model = useMemo(() => treeLayout(data, current, mode, mode === 'kin'), [data, current, mode]);
  const { w, h } = size;
  const top = 12,
    bottom = 14;
  const points = Array.from(model.positions.values());
  const left = Math.min(...points.map((p) => p.x), 0),
    right = Math.max(...points.map((p) => p.x), 0);
  const min = Math.min(...points.map((p) => p.y), 0),
    max = Math.max(...points.map((p) => p.y), 0);
  const width = right - left + 278,
    height = max - min + 190;
  const fit = Math.max(0.02, Math.min(1.42, (w - 30) / width, (h - top - bottom) / height));
  const natural = Math.max(fit, Math.min(w < 650 ? 0.63 : 0.79, (h - top - bottom) / 370));
  const base = {
    scale: fit,
    x: w / 2 - ((left + right) * fit) / 2,
    y: (h + top - bottom) / 2 - ((min + max) / 2 + 27) * fit,
  };
  const display =
    view ||
    (fit < (w < 650 ? 0.31 : 0.45) || centered
      ? { x: w / 2, y: (h + top - bottom) / 2 - 24, scale: natural }
      : base);
  const zoom = (delta: number, anchor: XY = { x: w / 2, y: h / 2 }, to = anchor) => {
    const scale = clamp(display.scale * delta, Math.min(0.12, fit), 2.85);
    const ratio = scale / display.scale;
    setView({ scale, x: to.x + (display.x - anchor.x) * ratio, y: to.y + (display.y - anchor.y) * ratio });
  };
  const reset = () => {
    setView(undefined);
    center(false);
  };
  const focus = (id: string) => {
    select(id);
    center(true);
    setView(undefined);
  };
  useLayoutEffect(() => {
    const node = surface.current!;
    const update = () => {
      const w = node.clientWidth,
        h = node.clientHeight;
      if (w && h) resize({ w, h });
    };
    update();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        immerse(false);
        setMenu(false);
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [immerse]);
  useEffect(() => {
    const el = surface.current!;
    const scroll = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoom(Math.exp(-clamp(e.deltaY, -260, 260) * 0.002), {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    };
    el.addEventListener('wheel', scroll, { passive: false });
    return () => el.removeEventListener('wheel', scroll);
  });
  function coords(e: Pointer): XY {
    const rect = surface.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function down(e: Pointer<HTMLDivElement>) {
    if (e.button !== 0) return;
    setMenu(false);
    const pos = coords(e);
    if (!pointers.current.size) {
      start.current = pos;
      moved.current = false;
    }
    pointers.current.set(e.pointerId, pos);
    if (pointers.current.size > 1) moved.current = true;
  }
  function move(e: Pointer<HTMLDivElement>) {
    const map = pointers.current,
      prev = map.get(e.pointerId);
    if (!prev) return;
    const pos = coords(e);
    if (!moved.current && distance(start.current, pos) < 5) return;
    moved.current = true;
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
    const other = [...map].find(([id]) => id !== e.pointerId)?.[1];
    if (other)
      zoom(distance(pos, other) / Math.max(1, distance(prev, other)), mid(prev, other), mid(pos, other));
    else setView({ ...display, x: display.x + pos.x - prev.x, y: display.y + pos.y - prev.y });
    map.set(e.pointerId, pos);
  }
  function up(e: Pointer) {
    pointers.current.delete(e.pointerId);
  }
  const lines: string[] = [],
    unions: XY[] = [];
  const families = new Map<string, string[]>(),
    couples = new Set<string>();
  const key = (ids: string[]) => JSON.stringify([...ids].sort());
  for (const r of model.relationships) {
    if (r.kind === 'partner') couples.add(key([r.from_id, r.to_id]));
    if (r.kind === 'parent') families.set(r.to_id, [...(families.get(r.to_id) || []), r.from_id]);
  }
  for (const pair of couples) {
    const [a, b] = JSON.parse(pair).map((id: string) => model.positions.get(id)!);
    lines.push('M' + a.x + ' ' + a.y + ' L' + b.x + ' ' + b.y);
    unions.push(mid(a, b));
  }
  for (const [id, parents] of families) {
    const child = model.positions.get(id)!;
    const pp = parents.map((id) => model.positions.get(id)!);
    const sources = parents.length === 2 && couples.has(key(parents)) ? [mid(pp[0], pp[1])] : pp;
    for (const source of sources) {
      const from = source.y + (parents.length === 2 && couples.has(key(parents)) ? 0 : 107);
      const to = child.y - 54,
        bend = from + (to - from) * 0.48;
      lines.push('M' + source.x + ' ' + from + ' V' + bend + ' H' + child.x + ' V' + to);
    }
  }
  const head = Math.min(w / (title.length > 19 ? 32 : 23), h * 0.092);
  const style = {
    '--heading-size': px(clamp(head, 23, 80)),
    '--title-top': px(clamp(h * 0.038, 14, 52)),
    '--bar-top': px(clamp(h * 0.056, 18, 68)),
    '--wing': w > 1100 && title.length < 19 ? '2.32em' : '0px',
  } as CSSProperties;
  const count = new Set(points.map((p) => p.y)).size;
  return (
    <main id="tree" style={style}>
      <div id="landscape" aria-hidden="true" />
      <div className="scripture" aria-hidden="true">
        {['nw', 'ne', 'se', 'sw'].map((pos) => (
          <span key={pos}>{mark('margin-corner', 'nt ' + pos)}</span>
        ))}
      </div>
      <div className="title-area">
        <div className="heading">
          <i className="bird" />
          <Lineage />
          <i className="bird" />
        </div>
        <p id="summary">
          {counted(count, 'поколение', 'поколения', 'поколений')}
          <i className="gem" />
          {counted(points.length, 'человек', 'человека', 'человек')}
        </p>
      </div>
      <div className="branches">
        <button
          className="frame choose"
          title="Выбор ветви"
          aria-label="Выбор ветви"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          {icons('GitFork', 'fork')}
          <span>{branches.find(([key]) => key === mode)?.[1]}</span>
          {icons('ChevronDown', 'caret')}
        </button>
        {menu && (
          <section className="popup" id="modes">
            {branches.map(([id, label]) => (
              <button
                key={id}
                aria-pressed={mode === id}
                onClick={() => {
                  setMode(id);
                  reset();
                  setMenu(false);
                }}
              >
                {label}
                {icons('Check')}
              </button>
            ))}
            <button
              onClick={() => {
                focus(current);
                setMenu(false);
              }}
            >
              К выбранному человеку
            </button>
            {editor && <button onClick={() => navigate('graph')}>Граф и подробные связи</button>}
          </section>
        )}
      </div>
      <div className="paper-tools">
        {editor && (
          <button className="frame graph-entry" onClick={() => navigate('graph')}>
            {icons('GitFork')}
            <span>Граф</span>
          </button>
        )}
        <button
          id="print"
          className="frame"
          aria-label="Распечатать древо"
          title="Распечатать древо"
          onClick={() => window.print()}
        >
          {icons('Printer')}
          <span>Печать</span>
        </button>
      </div>
      <div
        id="view"
        ref={surface}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) up(e);
        }}
        onClickCapture={(e) => {
          if (moved.current && e.detail) {
            e.stopPropagation();
            moved.current = false;
          }
        }}
      >
        <div
          id="family"
          style={{
            transform: 'translate(' + display.x + 'px,' + display.y + 'px) scale(' + display.scale + ')',
          }}
        >
          <svg id="links" aria-hidden="true">
            {['#ffedc7', '#733014'].map((stroke, i) => (
              <g
                key={stroke}
                stroke={stroke}
                strokeWidth={i ? 2.75 : 6}
                fill="none"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                {lines.map((d, n) => (
                  <path key={n} d={d} />
                ))}
              </g>
            ))}
            {unions.map((s, i) => (
              <use key={i} href="#union" x={s.x - 23} y={s.y - 23} width={46} height={46} />
            ))}
          </svg>
          <div id="nodes" role="group" aria-label="Родственники">
            {model.people.map((p) => {
              const point = model.positions.get(p.id)!;
              const main = current === p.id;
              const label = shortName(p);
              return (
                <div
                  key={p.id}
                  title={fullName(p)}
                  className={'person' + (main ? ' current' : '')}
                  style={
                    {
                      '--x': px(point.x),
                      '--y': px(point.y),
                      '--name': px(clamp(316 / label.length, 13, 22)),
                    } as CSSProperties
                  }
                >
                  <button
                    className="medal"
                    aria-label={'Карточка: ' + fullName(p)}
                    onClick={() => person(p.id)}
                  >
                    {mark('crest')}
                    <Portrait p={p} />
                    {main && mark('rosette', 'finial')}
                  </button>
                  <button
                    className="nameplate"
                    aria-label={'В центр: ' + fullName(p)}
                    title="Поместить в центр"
                    onClick={() => focus(p.id)}
                  >
                    {mark('label')}
                    <strong>{label}</strong>
                    <small>{years(p)}</small>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {!points.length && (
        <div className="tree-empty">
          <p>Начните с первого человека в семье</p>
          <LinkToPeople />
        </div>
      )}
      <div className="zoom frame" aria-label="Масштаб">
        <button className="tool" aria-label="Отдалить" onClick={() => zoom(0.8)}>
          {icons('Minus')}
        </button>
        <button id="percent" title="Масштаб 100%" onClick={() => zoom(1 / display.scale)}>
          {Math.round(display.scale * 100)}%
        </button>
        <button className="tool" aria-label="Приблизить" onClick={() => zoom(1.25)}>
          {icons('Plus')}
        </button>
      </div>
      <div className="display-tools">
        <button
          className="frame tool"
          id="switch-art"
          title={['Береста и роща', 'Корабельная роща', 'Гравюра на бересте'][theme]}
          aria-label="Сменить фон"
          onClick={changeTheme}
        >
          {icons('Palette')}
          <span>Сменить фон</span>
        </button>
        <button
          className="frame tool"
          title="Вписать древо в окно"
          aria-label="Вписать древо в окно"
          onClick={() => setView(base)}
        >
          {icons('Focus')}
        </button>
        <button
          className="frame tool"
          title={immersed ? 'Показать меню' : 'Во весь экран'}
          aria-label={immersed ? 'Показать меню' : 'Во весь экран'}
          onClick={() => immerse(!immersed)}
        >
          {icons(immersed ? 'Shrink' : 'Expand')}
        </button>
      </div>
      <div className="foot-mark" aria-hidden="true">
        <i />
        {mark('rosette')}
        <i />
      </div>
    </main>
  );
}
function LinkToPeople() {
  const { navigate } = useBook();
  return (
    <button className="primary" onClick={() => navigate('people')}>
      Родичи
    </button>
  );
}
