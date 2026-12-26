import { useCallback, useEffect, useMemo, useState } from 'react';
import { installNativeClose } from './nativeClose';
import { useSelectedPerson } from './selectedPerson';
import {
  FolderOpen,
  ArrowUpRight,
  CheckCircle2,
  X,
  LoaderCircle,
  Undo2,
  Leaf,
  Download,
  Library,
  ShieldCheck,
} from 'lucide-react';
import { Frame, type Reading } from './letopis/Frame';
import { BookPages, bookPages } from './letopis/Pages';
import { familyTitle } from './letopis/model';
import { Publish, usePublication } from './letopis/Publish';
import { familyEvents } from './eventData';
import { api, chooseLibrary, clearMedia, openUrl, type Archive } from './api';
import { AppContext, useArchive } from './context';
import { Empty, MediaImage } from './components';
import { FeaturedPhoto } from './FeaturedPhoto';
import { People, PersonPanel, PersonForm } from './People';
import { Tree } from './Tree';
import { Photos } from './Photos';
import { PhotoViewer } from './PhotoViewer';
import { Texts } from './Texts';
import { Exchange } from './Exchange';
import { Events, EventPanel } from './Events';
import { FamilyMap } from './FamilyMap';
import { ArchiveCleanup } from './ArchiveCleanup';
import { Faces } from './Faces';
import { RelatedMaterials } from './RelatedMaterials';
import { isVideo, type MaterialSelection } from './materials';
import { FullAlbum } from './Album';
import { VideoViewer } from './Videos';
export default function App() {
  const [archive, setArchive] = useState<Archive | null>(null);
  const [selectedPersonId, selectPerson] = useSelectedPerson(archive);
  const publication = usePublication(archive?.tree_id);
  const [adding, setAdding] = useState(false);
  const [immersed, immerse] = useState(false);
  const [theme, setTheme] = useState(() => {
    try {
      return Number(localStorage.getItem('letopis-theme')) % 3 || 0;
    } catch {
      return 0;
    }
  });
  const bookData = useMemo(
    () => (archive ? { ...archive.data, events: familyEvents(archive.data) } : null),
    [archive?.data],
  );
  const [page, setPage] = useState('home');
  const [personId, setPerson] = useState('');
  const [photoId, setPhoto] = useState('');
  const [playlist, setPlaylist] = useState<string[]>();
  const [textId, setText] = useState('');
  const [eventId, setEvent] = useState('');
  const [related, setRelated] = useState<MaterialSelection | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    setArchive(await api<Archive>('load'));
  }, []);
  useEffect(() => {
    reload().catch((e) => setError(String(e)));
  }, [reload]);
  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(''), 5500);
    return () => clearTimeout(timeout);
  }, [toast]);
  useEffect(() => installNativeClose((error) => setError(String(error))), []);
  const leave = () => !window.__archiveDirty || window.confirm('Текст изменён. Перейти без сохранения?');
  const navigate = (target: string) => {
    if (!leave()) return;
    window.__archiveDirty = false;
    immerse(false);
    setPage(target);
    setRelated(null);
    setPerson('');
    setPhoto('');
    setEvent('');
  };
  async function run<T>(action: () => Promise<T>, message?: string): Promise<T | undefined> {
    setBusy(true);
    try {
      const result = await action();
      await reload();
      if (message) setToast(message);
      return result;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  const person = (id: string) => {
    selectPerson(id);
    setRelated(null);
    setEvent('');
    setPhoto('');
    setPerson(id);
  };
  const photo = (id: string, sequence?: string[]) => {
    setPlaylist(sequence);
    setRelated(null);
    setEvent('');
    setPerson('');
    setPhoto(id);
  };
  const event = (id: string) => {
    setRelated(null);
    setPerson('');
    setPhoto('');
    setEvent(id);
  };
  const text = (id: string) => {
    if (!leave()) return;
    window.__archiveDirty = false;
    setText(id);
    setRelated(null);
    setPage('texts');
    setEvent('');
    setPerson('');
    setPhoto('');
  };
  const switchLibrary = () => {
    if (!leave()) return;
    run(async () => {
      const path = await chooseLibrary();
      if (!path) return;
      await api('switch_library', { path });
      clearMedia();
      setRelated(null);
      setPerson('');
      setPhoto('');
      setText('');
      setEvent('');
      setPage('home');
    }, 'Архив открыт');
  };
  if (!archive)
    return (
      <div className="startup">
        <Leaf size={48} />
        <h1>Родословная</h1>
        <p>{error || 'Открываем семейный архив…'}</p>
        {error && (
          <button
            onClick={() => {
              setError('');
              reload().catch((e) => setError(String(e)));
            }}
          >
            Повторить
          </button>
        )}
      </div>
    );
  const reading: Reading = {
    title: familyTitle(archive.data.people),
    current: selectedPersonId,
    data: bookData!,
    theme,
    page,
    navigate,
    person,
    photo,
    event,
    text,
    editor: true,
    select: selectPerson,
    feature: (media) => <FeaturedPhoto key={media.id} media={media} />,
    renderImage: (id, alt, crop) => <MediaImage id={id} alt={alt} crop={crop} />,
    addPerson: () => setAdding(true),
    openArchive: switchLibrary,
    activeLink: !!publication.active,
    changeTheme: () => {
      const next = (theme + 1) % 3;
      setTheme(next);
      try {
        localStorage.setItem('letopis-theme', String(next));
      } catch {}
    },
    immersed,
    immerse,
  };
  const openedMedia = archive.data.media.find((m) => m.id === photoId);
  return (
    <AppContext.Provider
      value={{
        archive,
        reload,
        run,
        notify: setToast,
        person,
        photo,
        playlist,
        text,
        event,
        browse: setRelated,
        navigate,
        busy,
        selectedPersonId,
        selectPerson,
      }}
    >
      <Frame
        book={reading}
        workspace={
          bookPages.includes(page) ? undefined : (
            <div key={page} className="archive-workspace">
              <main className={'page page-' + page}>
                {page === 'graph' ? (
                  <>
                    <button className="text-button back-to-book" onClick={() => navigate('tree')}>
                      ← К древу в летописи
                    </button>
                    <Tree key={archive.tree_id} initialGraph />
                  </>
                ) : page === 'publish' ? (
                  <Publish key={archive.tree_id} theme={theme} {...publication} />
                ) : page === 'directory' ? (
                  <People />
                ) : page === 'photos' ? (
                  <Photos key={`${archive.tree_id}:photos`} />
                ) : page === 'videos' ? (
                  <Photos key={archive.tree_id + ':videos'} videos />
                ) : page === 'allPhotos' || page === 'allVideos' ? (
                  <FullAlbum key={archive.tree_id + page} videos={page === 'allVideos'} />
                ) : page === 'documents' ? (
                  <Photos key={`${archive.tree_id}:documents`} documents />
                ) : page === 'faces' ? (
                  <Faces key={archive.tree_id} />
                ) : page === 'cleanup' ? (
                  <ArchiveCleanup key={archive.tree_id} />
                ) : page === 'events' || page === 'calendar' ? (
                  <Events key={`${archive.tree_id}:${page}`} calendar={page === 'calendar'} />
                ) : page === 'map' ? (
                  <FamilyMap key={archive.tree_id} />
                ) : page === 'texts' ? (
                  <Texts selected={textId} onSelect={text} />
                ) : page === 'sources' ? (
                  <Sources />
                ) : page === 'exchange' ? (
                  <Exchange />
                ) : (
                  <HistoryPage />
                )}
              </main>
            </div>
          )
        }
        overlays={
          <>
            {adding && <PersonForm onClose={() => setAdding(false)} />}
            {personId && <PersonPanel key={personId} id={personId} onClose={() => setPerson('')} />}
          </>
        }
      >
        <BookPages key={archive.tree_id + ':' + page} />
      </Frame>
      {openedMedia &&
        (isVideo(openedMedia) ? (
          <VideoViewer key={photoId} media={openedMedia} onClose={() => setPhoto('')} />
        ) : (
          <PhotoViewer key={photoId} id={photoId} onClose={() => setPhoto('')} />
        ))}
      {eventId && <EventPanel key={eventId} id={eventId} onClose={() => setEvent('')} />}
      {related && <RelatedMaterials selection={related} onClose={() => setRelated(null)} />}
      {busy && (
        <div className="busy-indicator">
          <LoaderCircle size={18} className="spin" />
          Сохраняем изменения…
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={19} />
          {toast}
          <button className="icon-button" onClick={() => setToast('')}>
            <X size={15} />
          </button>
        </div>
      )}
      {error && (
        <div className="error-toast" role="alert">
          <div>
            <strong>Действие не выполнено</strong>
            <p>{error}</p>
          </div>
          <button className="icon-button" title="Закрыть сообщение" onClick={() => setError('')}>
            <X size={18} />
          </button>
        </div>
      )}
    </AppContext.Provider>
  );
}
function Sources() {
  const { archive, photo, run } = useArchive();
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ОТКУДА МЫ ЗНАЕМ</div>
          <h1>Источники</h1>
          <p>Исходные документы, старые выгрузки и происхождение сведений</p>
        </div>
      </div>
      <div className="sources-list">
        {archive.data.sources.map((s) => (
          <article className="source-card" key={s.id}>
            <span className="source-icon">
              <Library size={24} />
            </span>
            <div>
              <span className="eyebrow">
                {s.kind === '1c'
                  ? 'БАЗА 1С'
                  : s.kind === 'exchange'
                    ? 'ОБМЕН ВЕТКАМИ'
                    : s.kind === 'link'
                      ? 'ВНЕШНИЙ ИСТОЧНИК'
                      : 'ИСХОДНЫЙ МАТЕРИАЛ'}
              </span>
              <h3>{s.title}</h3>
              <p>{s.description}</p>
            </div>
            {s.attachment_id && (
              <button onClick={() => photo(s.attachment_id)}>
                <Download size={16} />
                Материал
              </button>
            )}
            {s.url && (
              <button onClick={() => run(() => openUrl(s.url))}>
                <ArrowUpRight size={16} />
                Открыть ссылку
              </button>
            )}
          </article>
        ))}
      </div>
      {!archive.data.sources.length && <Empty>Здесь появятся источники импортированных сведений.</Empty>}
    </>
  );
}
function HistoryPage() {
  const { archive, run } = useArchive();
  const [check, setCheck] = useState('');
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">ИЗМЕНЕНИЯ БЕЗ ПОТЕРЬ</div>
          <h1>История архива</h1>
          <p>Изменения и объединения можно последовательно отменить</p>
        </div>
        <button
          onClick={() =>
            run(async () => {
              const r = await api('integrity');
              setCheck(
                r.database === 'ok' ? 'База и связи проверены. Ошибок не обнаружено.' : JSON.stringify(r),
              );
            })
          }
        >
          <ShieldCheck size={17} />
          Проверить архив
        </button>
      </div>
      {check && (
        <div className="notice">
          <CheckCircle2 size={20} />
          {check}
        </div>
      )}
      <div className="history-list">
        {archive.history.map((h) => (
          <article key={h.id} className={'history-item ' + (h.undone ? 'undone' : '')}>
            <span className="history-dot" />
            <div>
              <strong>{h.title}</strong>
              <small>
                {new Date(h.created_at).toLocaleString('ru-RU')}
                {h.undone ? ' · Отменено' : ''}
              </small>
            </div>
            {h.can_undo && (
              <button
                onClick={() =>
                  window.confirm('Отменить это действие? Состояние архива будет восстановлено.') &&
                  run(() => api('undo', { id: h.id }), 'Действие отменено')
                }
              >
                <Undo2 size={17} />
                Отменить
              </button>
            )}
          </article>
        ))}
      </div>
      {!archive.history.length && <Empty>Начальные данные загружены. Здесь появятся ваши изменения.</Empty>}
      <div className="storage-info">
        <FolderOpen size={19} />
        <div>
          <strong>Папка текущего архива</strong>
          <p>{archive.root}</p>
          <small>
            Для передачи всех данных и резервного копирования используйте «Обмен ветками → Весь архив».
          </small>
        </div>
      </div>
    </>
  );
}
