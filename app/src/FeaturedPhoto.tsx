import { useState, type CSSProperties } from 'react';
import { MediaImage } from './components';
import { PhotoHotspots } from './PhotoHotspots';
import { useArchive } from './context';
import type { Item } from './api';

export function FeaturedPhoto({ media }: { media: Item }) {
  const { archive, photo, person, notify } = useArchive();
  const [ratio, setRatio] = useState(0);
  const [name, preview] = useState('');
  const title = String(media.title || 'Фотография').trim() || 'Фотография';
  return (
    <article className="featured-photo">
      <div className="featured-photo-frame">
        <div className="featured-photo-stage" style={{ '--photo-ratio': ratio || 1 } as CSSProperties}>
          <button
            type="button"
            className="featured-photo-open"
            aria-label={`Открыть фото: ${title}`}
            onClick={() => photo(media.id)}
          >
            <MediaImage
              id={media.id}
              alt={title}
              onLoad={({ currentTarget: img }) => {
                if (img.naturalHeight && img.naturalWidth) setRatio(img.naturalWidth / img.naturalHeight);
              }}
            />
          </button>
          {ratio > 0 && (
            <PhotoHotspots
              tags={archive.data.tags.filter((t) => t.media_id === media.id)}
              people={archive.data.people}
              onPreview={preview}
              onSelect={(t) =>
                t.person_id ? person(t.person_id) : notify(t.label || 'Человек пока неизвестен')
              }
            />
          )}
        </div>
        {name && (
          <span className="featured-photo-name" aria-hidden="true">
            {name}
          </span>
        )}
      </div>
      <button type="button" className="featured-photo-title" title={title} onClick={() => photo(media.id)}>
        <strong>{title}</strong>
      </button>
    </article>
  );
}
