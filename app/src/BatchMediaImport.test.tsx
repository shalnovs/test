// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppContext } from './context';
import { api, chooseDirectory, chooseMediaFiles, type Archive } from './api';
import { useBatchMediaImport } from './BatchMediaImport';
import { Photos } from './Photos';
import type { ReactNode } from 'react';
vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  api: vi.fn(),
  chooseDirectory: vi.fn(),
  chooseMediaFiles: vi.fn(),
  isDesktop: () => true,
  mediaUrl: vi.fn().mockResolvedValue('data:image/png;base64,AA=='),
}));
const done = vi.fn();
const archive: Archive = {
  tree_id: 'tree',
  title: 'Тест',
  root: '',
  history: [],
  data: {
    people: [],
    relationships: [],
    media: [{ id: 'existing', title: 'Уже в архиве', mime: 'image/jpeg', kind: 'photo' }],
    tags: [],
    texts: [],
    text_links: [],
    sources: [],
    facts: [],
  },
};
const row = (key: string, filename: string, extra = {}) => ({
  key,
  path: `C:/fixture/${filename}`,
  filename,
  mime: 'image/jpeg',
  sha256: `hash-${key}`,
  duplicates: [],
  ...extra,
});
const preview = (entries: unknown[]) => ({ tree_id: 'tree', archive_hash: 'snapshot', entries });
const stats = { added: 1, reused: 0, restored: 0, skipped: 0, items: [] };
function wrap(child: ReactNode, a = archive) {
  return (
    <AppContext.Provider
      value={{
        archive: a,
        busy: false,
        run: async (fn) => fn(),
        reload: vi.fn(),
        notify: vi.fn(),
        person: vi.fn(),
        photo: vi.fn(),
        text: vi.fn(),
        navigate: vi.fn(),
      }}
    >
      {child}
    </AppContext.Provider>
  );
}
function Harness() {
  const { importPaths, duplicateDialog } = useBatchMediaImport();
  return (
    <>
      <button onClick={async () => done(await importPaths(['a', 'b'], 'photo'))}>Загрузить</button>
      {duplicateDialog}
    </>
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api).mockImplementation(async (op) =>
    op === 'preview_media_batch'
      ? preview([row('0', 'a.jpg')])
      : op === 'scan_media_folder'
        ? { paths: ['C:/fixture/a.jpg'], warnings: [] }
        : op === 'export_media_folder'
          ? { path: 'C:/export/Семья', count: 1 }
          : stats,
  );
  vi.mocked(chooseDirectory).mockResolvedValue('C:/fixture');
  vi.mocked(chooseMediaFiles).mockResolvedValue(['C:/fixture/a.jpg']);
});
afterEach(cleanup);

