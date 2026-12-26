import { useEffect, useRef, useState } from 'react';
import { Check, Copy, FileText, X, ChevronDown } from 'lucide-react';
import { api, clearMedia, fileBase64, thumbnail, type Item, type MediaKind, type LinkRequest } from './api';
import { useArchive } from './context';
import { Modal, MediaImage } from './components';
import './photoUpdates.css';

export type ImportRow = {
  key: string;
  path?: string;
  filename: string;
  mime?: string;
  sha256?: string;
  size?: number;
  duplicates: Item[];
  duplicate_of?: string | null;
  error?: string;
  file?: File;
};
type Choice = { action: 'add' | 'skip' | 'copy' | 'use' | 'restore'; duplicate_id?: string };
export type ImportStats = {
  added: number;
  reused: number;
  restored: number;
  skipped: number;
  items: (Item | null)[];
  errors: string[];
  cancelled?: boolean;
};
type Stats = ImportStats;
const defaults = (rows: ImportRow[]) =>
  Object.fromEntries(
    rows.map((r) => [
      r.key,
      r.error ? { action: 'skip' } : r.duplicates.length || r.duplicate_of ? null : { action: 'add' },
    ]),
  ) as Record<string, Choice | null>;

function IncomingImage({ row, tree }: { row: ImportRow; tree: string }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    let url = '';
    if (row.file) {
      url = URL.createObjectURL(row.file);
      setSrc(url);
    } else if (row.path)
      void api<string>('import_preview_image', { tree_id: tree, path: row.path, sha256: row.sha256 })
        .then((value) => {
          if (live) setSrc(value || '');
        })
        .catch(() => {
          if (live) setError('Предпросмотр недоступен');
        });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [row, tree]);
  return src ? (
    <img src={src} alt={`Добавляемый файл: ${row.filename}`} />
  ) : (
    <span className="muted">{error || 'Загрузка…'}</span>
  );
}
export function BatchDuplicateDialog({
  rows,
  tree,
  onDone,
  linking = false,
}: {
  linking?: boolean;
  rows: ImportRow[];
  tree: string;
  onDone: (choices: Record<string, Choice> | null) => void;
}) {
  const [choices, setChoices] = useState<Record<string, Choice | null>>(() => defaults(rows));
  const [expanded, setExpanded] = useState('');
  const [limit, setLimit] = useState(100);
  const waiting = rows.filter((r) => !choices[r.key]).length;
  const duplicates = rows.filter((r) => r.duplicates.length || r.duplicate_of);
  const value = (choice: Choice | null) =>
    choice ? `${choice.action}${choice.duplicate_id ? ':' + choice.duplicate_id : ''}` : '';
  return (
    <Modal title="Проверка файлов перед загрузкой" onClose={() => onDone(null)} wide>
      <p>
        Всего: {rows.length} · Дубликатов: {duplicates.length} · Ошибок: {rows.filter((r) => r.error).length}.
        Выберите действие для каждого дубликата.
      </p>
      <div className="batch-import-actions">
        <button
          type="button"
          onClick={() =>
            setChoices((current) => ({
              ...current,
              ...Object.fromEntries(duplicates.map((r) => [r.key, { action: 'skip' }])),
            }))
          }
        >
          Пропустить все дубли
        </button>
        <span className="muted">Каждое решение можно изменить отдельно.</span>
      </div>
      <div className="batch-import-list">
        {rows.slice(0, limit).map((row) => {
          const duplicate = !!(row.duplicates.length || row.duplicate_of);
          const chosen = choices[row.key];
          const existing = row.duplicates.find((m) => m.id === chosen?.duplicate_id) || row.duplicates[0];
          return (
            <article
              key={row.key}
              className={`batch-import-row ${row.error ? 'invalid' : duplicate ? 'duplicate' : 'unique'}`}
            >
              <div className="batch-import-main">
                {row.error ? <X size={19} /> : duplicate ? <Copy size={19} /> : <Check size={19} />}
                <div className="batch-import-name">
                  <strong>{row.filename}</strong>
                  <small>{row.path || row.file?.webkitRelativePath || ''}</small>
                  <span>
                    {row.error || (duplicate ? 'Совпадает содержимое файла' : 'Новый файл')}
                    {row.duplicate_of
                      ? ` · также выбран в этом списке: ${rows.find((r) => r.key === row.duplicate_of)?.filename || ''}`
                      : ''}
                  </span>
                </div>
                {row.error ? (
                  <span>Пропущен</span>
                ) : (
                  <select
                    aria-label={`Действие: ${row.filename}`}
                    value={value(chosen)}
                    onChange={(event) => {
                      const [action, ...id] = event.target.value.split(':');
                      setChoices((current) => ({
                        ...current,
                        [row.key]: action
                          ? {
                              action: action as Choice['action'],
                              ...(id.length ? { duplicate_id: id.join(':') } : {}),
                            }
                          : null,
                      }));
                    }}
                  >
                    {duplicate ? (
                      <>
                        <option value="">Выберите действие…</option>
                        {row.duplicates.map((m) => (
                          <option key={m.id} value={`${m.trashed_at ? 'restore' : 'use'}:${m.id}`}>
                            {m.trashed_at ? 'Восстановить' : 'Использовать имеющееся'}:{' '}
                            {m.title || m.filename}
                          </option>
                        ))}
                        <option value="copy">
                          {linking ? 'Добавить отдельную ссылку на файл' : 'Добавить отдельную копию'}
                        </option>
                      </>
                    ) : (
                      <option value="add">Добавить</option>
                    )}
                    <option value="skip">Пропустить</option>
                  </select>
                )}
                {!row.error && (
                  <button
                    type="button"
                    aria-label={`Сравнить: ${row.filename}`}
                    onClick={() => setExpanded(expanded === row.key ? '' : row.key)}
                  >
                    <ChevronDown size={17} />
                  </button>
                )}
              </div>
              {existing && (
                <div className="batch-existing-note">
                  Уже есть: {existing.title || existing.filename}
                  {existing.trashed_at ? ' · в корзине' : ''}
                  {existing.marked_count ? ` · отметок людей: ${existing.marked_count}` : ''}
                </div>
              )}
              {expanded === row.key && (
                <div className="import-comparison">
                  <section>
                    <h3>Добавляемый файл</h3>
                    {row.mime?.startsWith('image/') ? (
                      <IncomingImage row={row} tree={tree} />
                    ) : (
                      <FileText size={36} />
                    )}
                    <small>{row.filename}</small>
                  </section>
                  <section>
                    <h3>{existing ? 'В архиве' : 'В этой загрузке'}</h3>
                    {existing ? (
                      <>
                        {existing.mime?.startsWith('image/') ? (
                          <MediaImage id={existing.id} alt="Существующая фотография" />
                        ) : (
                          <FileText size={36} />
                        )}
                        <strong>{existing.title}</strong>
                        <p>{[existing.date, existing.place, existing.comment].filter(Boolean).join(' · ')}</p>
                      </>
                    ) : (
                      <p>
                        {row.duplicate_of
                          ? 'Файл с таким содержимым уже выбран выше. Можно пропустить повтор или сохранить отдельную копию.'
                          : 'Дубликат не найден.'}
                      </p>
                    )}
                  </section>
                </div>
              )}
            </article>
          );
        })}
        {rows.length > limit && (
          <button onClick={() => setLimit(limit + 100)}>Показать ещё · {rows.length - limit}</button>
        )}
      </div>
      <footer className="modal-footer">
        <span className="muted">{waiting ? `Осталось решений: ${waiting}` : 'Все действия выбраны'}</span>
        <button onClick={() => onDone(null)}>Отмена загрузки</button>
        <button
          className="primary"
          disabled={!!waiting}
          onClick={() => onDone(choices as Record<string, Choice>)}
        >
          {linking ? 'Применить решения и подключить' : 'Применить решения и загрузить'}
        </button>
      </footer>
    </Modal>
  );
}

