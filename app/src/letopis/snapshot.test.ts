import { describe, expect, it } from 'vitest';
import { pack, unpack } from './envelope';
import { initialChoices, project } from './snapshot';
import { familyTitle, byGeneration, matchName } from './model';
import type { ArchiveData } from '../api';

const source: ArchiveData = {
  people: [
    {
      id: 'private-parent',
      surname: 'Волкова',
      given_name: 'Анна',
      birth_date: '1930',
      death_date: '2001',
      birth_place: 'Луга',
      comment: 'secret',
      avatar_id: 'avatar',
      autobiography: 'story',
    },
    {
      id: 'private-child',
      surname: 'Волков',
      given_name: 'Борис',
      alive: true,
      external_id: 'private-identity',
    },
    { id: 'private-other', given_name: 'Вера', alive: false, avatar_id: 'mixed' },
    { id: 'private-no-status', given_name: 'Максим' },
  ],
  relationships: [
    { id: 'private-kin', kind: 'parent', from_id: 'private-parent', to_id: 'private-child', note: 'secret' },
    {
      id: 'private-marriage',
      kind: 'partner',
      from_id: 'private-child',
      to_id: 'private-other',
      start_date: '2001',
    },
  ],
  media: [
    {
      id: 'avatar',
      kind: 'photo',
      mime: 'image/jpeg',
      filename: 'secret.jpg',
      folder_id: 'private-drive',
      linked_path: 'secret/path.jpg',
      file: 'secret',
      description: 'secret',
      sha256: 'secret',
    },
    { id: 'mixed', kind: 'photo', filename: 'secret-2.jpg' },
    { id: 'document', kind: 'document', mime: 'image/png', title: 'secret' },
    { id: 'web', kind: 'video', video_url: 'https://secret.example.org' },
  ],
  tags: [{ id: 'secret-tag', media_id: 'mixed', person_id: 'private-child', feature: 'secret' }],
  events: [
    {
      id: 'private-event',
      title: 'Переезд',
      description: 'Выбрано',
      start_date: '1950',
      person_ids: ['private-parent'],
      longitude: 1,
      latitude: 2,
      source_id: 'secret',
    },
    { id: 'sensitive-event', title: 'secret', person_ids: ['private-parent', 'private-no-status'] },
    { id: 'removed', title: 'secret', person_ids: ['private-parent'], hidden: true },
  ],
  sources: [{ id: 'secret' }],
  facts: [{ id: 'secret' }],
  texts: [{ id: 'secret' }],
  text_links: [{ id: 'secret' }],
};
const choices = initialChoices('private-parent', 0);
describe('Отдельная книга для чтения', () => {
  it('omits living people, uncertain status, mixed-group photos, files and editor fields by default', () => {
    const { edition, jobs } = project(source, choices);
    expect(edition.data.people.map((p) => p.given_name)).toEqual(['Анна', 'Вера']);
    expect(edition.data.relationships).toEqual([]);
    expect(edition.data.events?.map((e) => e.start_date)).toEqual(['1930', '2001']);
    expect(jobs).toEqual([]);
    expect(JSON.stringify(edition)).not.toMatch(/secret|private-|Волков\b|Максим|Луга|story|Переезд|Борис/);
  });
  it('allows individual extras but never copies internal fields, mixed tags, unrelated events, documents or video links', () => {
    const { edition, jobs } = project(source, {
      ...choices,
      portraits: true,
      biography: true,
      events: true,
      photos: ['avatar', 'mixed', 'document', 'web'],
    });
    expect(jobs.map((j) => j.id)).toEqual(['avatar', 'avatar']);
    expect(edition.data.people[0].autobiography).toBe('story');
    expect(edition.data.events?.at(-1)?.title).toBe('Переезд');
    expect(edition.data.media).toHaveLength(1);
    expect(JSON.stringify(edition)).not.toMatch(/secret|private-|Борис|Максим|latitude|longitude/);
  });
  it('remaps every link to a scoped ID and does not change original records', () => {
    const { edition } = project(source, {
      ...choices,
      root: 'private-child',
      living: true,
      branch: 'ancestors',
      events: true,
    });
    expect(edition.data.people.map((p) => p.id)).toEqual(['p0', 'p1']);
    expect(edition.current).toBe('p1');
    expect(edition.data.relationships).toEqual([expect.objectContaining({ from_id: 'p0', to_id: 'p1' })]);
    expect(JSON.stringify(edition)).not.toMatch(/secret|private-|Максим|Вера/);
    expect(source.people[0].comment).toBe('secret');
    expect(byGeneration(edition.data)).toHaveLength(2);
    expect(familyTitle(edition.data.people)).toBe('Родъ Волковыхъ');
    expect(matchName(edition.data.people[0], 'вол ан')).toBeTruthy();
  });
  it('never silently falls back to sharing living people', () => {
    expect(() => project({ ...source, people: [source.people[1]] }, choices)).toThrow(/нет доступных/);
  });
  it('opens password-protected pages only with the chosen password', async () => {
    const { edition } = project(source, choices);
    const result = await pack(edition, 'пример пароля');
    expect(result.encrypted).toBe(true);
    expect(JSON.stringify(result)).not.toContain('Анна');
    expect(JSON.stringify(result)).not.toContain('пример пароля');
    expect(await unpack(result, 'пример пароля')).toEqual(JSON.parse(JSON.stringify(edition)));
    await expect(unpack(result, 'другое слово')).rejects.toThrow(/Пароль/);
    expect((await unpack(await pack(edition))).title).toBe(edition.title);
  }, 15000);
});
