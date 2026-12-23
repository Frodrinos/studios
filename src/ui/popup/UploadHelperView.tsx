/**
 * Compact upload helper window (`popup.html?upload=1&setId=...`, 420x480).
 * Survives native OS file/folder pickers and supports drag-and-drop without closing
 * the browser's toolbar action popup.
 */
import { useEffect, useRef, useState, type DragEvent } from 'react';
import type { Settings } from '@/src/core/contracts';
import { filterStagingEntries } from '@/src/docs/safety';
import type {
  ContextDocumentRecord,
  IngestProgress,
  SkippedFileEntry,
  StagingFileEntry,
} from '@/src/docs/types';
import { CatMascot } from '@/src/ui/components/CatMascot';
import { AlertIcon, CheckIcon, FileTextIcon, FolderIcon, UploadIcon } from '@/src/ui/components/icons';
import { useDocumentMotion } from '@/src/ui/components/primitives';
import { getDocsStrings } from '@/src/ui/i18n/docs';
import { defaultSettingsStore, getDefaultSettings, normalizeSettings } from '@/src/ui/settings-store';
import { defaultDocsUiBridge, type DocsUiBridge } from '@/src/ui/settings/docs-bridge';

export interface UploadHelperViewProps {
  setId: string;
  initialMode?: 'files' | 'folder';
  docsBridge?: DocsUiBridge;
}

interface WebkitFileEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (cb: (file: File) => void, err?: () => void) => void;
  createReader?: () => { readEntries: (cb: (entries: WebkitFileEntry[]) => void, err?: () => void) => void };
}

async function collectDroppedFiles(items: DataTransferItemList): Promise<StagingFileEntry[]> {
  const out: StagingFileEntry[] = [];

  const readEntry = async (entry: WebkitFileEntry, prefix: string): Promise<void> => {
    if (entry.isFile && entry.file) {
      const file = await new Promise<File | null>((resolve) =>
        entry.file!(
          (f) => resolve(f),
          () => resolve(null),
        ),
      );
      if (file) {
        const rel = prefix ? `${prefix}/${file.name}` : file.name;
        out.push({ name: file.name, relativePath: rel, mimeType: file.type || 'application/octet-stream', blob: file });
      }
      return;
    }
    if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      for (;;) {
        const batch = await new Promise<WebkitFileEntry[]>((resolve) =>
          reader.readEntries(
            (list) => resolve(list),
            () => resolve([]),
          ),
        );
        if (batch.length === 0) break;
        for (const child of batch) {
          await readEntry(child, nextPrefix);
        }
      }
    }
  };

  // The browser empties the drop once its handler waits for anything, so take every item first.
  const dropped = Array.from(items, (item) => ({
    entry: (item as DataTransferItem & { webkitGetAsEntry?: () => WebkitFileEntry | null }).webkitGetAsEntry?.() ?? null,
    file: item.getAsFile(),
  }));
  for (const { entry, file } of dropped) {
    if (entry) {
      await readEntry(entry, '');
    } else if (file) {
      out.push({
        name: file.name,
        relativePath: file.webkitRelativePath || file.name,
        mimeType: file.type || 'application/octet-stream',
        blob: file,
      });
    }
  }
  return out;
}

function filesToStaging(fileList: FileList | null): StagingFileEntry[] {
  if (!fileList) return [];
  return Array.from(fileList).map((file) => ({
    name: file.name,
    relativePath: file.webkitRelativePath || file.name,
    mimeType: file.type || 'application/octet-stream',
    blob: file,
  }));
}

