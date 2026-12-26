import { useMemo, useState, type ReactNode } from 'react';
import { dateLabel, fullName, plainText, years, type Item } from '../api';
import { useRotatingSelection } from '../useRotatingSelection';
import { byGeneration, counted, shortName } from './model';
import { Heading, icons, Lineage, LinkTab, Portrait, Relative, useBook } from './Frame';
import { BookTree } from './BookTree';
import { isPhoto } from '../materials';

const tally = (n: number) => counted(n, 'человек', 'человека', 'человек');
function Page({ name, children }: { name: string; children: ReactNode }) {
  return (
    <main id="book">
      <div className={'inner page-' + name}>{children}</div>
    </main>
  );
}
function Snapshot({ record, ids }: { record: Item; ids: string[] }) {
  const { renderImage, photo } = useBook();
  return (
    <button className="print-photo" onClick={() => photo(record.id, ids)}>
      <span className="snapshot">
        <span className="portrait">
          {record.image ? (
            <img loading="lazy" src={record.image} alt="" />
          ) : (
            renderImage?.(record.id, record.title || 'Фото')
          )}
        </span>
      </span>
      <strong>{record.title || 'Фотография'}</strong>
      <small>{[record.date && dateLabel(record.date), record.place].filter(Boolean).join(' · ')}</small>
    </button>
  );
}
function Opening() {
  const { data, current, navigate, person, text, editor, addPerson, feature } = useBook();
  const people = data.people;
  const featured = people.find((p) => p.id === current) || people[0];
  const photos = data.media.filter(isPhoto);
  const { photos: selection, stories } = useRotatingSelection(photos, data.texts);
  const portraits = people.filter((p) => p.avatar_id || p.image);
  const display = (
    portraits.length >= 3 ? portraits : [...portraits, ...people.filter((p) => !portraits.includes(p))]
  ).slice(0, 3);
  const oldest = people
    .map((p) => +(p.birth_date || '').slice(0, 4))
    .filter((n) => n > 0 && n < 3000)
    .sort((a, b) => a - b)[0];
  const gens = useMemo(() => byGeneration(data).length, [data]);
  const summary = [
    counted(gens, 'поколение', 'поколения', 'поколений'),
    tally(people.length),
    ...(photos.length ? [counted(photos.length, 'фотография', 'фотографии', 'фотографий')] : []),
  ].join(' · ');
  const sample =
    featured &&
    [
      featured.occupation,
      featured.birth_place && 'Место рождения — ' + featured.birth_place,
      featured.death_place && 'Место смерти — ' + featured.death_place,
    ]
      .filter(Boolean)
      .join('. ');
  return (
    <Page name="home">
      <section className="cover">
        <div className="engraving" aria-hidden="true" />
        <div className="cover-text">
          <span className="overline">
            Родовая летопись
            {oldest ? (
              <>
                <i className="gem" />с {oldest} года
              </>
            ) : null}
          </span>
          <Lineage />
          <p>{people.length ? summary : 'Добавьте первого человека, чтобы начать историю семьи.'}</p>
          {people.length ? (
            <button className="primary" onClick={() => navigate('tree')}>
              {icons('GitFork', 'fork')}Открыть древо
            </button>
          ) : (
            <button className="primary" onClick={addPerson}>
              {icons('Plus')}Добавить человека
            </button>
          )}
        </div>
      </section>
      <div className="split">
        <section>
          <div className="section-head">
            <h2>Семейные портреты</h2>
            <LinkTab to="album">Весь альбом</LinkTab>
          </div>
          <div className="triptych">
            {display.map((p) => (
              <button key={p.id} className="print-photo" onClick={() => person(p.id)}>
                <span className="snapshot">
                  <Portrait p={p} />
                </span>
                <strong>{shortName(p)}</strong>
                <small>{years(p)}</small>
              </button>
            ))}
          </div>
          {!people.length && editor && <LinkTab to="exchange">Импортировать дерево</LinkTab>}
        </section>
        <section>
          <div className="section-head">
            <h2>Из истории семьи</h2>
          </div>
          <div className="passage">
            {featured && (
              <>
                <div className="overview-person">
                  <span className="visually-hidden">ЧЕЛОВЕК В ДЕРЕВЕ</span>
                  <button className="relative" onClick={() => person(featured.id)}>
                    <Portrait p={featured} />
                    <span>
                      <strong role="heading" aria-level={3}>
                        {fullName(featured)}
                      </strong>
                      <small>{years(featured)}</small>
                    </span>
                  </button>
                </div>
                <p>
                  {String(
                    featured.autobiography ||
                      sample ||
                      data.events?.find((e) => e.person_ids?.includes(featured.id))?.title ||
                      'Откройте карточку, чтобы увидеть близких и семейные связи.',
                  ).slice(0, 320)}
                  {(featured.autobiography || '').length > 320 ? '…' : ''}
                </p>
              </>
            )}
            <LinkTab to="chronicle">Вся летопись</LinkTab>
          </div>
        </section>
      </div>
      {editor && (
        <div className="split archive-excerpts">
          <section>
            <div className="section-head">
              <h2>Лица семейной истории</h2>
              <LinkTab to="allPhotos">Все фото</LinkTab>
            </div>
            {selection.length ? (
              <div className="triptych rotating-photos">{selection.map((m) => feature?.(m))}</div>
            ) : (
              <p>Добавьте снимки в фотоальбом, чтобы видеть их здесь.</p>
            )}
            <div className="book-links">
              <LinkTab to="photos">Фотоальбом</LinkTab>
              <LinkTab to="allVideos">Все видео</LinkTab>
            </div>
          </section>
          <section>
            <div className="section-head">
              <h2>Из семейных воспоминаний</h2>
            </div>
            {!stories.length && <p>Здесь появятся отрывки из ваших текстов.</p>}
            {stories.map((s) => (
              <button key={s.id} className="book-story" onClick={() => text?.(s.id)}>
                <strong>{s.title}</strong>
                <span>{plainText(s.content).slice(0, 160)}</span>
              </button>
            ))}
            <div className="book-links">
              <LinkTab to="texts">Все тексты</LinkTab>
              <LinkTab to="exchange">Импорт и обмен</LinkTab>
            </div>
          </section>
        </div>
      )}
    </Page>
  );
}

