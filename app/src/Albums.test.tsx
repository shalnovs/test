// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api, chooseDirectory, chooseMediaFiles, openUrl, type Archive } from './api';
import { AppContext } from './context';
import { Photos } from './Photos';
import { FullAlbum } from './Album';
import { VideoLinkDialog, VideoViewer } from './Videos';
import { selectMaterials } from './materials';

vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  api: vi.fn(),
  chooseDirectory: vi.fn(),
  chooseMediaFiles: vi.fn(),
  openUrl: vi.fn(),
  isDesktop: () => true,
  mediaUrl: vi.fn().mockResolvedValue('data:image/png;base64,AA=='),
  localVideoUrl: (_: string, id: string) => 'http://familyvideo.localhost/stream?id=' + id,
}));

const date = '2008-06-01';
const local = { id: 'v1', kind: 'video', mime: 'video/mp4', title: 'Фильм', filename: 'v.mp4', date };
const web = { id: 'v2', kind: 'video', title: 'Поездка', video_url: 'https://example.org/watch?v=1' };
const archive: Archive = {
  tree_id: 'tree',
  title: 'Семья',
  root: '',
  history: [],
  media_folders: [{ id: 'dir', name: 'Фото', path: 'C:/photos', kind: 'photo', recursive: true }],
  data: {
    people: [{ id: 'p', given_name: 'Лена' }],
    relationships: [],
    texts: [],
    text_links: [],
    facts: [],
    sources: [],
    tags: [{ id: 't', person_id: 'p', media_id: 'v1' }],
    media: [
      { id: 'ph', title: 'Из архива', kind: 'photo', mime: 'image/jpeg', date },
      { id: 'link', title: 'Внешнее фото', kind: 'photo', folder_id: 'dir', linked_path: 'album/1.jpg' },
      { id: 'doc', title: 'Скан', kind: 'document', mime: 'image/png', date },
      local,
      web,
      { id: 'v3', title: 'Старое видео', filename: 'v.MOV', kind: 'document' },
    ],
  },
};
const photo = vi.fn(),
  navigate = vi.fn(),
  close = vi.fn();
function wrap(view: ReactNode, a = archive) {
  return (
    <AppContext.Provider
      value={{
        archive: a,
        busy: false,
        run: async (fn) => fn(),
        reload: vi.fn(),
        notify: vi.fn(),
        photo,
        person: vi.fn(),
        navigate,
        text: vi.fn(),
        playlist: ['v1', 'v2'],
      }}
    >
      {view}
    </AppContext.Provider>
  );
}
const entry = {
  key: '0',
  filename: 'file.mp4',
  mime: 'video/mp4',
  sha256: 'hash',
  path: 'C:/test/file.mp4',
  duplicates: [],
};
const preview = { archive_hash: 'hash', tree_id: 'tree', entries: [entry] };
const stats = { added: 1, skipped: 0, reused: 0, restored: 0, items: [local] };
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(chooseDirectory).mockResolvedValue('C:/test');
  vi.mocked(chooseMediaFiles).mockResolvedValue([entry.path]);
  vi.mocked(api).mockImplementation(async (op, payload) => {
    switch (op) {
      case 'scan_media_folder':
        return { paths: [payload?.kind === 'photo' ? 'C:/test/1.jpg' : entry.path], warnings: [] };
      case 'preview_media_batch':
        return payload?.kind === 'photo'
          ? {
              ...preview,
              entries: [{ ...entry, path: 'C:/test/1.jpg', filename: '1.jpg', mime: 'image/jpeg' }],
            }
          : preview;
      case 'import_media_batch':
        return stats;
      case 'stage_web_video':
        return { token: 'temp', path: entry.path };
      case 'add_video_url':
        return { id: 'v2', reused: false };
      default:
        return {};
    }
  });
});
afterEach(cleanup);