export function UploadHelperView({ setId, docsBridge = defaultDocsUiBridge }: UploadHelperViewProps) {
  const [settings, setSettings] = useState<Settings>(() => getDefaultSettings());
  const [setName, setSetName] = useState<string>('');
  const [setStatus, setSetStatus] = useState<'loading' | 'ready' | 'missing'>(() => (setId ? 'loading' : 'missing'));
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<IngestProgress | null>(null);
  const [addedDocs, setAddedDocs] = useState<ContextDocumentRecord[]>([]);
  const [skipped, setSkipped] = useState<SkippedFileEntry[]>([]);
  const [showReasons, setShowReasons] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const activeJobIdRef = useRef<string | null>(null);

  useDocumentMotion(settings.animations);
  const strings = getDocsStrings(settings.language);
  const u = strings.uploadHelper;

  useEffect(() => {
    void defaultSettingsStore.get().then((s) => setSettings(normalizeSettings(s)));
  }, []);

  useEffect(() => {
    if (!setId) return;
    let active = true;
    void docsBridge.listSets().then((sets) => {
      if (!active) return;
      // Fail closed: require exact target set match (never silently fall back to another set).
      const found = sets.find((s) => s.id === setId);
      if (found) {
        setSetName(found.name);
        setSetStatus('ready');
      } else {
        setSetStatus('missing');
      }
    });
    return () => {
      active = false;
    };
  }, [docsBridge, setId]);

  useEffect(() => {
    return docsBridge.onProgress((next) => {
      // Filter progress events strictly to this window's active job ID.
      if (!activeJobIdRef.current || next.jobId !== activeJobIdRef.current) return;
      if (next.phase === 'done' || next.phase === 'cancelled' || next.phase === 'error') {
        setProgress(null);
      } else {
        setProgress(next);
      }
    });
  }, [docsBridge]);

  const handleIngest = async (entries: StagingFileEntry[]) => {
    if (entries.length === 0 || uploading || setStatus !== 'ready' || !setId) return;
    setUploading(true);
    setError(null);
    // The skipped list explains the current upload only.
    setSkipped([]);
    setShowReasons(false);
    const jobId = crypto.randomUUID();
    activeJobIdRef.current = jobId;
    try {
      // Re-verify target set exists before staging any blobs.
      const liveSets = await docsBridge.listSets();
      if (!liveSets.some((s) => s.id === setId)) {
        setSetStatus('missing');
        setError(u.noSetError);
        return;
      }
      // Pre-filter secrets, ignored dirs, unsupported formats, and selection caps before staging.
      const { accepted, skipped: preSkipped } = filterStagingEntries(entries);
      if (preSkipped.length > 0) {
        setSkipped((prev) => [...prev, ...preSkipped]);
      }
      if (accepted.length === 0) return;

      const result = await docsBridge.stageAndIngest(setId, accepted, jobId);
      if (result.added.length > 0) {
        setAddedDocs((prev) => [...prev, ...result.added]);
      }
      if (result.skipped.length > 0) {
        setSkipped((prev) => [...prev, ...result.skipped]);
      }
      if (!result.ok) setError(u.interrupted);
    } catch {
      setError(u.interrupted);
    } finally {
      activeJobIdRef.current = null;
      setUploading(false);
      setProgress(null);
    }
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const entries = await collectDroppedFiles(event.dataTransfer.items);
    await handleIngest(entries);
  };

  return (
    <div
      data-sf-surface="true"
      data-sf-upload-helper="true"
      style={{ color: 'var(--sf-text)', backgroundColor: 'var(--sf-page-bg)' }}
      className="mx-auto flex h-screen w-full max-w-[440px] flex-col overflow-x-clip font-sans"
    >
      <header
        style={{ borderColor: 'var(--sf-border-subtle)', backgroundColor: 'var(--sf-page-bg)' }}
        className="flex shrink-0 items-center gap-2 border-b px-4 py-3"
      >
        <CatMascot mood={uploading ? 'listening' : 'sleeping'} variant="badge" size={24} />
        <h1 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-[var(--sf-text-strong)]">
          {setStatus === 'ready' ? u.title(setName) : strings.sectionTitle}
        </h1>
      </header>

      <main className="sf-scroll flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
        {setStatus === 'missing' ? (
          <div
            role="alert"
            data-sf-upload-missing-set="true"
            style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-err)' }}
            className="rounded-xl border p-4 text-[12.5px] text-[var(--sf-text-strong)]"
          >
            {u.noSetError}
          </div>
        ) : (
        <div
          data-sf-upload-dropzone="true"
          onDragOver={(e) => {
            e.preventDefault();
            if (setStatus === 'ready') setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => void handleDrop(e)}
          style={{
            backgroundColor: dragging ? 'var(--sf-accent-soft, var(--sf-bg-subtle))' : 'var(--sf-surface)',
            borderColor: dragging ? 'var(--sf-accent)' : 'var(--sf-border)',
          }}
          className="flex flex-col items-center gap-2.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors"
        >
          <span style={{ color: 'var(--sf-accent)' }}>
            <UploadIcon size={24} />
          </span>
          <div className="flex flex-col gap-0.5">
            <p className="text-[13px] font-semibold text-[var(--sf-text-strong)]">{u.dropHeadline}</p>
            <p className="text-[11.5px] text-[var(--sf-text-muted)]">{u.dropFormats}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              data-sf-upload-choose-files="true"
              disabled={uploading || setStatus !== 'ready'}
              onClick={() => fileInputRef.current?.click()}
              className="sf-btn-primary inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium disabled:opacity-50"
            >
              <FileTextIcon size={12} />
              <span>{u.chooseFiles}</span>
            </button>
            <button
              type="button"
              data-sf-upload-choose-folder="true"
              disabled={uploading || setStatus !== 'ready'}
              onClick={() => folderInputRef.current?.click()}
              style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-[12px] font-medium text-[var(--sf-text-strong)] disabled:opacity-50"
            >
              <FolderIcon size={12} />
              <span>{u.chooseFolder}</span>
            </button>
          </div>
          <input
            ref={fileInputRef}
            data-sf-upload-file-input="true"
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const list = filesToStaging(e.target.files);
              e.target.value = '';
              void handleIngest(list);
            }}
          />
          <input
            ref={folderInputRef}
            data-sf-upload-folder-input="true"
            type="file"
            multiple
            {...({ webkitdirectory: '' } as Record<string, string>)}
            className="hidden"
            onChange={(e) => {
              const list = filesToStaging(e.target.files);
              e.target.value = '';
              void handleIngest(list);
            }}
          />
        </div>
        )}

        {progress && (
          <div
            role="status"
            data-sf-upload-progress="true"
            style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
            className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12px]"
          >
            <span className="min-w-0 truncate text-[var(--sf-text-strong)]">
              {progress.phase === 'ocr' && progress.ocrPage && progress.ocrTotal
                ? strings.progressOcr(progress.ocrPage, progress.ocrTotal, progress.currentFile)
                : progress.phase === 'indexing'
                  ? strings.progressIndexing(progress.currentFile)
                  : strings.progressReading(progress.fileIndex, progress.fileTotal, progress.currentFile)}
            </span>
            <button
              type="button"
              data-sf-upload-cancel="true"
              onClick={() => {
                if (activeJobIdRef.current) void docsBridge.cancelIngest(activeJobIdRef.current);
              }}
              style={{ color: 'var(--sf-err)' }}
              className="shrink-0 cursor-pointer text-[11.5px] font-medium hover:underline"
            >
              {strings.cancelButton}
            </button>
          </div>
        )}

        {error && (
          <p role="alert" className="text-[12px]" style={{ color: 'var(--sf-err)' }}>
            {error}
          </p>
        )}

        {addedDocs.some((doc) => doc.warnings?.includes('secrets-redacted')) && (
          <p className="text-[11.5px] text-[var(--sf-warn)]">{strings.removedSecrets}</p>
        )}
        {addedDocs.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="text-[11.5px] font-semibold text-[var(--sf-text-muted)]">
              {u.queueLabel(addedDocs.length)}
            </span>
            <ul
              data-sf-upload-added-list="true"
              style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
              className="flex flex-col divide-y divide-[var(--sf-border-subtle)] rounded-lg border text-[12px]"
            >
              {addedDocs.map((doc) => (
                <li key={doc.id} className="flex min-w-0 items-center justify-between gap-2 px-2.5 py-1.5">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <span style={{ color: 'var(--sf-ok)' }} className="shrink-0">
                      <CheckIcon />
                    </span>
                    <span className="truncate text-[var(--sf-text-strong)]" title={doc.title}>
                      {doc.title}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums text-[11px] text-[var(--sf-text-muted)]">
                    {u.readyLabel(strings.formatTokensShort(doc.approxTokens))}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {skipped.length > 0 && (
          <div
            data-sf-upload-skipped="true"
            style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
            className="flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-[11.5px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: 'var(--sf-warn)' }}>
                <AlertIcon size={12} />
                <span>{strings.skippedCount(skipped.length)}</span>
              </span>
              <button
                type="button"
                onClick={() => setShowReasons((p) => !p)}
                style={{ color: 'var(--sf-accent)' }}
                className="cursor-pointer font-medium hover:underline"
              >
                {showReasons ? strings.hideReasons : strings.showReasons}
              </button>
            </div>
            {showReasons && (
              <ul className="flex flex-col gap-1 pt-1 text-[11px] text-[var(--sf-text-muted)]">
                {skipped.map((entry, idx) => (
                  <li key={`${entry.name}-${idx}`}>
                    <span className="font-mono text-[var(--sf-text-strong)]">{entry.name}</span>:{' '}
                    {entry.detail === 'legacy-doc' || entry.detail === 'legacy-ppt'
                      ? strings.legacyDocHint
                      : strings.skipReasons[entry.reason]}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </main>

      <footer
        style={{ borderColor: 'var(--sf-border-subtle)', backgroundColor: 'var(--sf-page-bg)' }}
        className="flex shrink-0 items-center justify-between gap-2 border-t px-4 py-2.5"
      >
        <span className="text-[11px] text-[var(--sf-text-muted)]">{u.footerNote}</span>
        <button
          type="button"
          data-sf-upload-done="true"
          disabled={uploading}
          onClick={() => window.close()}
          className="sf-btn-primary h-8 shrink-0 cursor-pointer rounded-lg px-3.5 text-[12px] font-medium disabled:opacity-50"
        >
          {u.doneButton}
        </button>
      </footer>
    </div>
  );
}
