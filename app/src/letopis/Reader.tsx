import { useEffect, useState } from 'react';
import { dateLabel } from '../api';
import { Frame, Relative, icons, skin, type Reading } from './Frame';
import { Spread, BookPages } from './Pages';
import type { Edition } from './model';

type Dialog = { kind: 'person' | 'event' | 'photo' | 'portrait'; id: string; list?: string[] };
export function Reader({ edition }: { edition: Edition }) {
  const [page, setPage] = useState('home');
  const [current, select] = useState(edition.current);
  const [dialog, open] = useState<Dialog>();
  const [theme, setTheme] = useState(edition.theme);
  const [immersed, immerse] = useState(false);
  const data = edition.data;
  const person = (id: string) => {
    select(id);
    open({ kind: 'person', id });
  };
  const book: Reading = {
    ...edition,
    current,
    select,
    person,
    page,
    theme,
    immersed,
    immerse,
    changeTheme: () => setTheme((theme + 1) % 3),
    navigate: (p) => {
      open(undefined);
      immerse(false);
      setPage(p);
    },
    photo: (id, list) => open({ kind: 'photo', id, list }),
    event: (id) => open({ kind: 'event', id }),
  };
  const close = () => open(dialog?.kind === 'portrait' ? { kind: 'person', id: dialog.id } : undefined);
  const p = data.people.find((p) => p.id === dialog?.id);
  const e = data.events?.find((e) => e.id === dialog?.id);
  const m = data.media.find((m) => m.id === dialog?.id);
  const list = dialog?.list || [];
  const idx = dialog ? list.indexOf(dialog.id) : -1;
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') close();
      if (ev.key === 'ArrowRight' && idx !== -1 && idx < list.length - 1) book.photo(list[idx + 1], list);
      if (ev.key === 'ArrowLeft' && idx > 0) book.photo(list[idx - 1], list);
    };
    if (dialog) window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [dialog]);
  const x = (
    <button className="close tool" title="Закрыть" aria-label="Закрыть" autoFocus onClick={close}>
      {icons('X')}
    </button>
  );
  const picture = dialog?.kind === 'portrait' ? p?.image : m?.image;
  const related =
    dialog?.kind === 'event'
      ? e?.person_ids || []
      : data.tags.filter((t) => t.media_id === m?.id).map((t) => t.person_id);
  const pop = dialog && (
    <div
      key={dialog.kind + dialog.id}
      className={skin(theme) + ' book-overlay'}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      {p && dialog.kind === 'person' ? (
        <div id="bio" role="dialog" aria-modal="true" aria-label="Карточка человека" className="book-person">
          {x}
          <Spread p={p} onZoom={p.image ? () => open({ kind: 'portrait', id: p.id }) : undefined} />
        </div>
      ) : (
        <article
          role="dialog"
          aria-modal="true"
          className={'reading-article' + (picture ? ' photograph' : '')}
        >
          {x}
          {!!picture && (
            <div className="slide">
              {list.length > 1 && (
                <button
                  className="tool"
                  disabled={idx <= 0}
                  aria-label="Предыдущее фото"
                  onClick={() => book.photo(list[idx - 1], list)}
                >
                  {icons('ChevronLeft')}
                </button>
              )}
              <img className="story-photo" src={picture} alt={m?.title || 'Портрет'} />
              {list.length > 1 && (
                <button
                  className="tool"
                  disabled={idx >= list.length - 1}
                  aria-label="Следующее фото"
                  onClick={() => book.photo(list[idx + 1], list)}
                >
                  {icons('ChevronRight')}
                </button>
              )}
            </div>
          )}
          {e && (
            <>
              <h2>{e.title}</h2>
              <p>
                {[e.start_date && dateLabel(e.start_date), e.end_date && dateLabel(e.end_date), e.place]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {e.description && <p>{e.description}</p>}
            </>
          )}
          {m?.date && <p>{dateLabel(m.date)}</p>}
          <div className="related">
            {data.people
              .filter((p) => related.includes(p.id))
              .map((p) => (
                <Relative key={p.id} p={p} />
              ))}
          </div>
        </article>
      )}
    </div>
  );
  return (
    <Frame book={book} overlays={pop}>
      <BookPages key={page} />
    </Frame>
  );
}