it('shows every photo, including untagged external files beyond the first page, with year-scoped navigation', () => {
  const extra = Array.from({ length: 56 }, (_, i) => ({ id: 'ph' + i, title: 'Снимок ' + i, kind: 'photo' }));
  const a = { ...archive, data: { ...archive.data, media: [...archive.data.media, ...extra] } };
  render(wrap(<FullAlbum />, a));
  expect(screen.getByText('Внешнее фото')).toBeTruthy();
  expect(screen.getByText('Снимок 55')).toBeTruthy();
  expect(screen.queryByText('Скан')).toBeNull();
  expect(screen.queryByText('Фильм')).toBeNull();
  fireEvent.change(screen.getByLabelText('Год съёмки'), { target: { value: '2008' } });
  expect(screen.queryByText('Внешнее фото')).toBeNull();
  fireEvent.click(screen.getByText('Из архива'));
  expect(photo).toHaveBeenCalledWith('ph', ['ph']);
});
it('keeps video files, links and old MOV records in the video gallery and separates calendar results', () => {
  render(wrap(<FullAlbum videos />));
  for (const name of ['Фильм', 'Поездка', 'Старое видео']) expect(screen.getByText(name)).toBeTruthy();
  expect(screen.queryByText('Из архива')).toBeNull();
  expect(screen.queryByText('Скан')).toBeNull();
  const results = selectMaterials(archive.data, { kind: 'date', value: date });
  expect(results.videos).toEqual([local]);
  expect(results.photos.map((x) => x.id)).toEqual(['ph']);
  expect(results.documents.map((x) => x.id)).toEqual(['doc']);
});
it.each([false, true])(
  'links a folder through both duplicate review and commit, videos=%s',
  async (videos) => {
    render(wrap(<Photos videos={videos} />));
    fireEvent.click(screen.getByText('Подключить папку'));
    fireEvent.click(await screen.findByText('Включая подпапки'));
    const kind = videos ? 'video' : 'photo';
    const link = { path: 'C:/test', recursive: true };
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        'import_media_batch',
        expect.objectContaining({ kind, link, archive_hash: 'hash' }),
      ),
    );
    expect(api).toHaveBeenCalledWith('preview_media_batch', expect.objectContaining({ link, kind }));
    expect(api).toHaveBeenCalledWith('scan_media_folder', { tree_id: 'tree', kind, ...link });
  },
);
it('can import individual video files and copy a top-level video folder without linking it', async () => {
  render(wrap(<Photos videos />));
  fireEvent.click(screen.getByText('Добавить видео'));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('import_media_batch', expect.objectContaining({ kind: 'video' })),
  );
  expect(chooseMediaFiles).toHaveBeenCalledWith(false, true);
  fireEvent.click(screen.getByText('Добавить папку'));
  fireEvent.click(await screen.findByText('Только эта папка'));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('scan_media_folder', {
      tree_id: 'tree',
      path: 'C:/test',
      kind: 'video',
      recursive: false,
    }),
  );
  await waitFor(() =>
    expect(vi.mocked(api).mock.calls.filter(([op]) => op === 'import_media_batch')).toHaveLength(2),
  );
  expect(vi.mocked(api).mock.calls.every(([, p]) => !p?.link)).toBe(true);
});
function submit(url: string, download = false) {
  fireEvent.change(screen.getByPlaceholderText('https://…'), { target: { value: url } });
  if (download) fireEvent.click(screen.getByText('Скачать в архив'));
  fireEvent.click(screen.getByText('Добавить в видеоальбом'));
}
it('rejects filesystem and credential URLs and opens a saved web link without downloading it', async () => {
  render(wrap(<VideoLinkDialog onClose={close} />));
  for (const url of ['file:///test.mp4', 'https://a:b@example.org/test']) {
    submit(url);
    expect(screen.getByRole('alert')).toBeTruthy();
  }
  expect(api).not.toHaveBeenCalled();
  submit(web.video_url);
  await waitFor(() => expect(photo).toHaveBeenCalledWith(web.id));
  expect(api).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledWith('add_video_url', { tree_id: 'tree', url: web.video_url, title: '' });
});
it('commits direct downloads through the same file review and releases the temporary video', async () => {
  render(wrap(<VideoLinkDialog onClose={close} />));
  submit('https://example.org/video.mp4', true);
  await waitFor(() => expect(photo).toHaveBeenCalledWith('v1'));
  expect(vi.mocked(api).mock.calls.map(([op]) => op)).toEqual([
    'stage_web_video',
    'preview_media_batch',
    'import_media_batch',
    'release_web_video',
  ]);
  expect(api).toHaveBeenCalledWith('release_web_video', { token: 'temp' });
});
it('cleans up downloaded duplicates when their review is cancelled', async () => {
  vi.mocked(api)
    .mockResolvedValueOnce({ token: 'cancel', path: entry.path })
    .mockResolvedValueOnce({
      ...preview,
      entries: [{ ...entry, duplicates: [local] }],
    });
  render(wrap(<VideoLinkDialog onClose={close} />));
  submit('https://example.org/video.mp4', true);
  fireEvent.click(await screen.findByText('Отмена загрузки'));
  await waitFor(() => expect(api).toHaveBeenCalledWith('release_web_video', { token: 'cancel' }));
  expect(vi.mocked(api).mock.calls.some(([op]) => op === 'import_media_batch')).toBe(false);
  expect(photo).not.toHaveBeenCalled();
});
it('plays local videos by archive ID, lists tagged people and moves through the album', () => {
  render(wrap(<VideoViewer media={local} onClose={close} />));
  expect(screen.getByLabelText('Фильм', { selector: 'video' }).getAttribute('src')).toContain(
    'familyvideo.localhost/stream?id=v1',
  );
  expect(screen.getByText('Лена')).toBeTruthy();
  fireEvent.click(screen.getByText('Системный плеер'));
  expect(api).toHaveBeenCalledWith('open_video_player', { tree_id: 'tree', id: 'v1' });
  fireEvent.click(screen.getByLabelText('Следующий материал'));
  expect(photo).toHaveBeenCalledWith('v2', ['v1', 'v2']);
});
it('leaves remote videos unloaded until asked and opens video service pages in the browser', () => {
  const { rerender, container } = render(wrap(<VideoViewer key="a" media={web} onClose={close} />));
  expect(container.querySelector('video')).toBeNull();
  fireEvent.click(screen.getByText('Смотреть на сайте'));
  expect(openUrl).toHaveBeenCalledWith(web.video_url);
  const url = 'https://example.org/movie.mp4?item=1';
  rerender(wrap(<VideoViewer key="b" media={{ ...web, video_url: url }} onClose={close} />));
  expect(container.querySelector('video')).toBeNull();
  fireEvent.click(screen.getByText('Смотреть здесь'));
  expect(screen.getByLabelText('Поездка', { selector: 'video' }).getAttribute('src')).toBe(url);
});
