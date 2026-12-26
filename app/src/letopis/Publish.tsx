import { useState, useEffect, useRef, useMemo } from 'react';
import {
  BookOpen,
  Copy,
  Check,
  Globe2,
  LockKeyhole,
  Monitor,
  Wifi,
  ExternalLink,
  FolderOpen,
  Square,
  ShieldCheck,
} from 'lucide-react';
import { api, chooseDirectory, fullName, isDesktop, openUrl } from '../api';
import { useArchive } from '../context';
import { MediaImage } from '../components';
import { initialChoices, eligible, limitSettings, prepare, project, type Choices } from './snapshot';
import { pack } from './envelope';
import { familyTitle } from './model';
type Link = { url: string; expires: number; lan: boolean; bytes: number };
type Site = { path: string; folder: string; bytes: number };
export function usePublication(tree?: string) {
  const [active, setActive] = useState<Link | null>(null);
  useEffect(() => {
    setActive(null);
    if (!tree || !isDesktop()) return;
    let mounted = true;
    const check = () =>
      api<Link | null>('site_status')
        .then((status) => {
          if (mounted) setActive(status?.url ? status : null);
        })
        .catch(() => {});
    void check();
    const timer = window.setInterval(check, 30000);
    return () => {
      mounted = false;
      window.clearInterval(timer);
    };
  }, [tree]);
  return { active, setActive };
}
const targets = [
  {
    key: 'preview',
    icon: Monitor,
    label: 'На этом компьютере',
    desc: 'Открыть в браузере и проверить состав книги.',
  },
  {
    key: 'lan',
    icon: Wifi,
    label: 'Домашняя сеть',
    desc: 'Временная ссылка для телефона или другого компьютера.',
  },
  {
    key: 'site',
    icon: Globe2,
    label: 'Сайт для интернета',
    desc: 'Создать самостоятельный index.html для хостинга.',
  },
] as const;
type Target = (typeof targets)[number]['key'];
const failure = (e: unknown) => (e instanceof Error ? e.message : String(e));
export function Publish({ theme, active, setActive }: { theme: number } & ReturnType<typeof usePublication>) {
  const { archive, selectedPersonId, notify } = useArchive();
  const data = archive.data;
  const [config, configure] = useState(() =>
    initialChoices(selectedPersonId || data.people[0]?.id || '', theme),
  );
  const [target, choose] = useState<Target>('preview');
  const [password, changePassword] = useState(''),
    [repeat, setRepeat] = useState('');
  const [lock, protect] = useState(true);
  const [confirmed, consent] = useState(false);
  const [error, setError] = useState(''),
    [status, setStatus] = useState('');
  const [saved, setSaved] = useState<Site>();
  const [copied, wasCopied] = useState(false);
  const [expanded, expand] = useState(false),
    [limit, setLimit] = useState(24);
  const [filter, search] = useState('');
  const cancel = useRef<AbortController | null>(null);
  const address = useRef<HTMLInputElement>(null);
  useEffect(() => () => cancel.current?.abort(), []);
  const update = (patch: Partial<Choices>, reset = false) => {
    configure((current) => ({ ...(reset ? limitSettings(current) : current), ...patch }));
    consent(false);
    setError('');
  };
  const choices = useMemo(() => eligible(data, config), [data, config]);
  const preview = useMemo(
    () => (choices.people.length ? project(data, config) : null),
    [choices, config, data],
  );
  const participants = preview?.edition.data.people || [];
  const protectedSite = target === 'site' && lock;
  const desktop = isDesktop();
  const busy = !!status;
  const filtered = choices.photos.filter((m) =>
    [m.title, m.date, m.filename].join(' ').toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const stop = async () => {
    try {
      await api('site_stop');
      setActive(null);
      wasCopied(false);
      notify('Ссылка отключена');
    } catch (e) {
      setError(failure(e));
    }
  };
  const launch = async () => {
    if (!desktop || !preview || busy || cancel.current) return;
    if (protectedSite && (password.length < 10 || !password.trim()))
      return setError('Задайте пароль длиной не менее 10 символов.');
    if (protectedSite && password !== repeat) return setError('Введённые пароли различаются.');
    if (target !== 'preview' && !confirmed) return setError('Подтвердите состав публикации.');
    const controller = new AbortController();
    cancel.current = controller;
    setStatus('Готовим летопись…');
    setError('');
    setSaved(undefined);
    try {
      const path = target === 'site' ? await chooseDirectory('Выберите место для новой папки сайта') : '';
      if ((target === 'site' && !path) || controller.signal.aborted) return;
      const edition = await prepare(data, config, setStatus, controller.signal);
      setStatus(protectedSite ? 'Устанавливаем пароль…' : 'Собираем страницу…');
      const snapshot = await pack(edition, protectedSite ? password : undefined);
      if (controller.signal.aborted) return;
      if (target === 'site') {
        const result = await api<Site>('site_save', { tree_id: archive.tree_id, path, snapshot });
        setSaved(result);
        changePassword('');
        setRepeat('');
        notify('Папка сайта готова');
      } else {
        const result = await api<Link>('site_start', {
          tree_id: archive.tree_id,
          lan: target === 'lan',
          snapshot,
        });
        setActive(result);
        wasCopied(false);
        if (target === 'preview') await openUrl(result.url);
      }
      consent(false);
    } catch (e) {
      setError(failure(e));
    } finally {
      cancel.current = null;
      setStatus('');
    }
  };
  return (
    <div className="publication">
      <div className="page-heading">
        <div>
          <div className="eyebrow">СВЕТЛАЯ ЛЕТОПИСЬ</div>
          <h1>Опубликовать для просмотра</h1>
          <p>Выберите, что увидят родные. Создаётся отдельная копия книги без доступа к рабочей базе.</p>
        </div>
        <LockKeyhole size={32} />
      </div>
      {!desktop && <p className="notice">Публикация доступна в настольной программе.</p>}
      {active && (
        <section className="live-publication">
          <div>
            <strong>
              {active.lan ? 'Открыт доступ по домашней сети' : 'Просмотр только на этом компьютере'}
            </strong>
            <p>
              До {new Date(active.expires * 1000).toLocaleString('ru-RU')} или до закрытия программы. При
              смене архива ссылка отключится.
            </p>
          </div>
          <input
            aria-label="Ссылка для просмотра"
            ref={address}
            readOnly
            value={active.url}
            onFocus={(e) => e.target.select()}
          />
          <div className="row">
            <button disabled={busy} onClick={() => openUrl(active.url).catch((e) => setError(failure(e)))}>
              <ExternalLink size={16} />
              Открыть
            </button>
            <button
              disabled={busy}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(active.url);
                  wasCopied(true);
                } catch {
                  address.current?.focus();
                  address.current?.select();
                  setError('Ссылка выделена. Для копирования нажмите ⌘C на Mac или Ctrl+C в Windows.');
                }
              }}
            >
              {copied ? <Check size={16} /> : <Copy size={16} />}
              {copied ? 'Скопировано' : 'Копировать ссылку'}
            </button>
            <button disabled={busy} className="stop-link" onClick={stop}>
              <Square size={14} />
              Отключить доступ
            </button>
          </div>
          <small>
            Новая временная ссылка заменит предыдущую. Уже открытая или сохранённая копия останется у
            читателя.
          </small>
        </section>
      )}
      {saved && (
        <section className="live-publication">
          <strong>Страница сохранена на компьютере</strong>
          <p>{saved.path}</p>
          <p>
            Для доступа из интернета разместите index.html в отдельной папке своего сайта с HTTPS. Пароль
            передайте близким отдельно, если задали его. Отменить такую публикацию можно на хостинге.
          </p>
          <button
            onClick={async () => {
              try {
                await (await import('@tauri-apps/plugin-opener')).revealItemInDir(saved.path);
              } catch (e) {
                setError(failure(e));
              }
            }}
          >
            <FolderOpen size={16} />
            Показать файл
          </button>
        </section>
      )}
      <fieldset disabled={busy} className="publish-controls">
        <legend>Кому открыть книгу</legend>
        <div className="publish-targets">
          {targets.map(({ key, icon: Icon, label, desc }) => (
            <button
              key={key}
              aria-pressed={target === key}
              onClick={() => {
                choose(key);
                consent(false);
                setError('');
              }}
            >
              <Icon size={22} />
              <strong>{label}</strong>
              <span>{desc}</span>
            </button>
          ))}
        </div>
      </fieldset>
      <div className="publish-columns">
        <fieldset className="publish-controls" disabled={busy}>
          <legend>Содержание</legend>
          <label>
            Название на обложке
            <input
              maxLength={52}
              value={config.title}
              onChange={(e) => update({ title: e.target.value })}
              placeholder={familyTitle(choices.people)}
            />
          </label>
          <div className="publish-branch">
            <label>
              Ветвь
              <select value={config.branch} onChange={(e) => update({ branch: e.target.value }, true)}>
                <option value="all">Весь род</option>
                <option value="family">Близкие</option>
                <option value="ancestors">Предки</option>
                <option value="descendants">Потомки</option>
              </select>
            </label>
            <label>
              Человек в центре
              <select value={config.root} onChange={(e) => update({ root: e.target.value }, true)}>
                {data.people.map((p) => (
                  <option value={p.id} key={p.id}>
                    {fullName(p)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="pub-option">
            <input
              type="checkbox"
              checked={config.living}
              onChange={(e) => update({ living: e.target.checked }, true)}
            />
            Включить живущих людей и тех, чей статус неизвестен
          </label>
          <label className="pub-option">
            <input
              type="checkbox"
              checked={config.portraits}
              onChange={(e) => update({ portraits: e.target.checked })}
            />
            Портреты из карточек
          </label>
          <label className="pub-option">
            <input
              type="checkbox"
              checked={config.biography}
              onChange={(e) => update({ biography: e.target.checked })}
            />
            Автобиографии, занятия, места рождения и смерти
          </label>
          <label className="pub-option">
            <input
              type="checkbox"
              checked={config.events}
              onChange={(e) => update({ events: e.target.checked })}
            />
            Семейные события с описанием, местом и датами браков
          </label>
          <details className="publish-images" onToggle={(e) => expand(e.currentTarget.open)}>
            <summary>Выбрать фотографии · {config.photos.length}</summary>
            <p>
              Отметьте снимки по одному. Фото с отметками исключённых людей скрыты. На снимке могут быть и
              другие люди.
            </p>
            <input
              type="search"
              aria-label="Искать фото"
              value={filter}
              placeholder="Название или дата"
              onChange={(e) => search(e.target.value)}
            />
            <div>
              {expanded &&
                filtered.slice(0, limit).map((m) => (
                  <label key={m.id}>
                    <input
                      type="checkbox"
                      checked={config.photos.includes(m.id)}
                      onChange={(e) =>
                        update({
                          photos: e.target.checked
                            ? [...config.photos, m.id]
                            : config.photos.filter((id) => id !== m.id),
                        })
                      }
                    />
                    <MediaImage id={m.id} alt="" />
                    <small>{m.title}</small>
                  </label>
                ))}
              {!filtered.length && <p>Нет подходящих снимков.</p>}
            </div>
            {limit < filtered.length && <button onClick={() => setLimit(limit + 24)}>Показать ещё</button>}
          </details>
          <p>
            В книгу войдут имена, даты жизни и родственные связи. Документы, видео, заметки, архивные тексты,
            координаты и оригиналы фотографий останутся на компьютере.
          </p>
        </fieldset>
        <div>
          <section className="publish-summary">
            <h2>
              <BookOpen size={22} /> {preview?.edition.title || 'Состав книги'}
            </h2>
            <p>
              Людей — {participants.length} · Событий — {preview?.edition.data.events?.length || 0} · Снимков
              и портретов — {preview?.jobs.length || 0}
            </p>
            {!participants.length ? (
              <p role="alert">
                Нет людей для публикации. Проверьте выбранную ветвь и настройку показа живущих.
              </p>
            ) : (
              <details>
                <summary>Кто войдёт в книгу</summary>
                <ul>
                  {participants.map((p) => (
                    <li key={p.id}>{fullName(p)}</li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          <fieldset className="publish-controls" disabled={busy}>
            <legend>Доступ</legend>
            {target === 'site' ? (
              <>
                <label className="pub-option">
                  <input
                    type="checkbox"
                    checked={lock}
                    onChange={(e) => {
                      protect(e.target.checked);
                      consent(false);
                    }}
                  />
                  Защитить книгу паролем
                </label>
                {lock ? (
                  <>
                    <label>
                      Пароль от 10 символов
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => changePassword(e.target.value)}
                      />
                    </label>
                    <label>
                      Повторите пароль
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={repeat}
                        onChange={(e) => setRepeat(e.target.value)}
                      />
                    </label>
                    <p>На сайте используйте HTTPS. Если пароль потерян, создайте новую копию книги.</p>
                  </>
                ) : (
                  <p role="alert">Любой, кто получит файл или его адрес, сможет прочитать книгу.</p>
                )}
                <p>
                  Программа сохранит одну страницу index.html. Никакие файлы не отправляются в интернет
                  автоматически.
                </p>
              </>
            ) : target === 'lan' ? (
              <p>
                Открывайте доступ только в доверенной сети. Для просмотра нужен адрес из программы. По этой
                ссылке через HTTP книга доступна без пароля. Соединение не шифруется. Если система запросит
                доступ к сети, разрешайте его только для «Родословной» в своей домашней сети.
              </p>
            ) : (
              <p>
                Откроется временная страница в вашем браузере. Проверьте фотографии, тексты и людей до
                передачи ссылки.
              </p>
            )}
            {target !== 'preview' && (
              <label className="pub-option">
                <input type="checkbox" checked={confirmed} onChange={(e) => consent(e.target.checked)} />Я
                проверил состав книги и готов поделиться этими данными
              </label>
            )}
          </fieldset>
          <p className="publication-note">
            <ShieldCheck size={17} />
            Читатели могут сохранить увиденное. Изменить семейный архив через сайт нельзя. Для обновления
            создайте новую копию.
          </p>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {busy ? (
            <div role="status">
              {status} <button onClick={() => cancel.current?.abort()}>Отменить</button>
            </div>
          ) : (
            <button
              className="primary publish-submit"
              onClick={launch}
              disabled={!preview || !desktop || (target !== 'preview' && !confirmed)}
            >
              {target === 'site'
                ? 'Сохранить сайт в папку'
                : target === 'lan'
                  ? 'Создать ссылку для домашней сети'
                  : 'Посмотреть в браузере'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
