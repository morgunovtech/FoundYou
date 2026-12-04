import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import clsx from 'clsx';
import { useT } from '../i18n';
import { ErrorBanner } from './ErrorBanner';
import { MAX_FILE_SIZE_MB } from '../hooks/useImageFile';
import { MAX_BATCH_FILES, pickBatch } from '../utils/batchCommon';

interface UploadZoneProps {
  loading: boolean;
  /** One photo, or a batch of up to `MAX_BATCH_FILES`: the zone has already left out what is not an image and what is over the limit. */
  onFiles: (files: File[]) => void;
  error?: string | null;
  /** A file that was accepted but has something wrong with it (today: cut short). Never blocks. */
  warning?: string | null;
}

/**
 * The samples, shipped with the site on its own origin. `photo` is a photograph with an EXIF block
 * written for the demo: what a file says besides the picture. `pass` is a drawn screenshot of a
 * boarding pass (`scripts/make-sample.mjs`): what the picture itself says — text and a code.
 */
const SAMPLES = {
  photo: {
    url: '/images/demo.jpg',
    name: 'found-you-example.jpg',
    type: 'image/jpeg',
    button: 'demoButton',
    notice: 'demoNotice'
  },
  pass: {
    url: '/images/demo-pass.png',
    name: 'found-you-example-pass.png',
    type: 'image/png',
    button: 'demoPassButton',
    notice: 'demoPassNotice'
  }
} as const;
type SampleId = keyof typeof SAMPLES;
const SAMPLE_IDS = Object.keys(SAMPLES) as SampleId[];

const IMAGE_NAME_PATTERN = /\.(jpe?g|png|webp|avif|gif|bmp|heic|heif)$/i;

