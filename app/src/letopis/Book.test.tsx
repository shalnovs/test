// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { vi, expect, it, afterEach, beforeEach } from 'vitest';
import { Reader } from './Reader';
import { Publish } from './Publish';
import { AppContext } from '../context';
import { api, chooseDirectory, openUrl, type Archive } from '../api';
import { project, initialChoices } from './snapshot';
import App from '../App';
vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  api: vi.fn(),
  isDesktop: () => true,
  chooseDirectory: vi.fn(),
  openUrl: vi.fn(),
  mediaUrl: vi.fn().mockResolvedValue('data:image/jpeg;base64,AA=='),
}));
vi.mock('../nativeClose', () => ({ installNativeClose: () => () => {} }));
vi.mock('../MapCanvas', () => ({ MapCanvas: () => null }));
vi.mock('../faceRecognition', () => ({ FACE_VERSION: 'test', scanFaces: vi.fn(), loadPhoto: vi.fn() }));
const archive: Archive = {
  tree_id: 'test',
  title: 'Семейный архив',
  history: [],
  root: 'C:/personal',
  data: {
    people: [
      { id: 'a', given_name: 'Нина', surname: 'Орлова', birth_date: '1948', death_date: '2020' },
      { id: 'b', given_name: 'Виктор', surname: 'Орлов', birth_date: '1975', alive: true },
    ],
    relationships: [{ id: 'r', from_id: 'a', to_id: 'b', kind: 'parent' }],
    events: [],
    texts: [],
    tags: [],
    text_links: [],
    sources: [],
    facts: [],
    media: [],
  },
};
const link = { lan: false, url: 'http://127.0.0.1:5101/book/demo/', expires: 2000000000, bytes: 110 };
const setActive = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.mocked(api).mockImplementation(async (op) =>
    op === 'load'
      ? archive
      : op === 'site_start'
        ? link
        : op === 'site_save'
          ? { path: 'C:/out/index.html' }
          : null,
  );
  vi.mocked(chooseDirectory).mockResolvedValue('C:/out');
});
afterEach(cleanup);
function wrapper(active: typeof link | null = null) {
  return (
    <AppContext.Provider
      value={{
        archive,
        busy: false,
        selectedPersonId: 'a',
        run: async (f) => f(),
        reload: vi.fn(),
        navigate: vi.fn(),
        person: vi.fn(),
        photo: vi.fn(),
        text: vi.fn(),
        notify: vi.fn(),
      }}
    >
      <Publish active={active} setActive={setActive} theme={0} />
    </AppContext.Provider>
  );
}
it('the reader navigates between portraits, relatives, tree and chronology without any archive API', () => {
  const { edition } = project(archive.data, { ...initialChoices('a', 0), living: true });
  const v = render(<Reader edition={edition} />);
  fireEvent.click(screen.getByText('Открыть древо'));
  expect(screen.getByLabelText('Родственники').children.length).toBe(2);
  fireEvent.click(screen.getByLabelText('В центр: Орлов Виктор'));
  fireEvent.click(screen.getByLabelText('Сменить фон'));
  expect(v.container.querySelector('.sv.oil .person.current')?.textContent).toContain('Виктор');
  fireEvent.click(screen.getByLabelText('Карточка: Орлова Нина'));
  const card = screen.getByRole('dialog');
  expect(within(card).getByText('Виктор Орлов')).toBeTruthy();
  fireEvent.click(within(card).getByText('Виктор Орлов'));
  fireEvent.click(screen.getByText('Показать на древе'));
  fireEvent.click(screen.getByText('Летопись'));
  expect(screen.getByText(/Рождение: Орлова Нина/)).toBeTruthy();
  fireEvent.click(screen.getByText(/Рождение: Орлова Нина/));
  fireEvent.click(screen.getByLabelText('Закрыть'));
  for (const nav of ['Родичи', 'Альбом', 'Обзор'])
    fireEvent.click(within(screen.getByRole('navigation')).getByText(nav));
  expect(screen.queryByText('Опубликовать')).toBeNull();
  expect(screen.queryByText('Добавить человека')).toBeNull();
  expect(screen.queryByText('Изменить')).toBeNull();
  expect(api).not.toHaveBeenCalled();
});
it('desktop supports the new top navigation, global lookup, card and secondary commands', async () => {
  render(<App />);
  await screen.findByText('Открыть древо');
  fireEvent.change(screen.getByLabelText('Найти человека'), { target: { value: 'вик' } });
  fireEvent.click(within(screen.getByLabelText('Результаты поиска')).getByText('Виктор Орлов'));
  expect(screen.getByRole('button', { name: 'Добавить связь' })).toBeTruthy();
  fireEvent.click(screen.getByText('Показать на древе'));
  expect(document.querySelector('.person.current')?.textContent).toContain('Виктор');
  fireEvent.click(screen.getByText('Ещё'));
  expect(screen.getByText('Видеоальбом')).toBeTruthy();
  fireEvent.click(screen.getByText('Опубликовать для просмотра'));
  expect(screen.getByText('Посмотреть в браузере')).toBeTruthy();
  expect(vi.mocked(api).mock.calls.every(([op]) => ['load', 'site_status'].includes(op))).toBe(true);
});
it('previews only on loopback, publishes no hidden records, requires explicit LAN approval', async () => {
  render(wrapper());
  fireEvent.click(screen.getByText('Посмотреть в браузере'));
  await waitFor(() => expect(openUrl).toHaveBeenCalledWith(link.url));
  const call = vi.mocked(api).mock.calls.find(([op]) => op === 'site_start')!;
  expect(call[1]?.lan).toBe(false);
  expect(JSON.stringify(call[1]?.snapshot)).not.toMatch(/Виктор|personal/);
  fireEvent.click(screen.getByText('Домашняя сеть'));
  const start = screen.getByText('Создать ссылку для домашней сети') as HTMLButtonElement;
  expect(start.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(/Я проверил/));
  fireEvent.click(start);
  await waitFor(() => expect(api).toHaveBeenCalledWith('site_start', expect.objectContaining({ lan: true })));
});
it('selects the entire link and suggests Command+C when WebKit denies clipboard access', async () => {
  const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  try {
    render(wrapper(link));
    fireEvent.click(screen.getByText('Копировать ссылку'));
    await screen.findByText(/⌘C на Mac/);
    const input = screen.getByLabelText('Ссылка для просмотра') as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(link.url.length);
  } finally {
    if (old) Object.defineProperty(navigator, 'clipboard', old);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});
it('static export has password protection enabled initially and saves only when requested', async () => {
  render(wrapper());
  fireEvent.click(screen.getByText('Сайт для интернета'));
  expect((screen.getByLabelText('Защитить книгу паролем') as HTMLInputElement).checked).toBe(true);
  fireEvent.click(screen.getByLabelText(/Я проверил/));
  fireEvent.click(screen.getByText('Сохранить сайт в папку'));
  expect((await screen.findByRole('alert')).textContent).toMatch(/10 символов/);
  expect(chooseDirectory).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Защитить книгу паролем'));
  fireEvent.click(screen.getByLabelText(/Я проверил/));
  fireEvent.click(screen.getByText('Сохранить сайт в папку'));
  await screen.findByText('C:/out/index.html');
  expect(api).toHaveBeenCalledWith('site_save', expect.objectContaining({ path: 'C:/out', tree_id: 'test' }));
  expect(openUrl).not.toHaveBeenCalled();
});
