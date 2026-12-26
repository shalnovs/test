import { useEffect, useRef, useState } from 'react';
import {
  Plus,
  UserRound,
  Image as ImageIcon,
  Trash2,
  Copy,
  CheckSquare,
  ScanFace,
  FolderOpen,
  FolderSymlink,
  Link2,
  RefreshCw,
  Grid3X3,
  Download,
} from 'lucide-react';
import { useBatchMediaImport, type ImportStats } from './BatchMediaImport';
import { api, clearMedia, chooseDirectory, chooseMediaFiles, isDesktop, type LinkedFolder } from './api';
import { useArchive } from './context';
import { Empty, MediaImage, PersonPicker, SearchBox, Modal } from './components';
import { TrashDialog } from './ArchiveCleanup';
import { mediaDateLabel, isPhoto, isDocument, isVideo } from './materials';
import { VideoLinkDialog } from './Videos';
import { SourceBadge, VideoCover, prettyPath } from './Album';
import { orderMedia, type MediaOrder } from './mediaOrdering';
import './photoUpdates.css';
export function Photos({ documents = false, videos = false }: { documents?: boolean; videos?: boolean }) {
  const { archive, photo, run, busy, navigate, notify, reload } = useArchive();
  const { importPaths, importFiles, progress, duplicateDialog } = useBatchMediaImport();
  const [folder, setFolder] = useState('');
  const [linking, setLinking] = useState(false);
  const [videoLink, setVideoLink] = useState(false);
  const [source, setSource] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const kind = videos ? 'video' : documents ? 'document' : 'photo';
  const folders = (archive.media_folders || []).filter((f) => f.kind === kind);
  const all = archive.data.media.filter(videos ? isVideo : documents ? isDocument : isPhoto);
  const [exportIds, setExportIds] = useState<string[] | null>(null);
  const [exportMode, setExportMode] = useState<'captioned' | 'originals'>('captioned');
  const [exported, setExported] = useState('');
  const [exportedMode, setExportedMode] = useState<'captioned' | 'originals'>('captioned');
  const [report, setReport] = useState<{ message: string; details: string[] } | null>(null);
  const [q, setQ] = useState('');
  const [pid, setPid] = useState('');
  const [limit, setLimit] = useState(48);
  const [order, setOrder] = useState<MediaOrder>('uploaded-desc');
  const [selecting, setSelecting] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [deleting, setDeleting] = useState(false);
  useEffect(() => {
    setSelected([]);
  }, [q, pid, source, documents, videos, archive.tree_id]);
  useEffect(() => {
    setFolder('');
    setExportIds(null);
    setReport(null);
    setExported('');
    setSource('');
    setVideoLink(false);
  }, [archive.tree_id, documents, videos]);
  const file = useRef<HTMLInputElement>(null);
  const list = orderMedia(
    all.filter(
      (m) =>
        (!source ||
          (source === 'stored'
            ? !m.folder_id && !m.video_url
            : source === 'web'
              ? !!m.video_url
              : m.folder_id === source)) &&
        (!pid ||
          archive.data.tags.some((t) => t.media_id === m.id && t.person_id === pid) ||
          archive.data.people.some((p) => p.id === pid && p.avatar_id === m.id)) &&
        [
          m.title,
          m.filename,
          m.linked_path,
          m.video_url,
          m.description,
          m.comment,
          m.place,
          m.date,
          m.date_source_text,
        ]
          .join(' ')
          .toLowerCase()
          .includes(q.toLowerCase()),
    ),
    order,
  );
  const ids = list.map((m) => m.id);
  const showResult = async (result: ImportStats | undefined, warnings: string[] = []) => {
    if (!result) {
      await reload();
      return;
    }
    if (result.cancelled) {
      notify('Загрузка отменена');
      return;
    }
    const message = `Добавлено: ${result.added}. Использовано имеющихся: ${result.reused}. Восстановлено: ${result.restored}. Пропущено: ${result.skipped}.`;
    setReport({ message, details: [...warnings, ...result.errors] });
    notify(message);
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setReport(null);
    const result = await run(() => importFiles(Array.from(files), kind));
    await showResult(result);
    if (file.current) file.current.value = '';
  };
  const selectFiles = async () => {
    if (!isDesktop()) {
      file.current?.click();
      return;
    }
    const paths = await (videos ? chooseMediaFiles(false, true) : chooseMediaFiles(documents)).catch(
      (error) => {
        notify(String(error));
        return null;
      },
    );
    if (paths?.length) {
      setReport(null);
      await showResult(await run(() => importPaths(paths, kind)));
    }
  };
  const selectFolder = async (connect = false) => {
    setLinking(connect);
    const path = await chooseDirectory(
      videos ? 'Папка с видеозаписями' : documents ? 'Папка с документами' : 'Папка с фотографиями',
    ).catch((error) => {
      notify(String(error));
      return null;
    });
    if (path) setFolder(path);
  };
  const uploadFolder = async (recursive: boolean, existing?: LinkedFolder) => {
    const path = existing?.path || folder;
    const link =
      linking || existing ? { path, recursive, ...(existing ? { id: existing.id } : {}) } : undefined;
    setFolder('');
    setReport(null);
    let warnings: string[] = [];
    const result = await run(async () => {
      const found = await api<{ paths: string[]; warnings: string[] }>('scan_media_folder', {
        tree_id: archive.tree_id,
        path,
        recursive,
        kind,
      });
      warnings = found.warnings;
      if (!found.paths.length)
        warnings.push(
          videos
            ? 'В выбранной папке нет видеозаписей.'
            : documents
              ? 'В выбранной папке нет файлов.'
              : 'В выбранной папке нет поддерживаемых фотографий.',
        );
      return importPaths(found.paths, kind, link);
    });
    if (link && result && !result.cancelled) {
      setRefreshKey((k) => k + 1);
      setSource('');
      const message =
        (existing ? 'Папка обновлена. ' : 'Папка подключена без копирования. ') +
        'Добавлено материалов — ' +
        result.added +
        '. Пропущено — ' +
        result.skipped +
        '.';
      setReport({ message, details: [...warnings, ...result.errors] });
      notify(message);
    } else await showResult(result, warnings);
  };
  const relocate = async (f: LinkedFolder) => {
    const path = await chooseDirectory('Новое расположение папки «' + f.name + '»').catch((e) => {
      notify(String(e));
      return null;
    });
    if (!path) return;
    const result = await run(() =>
      api<{ found: number; missing: number }>('relocate_media_folder', {
        tree_id: archive.tree_id,
        id: f.id,
        path,
      }),
    );
    if (result) {
      clearMedia();
      setRefreshKey((k) => k + 1);
      setReport({
        message: 'Путь изменён. Найдено — ' + result.found + '. Недоступно — ' + result.missing + '.',
        details: [],
      });
    }
  };
  const exportPhotos = async () => {
    const ids = exportIds;
    if (!ids) return;
    const path = await chooseDirectory('Куда выгрузить фотографии').catch((error) => {
      notify(String(error));
      return null;
    });
    if (!path) return;
    const result = await run(() =>
      api<{ path: string; count: number }>('export_media_folder', {
        tree_id: archive.tree_id,
        ids,
        path,
        mode: exportMode,
      }),
    );
    if (result) {
      setExportIds(null);
      setExported(result.path);
      setExportedMode(exportMode);
      notify(`Выгружено фотографий: ${result.count}`);
    }
  };
  return (
    <>
      <div className="page-heading library-heading">
        <div>
          <div className="eyebrow">
            {videos ? 'СЕМЕЙНАЯ ВИДЕОТЕКА' : documents ? 'ДОКУМЕНТЫ СЕМЬИ' : 'МГНОВЕНИЯ СЕМЬИ'}
          </div>
          <h1>{videos ? 'Видеоальбом' : documents ? 'Документы' : 'Фотоальбом'}</h1>
          <p>
            {videos
              ? 'Домашние съёмки и видео из интернета'
              : documents
                ? 'Письма, свидетельства, справки и сканы'
                : 'Сохраняйте фотографии и отмечайте близких'}
          </p>
        </div>
        <div className="row library-actions">
          {!documents && (
            <button className="album-entry" onClick={() => navigate(videos ? 'allVideos' : 'allPhotos')}>
              <Grid3X3 size={17} />
              {videos ? 'Все видео' : 'Все фото'} <span>{all.length}</span>
            </button>
          )}
          {videos && (
            <button disabled={busy} onClick={() => setVideoLink(true)}>
              <Link2 size={17} />
              Видео из интернета
            </button>
          )}
          {!documents && !videos && (
            <button onClick={() => navigate('faces')}>
              <ScanFace size={17} />
              Поиск человека
            </button>
          )}
          <button onClick={() => navigate('cleanup')}>
            <Copy size={17} />
            Дубли и корзина
          </button>
          {!documents && !videos && (
            <button
              disabled={busy || !(selecting ? selected.length : list.length)}
              onClick={() =>
                setExportIds(
                  selecting
                    ? list.filter((m) => selected.includes(m.id)).map((m) => m.id)
                    : list.map((m) => m.id),
                )
              }
            >
              <Download size={17} />
              Выгрузить в папку{selecting ? ` (${selected.length})` : ''}
            </button>
          )}
          {!documents && (
            <button
              disabled={busy}
              onClick={() => selectFolder(true)}
              title="Использовать файлы там, где они хранятся"
            >
              <FolderSymlink size={17} />
              Подключить папку
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => selectFolder(false)}
            title="Скопировать файлы в семейный архив"
          >
            <FolderOpen size={17} />
            Добавить папку
          </button>
          <button className="primary" disabled={busy} onClick={selectFiles}>
            <Plus size={18} />
            {videos ? 'Добавить видео' : documents ? 'Добавить документы' : 'Добавить фотографии'}
          </button>
        </div>
        <input
          ref={file}
          type="file"
          accept={videos ? 'video/*' : documents ? undefined : 'image/*'}
          multiple
          hidden
          onChange={(e) => upload(e.target.files)}
        />
      </div>
      {videoLink && <VideoLinkDialog onClose={() => setVideoLink(false)} />}
      {!documents && (
        <details className="linked-folders">
          <summary>
            <FolderSymlink size={17} /> Подключённые папки · {folders.length}
            <span>Оригиналы остаются на месте</span>
          </summary>
          <p>
            Подключите папку, чтобы работать с файлами без копирования. После добавления файлов на диске
            нажмите «Обновить». Удаление карточки из альбома не удалит файл в этой папке.
          </p>
          {folders.map((f) => (
            <div className="linked-folder-row" key={f.id}>
              <div>
                <strong>{f.name || prettyPath(f.path)}</strong>
                <small>{prettyPath(f.path)}</small>
                <small>
                  {f.recursive ? 'С подпапками' : 'Без подпапок'} · В альбоме —{' '}
                  {all.filter((m) => m.folder_id === f.id).length}
                </small>
              </div>
              <div className="row">
                <button
                  disabled={busy}
                  onClick={() => {
                    setSource(f.id);
                    setPid('');
                    setQ('');
                    setLimit(48);
                  }}
                >
                  Показать
                </button>
                <button disabled={busy} onClick={() => uploadFolder(f.recursive, f)}>
                  <RefreshCw size={15} />
                  Обновить
                </button>
                <button disabled={busy} onClick={() => relocate(f)}>
                  Изменить путь
                </button>
              </div>
            </div>
          ))}
          {!folders.length && (
            <button disabled={busy} onClick={() => selectFolder(true)}>
              Выбрать папку без копирования
            </button>
          )}
        </details>
      )}
      {progress && (
        <p role="status" className="media-operation-progress">
          {progress}
        </p>
      )}
      {report && (
        <div className="media-import-report" role="status">
          <strong>{report.message}</strong>
          {report.details.length > 0 && (
            <details>
              <summary>Подробности: {report.details.length}</summary>
              <ul>
                {report.details.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </details>
          )}
          <button className="icon" aria-label="Закрыть результат загрузки" onClick={() => setReport(null)}>
            ×
          </button>
        </div>
      )}
      {exported && (
        <div className="media-import-report">
          <div>
            <strong>
              {exportedMode === 'captioned' ? 'Фотографии с подписями выгружены' : 'Фотографии выгружены'}
            </strong>
            <p className="export-folder-path">{exported}</p>
            <small>
              {exportedMode === 'captioned'
                ? 'Готовые JPEG-копии находятся в папке photos. Их можно отправлять отдельно.'
                : 'Откройте index.html в этой папке, чтобы посмотреть фотографии с подписями.'}
            </small>
          </div>
          <button className="icon" aria-label="Закрыть результат выгрузки" onClick={() => setExported('')}>
            ×
          </button>
        </div>
      )}
      <div className="toolbar wrap">
        <SearchBox
          value={q}
          onChange={(v) => {
            setQ(v);
            setLimit(48);
          }}
          placeholder="Подпись, место или описание"
        />
        <PersonPicker
          value={pid}
          onChange={(v) => {
            setPid(v);
            setLimit(48);
          }}
          empty="Все люди"
        />
        {!documents && (videos || !!folders.length) && (
          <select
            aria-label="Источник материалов"
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setLimit(48);
            }}
          >
            <option value="">Все источники</option>
            <option value="stored">В архиве</option>
            {videos && <option value="web">Интернет</option>}
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name || prettyPath(f.path)}
              </option>
            ))}
          </select>
        )}
        <span className="muted">{list.length} материалов</span>
        <button
          aria-pressed={selecting}
          onClick={() => {
            setSelecting(!selecting);
            setSelected([]);
          }}
        >
          <CheckSquare size={16} />
          {selecting ? 'Завершить выбор' : 'Выбрать'}
        </button>
      </div>
      {selecting && (
        <div className="batch-media-toolbar">
          <button onClick={() => setSelected(list.map((m) => m.id))}>
            Выбрать все найденные ({list.length})
          </button>
          <button disabled={!selected.length} onClick={() => setSelected([])}>
            Снять выбор
          </button>
          <button disabled={!selected.length || busy} onClick={() => setDeleting(true)}>
            <Trash2 size={16} />В корзину ({selected.length})
          </button>
        </div>
      )}
      <div className="media-order-row">
        <label className="field">
          <span>Сортировка</span>
          <select
            className="photo-sort"
            value={order}
            onChange={(e) => {
              setOrder(e.target.value as MediaOrder);
              setLimit(48);
            }}
          >
            <option value="uploaded-desc">Дата загрузки — сначала новые</option>
            <option value="uploaded-asc">Дата загрузки — сначала старые</option>
            <option value="photo-desc">{videos ? 'Дата видео' : 'Дата фото'} — сначала новые</option>
            <option value="photo-asc">{videos ? 'Дата видео' : 'Дата фото'} — сначала старые</option>
          </select>
        </label>
      </div>
      <div className="photo-grid" key={refreshKey}>
        {list.slice(0, limit).map((m) => (
          <div key={m.id} className={`selectable-photo ${selected.includes(m.id) ? 'selected' : ''}`}>
            {selecting && (
              <label className="photo-selection">
                <input
                  type="checkbox"
                  aria-label={`Выбрать: ${m.title}`}
                  checked={selected.includes(m.id)}
                  onChange={(e) =>
                    setSelected(e.target.checked ? [...selected, m.id] : selected.filter((id) => id !== m.id))
                  }
                />
              </label>
            )}
            <button className="photo-card" onClick={() => photo(m.id, ids)}>
              <div className="photo-cover">
                {videos ? (
                  <VideoCover media={m} />
                ) : m.thumb || isPhoto(m) ? (
                  <MediaImage id={m.id} alt={m.title} />
                ) : (
                  <div className="file-cover">
                    <ImageIcon size={32} />
                    <span>{m.filename?.split('.').pop()?.toUpperCase() || 'ФАЙЛ'}</span>
                  </div>
                )}
                <SourceBadge media={m} />
                <span className="photo-count">
                  <UserRound size={12} />
                  {archive.data.tags.filter((t) => t.media_id === m.id).length}
                </span>
              </div>
              <div className="photo-caption">
                <strong>{m.title}</strong>
                <small>
                  {m.date
                    ? mediaDateLabel(m)
                    : m.place ||
                      (videos
                        ? m.video_url
                          ? 'Видео из интернета'
                          : 'Семейное видео'
                        : m.kind === 'photo'
                          ? 'Семейная фотография'
                          : 'Документ')}
                </small>
              </div>
            </button>
          </div>
        ))}
      </div>
      {!list.length && <Empty>Материалы не найдены.</Empty>}
      {list.length > limit && (
        <div className="load-more">
          <button onClick={() => setLimit(limit + 48)}>Показать ещё</button>
        </div>
      )}
      {deleting && (
        <TrashDialog
          kind="media"
          ids={selected}
          onClose={() => setDeleting(false)}
          onDone={() => setSelected([])}
        />
      )}
      {duplicateDialog}
      {folder && (
        <Modal
          title={linking ? 'Подключить папку без копирования' : 'Загрузка из папки'}
          onClose={() => setFolder('')}
        >
          <p className="export-folder-path">{prettyPath(folder)}</p>
          <p>
            {linking
              ? 'Оригиналы останутся в этой папке. Для просмотра она должна быть доступна. Новые файлы можно найти кнопкой «Обновить».'
              : 'Выбранные файлы будут скопированы в семейный архив.'}
          </p>
          <p>Загрузить файлы только из выбранной папки или также из всех вложенных папок?</p>
          <footer className="modal-footer folder-scope-actions">
            <button onClick={() => setFolder('')}>Отмена</button>
            <button onClick={() => uploadFolder(false)}>Только эта папка</button>
            <button className="primary" onClick={() => uploadFolder(true)}>
              Включая подпапки
            </button>
          </footer>
        </Modal>
      )}
      {exportIds && (
        <Modal
          title="Выгрузить фотографии"
          onClose={() => {
            if (!busy) setExportIds(null);
          }}
        >
          <p>
            Фотографий: <strong>{exportIds.length}</strong>
            {selecting ? ' — выбранные вручную' : ' — все по текущему поиску и фильтрам'}.
          </p>
          <fieldset className="photo-export-modes">
            <legend>Как сохранить подписи</legend>
            <label>
              <input
                type="radio"
                name="photo-export-mode"
                value="captioned"
                checked={exportMode === 'captioned'}
                disabled={busy}
                onChange={() => setExportMode('captioned')}
              />
              <span>
                <strong>Подписи прямо на фотографиях</strong>
                <small>JPEG-копии с полосой снизу. Их можно отправлять отдельно.</small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="photo-export-mode"
                value="originals"
                checked={exportMode === 'originals'}
                disabled={busy}
                onChange={() => setExportMode('originals')}
              />
              <span>
                <strong>Оригиналы и каталог с подписями</strong>
                <small>Неизменённые файлы; подписи видны в index.html.</small>
              </span>
            </label>
          </fieldset>
          <p>
            {exportMode === 'captioned'
              ? 'Внизу каждой копии, на отдельной полосе, будут название, дата, место, имена людей, описание и комментарий. Длинный текст перенесётся на строки. Оригиналы в архиве не изменятся.'
              : 'В выбранной папке будут оригиналы и каталог index.html. Под каждой фотографией в каталоге — дата, место, имена людей, описание и комментарий.'}
          </p>
          <p className="muted">
            Дополнительно сохранятся каталог index.html, таблица подписей CSV и metadata.json. Имена файлов
            будут содержать дату и название.
          </p>
          <footer className="modal-footer">
            <button disabled={busy} onClick={() => setExportIds(null)}>
              Отмена
            </button>
            <button className="primary" disabled={busy} onClick={exportPhotos}>
              <FolderOpen size={17} />
              Выбрать папку и выгрузить
            </button>
          </footer>
        </Modal>
      )}
    </>
  );
}
