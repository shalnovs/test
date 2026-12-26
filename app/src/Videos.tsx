import { useState } from 'react';
import {
  CalendarDays,
  Download,
  ExternalLink,
  Film,
  Globe,
  MapPin,
  Play,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { api, downloadMedia, fullName, localVideoUrl, openUrl, isDesktop, type Item } from './api';
import { useArchive } from './context';
import { Field, Modal } from './components';
import { useBatchMediaImport } from './BatchMediaImport';
import { TrashDialog } from './ArchiveCleanup';
import { AlbumNavigation, prettyPath, videoHost } from './Album';
import { MediaForm } from './PhotoViewer';
import { PersonSearch } from './PersonSearch';
import { dateSelection, mediaDateLabel, placeSelection } from './materials';

export function validWebVideo(raw: string) {
  if (!/^https?:\/\//i.test(raw.trim()) || /[\s\\]/.test(raw.trim())) return false;
  try {
    const url = new URL(raw.trim());
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}
export function VideoLinkDialog({ onClose }: { onClose: () => void }) {
  const { archive, run, busy, notify, photo } = useArchive();
  const { importPaths, progress, duplicateDialog } = useBatchMediaImport();
  const [download, setDownload] = useState(false);
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const add = async () => {
    if (!validWebVideo(url)) {
      setError('Укажите полную ссылку с http:// или https:// без логина и пароля.');
      return;
    }
    setError('');
    if (download) {
      const result = await run(async () => {
        const staged = await api<{ token: string; path: string }>('stage_web_video', {
          url: url.trim(),
          title: title.trim(),
        });
        try {
          return await importPaths([staged.path], 'video');
        } finally {
          await api('release_web_video', { token: staged.token });
        }
      });
      if (!result || result.cancelled) return;
      const video = result.items[0];
      if (!video) {
        setError(result.errors[0] || 'Загрузка пропущена.');
        return;
      }
      onClose();
      photo(video.id);
      notify(result.reused ? 'Запись уже в архиве' : 'Видеозапись доступна без интернета');
      return;
    }
    const result = await run(() =>
      api<{ id: string; reused: boolean }>('add_video_url', {
        tree_id: archive.tree_id,
        url: url.trim(),
        title: title.trim(),
      }),
    );
    if (result) {
      notify(result.reused ? 'Такая ссылка уже есть в альбоме' : 'Видео добавлено в альбом');
      onClose();
      photo(result.id);
    }
  };
  return (
    <>
      <Modal
        title="Видео из интернета"
        onClose={() => {
          if (!busy) onClose();
        }}
      >
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Field label="Ссылка на видео">
            <input
              autoFocus
              type="text"
              required
              maxLength={8192}
              placeholder="https://…"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setError('');
              }}
            />
          </Field>
          <Field label="Название">
            <input
              value={title}
              placeholder="Например, семейный праздник"
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          {isDesktop() && (
            <fieldset className="photo-export-modes">
              <legend>Как добавить видео</legend>
              <label>
                <input
                  type="radio"
                  name="internet-video"
                  checked={!download}
                  disabled={busy}
                  onChange={() => setDownload(false)}
                />
                <span>
                  <strong>Сохранить ссылку</strong>
                  <small>Подходит для страниц видеосервисов. Для просмотра нужен интернет.</small>
                </span>
              </label>
              <label>
                <input
                  type="radio"
                  name="internet-video"
                  checked={download}
                  disabled={busy}
                  onChange={() => setDownload(true)}
                />
                <span>
                  <strong>Скачать в архив</strong>
                  <small>Для прямой ссылки на видеофайл до 16 ГБ. Можно смотреть без интернета.</small>
                </span>
              </label>
            </fieldset>
          )}
          {!download && (
            <p className="muted">
              Прямую ссылку на видеофайл можно воспроизвести здесь. Страница видеосервиса откроется в
              браузере.
            </p>
          )}
          {busy && download && <p role="status">{progress || 'Загружаем видео с сайта…'}</p>}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <footer className="modal-footer">
            <button type="button" disabled={busy} onClick={onClose}>
              Отмена
            </button>
            <button className="primary" type="submit" disabled={busy || !url.trim()}>
              Добавить в видеоальбом
            </button>
          </footer>
        </form>
      </Modal>
      {duplicateDialog}
    </>
  );
}

export function VideoViewer({ media: m, onClose }: { media: Item; onClose: () => void }) {
  const { archive, run, busy, person, browse } = useArchive();
  const [edit, setEdit] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pid, setPid] = useState('');
  const [failed, setFailed] = useState(false);
  const [playRemote, setPlayRemote] = useState(false);
  const remote = !!m.video_url;
  const web = remote && validWebVideo(m.video_url);
  const direct = web && /\.(mp4|webm|m4v|mov|ogv|m3u8)(?:$|[?#])/i.test(m.video_url);
  const src = remote ? (web && playRemote ? m.video_url : '') : localVideoUrl(archive.tree_id, m.id);
  const tags = archive.data.tags.filter((t) => t.media_id === m.id);
  const folder = archive.media_folders?.find((f) => f.id === m.folder_id);
  const date = dateSelection(m);
  const place = placeSelection(m);
  const addPerson = async () => {
    if (!pid) return;
    const saved = await run(
      () =>
        api('save', {
          kind: 'tags',
          record: {
            media_id: m.id,
            person_id: pid,
            label: fullName(archive.data.people.find((p) => p.id === pid)),
          },
          title: 'Человек отмечен на видео',
        }),
      'Отметка сохранена',
    );
    if (saved) setPid('');
  };
  return (
    <Modal wide title={m.title || m.filename || 'Видеозапись'} onClose={onClose}>
      <div className="photo-viewer video-viewer">
        <div className="photo-workspace">
          <div className="viewer-toolbar">
            <AlbumNavigation id={m.id} canMove={!busy && !edit && !deleting} />
            {remote ? (
              <button disabled={!web} onClick={() => run(() => openUrl(m.video_url))}>
                <ExternalLink size={16} />
                Открыть в браузере
              </button>
            ) : (
              <>
                <button
                  disabled={busy}
                  onClick={() => run(() => api('open_video_player', { tree_id: archive.tree_id, id: m.id }))}
                >
                  <Play size={16} />
                  Системный плеер
                </button>
                <button
                  aria-label="Сохранить оригинал"
                  title="Сохранить оригинал"
                  disabled={busy}
                  onClick={() => run(() => downloadMedia(m))}
                >
                  <Download size={16} />
                </button>
              </>
            )}
            <button disabled={busy} onClick={() => setEdit(true)}>
              Дата и комментарий
            </button>
            <button
              className="icon-button danger-on-hover"
              title="В корзину"
              aria-label="Переместить видео в корзину"
              disabled={busy}
              onClick={() => setDeleting(true)}
            >
              <Trash2 size={17} />
            </button>
          </div>
          <div className="video-stage">
            {src && !failed ? (
              <video
                src={src}
                controls
                playsInline
                preload="metadata"
                autoPlay={playRemote}
                onError={() => setFailed(true)}
                aria-label={m.title || 'Видеозапись'}
              />
            ) : (
              <div className="video-message">
                {remote ? <Globe size={40} /> : <Film size={40} />}
                <strong>{remote ? videoHost(m) : m.filename}</strong>
                {failed ? (
                  <p>
                    {remote
                      ? 'Прямая ссылка не воспроизводится. Откройте запись в браузере.'
                      : 'Не удалось воспроизвести запись. Проверьте исходный файл или откройте его в системном плеере.'}
                  </p>
                ) : remote ? (
                  <>
                    {!web ? (
                      <p>Ссылка недействительна.</p>
                    ) : (
                      <>
                        <button
                          className="primary"
                          onClick={() => (direct ? setPlayRemote(true) : run(() => openUrl(m.video_url)))}
                        >
                          <Play size={17} />
                          {direct ? 'Смотреть здесь' : 'Смотреть на сайте'}
                        </button>
                        {!direct && (
                          <button onClick={() => setPlayRemote(true)}>Попробовать встроенный плеер</button>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <p>Для просмотра откройте запись в системном плеере.</p>
                )}
              </div>
            )}
          </div>
          {remote && <p className="media-source-line">{m.video_url}</p>}
          {folder && (
            <p className="media-source-line">
              {prettyPath(folder.path)} / {m.linked_path}
            </p>
          )}
          {m.description && <p className="photo-description">{m.description}</p>}
          {m.comment && (
            <div className="media-comment">
              <strong>Комментарий</strong>
              <p>{m.comment}</p>
            </div>
          )}
        </div>
        <aside className="photo-sidebar">
          <div className="section-title">
            <h3>Кто на видео</h3>
            <span className="count">{tags.length}</span>
          </div>
          {tags.map((tag) => {
            const label = fullName(archive.data.people.find((p) => p.id === tag.person_id));
            return (
              <div key={tag.id} className="photo-tag-row">
                <button className="tag-person" onClick={() => person(tag.person_id)}>
                  {label}
                </button>
                <button
                  className="icon-button"
                  disabled={busy}
                  aria-label={'Убрать отметку ' + label}
                  onClick={() => run(() => api('remove', { kind: 'tags', id: tag.id }), 'Отметка удалена')}
                >
                  <X size={15} />
                </button>
              </div>
            );
          })}
          <div className="tag-form">
            <PersonSearch
              value={pid}
              onChange={setPid}
              exclude={tags.map((t) => t.person_id)}
              empty="Найти человека на видео"
            />
            <button disabled={busy || !pid} onClick={addPerson}>
              <UserPlus size={15} />
              Отметить человека
            </button>
          </div>
          <div className="photo-meta">
            {date && (
              <button className="metadata-link" onClick={() => browse?.(date)}>
                <CalendarDays size={16} />
                {mediaDateLabel(m)}
              </button>
            )}
            {place && (
              <button className="metadata-link" onClick={() => browse?.(place)}>
                <MapPin size={16} />
                {m.place || 'Место съёмки'}
              </button>
            )}
            <small>{remote ? 'Видео из интернета' : folder ? 'Подключённая папка' : 'Видео в архиве'}</small>
          </div>
        </aside>
      </div>
      {edit && <MediaForm media={m} onClose={() => setEdit(false)} />}
      {deleting && (
        <TrashDialog kind="media" ids={[m.id]} onClose={() => setDeleting(false)} onDone={onClose} />
      )}
    </Modal>
  );
}