function looksLikeImage(file: File): boolean {
  return file.type.toLowerCase().startsWith('image/') || IMAGE_NAME_PATTERN.test(file.name);
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export const UploadZone: React.FC<UploadZoneProps> = ({ loading, onFiles, error, warning }) => {
  const t = useT();
  const uploadInputId = `upload-input-${useId().replace(/[:]/g, '')}`;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  // Drop-side validation that never reaches useImageFile (a selection with no image in it).
  // The hook's own error arrives via the `error` prop. The hints say what of a selection was
  // left out: images over the batch limit, files that are not images.
  const [localError, setLocalError] = useState<string | null>(null);
  // Counts, not sentences: a translated string in state stays in the language it was made in
  // when the reader switches.
  const [lastPick, setLastPick] = useState<{ taken: number; overLimit: number; notImages: number } | null>(null);
  // The sample is a file like any other once it is loaded; the flag only keeps the note on
  // screen that says so, and any file chosen afterwards clears it.
  const [demoLoading, setDemoLoading] = useState<SampleId | null>(null);
  const [demoActive, setDemoActive] = useState<SampleId | null>(null);

  const openPicker = useCallback(() => {
    if (loading) return;
    inputRef.current?.click();
  }, [loading]);

  const acceptFile = useCallback(
    (file: File) => {
      setLocalError(null);
      setDemoActive(null);
      onFiles([file]);
    },
    [onFiles]
  );

  /**
   * «Попробовать на примере»: a prepared photograph shipped with the site, fetched from our
   * own origin and handed to the same pipeline as a dropped file. It exists because the first
   * screen otherwise asks a stranger to hand over their own photo to a service they have no
   * reason to trust yet — and because the first analysis downloads tens of megabytes of models
   * before showing anything at all. The note that follows says outright that the EXIF block was
   * written for the demonstration, so nobody reads its coordinates as a real place.
   */
  const loadDemo = useCallback(
    async (id: SampleId) => {
      if (loading || demoLoading) return;
      const sample = SAMPLES[id];
      setDemoLoading(id);
      setLocalError(null);
      setLastPick(null);
      try {
        const response = await fetch(sample.url);
        if (!response.ok) throw new Error(String(response.status));
        const blob = await response.blob();
        setDemoActive(id);
        onFiles([new File([blob], sample.name, { type: blob.type || sample.type })]);
      } catch {
        setDemoActive(null);
        setLocalError(t('demoFailed'));
      } finally {
        setDemoLoading(null);
      }
    },
    [demoLoading, loading, onFiles, t]
  );

  /**
   * The picker and the drop zone hand over whatever was selected. Up to `MAX_BATCH_FILES` images
   * are taken, in the order given; the page says how many it took and how many it left out, and
   * why. A selection with no image in it is refused here, before anything is opened.
   */
  const handleFiles = useCallback(
    (files: FileList | null) => {
      if (!files?.length) return;
      const pick = pickBatch(Array.from(files), looksLikeImage);
      if (pick.taken.length === 0) {
        setLastPick(null);
        setLocalError(t('unsupportedFormat'));
        return;
      }
      setLastPick({ taken: pick.taken.length, overLimit: pick.overLimit, notImages: pick.notImages });
      setLocalError(null);
      setDemoActive(null);
      onFiles(pick.taken);
    },
    [onFiles, t]
  );

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragOver(false);
      if (loading) return;
      handleFiles(event.dataTransfer.files);
    },
    [handleFiles, loading]
  );

  // Clipboard paste anywhere on the page (except inside text fields) uploads
  // the first image item — screenshots land here without a save/drag detour.
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      if (loading || isEditableTarget(event.target)) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            setLastPick(null);
            acceptFile(file);
          }
          return;
        }
      }
    };
    document.addEventListener('paste', handlePaste);
    return () => document.removeEventListener('paste', handlePaste);
  }, [acceptFile, loading]);

  const bannerMessage = error ?? localError;
  const localHints: string[] = [];
  if (lastPick && lastPick.overLimit > 0) {
    localHints.push(
      t('batchOverLimit', {
        chosen: lastPick.taken + lastPick.overLimit,
        taken: lastPick.taken,
        skipped: lastPick.overLimit,
        max: MAX_BATCH_FILES
      })
    );
  }
  if (lastPick && lastPick.notImages > 0) localHints.push(t('batchNotImages', { count: lastPick.notImages }));

  return (
    <section id="upload-zone" className="fy-card" aria-label={t('uploadButton')}>
      <div
        className={clsx('fy-drop', { 'is-drag-over': dragOver })}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          setDragOver(false);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
      >
        <input
          id={uploadInputId}
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp,image/heic,image/heif,.heic,.heif"
          className="sr-only"
          tabIndex={-1}
          aria-label={t('uploadButton')}
          onChange={(event) => {
            handleFiles(event.target.files);
            if (event.target) event.target.value = '';
          }}
        />
        {/* A real button carries the name and the keyboard; the label around it makes the hints
            clickable too (a click on interactive content inside a label does not activate the
            label, so the picker opens once). A label with role="button" was flagged by every
            accessibility audit: the role is not allowed there, and its name did not match its text. */}
        <label className="fy-drop-label" htmlFor={uploadInputId}>
          <button
            type="button"
            className="v4-btn v4-btn-primary"
            onClick={openPicker}
            disabled={loading}
            aria-live="polite"
          >
            {loading ? t('uploading') : t('uploadButton')}
          </button>
          <p className="fy-drop-hint">{t('orDrop')}</p>
          <p className="fy-drop-meta">{t('uploadFormats', { limit: MAX_FILE_SIZE_MB })}</p>
          <p className="fy-drop-meta">{t('uploadBatchLimit', { max: MAX_BATCH_FILES })}</p>
        </label>
      </div>
      <div className="fy-demo">
        {SAMPLE_IDS.map((id) => (
          <button
            key={id}
            type="button"
            className="v4-btn v4-btn--sm"
            data-smoke={`sample-${id}`}
            onClick={() => void loadDemo(id)}
            disabled={loading || demoLoading !== null}
          >
            {demoLoading === id ? t('demoLoading') : t(SAMPLES[id].button)}
          </button>
        ))}
      </div>
      {/* The trust link: a stranger is asked to hand over a photograph; here is how they can check the promise first. */}
      <p className="fy-trust">
        <a href="#sec-verify" className="fy-trust-link">
          {t('trustLink')}
        </a>
      </p>
      {demoActive ? (
        <p className="fy-notice" role="status">
          {t(SAMPLES[demoActive].notice)}
        </p>
      ) : null}
      {localHints.map((hint) => (
        <p key={hint} className="fy-notice" role="status" data-smoke="batch-hint">
          {hint}
        </p>
      ))}
      {bannerMessage ? <ErrorBanner message={bannerMessage} /> : null}
      {warning && !bannerMessage ? (
        <p className="fy-notice fy-notice--negative" role="status">
          {warning}
        </p>
      ) : null}
    </section>
  );
};