it('imports new files directly after a read-only duplicate check', async () => {
  render(wrap(<Harness />));
  fireEvent.click(screen.getByText('Загрузить'));
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api).toHaveBeenCalledWith(
    'import_media_batch',
    expect.objectContaining({
      tree_id: 'tree',
      archive_hash: 'snapshot',
      entries: [expect.objectContaining({ filename: 'a.jpg', action: 'add' })],
    }),
  );
});
it('reviews a single list and applies different decisions only after confirmation', async () => {
  const entries = [
    row('0', 'new.jpg'),
    row('1', 'reuse.jpg', { duplicates: [{ id: 'existing', title: 'С отметкой', marked_count: 2 }] }),
    row('2', 'restore.jpg', { duplicates: [{ id: 'trashed', title: 'Из корзины', trashed_at: 'now' }] }),
    row('3', 'copy.jpg', { duplicate_of: '0' }),
    row('4', 'skip.jpg', { duplicate_of: '1' }),
  ];
  vi.mocked(api).mockImplementation(async (op) => (op === 'preview_media_batch' ? preview(entries) : stats));
  render(wrap(<Harness />));
  fireEvent.click(screen.getByText('Загрузить'));
  await screen.findByRole('dialog');
  expect(screen.getByText(/отметок людей: 2/)).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(1);
  expect(
    (screen.getByRole('button', { name: 'Применить решения и загрузить' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  for (const [name, action] of [
    ['reuse.jpg', 'use:existing'],
    ['restore.jpg', 'restore:trashed'],
    ['copy.jpg', 'copy'],
    ['skip.jpg', 'skip'],
  ])
    fireEvent.change(screen.getByRole('combobox', { name: `Действие: ${name}` }), {
      target: { value: action },
    });
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Применить решения и загрузить'));
  await waitFor(() => expect(done).toHaveBeenCalled());
  const payload = vi.mocked(api).mock.calls.find(([op]) => op === 'import_media_batch')![1]!;
  expect(payload.entries.map((r: any) => r.action)).toEqual(['add', 'use', 'restore', 'copy', 'skip']);
  expect(payload.entries[1].duplicate_id).toBe('existing');
  expect(payload.entries[2].duplicate_id).toBe('trashed');
});
it('cancelling the list imports nothing, including the new files', async () => {
  vi.mocked(api).mockResolvedValue(
    preview([row('0', 'new.jpg'), row('1', 'copy.jpg', { duplicate_of: '0' })]),
  );
  render(wrap(<Harness />));
  fireEvent.click(screen.getByText('Загрузить'));
  fireEvent.click(await screen.findByText('Отмена загрузки'));
  await waitFor(() => expect(done).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true })));
  expect(api).toHaveBeenCalledTimes(1);
});
it('changing archives cancels an open list without importing into either archive', async () => {
  vi.mocked(api).mockResolvedValue(
    preview([row('0', 'duplicate.jpg', { duplicates: [{ id: 'existing' }] })]),
  );
  const view = render(wrap(<Harness />));
  fireEvent.click(screen.getByText('Загрузить'));
  await screen.findByRole('dialog');
  view.rerender(wrap(<Harness />, { ...archive, tree_id: 'another' }));
  await waitFor(() => expect(done).toHaveBeenCalledWith(expect.objectContaining({ cancelled: true })));
  expect(api).toHaveBeenCalledTimes(1);
});
it.each([
  ['Только эта папка', false],
  ['Включая подпапки', true],
] as const)('asks folder scope before scanning: %s', async (label, recursive) => {
  render(wrap(<Photos />));
  fireEvent.click(screen.getByText('Добавить папку'));
  await screen.findByRole('dialog', { name: 'Загрузка из папки' });
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(label));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('scan_media_folder', {
      tree_id: 'tree',
      path: 'C:/fixture',
      recursive,
      kind: 'photo',
    }),
  );
  await screen.findByRole('button', { name: 'Закрыть результат загрузки' });
});
it('folder cancellation and directory picker cancellation do not import', async () => {
  render(wrap(<Photos />));
  fireEvent.click(screen.getByText('Добавить папку'));
  fireEvent.click(await screen.findByText('Отмена'));
  expect(api).not.toHaveBeenCalled();
  vi.mocked(chooseDirectory).mockResolvedValue(null);
  fireEvent.click(screen.getByText('Добавить папку'));
  await waitFor(() => expect(chooseDirectory).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(api).not.toHaveBeenCalled();
});
it('exports only the chosen photographs after showing caption contents and selecting a destination', async () => {
  render(wrap(<Photos />));
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Выбрать: Уже в архиве' }));
  fireEvent.click(screen.getByRole('button', { name: 'Выгрузить в папку (1)' }));
  expect(screen.getByRole('dialog', { name: 'Выгрузить фотографии' }).textContent).toContain(
    'Внизу каждой копии',
  );
  expect(
    (screen.getByRole('radio', { name: /Подписи прямо на фотографиях/ }) as HTMLInputElement).checked,
  ).toBe(true);
  expect(api).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Выбрать папку и выгрузить'));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('export_media_folder', {
      tree_id: 'tree',
      ids: ['existing'],
      path: 'C:/fixture',
      mode: 'captioned',
    }),
  );
  expect(await screen.findByText('C:/export/Семья')).toBeTruthy();
});

it('keeps an explicit option to export unchanged originals instead of captioned copies', async () => {
  render(wrap(<Photos />));
  fireEvent.click(screen.getByRole('button', { name: 'Выгрузить в папку' }));
  fireEvent.click(screen.getByRole('radio', { name: /Оригиналы и каталог с подписями/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать папку и выгрузить' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('export_media_folder', {
      tree_id: 'tree',
      ids: ['existing'],
      path: 'C:/fixture',
      mode: 'originals',
    }),
  );
});
