import { ru } from "@/i18n/ru";

/**
 * Read-only photos. `basePath` is the route that serves them (`/api/work-orders/<id>/photos` for staff,
 * `/r/<token>/photos` on the public report); the files are compressed JPEGs of at most 1600 px, so the thumbnails
 * are the same files shown at a CSS size (no server-side resizing).
 */
export function PhotoGallery({
  photos,
  basePath,
  eager = false,
}: {
  photos: { id: string; caption: string | null }[];
  basePath: string;
  /** Load every image at once (the printed report needs them all, lazy ones may be missing from the page). */
  eager?: boolean;
}) {
  if (photos.length === 0) return <p className="text-muted-foreground text-sm">{ru.photos.empty}</p>;
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {photos.map((photo) => (
        <li key={photo.id} className="flex min-w-0 break-inside-avoid flex-col gap-1">
          <a href={`${basePath}/${photo.id}`} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element -- served by our own route with auth; the next/image optimizer would fetch it without the user's cookie */}
            <img
              src={`${basePath}/${photo.id}`}
              alt={photo.caption ?? ru.photos.alt}
              loading={eager ? "eager" : "lazy"}
              className="bg-muted aspect-[4/3] w-full rounded-md object-cover print:aspect-auto print:max-h-[85mm] print:object-contain"
            />
          </a>
          {photo.caption ? <p className="text-sm break-words">{photo.caption}</p> : null}
        </li>
      ))}
    </ul>
  );
}
