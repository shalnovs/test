import { type Item } from './api';
import { mediaSpan } from './materials';
export type MediaOrder = 'uploaded-desc' | 'uploaded-asc' | 'photo-desc' | 'photo-asc';
export function orderMedia(items: Item[], order: MediaOrder) {
  const photo = order.startsWith('photo'),
    direction = order.endsWith('asc') ? 1 : -1;
  const date = (m: Item) => (photo ? mediaSpan(m)?.start : m.imported_at || m.created_at || '');
  return [...items].sort((a, b) => {
    const x = date(a),
      y = date(b);
    if (!x || !y)
      return x
        ? -1
        : y
          ? 1
          : String(a.title || a.filename || '').localeCompare(String(b.title || b.filename || ''), 'ru') ||
            a.id.localeCompare(b.id);
    return (
      direction * String(x).localeCompare(String(y)) ||
      String(a.title || a.filename || '').localeCompare(String(b.title || b.filename || ''), 'ru') ||
      a.id.localeCompare(b.id)
    );
  });
}
