import { useCallback, useEffect, useRef, useState } from 'react';
import type { PhotoFacts } from '../utils/batchCommon';
import { readPhotoFacts } from '../utils/photoFacts';
import { exceedsFileSizeLimit } from './useImageFile';

/** One uploaded file of a batch. The id is the key of everything kept per photo (facts, thumbnail, brush masks). */
export interface BatchItem {
  id: string;
  file: File;
}

/** The tags of one file: still being read, read (a file with none is still `ready`), or unreadable. */
export type BatchFactsState = { status: 'pending' } | { status: 'ready'; facts: PhotoFacts } | { status: 'failed' };

/** The height a strip thumbnail is decoded at: twice the height it is drawn at, for dense screens. */
const THUMB_HEIGHT = 192;

/**
 * A small JPEG of the picture for the strip. The browser is asked to scale while it decodes
 * (`resizeHeight`), so no full-size bitmap of ours stays in memory; the caller makes one at a time.
 * Null when the browser cannot decode the file by itself (HEIC in Chrome): the strip shows the
 * number alone until the photo is opened and its own preview is adopted.
 */
async function makeStripThumb(file: File): Promise<string | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file, { resizeHeight: THUMB_HEIGHT, resizeQuality: 'medium' });
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

/**
 * The photos of one upload. For two or more it reads the tags of every file up front (bytes only,
 * no decode, no request), one file after another, and makes the strip thumbnails the same way. A single photo is a
 * batch of one and costs nothing here: the page then behaves as it did before batches existed.
 *
 * A file over the size limit is not read at all — no tags, no thumbnail. The page refuses it when
 * it is opened; reading it here first would put the bytes of a file nobody will see through the
 * tag reader (the HEIC one buffers the whole file) and through a decode for the thumbnail.
 */
export function usePhotoBatch() {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [facts, setFacts] = useState<Record<string, BatchFactsState>>({});
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const sequence = useRef(0);

  const load = useCallback((files: readonly File[]): BatchItem[] => {
    const next = files.map((file) => ({ id: `photo-${(sequence.current += 1)}`, file }));
    setItems(next);
    setFacts({});
    setThumbs({});
    return next;
  }, []);

  useEffect(() => {
    if (items.length < 2) return undefined;
    let active = true;
    const made: string[] = [];

    const readable = items.filter((item) => !exceedsFileSizeLimit(item.file));
    const skipped = items.filter((item) => exceedsFileSizeLimit(item.file));
    if (skipped.length > 0) {
      const unread = Object.fromEntries(skipped.map((item) => [item.id, { status: 'failed' } as const]));
      queueMicrotask(() => {
        if (active) setFacts((current) => ({ ...current, ...unread }));
      });
    }

    // One file after another, and none once the batch is replaced: the HEIC tag reader buffers a
    // whole file, so five reads at once — plus five more of a batch dropped on top — would hold
    // every one of them in memory together.
    void (async () => {
      for (const item of readable) {
        if (!active) return;
        let state: BatchFactsState;
        try {
          state = { status: 'ready', facts: await readPhotoFacts(item.file) };
        } catch (err) {
          console.warn('batch-facts', err);
          state = { status: 'failed' };
        }
        if (!active) return;
        setFacts((current) => ({ ...current, [item.id]: state }));
      }
    })();

    void (async () => {
      for (const item of readable) {
        if (!active) return;
        const url = await makeStripThumb(item.file);
        if (!url) continue;
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        made.push(url);
        setThumbs((current) => ({ ...current, [item.id]: url }));
      }
    })();

    return () => {
      active = false;
      // The strip's blob URLs belong to this batch; drop them when it is replaced.
      made.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [items]);

  /** A photo the browser could not decode for the strip gets the preview made when it was opened. */
  const adoptThumb = useCallback((id: string, url: string) => {
    setThumbs((current) => (current[id] ? current : { ...current, [id]: url }));
  }, []);

  return { items, facts, thumbs, load, adoptThumb };
}
