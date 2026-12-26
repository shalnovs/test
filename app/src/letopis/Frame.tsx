import { createContext, useContext, useState, useRef, useEffect, type ReactNode } from 'react';
import { fullName, initials, years, type Item } from '../api';
import { matchName, shortName, type Edition } from './model';
import ornaments from './ornaments.svg?raw';
import licenses from './licenses.txt?raw';
import './light.css';
import './book.css';

export type Reading = Edition & {
  page: string;
  navigate: (page: string) => void;
  select: (id: string) => void;
  person: (id: string) => void;
  photo: (id: string, ids?: string[]) => void;
  event: (id: string) => void;
  text?: (id: string) => void;
  feature?: (m: Item) => ReactNode;
  renderImage?: (id: string, alt: string, crop?: any) => ReactNode;
  changeTheme: () => void;
  immersed: boolean;
  immerse: (value: boolean) => void;
  editor?: boolean;
  addPerson?: () => void;
  openArchive?: () => void;
  activeLink?: boolean;
};
export const BookContext = createContext<Reading | null>(null);
export function useBook() {
  return useContext(BookContext)!;
}
export function skin(theme: number) {
  return 'sv' + (theme === 2 ? '' : ' grove') + (theme === 1 ? ' oil' : '');
}
export const icons = (id: string, classes = '') => (
  <svg aria-hidden="true" className={'icon ' + classes}>
    <use href={'#i-' + id} />
  </svg>
);
export const mark = (id: string, classes = '') => (
  <svg aria-hidden="true" className={classes}>
    <use href={'#' + id} />
  </svg>
);

export function Portrait({ p }: { p: Item }) {
  const { renderImage } = useBook();
  return (
    <span className="portrait" aria-hidden="true">
      {p.avatar_id && renderImage ? (
        renderImage(p.avatar_id, fullName(p), p.avatar_crop)
      ) : p.image ? (
        <img loading="lazy" src={p.image} alt="" />
      ) : (
        <span className="monogram">{initials(p) || '?'}</span>
      )}
    </span>
  );
}
export function Relative({ p, detail, onClick }: { p: Item; detail?: string; onClick?: () => void }) {
  const { person } = useBook();
  return (
    <button className="relative" onClick={onClick || (() => person(p.id))} title={fullName(p)}>
      <Portrait p={p} />
      <span>
        <strong>{shortName(p)}</strong>
        <small>{detail || years(p)}</small>
      </span>
    </button>
  );
}
export function Lineage() {
  const { title } = useBook();
  const parts = title.match(/^Р(одъ?\s+)(.)(.*)$/iu);
  return (
    <h1 className={'lineage' + (title.length > 18 ? ' long-title' : '')} aria-label={title}>
      {parts ? (
        <>
          <span className="drop">Р</span>
          {parts[1]}
          <b>{parts[2]}</b>
          {parts[3]}
        </>
      ) : title.startsWith('Р') ? (
        <>
          <span className="drop">Р</span>
          {title.slice(1)}
        </>
      ) : (
        title
      )}
    </h1>
  );
}
export function Heading({ title, detail }: { title: string; detail: string }) {
  return (
    <>
      <div className="heading">
        <i className="bird" />
        <h1>
          <span>{title[0]}</span>
          {title.slice(1)}
        </h1>
        <i className="bird" />
      </div>
      <div className="subhead">{detail}</div>
    </>
  );
}
export function LinkTab({ to, children }: { to: string; children: ReactNode }) {
  const { navigate } = useBook();
  return (
    <button className="underline" onClick={() => navigate(to)}>
      {children}
      {icons('ArrowRight')}
    </button>
  );
}

