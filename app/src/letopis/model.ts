import type { ArchiveData, Item } from '../api';

export function counted(n: number, one: string, two: string, five: string) {
  const form =
    n % 100 >= 11 && n % 100 <= 14 ? five : n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? two : five;
  return n + ' ' + form;
}
export function familyTitle(people: Item[]) {
  const root = people.find((p) => p.external_id === 'I1' && p.surname);
  const byName = new Map<string, number>();
  for (const p of people) {
    const surname = String(p.surname || '')
      .trim()
      .replace(/(ов|ев|ёв|ин|ын)а$/i, '$1');
    if (surname) byName.set(surname, (byName.get(surname) || 0) + 1);
  }
  const name = String(root?.surname || [...byName].sort((a, b) => b[1] - a[1])[0]?.[0] || '').trim();
  const inflected = /(ов|ев|ёв|ин|ын)а?$/i.test(name)
    ? name.replace(/(ов|ев|ёв|ин|ын)а?$/i, '$1ыхъ')
    : /(ский|ская|цкий|цкая)$/i.test(name)
      ? name.replace(/(ий|ая)$/i, 'ихъ')
      : '';
  return inflected ? 'Родъ ' + inflected : 'Родословная';
}

export function byGeneration(data: ArchiveData) {
  const direction = new Map<string, [string, number][]>();
  for (const p of data.people) direction.set(p.id, []);
  for (const r of data.relationships) {
    const step = r.kind === 'parent' ? 1 : 0;
    direction.get(r.from_id)?.push([r.to_id, step]);
    direction.get(r.to_id)?.push([r.from_id, -step]);
  }
  const levels = new Map<string, number>();
  for (const p of data.people) {
    if (levels.has(p.id)) continue;
    const queue = [p.id];
    levels.set(p.id, 0);
    let min = 0;
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      for (const [target, step] of direction.get(id) || []) {
        if (levels.has(target) || !direction.has(target)) continue;
        const level = levels.get(id)! + step;
        min = Math.min(min, level);
        levels.set(target, level);
        queue.push(target);
      }
    }
    for (const id of queue) levels.set(id, levels.get(id)! - min);
  }
  const groups = new Map<number, Item[]>();
  for (const p of data.people) {
    const key = levels.get(p.id) || 0;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(p);
  }
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([, items]) =>
      items.sort(
        (a, b) =>
          String(a.birth_date || '9999').localeCompare(b.birth_date || '9999') ||
          String(a.surname || '').localeCompare(b.surname || '', 'ru'),
      ),
    );
}
export function shortName(p: Item) {
  return [p.given_name, p.surname].filter(Boolean).join(' ') || p.patronymic || 'Без имени';
}
export function matchName(p: Item, query: string) {
  const words = [p.given_name, p.patronymic, p.surname, p.birth_surname, p.second_surname]
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('ru')
    .replaceAll('ё', 'е')
    .split(/[\s-]/);
  return query
    .toLocaleLowerCase('ru')
    .replaceAll('ё', 'е')
    .trim()
    .split(/\s+/)
    .every((token) => words.some((word) => word.startsWith(token)));
}
export type Edition = { title: string; current: string; data: ArchiveData; theme: number };
