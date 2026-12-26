import { mediaUrl, releaseMedia, type Item, type ArchiveData } from '../api';
import { familySelection } from '../kinship';
import { vitalEvents } from '../familyDates';
import { isPhoto } from '../materials';
import { familyTitle, type Edition } from './model';

export type Choices = {
  root: string;
  branch: string;
  living: boolean;
  portraits: boolean;
  biography: boolean;
  events: boolean;
  photos: string[];
  title: string;
  theme: number;
};
export function initialChoices(root: string, theme: number): Choices {
  return {
    root,
    theme,
    branch: 'all',
    living: false,
    portraits: false,
    biography: false,
    events: false,
    photos: [],
    title: '',
  };
}
export function eligible(data: ArchiveData, c: Choices) {
  const branch = familySelection(data, c.root, c.branch, false);
  const people = data.people.filter(
    (p) =>
      branch.has(p.id) && (c.living || p.alive === false || (p.alive !== true && !!p.death_date?.trim())),
  );
  const ids = new Set(people.map((p) => p.id));
  const eligibleEvents = (data.events || []).filter(
    (e) =>
      !e.hidden &&
      (e.person_ids?.length ? e.person_ids.every((id: string) => ids.has(id)) : c.branch === 'all'),
  );
  const tags = new Map<string, string[]>();
  for (const t of data.tags) tags.set(t.media_id, [...(tags.get(t.media_id) || []), t.person_id]);
  for (const p of data.people)
    if (p.avatar_id) tags.set(p.avatar_id, [...(tags.get(p.avatar_id) || []), p.id]);
  const photos = data.media.filter((m) => {
    if (!isPhoto(m)) return false;
    const marked = tags.get(m.id) || [];
    return (marked.length > 0 || c.branch === 'all') && marked.every((id) => ids.has(id));
  });
  return { people, eligibleEvents, ids, photos, photoIds: new Set(photos.map((p) => p.id)) };
}
export function limitSettings(c: Choices) {
  return { ...c, photos: [], events: false, biography: false, portraits: false };
}
const literal = (s: unknown) => (typeof s === 'string' ? s : '');
const fields = (item: Item, keys: string[]) => Object.fromEntries(keys.map((k) => [k, literal(item[k])]));
const baseFields = ['surname', 'given_name', 'patronymic', 'birth_date', 'death_date', 'gender'];
// This is a projection, never a copy of a record. Only public fields and new local IDs cross the boundary.
export function project(data: ArchiveData, c: Choices) {
  const { people, eligibleEvents, photos, ids, photoIds } = eligible(data, c);
  if (!people.length) throw new Error('В выбранной ветви нет доступных для публикации людей.');
  const pid = new Map(people.map((p, i) => [p.id, 'p' + i]));
  const included = photos.filter((p) => c.photos.includes(p.id));
  const mid = new Map(included.map((m, i) => [m.id, 'm' + i]));
  const safe: ArchiveData = {
    people: people.map((p) => ({
      id: pid.get(p.id)!,
      ...fields(p, baseFields),
      birth_date_uncertain: !!p.birth_date_uncertain,
      death_date_uncertain: !!p.death_date_uncertain,
      alive: p.alive === true ? true : p.alive === false ? false : null,
      ...(c.biography ? fields(p, ['birth_place', 'death_place', 'occupation', 'autobiography']) : {}),
    })),
    relationships: data.relationships
      .filter((r) => pid.has(r.from_id) && pid.has(r.to_id) && ['parent', 'partner'].includes(r.kind))
      .map((r, i) => ({
        id: 'r' + i,
        from_id: pid.get(r.from_id),
        to_id: pid.get(r.to_id),
        kind: r.kind,
        ...(c.events ? { start_date: literal(r.start_date), date_uncertain: !!r.date_uncertain } : {}),
      })),
    media: included.map((m, i) => ({
      id: mid.get(m.id)!,
      kind: 'photo',
      date: literal(m.date),
      title: 'Фотография ' + (i + 1),
    })),
    tags: data.tags
      .filter((t) => mid.has(t.media_id) && pid.has(t.person_id))
      .map((t, i) => ({ id: 't' + i, media_id: mid.get(t.media_id), person_id: pid.get(t.person_id) })),
    texts: [],
    text_links: [],
    facts: [],
    sources: [],
    events: [],
  };
  safe.events = [
    ...vitalEvents(safe),
    ...(c.events
      ? eligibleEvents.map((e, i) => ({
          id: 'e' + i,
          ...fields(e, ['title', 'description', 'place', 'start_date', 'end_date']),
          person_ids: (e.person_ids || [])
            .filter((id: string) => ids.has(id))
            .map((id: string) => pid.get(id)),
        }))
      : []),
  ];
  const edition: Edition = {
    title: c.title.trim() || familyTitle(people),
    theme: c.theme,
    current: pid.get(c.root) || safe.people[0].id,
    data: safe,
  };
  const jobs: { target: Item; id: string; crop?: Item; portrait: boolean }[] = [];
  if (c.portraits)
    people.forEach((p, i) => {
      if (!p.avatar_id) return;
      if (!photoIds.has(p.avatar_id)) return;
      if (!data.media.some((m) => m.id === p.avatar_id && isPhoto(m))) return;
      jobs.push({ target: safe.people[i], id: p.avatar_id, crop: p.avatar_crop, portrait: true });
    });
  included.forEach((m, i) => jobs.push({ target: safe.media[i], id: m.id, portrait: false }));
  return { edition, jobs };
}
// Re-encoding a resized, optionally cropped image strips camera EXIF, geotags and filenames.
export async function photoForReader(id: string, portrait: boolean, crop?: Item) {
  const img = new Image();
  try {
    img.src = await mediaUrl(id, false);
    await img.decode();
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (!w || !h) throw new Error('Фотография не читается');
    let x = 0,
      y = 0,
      width = w,
      height = h;
    if (portrait && crop) {
      if (
        ![crop.x, crop.y, crop.w, crop.h].every(Number.isFinite) ||
        crop.w <= 0 ||
        crop.h <= 0 ||
        crop.x < 0 ||
        crop.y < 0 ||
        crop.x + crop.w > 1.001 ||
        crop.y + crop.h > 1.001
      )
        throw new Error('Неверное выделение портрета');
      x = crop.x * w;
      y = crop.y * h;
      width = crop.w * w;
      height = crop.h * h;
    }
    const scale = Math.min(1, (portrait ? 480 : 1440) / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fffaf1';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, x, y, width, height, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.83);
  } finally {
    img.src = '';
    releaseMedia(id);
  }
}
export async function prepare(
  data: ArchiveData,
  c: Choices,
  progress: (s: string) => void,
  signal: AbortSignal,
) {
  const { edition, jobs } = project(data, c);
  let total = 0;
  for (const [index, job] of jobs.entries()) {
    if (signal.aborted) throw new Error('Подготовка отменена');
    progress('Готовим снимок ' + (index + 1) + ' из ' + jobs.length);
    try {
      job.target.image = await photoForReader(job.id, job.portrait, job.crop);
    } catch {
      throw new Error(
        'Не удалось прочитать «' +
          (data.media.find((m) => m.id === job.id)?.title || 'Снимок') +
          '». Проверьте доступность оригинала или исключите фото из публикации.',
      );
    }
    total += job.target.image.length;
    if (total > 64 * 1024 * 1024) throw new Error('Размер книги превысил 64 МБ. Выберите меньше снимков.');
  }
  return edition;
}
