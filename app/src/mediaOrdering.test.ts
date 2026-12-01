import { expect, it } from 'vitest';
import { orderMedia } from './mediaOrdering';
const media = [
  { id: 'a', title: 'А', created_at: '2024-01-02T10:00:00Z', date: '2000-12-03' },
  { id: 'b', title: 'Б', created_at: '2020-05-01', imported_at: '2026-01-01', date: '1900' },
  { id: 'unknown', title: 'Неизвестная', date: 'неизвестно' },
  { id: 'c', title: 'В', created_at: '2025-01-01', date: '1990-05' },
];
it('sorts by local upload time independently of historical photo dates, leaving unknown dates last', () => {
  expect(orderMedia(media, 'uploaded-desc').map((m) => m.id)).toEqual(['b', 'c', 'a', 'unknown']);
  expect(orderMedia(media, 'uploaded-asc').map((m) => m.id)).toEqual(['a', 'c', 'b', 'unknown']);
  expect(media.map((m) => m.id)).toEqual(['a', 'b', 'unknown', 'c']);
});
it('sorts partial photo dates in both directions and leaves missing dates last', () => {
  expect(orderMedia(media, 'photo-desc').map((m) => m.id)).toEqual(['a', 'c', 'b', 'unknown']);
  expect(orderMedia(media, 'photo-asc').map((m) => m.id)).toEqual(['b', 'c', 'a', 'unknown']);
});