export function useBatchMediaImport() {
  const { archive } = useArchive();
  const [review, setReview] = useState<{ rows: ImportRow[]; tree: string; linking: boolean } | null>(null);
  const [progress, setProgress] = useState('');
  const resolver = useRef<((choices: Record<string, Choice> | null) => void) | null>(null);
  const live = useRef(true),
    activeTree = useRef(archive.tree_id);
  activeTree.current = archive.tree_id;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      resolver.current?.(null);
      resolver.current = null;
    };
  }, []);
  useEffect(() => {
    resolver.current?.(null);
    resolver.current = null;
    setReview(null);
    setProgress('');
  }, [archive.tree_id]);
  const choose = async (
    rows: ImportRow[],
    tree: string,
    linking = false,
  ): Promise<Record<string, Choice> | null> => {
    if (!live.current || activeTree.current !== tree) return null;
    if (!rows.some((r) => r.duplicates.length || r.duplicate_of || r.error))
      return defaults(rows) as Record<string, Choice>;
    return new Promise((resolve) => {
      resolver.current = resolve;
      setReview({ rows, tree, linking });
    });
  };
  const complete = (value: Record<string, Choice> | null) => {
    const done = resolver.current;
    resolver.current = null;
    setReview(null);
    done?.(value);
  };
  const importPaths = async (paths: string[], kind: MediaKind, link?: LinkRequest): Promise<Stats> => {
    const tree = archive.tree_id;
    const blank: Stats = { added: 0, reused: 0, restored: 0, skipped: 0, items: [], errors: [] };
    try {
      if (!paths.length && !link) return blank;
      setProgress(`Проверяем содержимое ${paths.length} файлов…`);
      const preview = await api<{
        entries: ImportRow[];
        tree_id: string;
        archive_hash: string;
        missing?: string[];
      }>('preview_media_batch', { tree_id: tree, paths, kind, ...(link ? { link } : {}) });
      const decisions = await choose(preview.entries, tree, !!link);
      if (!decisions || !live.current || activeTree.current !== tree) return { ...blank, cancelled: true };
      setProgress(link ? 'Сохраняем ссылки на файлы…' : 'Копируем выбранные файлы в архив…');
      const result = await api<Stats>('import_media_batch', {
        tree_id: tree,
        archive_hash: preview.archive_hash,
        kind,
        ...(link ? { link } : {}),
        entries: preview.entries.map((row) => ({ ...row, ...decisions[row.key], duplicates: undefined })),
      });
      if (link) clearMedia();
      return {
        ...result,
        errors: [
          ...preview.entries.filter((r) => r.error).map((r) => `${r.filename}: ${r.error}`),
          ...(preview.missing || []).map((file) => 'Файл не найден, карточка сохранена — ' + file),
        ],
      };
    } finally {
      if (live.current) setProgress('');
    }
  };
  const importFiles = async (files: File[], kind: MediaKind): Promise<Stats> => {
    const tree = archive.tree_id;
    const stats: Stats = { added: 0, reused: 0, restored: 0, skipped: 0, items: [], errors: [] };
    const rows: ImportRow[] = [];
    const seen = new Map<string, string>();
    try {
      for (let index = 0; index < files.length; index++) {
        if (!live.current || activeTree.current !== tree) return { ...stats, cancelled: true };
        const file = files[index];
        setProgress(`Проверка ${index + 1} из ${files.length}: ${file.name}`);
        try {
          const check = await api('check_media', { tree_id: tree, base64: await fileBase64(file) });
          const key = String(index);
          const duplicate_of = check.sha256 ? seen.get(check.sha256) : undefined;
          if (check.sha256 && !seen.has(check.sha256)) seen.set(check.sha256, key);
          rows.push({
            key,
            file,
            filename: file.name,
            mime: file.type,
            sha256: check.sha256,
            duplicates: check.duplicates || [],
            duplicate_of,
          });
        } catch (error) {
          rows.push({ key: String(index), file, filename: file.name, duplicates: [], error: String(error) });
        }
      }
      const decisions = await choose(rows, tree);
      if (!decisions) return { ...stats, cancelled: true };
      const resultsByKey = new Map<string, Item>();
      for (const row of rows) {
        if (!live.current || activeTree.current !== tree) return { ...stats, cancelled: true };
        const choice = decisions[row.key];
        if (choice.action === 'skip') {
          stats.skipped++;
          stats.items.push(null);
          if (row.error) stats.errors.push(`${row.filename}: ${row.error}`);
          continue;
        }
        setProgress(`Загрузка ${Number(row.key) + 1} из ${rows.length}: ${row.filename}`);
        const file = row.file!;
        const duplicate_id =
          choice.duplicate_id ||
          row.duplicates[0]?.id ||
          (row.duplicate_of ? resultsByKey.get(row.duplicate_of)?.id : undefined);
        try {
          const result = await api<Item>('add_media', {
            tree_id: tree,
            filename: file.name,
            title: file.name.replace(/\.[^.]+$/, ''),
            mime: file.type || 'application/octet-stream',
            kind,
            base64: await fileBase64(file),
            thumbnail: await thumbnail(file),
            expected_hash: row.sha256,
            ...(choice.action !== 'add' ? { duplicate_action: choice.action, duplicate_id } : {}),
          });
          if (result.needs_confirmation)
            throw new Error('Появился новый дубликат. Повторите загрузку этого файла для подтверждения.');
          stats.items.push(result);
          resultsByKey.set(row.key, result);
          if (result.reused) stats.reused++;
          else if (result.restored) stats.restored++;
          else stats.added++;
        } catch (error) {
          stats.errors.push(`${row.filename}: ${String(error)}`);
          stats.items.push(null);
        }
      }
      return stats;
    } finally {
      if (live.current) setProgress('');
    }
  };
  return {
    importPaths,
    importFiles,
    progress,
    duplicateDialog: review ? (
      <BatchDuplicateDialog
        rows={review.rows}
        tree={review.tree}
        onDone={complete}
        linking={review.linking}
      />
    ) : null,
  };
}
