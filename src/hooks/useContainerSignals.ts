import { useEffect, useState } from 'react';
import type { BasicFileInfo } from '../types/metadata';
import { parseJpegSignals, type JpegSignals } from '../utils/jpegQuant';

/** DQT and SOF sit before the scan; even a large XMP or ICC block rarely pushes them past this. */
const HEAD_BYTES = 4 * 1024 * 1024;

/**
 * JPEG compression signals (quantization tables, subsampling, segments) of the original file:
 * read from the head of the bytes, locally, without decoding. `signals` is null for PNG / HEIC /
 * WebP sources and while the read is in flight; `settled` tells the two apart. `signals: null`
 * alone cannot tell «still reading» from «not a JPEG» or «the tables could not be parsed», and an
 * export that waits for the source quality (every photo of a batch) needs to know which.
 */
export function useContainerRead(fileInfo: BasicFileInfo | null): { signals: JpegSignals | null; settled: boolean } {
  const file = fileInfo ? (fileInfo.originalFile ?? fileInfo.file) : null;
  const mime = fileInfo ? (fileInfo.originalMimeType ?? fileInfo.mimeType) : '';
  const isJpeg = file !== null && (/jpe?g$/i.test(mime) || /\.jpe?g$/i.test(file.name));
  const [read, setRead] = useState<{ file: File; signals: JpegSignals | null } | null>(null);

  useEffect(() => {
    if (!file || !isJpeg) return undefined;
    let active = true;
    void (async () => {
      let signals: JpegSignals | null;
      try {
        signals = parseJpegSignals(new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer()));
      } catch {
        signals = null;
      }
      if (active) setRead({ file, signals });
    })();
    return () => {
      active = false;
    };
  }, [file, isJpeg]);

  if (!file) return { signals: null, settled: false };
  // Another container has no tables to read: the answer is known at once.
  if (!isJpeg) return { signals: null, settled: true };
  const current = read !== null && read.file === file;
  return { signals: current ? read.signals : null, settled: current };
}