const tabs = [
  ['home', 'Обзор', 'House'],
  ['tree', 'Древо', 'GitFork'],
  ['people', 'Родичи', 'UsersRound'],
  ['album', 'Альбом', 'Images'],
  ['chronicle', 'Летопись', 'BookOpen'],
];
const tools = [
  ['graph', 'Граф и связи'],
  ['directory', 'Список людей'],
  ['photos', 'Фотоальбом'],
  ['videos', 'Видеоальбом'],
  ['documents', 'Документы'],
  ['faces', 'Поиск лиц'],
  ['events', 'События'],
  ['calendar', 'Календарь'],
  ['map', 'Карта'],
  ['texts', 'Тексты'],
  ['sources', 'Источники'],
  ['cleanup', 'Дубли и корзина'],
  ['exchange', 'Импорт и обмен'],
  ['history', 'История изменений'],
];
const tabFor: Record<string, string> = {
  photos: 'album',
  videos: 'album',
  allPhotos: 'album',
  allVideos: 'album',
  directory: 'people',
  graph: 'tree',
  events: 'chronicle',
  calendar: 'chronicle',
  map: 'chronicle',
  texts: 'chronicle',
};
function Header() {
  const { page, navigate, person, editor, openArchive, data, activeLink } = useBook();
  const [open, setOpen] = useState('');
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const header = useRef<HTMLElement>(null);
  const close = () => {
    setQuery('');
    setOpen('');
  };
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!header.current?.contains(e.target as Node)) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        input.current?.blur();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', key);
    };
  }, []);
  const go = (to: string) => {
    close();
    navigate(to);
  };
  const search = (q: string) => setQuery(q);
  const hits = query.trim() ? data.people.filter((p) => matchName(p, query)).slice(0, 24) : [];
  const found = (id: string) => {
    close();
    input.current?.blur();
    person(id);
  };
  return (
    <header id="top" ref={header}>
      <button className="brand" aria-label="Родословная, обзор" onClick={() => go('home')}>
        <i className="emblem" aria-hidden="true" />
        Родословная
      </button>
      <nav id="nav" aria-label="Разделы" className={open === 'nav' ? 'expanded' : ''}>
        {tabs.map(([key, label, icon]) => (
          <button
            key={key}
            data-page={key}
            aria-label={
              editor && key === 'people'
                ? 'Родичи · Люди'
                : editor && key === 'album'
                  ? 'Фотоальбом'
                  : undefined
            }
            aria-current={(tabFor[page] || page) === key ? 'page' : undefined}
            onClick={() => go(key)}
          >
            {icons(icon)}
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className={'finder' + (open === 'search' ? ' active' : '')}>
        <button
          className="open-search"
          title="Поиск"
          aria-label="Открыть поиск"
          onClick={() => {
            setOpen('search');
            input.current?.focus();
          }}
        >
          {icons('Search')}
        </button>
        <input
          ref={input}
          type="search"
          id="query"
          autoComplete="off"
          placeholder="Найти человека"
          aria-label="Найти человека"
          value={query}
          onFocus={() => setOpen('search')}
          onChange={(e) => {
            setOpen('search');
            search(e.target.value);
          }}
          aria-controls="hits"
          aria-expanded={open === 'search' && !!query.trim()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && hits.length) found(hits[0].id);
          }}
        />
        <button className="close-search" title="Закрыть поиск" onClick={close}>
          {icons('X')}
        </button>
        {open === 'search' && !!query.trim() && (
          <section id="hits" className="popup" aria-label="Результаты поиска">
            {hits.map((p) => (
              <Relative
                p={p}
                key={p.id}
                onClick={() => found(p.id)}
                detail={[p.patronymic, years(p)].filter(Boolean).join(' · ')}
              />
            ))}
            {!hits.length && <p>Никого не нашли</p>}
          </section>
        )}
      </div>
      <button
        className="mobile-nav tool"
        title="Разделы"
        aria-label="Разделы книги"
        aria-expanded={open === 'nav'}
        onClick={() => setOpen(open === 'nav' ? '' : 'nav')}
      >
        {icons('Menu')}
      </button>
      {editor && (
        <div className="actions-extra">
          <button
            className={'publish-button' + (activeLink ? ' live' : '')}
            title={activeLink ? 'Веб-ссылка активна' : 'Опубликовать для просмотра'}
            aria-label="Опубликовать"
            onClick={() => go('publish')}
          >
            {icons('ArrowUpRight')}
            <span>{activeLink ? 'В сети' : 'Опубликовать'}</span>
          </button>
          <button
            className="tool more"
            title="Все разделы и инструменты"
            aria-expanded={open === 'more'}
            onClick={() => setOpen(open === 'more' ? '' : 'more')}
          >
            {icons('Menu')}
            <span>Ещё</span>
          </button>
          {open === 'more' && (
            <section className="popup utilities" aria-label="Инструменты">
              <div>
                {tools.map(([id, name]) => (
                  <button key={id} aria-pressed={page === id} onClick={() => go(id)}>
                    {name}
                  </button>
                ))}
              </div>
              <button onClick={() => go('publish')}>{icons('ArrowUpRight')}Опубликовать для просмотра</button>
              <button
                onClick={() => {
                  close();
                  openArchive?.();
                }}
              >
                {icons('GalleryVerticalEnd')}Открыть / создать архив
              </button>
              <small>Родословная 1.11.0 · Локальный архив</small>
            </section>
          )}
        </div>
      )}
    </header>
  );
}
export function Frame({
  book,
  children,
  workspace,
  overlays,
}: {
  book: Reading;
  children: ReactNode;
  workspace?: ReactNode;
  overlays?: ReactNode;
}) {
  return (
    <BookContext.Provider value={book}>
      <div className={'letopis-shell' + (book.editor ? ' desktop' : ' reader')}>
        <div
          className={
            skin(book.theme) +
            (workspace ? ' head-only' : '') +
            (book.immersed && book.page === 'tree' ? ' immersive' : '')
          }
        >
          <div
            aria-hidden="true"
            style={{ display: 'contents' }}
            dangerouslySetInnerHTML={{ __html: ornaments }}
          />
          <template>{licenses}</template>
          <Header />
          {!workspace && children}
        </div>
        {workspace}
      </div>
      {overlays}
    </BookContext.Provider>
  );
}
