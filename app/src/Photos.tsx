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
  Download,
} from 'lucide-react';
import { useBatchMediaImport, type ImportStats } from './BatchMediaImport';
import { api, chooseDirectory, chooseMediaFiles, isDesktop } from './api';
import { useArchive } from './context';
import { Empty, MediaImage, PersonPicker, SearchBox, Modal } from './components';
import { TrashDialog } from './ArchiveCleanup';
import { mediaDateLabel, isPhoto } from './materials';
import { orderMedia, type MediaOrder } from './mediaOrdering';
import './photoUpdates.css';
export function Photos({ documents = false }: { documents?: boolean }) {
  const { archive, photo, run, busy, navigate, notify, reload } = useArchive();
  const { importPaths, importFiles, progress, duplicateDialog } = useBatchMediaImport();
  const [folder, setFolder] = useState('');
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
  }, [q, pid, documents, archive.tree_id]);
  useEffect(() => {
    setFolder('');
    setExportIds(null);
    setReport(null);
    setExported('');
  }, [archive.tree_id, documents]);
  const file = useRef<HTMLInputElement>(null);
  const list = orderMedia(
    archive.data.media.filter(
      (m) =>
        (documents ? !isPhoto(m) : isPhoto(m)) &&
        (!pid ||
          archive.data.tags.some((t) => t.media_id === m.id && t.person_id === pid) ||
          archive.data.people.some((p) => p.id === pid && p.avatar_id === m.id)) &&
        [m.title, m.description, m.comment, m.place, m.date, m.date_source_text]
          .join(' ')
          .toLowerCase()
          .includes(q.toLowerCase()),
    ),
    order,
  );
  const kind = documents ? 'document' : 'photo';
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
    const paths = await chooseMediaFiles(documents).catch((error) => {
      notify(String(error));
      return null;
    });
    if (paths?.length) {
      setReport(null);
      await showResult(await run(() => importPaths(paths, kind)));
    }
  };
  const selectFolder = async () => {
    const path = await chooseDirectory(documents ? 'Папка с документами' : 'Папка с фотографиями').catch(
      (error) => {
        notify(String(error));
        return null;
      },
    );
    if (path) setFolder(path);
  };
  const uploadFolder = async (recursive: boolean) => {
    const path = folder;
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
          documents ? 'В выбранной папке нет файлов.' : 'В выбранной папке нет поддерживаемых фотографий.',
        );
      return importPaths(found.paths, kind);
    });
    await showResult(result, warnings);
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
      <div className="page-heading">
        <div>
          <div className="eyebrow">{documents ? 'ДОКУМЕНТЫ СЕМЬИ' : 'МГНОВЕНИЯ СЕМЬИ'}</div>
          <h1>{documents ? 'Документы' : 'Фотоальбом'}</h1>
          <p>
            {documents
              ? 'Письма, свидетельства, справки и сканы'
              : 'Сохраняйте фотографии и отмечайте близких'}
          </p>
        </div>
        <div className="row">
          {!documents && (
            <button onClick={() => navigate('faces')}>
              <ScanFace size={17} />
              Поиск человека
            </button>
          )}
          <button onClick={() => navigate('cleanup')}>
            <Copy size={17} />
            Дубли и корзина
          </button>
          {!documents && (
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
          <button disabled={busy} onClick={selectFolder}>
            <FolderOpen size={17} />
            Добавить папку
          </button>
          <button className="primary" disabled={busy} onClick={selectFiles}>
            <Plus size={18} />
            {documents ? 'Добавить документы' : 'Добавить фотографии'}
          </button>
        </div>
        <input
          ref={file}
          type="file"
          accept={documents ? undefined : 'image/*'}
          multiple
          hidden
          onChange={(e) => upload(e.target.files)}
        />
      </div>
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
            <option value="photo-desc">Дата фото — сначала новые</option>
            <option value="photo-asc">Дата фото — сначала старые</option>
          </select>
        </label>
      </div>
      <div className="photo-grid">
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
            <button className="photo-card" onClick={() => photo(m.id)}>
              <div className="photo-cover">
                {m.thumb || isPhoto(m) ? (
                  <MediaImage id={m.id} alt={m.title} />
                ) : (
                  <div className="file-cover">
                    <ImageIcon size={32} />
                    <span>{m.filename?.split('.').pop()?.toUpperCase() || 'ФАЙЛ'}</span>
                  </div>
                )}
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
                    : m.place || (m.kind === 'photo' ? 'Семейная фотография' : 'Документ')}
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
        <Modal title="Загрузка из папки" onClose={() => setFolder('')}>
          <p className="export-folder-path">{folder}</p>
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