function Directory() {
  const { data, editor, addPerson } = useBook();
  const groups = useMemo(() => byGeneration(data), [data]);
  return (
    <Page name="people">
      <Heading title="Родичи" detail={tally(data.people.length)} />
      {editor && (
        <div className="book-links">
          <button className="primary" onClick={addPerson}>
            {icons('Plus')}Добавить человека
          </button>
          <LinkTab to="directory">Список и поиск</LinkTab>
        </div>
      )}
      <div className="generations">
        {groups.map((group, k) => (
          <section key={k}>
            <h2>
              {[
                'Первое',
                'Второе',
                'Третье',
                'Четвёртое',
                'Пятое',
                'Шестое',
                'Седьмое',
                'Восьмое',
                'Девятое',
                'Десятое',
              ][k] || String(k + 1) + '-е'}{' '}
              поколение
            </h2>
            <div>
              {group.map((p) => (
                <Relative key={p.id} p={p} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </Page>
  );
}
function Chronicle() {
  const { data, event, editor } = useBook();
  const [q, setQ] = useState('');
  const items = (data.events || [])
    .filter((e) =>
      [e.title, e.place, e.start_date, e.end_date, e.date_text]
        .join(' ')
        .toLowerCase()
        .includes(q.toLowerCase()),
    )
    .sort((a, b) => (a.start_date || '9999').localeCompare(b.start_date || '9999'));
  const persons = new Map(data.people.map((p) => [p.id, p]));
  return (
    <Page name="events">
      <Heading title="Летопись" detail="События семейной истории" />
      <div className="book-links">
        <input
          type="search"
          aria-label="Найти событие"
          placeholder="Событие, место или год"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {editor && (
          <>
            <LinkTab to="events">Все события</LinkTab>
            <LinkTab to="calendar">Календарь</LinkTab>
            <LinkTab to="map">Карта</LinkTab>
          </>
        )}
      </div>
      <div className="timeline">
        {items.map((e) => {
          const p = persons.get(e.person_ids?.[0]);
          return (
            <div key={e.id}>
              <time>{e.start_date?.slice(0, 4) || '—'}</time>
              <i className="gem" />
              <button onClick={() => event(e.id)}>
                {p ? <Portrait p={p} /> : icons('CalendarDays')}
                <span>
                  <strong>{e.title}</strong>
                  <small>
                    {[e.start_date ? dateLabel(e.start_date) : e.date_text, e.place]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
                {icons('ChevronRight')}
              </button>
            </div>
          );
        })}
      </div>
      {!items.length && <p className="book-empty">{q ? 'Совпадений нет' : 'В летописи пока нет событий.'}</p>}
    </Page>
  );
}
function PortraitAlbum() {
  const { data, editor, select, person } = useBook();
  const [id, setId] = useState('');
  const [choice, setChoice] = useState<'people' | 'photos'>('people');
  const people = data.people.filter((p) => !id || p.id === id);
  const photos = data.media.filter(
    (m) =>
      isPhoto(m) &&
      (!id ||
        data.tags.some((t) => t.media_id === m.id && t.person_id === id) ||
        people.some((p) => p.avatar_id === m.id)),
  );
  const ids = photos.map((m) => m.id);
  const records = choice === 'photos';
  return (
    <Page name="album">
      <Heading title="Альбом" detail={records ? 'Семейные фотографии' : 'Семейные портреты'} />
      <div className="book-links">
        <button className="frame" aria-pressed={!records} onClick={() => setChoice('people')}>
          Портреты
        </button>
        {(editor || data.media.length > 0) && (
          <button className="frame" aria-pressed={records} onClick={() => setChoice('photos')}>
            Фотографии
          </button>
        )}
        <select
          value={id}
          aria-label="Все люди"
          onChange={(e) => {
            setId(e.target.value);
            if (e.target.value) select(e.target.value);
          }}
        >
          <option value="">Все люди</option>
          {data.people.map((p) => (
            <option key={p.id} value={p.id}>
              {fullName(p)}
            </option>
          ))}
        </select>
        {editor && (
          <>
            <LinkTab to="photos">Фотоальбом</LinkTab>
            <LinkTab to="videos">Видеоальбом</LinkTab>
          </>
        )}
      </div>
      <div className="album">
        {records
          ? photos.map((p) => <Snapshot record={p} ids={ids} key={p.id} />)
          : people.map((p) => (
              <button key={p.id} className="print-photo" onClick={() => person(p.id)}>
                <span className="snapshot">
                  <Portrait p={p} />
                </span>
                <strong>{shortName(p)}</strong>
                <small>{years(p)}</small>
              </button>
            ))}
      </div>
      {records && !photos.length && <p className="book-empty">Фотографий пока нет.</p>}
    </Page>
  );
}
export function BookPages() {
  const { page } = useBook();
  switch (page) {
    case 'tree':
      return <BookTree />;
    case 'people':
      return <Directory />;
    case 'album':
      return <PortraitAlbum />;
    case 'chronicle':
      return <Chronicle />;
    default:
      return <Opening />;
  }
}
export const bookPages = ['tree', 'home', 'people', 'album', 'chronicle'];

export function Spread({ p, controls, onZoom }: { p: Item; controls?: ReactNode; onZoom?: () => void }) {
  const { data, navigate, select } = useBook();
  const relatives = data.relationships.filter((r) => r.from_id === p.id || r.to_id === p.id);
  const display = [p.given_name, p.patronymic].filter(Boolean).join(' ') || p.surname || 'Без имени';
  const detail = [p.birth_place, p.occupation].filter(Boolean).join(' · ');
  return (
    <div className="spread">
      <div className="folio">
        <i className="bird" />
        {onZoom ? (
          <button className="snapshot" title="Увеличить портрет" onClick={onZoom}>
            <Portrait p={p} />
          </button>
        ) : (
          <span className="snapshot">
            <Portrait p={p} />
          </span>
        )}
        <p className="subhead">{years(p)}</p>
        <button
          className="primary"
          onClick={() => {
            select(p.id);
            navigate('tree');
          }}
        >
          {icons('GitFork', 'fork')}Показать на древе
        </button>
        {controls}
      </div>
      <article>
        <h2 className="big-title">
          <span>{display[0]}</span>
          {display.slice(1)}
          {p.surname && display !== p.surname && (
            <>
              <br />
              {p.surname}
            </>
          )}
        </h2>
        {detail && (
          <div className="town">
            {icons('MapPin')}
            {detail}
          </div>
        )}
        {p.autobiography && <p className="story">{p.autobiography}</p>}
        {!p.autobiography && (
          <p className="story">
            {[
              p.birth_date && 'Рождение — ' + dateLabel(p.birth_date),
              p.death_date && 'Смерть — ' + dateLabel(p.death_date),
            ]
              .filter(Boolean)
              .join('. ')}
          </p>
        )}
        {!!relatives.length && (
          <>
            <h3>Близкие</h3>
            <div className="related">
              {relatives.map((r) => {
                const other = data.people.find((m) => m.id === (r.from_id === p.id ? r.to_id : r.from_id));
                if (!other) return null;
                const relation =
                  r.kind === 'partner'
                    ? 'Супруги'
                    : r.from_id === p.id
                      ? other.gender === 'F'
                        ? 'Дочь'
                        : other.gender === 'M'
                          ? 'Сын'
                          : 'Ребёнок'
                      : other.gender === 'F'
                        ? 'Мать'
                        : other.gender === 'M'
                          ? 'Отец'
                          : 'Родитель';
                return <Relative key={r.id} p={other} detail={relation + ' · ' + years(other)} />;
              })}
            </div>
          </>
        )}
      </article>
    </div>
  );
}
