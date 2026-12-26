import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Film,
  FolderOpen,
  Globe,
  Images,
  Play,
  Grid2X2,
  Grid3X3,
  Link2,
} from 'lucide-react';
import { useArchive } from './context';
import { Empty, MediaImage } from './components';
import { localVideoUrl, type Item } from './api';
import { isPhoto, isVideo, mediaDateLabel, mediaSpan } from './materials';
import { orderMedia } from './mediaOrdering';
import './albums.css';

export function prettyPath(path: string) {
  return path.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '');
}

export function SourceBadge({ media }: { media: Item }) {
  if (!media.folder_id && !media.video_url) return null;
  return (
    <span className="album-source">
      {media.video_url ? (
        <>
          <Globe size={13} /> Интернет
        </>
      ) : (
        <>
          <Link2 size={13} /> Из папки
        </>
      )}
    </span>
  );
}

export function videoHost(m: Item) {
  try {
    return new URL(m.video_url).hostname.replace(/^www\./i, '');
  } catch {
    return 'Интернет';
  }
}

// Render media only near the viewport, so a large gallery does not decode every original.
function useVisible() {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: '350px',
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, visible };
}

export function VideoCover({ media }: { media: Item }) {
  const { archive } = useArchive();
  const { ref, visible } = useVisible();
  const [failed, setFailed] = useState(false);
  const src = !media.video_url && visible && !failed ? localVideoUrl(archive.tree_id, media.id) : '';
  return (
    <div ref={ref} className="video-cover">
      {src && (
        <video
          src={src + '#t=0.1'}
          preload="metadata"
          muted
          playsInline
          aria-hidden="true"
          onError={() => setFailed(true)}
        />
      )}
      <span className="video-play">
        <Play size={18} fill="currentColor" />
      </span>
      <small>
        {media.video_url ? videoHost(media) : media.filename?.split('.').pop()?.toUpperCase() || 'ВИДЕО'}
      </small>
    </div>
  );
}

function Tile({ m, onOpen }: { m: Item; onOpen: () => void }) {
  const { ref, visible } = useVisible();
  return (
    <button className="album-tile" aria-label={m.title || m.filename} onClick={onOpen}>
      <div className="album-frame" ref={ref}>
        {visible && (isVideo(m) ? <VideoCover media={m} /> : <MediaImage id={m.id} alt={m.title} />)}
        <SourceBadge media={m} />
      </div>
      <span className="album-info">
        <strong>{m.title || m.filename}</strong>
        <small>
          {[m.date && mediaDateLabel(m), m.place].filter(Boolean).join(' · ') ||
            (m.video_url ? videoHost(m) : 'Без даты')}
        </small>
      </span>
    </button>
  );
}

export function FullAlbum({ videos = false }: { videos?: boolean }) {
  const { archive, navigate, photo } = useArchive();
  const [compact, setCompact] = useState(false);
  const [year, setYear] = useState('');
  const all = useMemo(
    () => orderMedia(archive.data.media.filter(videos ? isVideo : isPhoto), 'photo-desc'),
    [videos, archive.data.media],
  );
  const groups = useMemo(() => {
    const result = new Map<string, Item[]>();
    for (const item of all) {
      const bucket = mediaSpan(item)?.start.slice(0, 4) || 'Без даты';
      if (!result.has(bucket)) result.set(bucket, []);
      result.get(bucket)!.push(item);
    }
    return [...result];
  }, [all]);
  const selected = groups.filter(([key]) => !year || year === key);
  const ids = selected.flatMap(([, items]) => items.map((m) => m.id));
  return (
    <div className="full-album">
      <div className="page-heading">
        <div>
          <button className="text-button" onClick={() => navigate(videos ? 'videos' : 'photos')}>
            <ArrowLeft size={16} />
            {videos ? 'Видеоальбом' : 'Фотоальбом'}
          </button>
          <h1>
            {videos ? 'Все видео' : 'Все фото'} <small>{all.length}</small>
          </h1>
          <p>
            {videos ? 'Из архива, подключённых папок и интернета' : 'Из архива и всех подключённых папок'}
          </p>
        </div>
        <div className="row">
          <button onClick={() => navigate(videos ? 'allPhotos' : 'allVideos')}>
            {videos ? <Images size={17} /> : <Film size={17} />}
            {videos ? 'Все фото' : 'Все видео'}
          </button>
          <button onClick={() => navigate(videos ? 'videos' : 'photos')}>
            <FolderOpen size={17} />
            Добавить материалы
          </button>
        </div>
      </div>
      <div className="album-tools">
        <select value={year} aria-label="Год съёмки" onChange={(e) => setYear(e.target.value)}>
          <option value="">Все годы</option>
          {groups.map(([key, list]) => (
            <option key={key} value={key}>
              {key} · {list.length}
            </option>
          ))}
        </select>
        <div role="group" aria-label="Размер миниатюр">
          <button
            title="Крупные миниатюры"
            aria-label="Крупные миниатюры"
            aria-pressed={!compact}
            onClick={() => setCompact(false)}
          >
            <Grid2X2 size={17} />
          </button>
          <button
            title="Мелкие миниатюры"
            aria-label="Мелкие миниатюры"
            aria-pressed={compact}
            onClick={() => setCompact(true)}
          >
            <Grid3X3 size={17} />
          </button>
        </div>
      </div>
      {selected.map(([key, items]) => (
        <section className="album-year" key={key}>
          <h2>
            {key}
            <small>{items.length}</small>
          </h2>
          <div className={'album-wall' + (compact ? ' compact' : '')}>
            {items.map((m) => (
              <Tile m={m} key={m.id} onOpen={() => photo(m.id, ids)} />
            ))}
          </div>
        </section>
      ))}
      {!ids.length && (
        <Empty>{videos ? 'В альбоме пока нет видеозаписей.' : 'В альбоме пока нет фотографий.'}</Empty>
      )}
    </div>
  );
}

export function AlbumNavigation({ id, canMove = true }: { id: string; canMove?: boolean }) {
  const { playlist, photo } = useArchive();
  const index = playlist?.indexOf(id) ?? -1;
  if (!playlist || playlist.length < 2 || index < 0) return null;
  return (
    <div className="album-nav" role="group" aria-label="Листать альбом">
      <button
        aria-label="Предыдущий материал"
        disabled={!canMove || index === 0}
        onClick={() => photo(playlist[index - 1], playlist)}
      >
        <ChevronLeft size={18} />
      </button>
      <span>
        {index + 1} / {playlist.length}
      </span>
      <button
        aria-label="Следующий материал"
        disabled={!canMove || index === playlist.length - 1}
        onClick={() => photo(playlist[index + 1], playlist)}
      >
        <ChevronRight size={18} />
      </button>
    </div>
  );
}
