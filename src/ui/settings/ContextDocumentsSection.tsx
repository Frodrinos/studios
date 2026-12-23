import { useCallback, useEffect, useRef, useState } from 'react';
import { connectionIdentity, settingsGate } from '@/src/core/consent';
import type { Settings } from '@/src/core/contracts';
import { DocsStoreError } from '@/src/docs/store';
import type {
  ContextActivationRecord,
  ContextDocumentRecord,
  ContextSetRecord,
  IngestProgress,
  LibraryStats,
  SkipReason,
  SkippedFileEntry,
} from '@/src/docs/types';
import {
  AlertIcon,
  CloseIcon,
  FileTextIcon,
  FolderIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from '@/src/ui/components/icons';
import { FIELD_CLASS, FIELD_STYLE } from '@/src/ui/components/primitives';
import { privacyPolicyUrl } from '@/src/ui/i18n';
import { getDocsStrings, type DocsUiStrings } from '@/src/ui/i18n/docs';
import { defaultDocsUiBridge, formatConfirmMessage, type DocsUiBridge } from './docs-bridge';

export interface ContextDocumentsSectionProps {
  settings: Settings;
  open: boolean;
  onToggleOpen: () => void;
  docsBridge?: DocsUiBridge;
  onSummaryChange?: (summary: string) => void;
}

function docKindBadge(doc: ContextDocumentRecord): string {
  if (doc.kind === 'pdf') return 'PDF';
  if (doc.kind === 'docx') return 'DOCX';
  if (doc.kind === 'pptx') return 'PPTX';
  if (doc.kind === 'image') return 'OCR';
  if (doc.kind === 'code') {
    const ext = doc.title.split('.').at(-1)?.toUpperCase();
    return ext && ext.length <= 4 ? ext : 'CODE';
  }
  return 'TXT';
}

function noteFailure(cause: unknown): SkipReason {
  const code = cause instanceof DocsStoreError ? cause.code : undefined;
  if (code === 'set-limit') return 'set-limit';
  return code === 'library-limit' || code === 'quota-exceeded' ? 'library-limit' : 'parse-error';
}

export function formatUsedMb(bytes: number): string {
  if (bytes <= 0) return '0';
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) return '<0.1';
  return mb.toFixed(1);
}

function formatMaxMb(bytes: number): string {
  return String(Math.round(bytes / (1024 * 1024)));
}

/** One line for the closed section: the active set and its state, or how many sets are saved. */
export function formatContextSummary(
  activation: ContextActivationRecord | null,
  setCount: number,
  strings: DocsUiStrings,
): string {
  if (!activation) return setCount > 0 ? `${strings.offOption} · ${setCount}` : strings.noneLabel;
  const stateLabel = activation.needsConfirm
    ? strings.statusNeedsConfirm
    : activation.enabled
      ? strings.formatDocCount(activation.enabledDocCount)
      : strings.statusPaused;
  return `${activation.setName} · ${stateLabel}`;
}

export function ContextDocumentsSection({
  settings,
  open,
  docsBridge = defaultDocsUiBridge,
  onSummaryChange,
}: ContextDocumentsSectionProps) {
  const strings = getDocsStrings(settings.language);
  const gate = settingsGate(settings);

  const [sets, setSets] = useState<ContextSetRecord[]>([]);
  const [selectedSetId, setSelectedSetId] = useState<string>('');
  const [docs, setDocs] = useState<ContextDocumentRecord[]>([]);
  const [activation, setActivation] = useState<ContextActivationRecord | null>(null);
  const [stats, setStats] = useState<LibraryStats>({
    totalBytes: 0,
    maxBytes: 50 * 1024 * 1024,
    setCount: 0,
    docCount: 0,
  });

  const [creatingSet, setCreatingSet] = useState(false);
  const [renamingSet, setRenamingSet] = useState(false);
  const [setNameDraft, setSetNameDraft] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteBody, setPasteBody] = useState('');
  const [filterQuery, setFilterQuery] = useState('');
  const [pendingConfirmSetId, setPendingConfirmSetId] = useState<string | null>(null);
  const [confirmDeleteSet, setConfirmDeleteSet] = useState(false);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [progress, setProgress] = useState<IngestProgress | null>(null);
  const [lastSkipped, setLastSkipped] = useState<SkippedFileEntry[]>([]);
  const [showSkipReasons, setShowSkipReasons] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const activationSeqRef = useRef(0);

  const refresh = useCallback(
    async (preferredSetId?: string) => {
      const reqSeq = activationSeqRef.current;
      const [loadedSets, actState, libStats] = await Promise.all([
        docsBridge.listSets(),
        docsBridge.getActivation(),
        docsBridge.getStats(),
      ]);
      setSets(loadedSets);
      if (activationSeqRef.current === reqSeq) {
        setActivation(actState.activation);
      }
      setStats(libStats);

      const targetId =
        (preferredSetId && loadedSets.some((s) => s.id === preferredSetId) ? preferredSetId : '') ||
        (selectedSetId && loadedSets.some((s) => s.id === selectedSetId) ? selectedSetId : '') ||
        (actState.activation?.setId && loadedSets.some((s) => s.id === actState.activation?.setId)
          ? actState.activation.setId
          : '') ||
        loadedSets[0]?.id ||
        '';

      setSelectedSetId(targetId);
      if (targetId) {
        const loadedDocs = await docsBridge.listDocuments(targetId);
        setDocs(loadedDocs);
      } else {
        setDocs([]);
      }
    },
    [docsBridge, selectedSetId],
  );

  useEffect(() => {
    let active = true;
    const unwatch = open
      ? docsBridge.watchActivation?.((next) => {
          if (!active) return;
          activationSeqRef.current += 1;
          setActivation(next);
        })
      : undefined;
    const load = () => {
      const reqSeq = activationSeqRef.current;
      void docsBridge.getActivation().then((actState) => {
        if (active && activationSeqRef.current === reqSeq) {
          setActivation(actState.activation);
        }
      });
      void Promise.all([
        docsBridge.listSets(),
        docsBridge.getStats(),
      ]).then(async ([loadedSets, libStats]) => {
        if (!active) return;
        setSets(loadedSets);
        setStats(libStats);
        const targetId =
          (selectedSetId && loadedSets.some((s) => s.id === selectedSetId) ? selectedSetId : '') ||
          loadedSets[0]?.id ||
          '';
        setSelectedSetId(targetId);
        const loadedDocs = targetId ? await docsBridge.listDocuments(targetId) : [];
        if (active) setDocs(loadedDocs);
      });
    };
    load();
    if (!open) {
      return () => {
        active = false;
      };
    }
    window.addEventListener('focus', load);
    return () => {
      active = false;
      window.removeEventListener('focus', load);
      unwatch?.();
    };
  }, [docsBridge, open, selectedSetId, settings.provider?.id, settings.provider?.savedAt]);

  useEffect(() => {
    const unsub = docsBridge.onProgress((next) => {
      if (next.phase === 'done' || next.phase === 'cancelled' || next.phase === 'error') {
        setProgress(null);
        if (next.skipped.length > 0) setLastSkipped(next.skipped);
        if (next.error) setErrorMsg(strings.uploadHelper.interrupted);
        void refresh(next.setId);
      } else {
        setProgress(next);
      }
    });
    return unsub;
  }, [docsBridge, refresh, strings]);

  // Report compact summary up to SettingsView's AccordionSection header.
  useEffect(() => {
    onSummaryChange?.(formatContextSummary(activation, sets.length, strings));
  }, [activation, sets.length, strings, onSummaryChange]);

  const selectedSet = sets.find((s) => s.id === selectedSetId) ?? null;
  const isSelectedActive = Boolean(selectedSet && activation?.setId === selectedSet.id);
  const enabledDocs = docs.filter((d) => d.enabled);
  const filteredDocs =
    filterQuery.trim().length > 0
      ? docs.filter((d) => d.title.toLowerCase().includes(filterQuery.trim().toLowerCase()))
      : docs;

  const ensureSetId = async (): Promise<string> => {
    if (selectedSet) return selectedSet.id;
    const created = await docsBridge.createSet(strings.defaultSetName);
    await refresh(created.id);
    return created.id;
  };

  const handleSelectSet = async (nextId: string) => {
    setSelectedSetId(nextId);
    setFilterQuery('');
    setConfirmDeleteSet(false);
    setPendingConfirmSetId(null);
    setErrorMsg(null);
    const loadedDocs = nextId ? await docsBridge.listDocuments(nextId) : [];
    setDocs(loadedDocs);
  };

  const handleCreateSet = async () => {
    const name = setNameDraft.trim();
    if (!name || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const created = await docsBridge.createSet(name);
      setCreatingSet(false);
      setSetNameDraft('');
      await refresh(created.id);
    } finally {
      setBusy(false);
    }
  };

  const handleRenameSet = async () => {
    const name = setNameDraft.trim();
    if (!selectedSet || !name || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await docsBridge.renameSet(selectedSet.id, name);
      setRenamingSet(false);
      setSetNameDraft('');
      await refresh(selectedSet.id);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSet = async () => {
    if (!selectedSet || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await docsBridge.deleteSet(selectedSet.id);
      setConfirmDeleteSet(false);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAll = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await docsBridge.deleteAllDocuments();
      setConfirmDeleteAll(false);
      setLastSkipped([]);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (setId: string, confirmConnectionIdentity?: string) => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await docsBridge.activateSet(setId, confirmConnectionIdentity);
      if (res.ok) {
        setPendingConfirmSetId(null);
        await refresh(setId);
      } else if (res.reason === 'needs-confirm') {
        setPendingConfirmSetId(setId);
      } else if (res.reason === 'consent-required') {
        setErrorMsg(strings.needsConsentHint);
      } else if (res.reason === 'no-connection') {
        setErrorMsg(strings.noConnectionHint);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEnabled = async (enabled: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await docsBridge.setEnabled(enabled);
      await refresh(selectedSetId);
    } finally {
      setBusy(false);
    }
  };

  const handleDeactivate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await docsBridge.deactivateSet();
      setPendingConfirmSetId(null);
      await refresh(selectedSetId);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenUpload = async (mode: 'files' | 'folder') => {
    setErrorMsg(null);
    const id = await ensureSetId();
    await docsBridge.openUploadHelper(id, mode);
  };

  const handleAddPaste = async () => {
    if (!pasteBody.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const id = await ensureSetId();
      await docsBridge.addInlineNote(id, pasteTitle.trim() || 'note.txt', pasteBody);
      setPasteTitle('');
      setPasteBody('');
      setPasteOpen(false);
      await refresh(id);
    } catch (cause) {
      setErrorMsg(strings.skipReasons[noteFailure(cause)]);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDoc = async (doc: ContextDocumentRecord) => {
    await docsBridge.toggleDocument(doc.id, !doc.enabled);
    await refresh(selectedSetId);
  };

  const handleDeleteDoc = async (doc: ContextDocumentRecord) => {
    await docsBridge.deleteDocument(doc.id);
    await refresh(selectedSetId);
  };

  const usedPercent = Math.min(100, Math.round((stats.totalBytes / Math.max(1, stats.maxBytes)) * 100));
  const showConfirmBanner =
    Boolean(settings.provider) &&
    gate === 'active' &&
    (pendingConfirmSetId !== null || (isSelectedActive && activation?.needsConfirm === true));
  const confirmTargetSetId = pendingConfirmSetId ?? activation?.setId ?? selectedSetId;

  return (
    <div data-sf-context-docs-section="true" className="flex min-w-0 flex-col gap-2.5 p-3.5 text-[12.5px]">
      <p className="text-[11.5px] leading-snug text-[var(--sf-text-muted)]">{strings.policyNote}</p>

      {/* Set selector & CRUD controls */}
      {sets.length > 0 && !creatingSet && !renamingSet && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <select
            aria-label={strings.setLabel}
            data-sf-docs-set-select="true"
            value={selectedSetId}
            onChange={(e) => void handleSelectSet(e.target.value)}
            style={FIELD_STYLE}
            className="sf-field-focus h-8 min-w-[160px] flex-1 rounded-lg border px-2 text-[12px] font-medium text-[var(--sf-text-strong)] focus:outline-none"
          >
            {sets.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {activation?.setId === s.id ? ` (${activation.enabled ? strings.statusActive : strings.statusPaused})` : ''}
              </option>
            ))}
          </select>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-sf-docs-new-set="true"
              title={strings.newSetButton}
              aria-label={strings.newSetButton}
              onClick={() => {
                setCreatingSet(true);
                setSetNameDraft('');
              }}
              style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11.5px] font-medium text-[var(--sf-text-strong)] hover:bg-[var(--sf-bg-hover)]"
            >
              <PlusIcon size={12} />
              <span>{strings.newSetButton}</span>
            </button>
            {selectedSet && (
              <>
                <button
                  type="button"
                  title={strings.renameSetButton}
                  aria-label={strings.renameSetButton}
                  onClick={() => {
                    setRenamingSet(true);
                    setSetNameDraft(selectedSet.name);
                  }}
                  style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
                  className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border text-[var(--sf-text-muted)] hover:text-[var(--sf-text-strong)]"
                >
                  <PencilIcon />
                </button>
                <button
                  type="button"
                  title={strings.deleteSetButton}
                  aria-label={strings.deleteSetButton}
                  onClick={() => setConfirmDeleteSet(true)}
                  style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
                  className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border text-[var(--sf-text-muted)] hover:text-[var(--sf-err)]"
                >
                  <TrashIcon />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Empty library state */}
      {sets.length === 0 && !creatingSet && (
        <div
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
          className="flex flex-col gap-2 rounded-lg border border-dashed p-3"
        >
          <p className="text-[12px] leading-snug text-[var(--sf-text-muted)]">{strings.noSetsHint}</p>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              data-sf-docs-new-set="true"
              onClick={() => {
                setCreatingSet(true);
                setSetNameDraft('');
              }}
              className="sf-btn-primary inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-[11.5px] font-medium"
            >
              <PlusIcon size={12} />
              <span>{strings.newSetButton}</span>
            </button>
          </div>
        </div>
      )}

      {/* Inline Create / Rename set form */}
      {(creatingSet || renamingSet) && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <input
            type="text"
            maxLength={80}
            data-sf-docs-set-name-input="true"
            value={setNameDraft}
            placeholder={strings.newSetPlaceholder}
            onChange={(e) => setSetNameDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void (creatingSet ? handleCreateSet() : handleRenameSet());
              } else if (e.key === 'Escape') {
                setCreatingSet(false);
                setRenamingSet(false);
              }
            }}
            style={FIELD_STYLE}
            className={`${FIELD_CLASS} h-8 min-w-0 flex-1`}
            autoFocus
          />
          <button
            type="button"
            data-sf-docs-set-save="true"
            disabled={!setNameDraft.trim() || busy}
            onClick={() => void (creatingSet ? handleCreateSet() : handleRenameSet())}
            className="sf-btn-primary h-8 shrink-0 cursor-pointer rounded-lg px-2.5 text-[11.5px] font-medium disabled:opacity-50"
          >
            {creatingSet ? strings.createSetButton : strings.saveNameButton}
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingSet(false);
              setRenamingSet(false);
            }}
            style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
            className="h-8 shrink-0 cursor-pointer rounded-lg border px-2 text-[11.5px] text-[var(--sf-text-muted)]"
          >
            {strings.cancelButton}
          </button>
        </div>
      )}

      {/* Inline delete set confirmation */}
      {confirmDeleteSet && selectedSet && (
        <div
          role="alertdialog"
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-err)' }}
          className="flex flex-col gap-2 rounded-lg border p-2.5"
        >
          <p className="text-[12px] text-[var(--sf-text-strong)]">{strings.deleteSetConfirm(selectedSet.name)}</p>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setConfirmDeleteSet(false)}
              style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
              className="h-7 cursor-pointer rounded-md border px-2.5 text-[11.5px] text-[var(--sf-text-strong)]"
            >
              {strings.cancelButton}
            </button>
            <button
              type="button"
              data-sf-docs-confirm-delete-set="true"
              disabled={busy}
              onClick={() => void handleDeleteSet()}
              style={{ backgroundColor: 'var(--sf-err)', color: 'var(--sf-on-err)' }}
              className="h-7 cursor-pointer rounded-md px-2.5 text-[11.5px] font-semibold disabled:cursor-default disabled:opacity-50"
            >
              {strings.deleteButton}
            </button>
          </div>
        </div>
      )}

      {/* Upload & paste toolbar */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        <button
          type="button"
          data-sf-docs-add-files="true"
          onClick={() => void handleOpenUpload('files')}
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
          className="inline-flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium text-[var(--sf-text-strong)] hover:bg-[var(--sf-bg-hover)]"
        >
          <FileTextIcon size={12} className="shrink-0" />
          <span className="truncate">{strings.addFilesButton}</span>
        </button>
        <button
          type="button"
          data-sf-docs-add-folder="true"
          onClick={() => void handleOpenUpload('folder')}
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
          className="inline-flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium text-[var(--sf-text-strong)] hover:bg-[var(--sf-bg-hover)]"
        >
          <FolderIcon size={12} className="shrink-0" />
          <span className="truncate">{strings.addFolderZipButton}</span>
        </button>
        <button
          type="button"
          data-sf-docs-paste-toggle="true"
          onClick={() => setPasteOpen((prev) => !prev)}
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
          className="col-span-2 inline-flex h-8 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 text-[11.5px] font-medium text-[var(--sf-text-strong)] hover:bg-[var(--sf-bg-hover)] sm:col-span-1"
        >
          <PlusIcon size={12} className="shrink-0" />
          <span className="truncate">{strings.pasteButton}</span>
        </button>
      </div>

      {/* Inline paste drawer (works without leaving popup) */}
      {pasteOpen && (
        <div
          data-sf-docs-paste-drawer="true"
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
          className="flex flex-col gap-2 rounded-lg border p-2.5"
        >
          <input
            type="text"
            maxLength={120}
            data-sf-docs-paste-title="true"
            value={pasteTitle}
            placeholder={strings.pasteTitlePlaceholder}
            onChange={(e) => setPasteTitle(e.target.value)}
            style={FIELD_STYLE}
            className="sf-field-focus h-7 w-full rounded-md border px-2 text-[12px] text-[var(--sf-text-strong)] focus:outline-none"
          />
          <textarea
            rows={4}
            data-sf-docs-paste-body="true"
            value={pasteBody}
            placeholder={strings.pasteBodyPlaceholder}
            onChange={(e) => setPasteBody(e.target.value)}
            style={FIELD_STYLE}
            className="sf-field-focus w-full resize-y rounded-md border p-2 font-mono text-[11.5px] text-[var(--sf-text-strong)] focus:outline-none"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setPasteOpen(false)}
              style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
              className="h-7 cursor-pointer rounded-md border px-2.5 text-[11.5px] text-[var(--sf-text-muted)]"
            >
              {strings.cancelButton}
            </button>
            <button
              type="button"
              data-sf-docs-paste-submit="true"
              disabled={!pasteBody.trim() || busy}
              onClick={() => void handleAddPaste()}
              className="sf-btn-primary h-7 cursor-pointer rounded-md px-2.5 text-[11.5px] font-medium disabled:opacity-50"
            >
              {strings.pasteAddButton}
            </button>
          </div>
        </div>
      )}

      {/* Live offscreen parsing/OCR progress */}
      {progress && (
        <div
          role="status"
          data-sf-docs-progress="true"
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
          className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-[11.5px]"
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
            onClick={() => void docsBridge.cancelIngest(progress.jobId)}
            style={{ color: 'var(--sf-err)' }}
            className="shrink-0 cursor-pointer text-[11px] font-medium hover:underline"
          >
            {strings.cancelButton}
          </button>
        </div>
      )}

      {/* Skipped files report with expandable reasons */}
      {lastSkipped.length > 0 && (
        <div
          data-sf-docs-skipped="true"
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
          className="flex flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-[11.5px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--sf-warn)]">
              <AlertIcon size={12} className="shrink-0" />
              <span className="truncate font-medium">{strings.skippedCount(lastSkipped.length)}</span>
            </span>
            <button
              type="button"
              onClick={() => setShowSkipReasons((prev) => !prev)}
              style={{ color: 'var(--sf-accent)' }}
              className="shrink-0 cursor-pointer text-[11px] font-medium hover:underline"
            >
              {showSkipReasons ? strings.hideReasons : strings.showReasons}
            </button>
          </div>
          {showSkipReasons && (
            <ul className="sf-scroll flex max-h-[110px] flex-col gap-1 overflow-y-auto pt-1 text-[11px] text-[var(--sf-text-muted)]">
              {lastSkipped.map((item, idx) => (
                <li key={`${item.name}-${idx}`} className="flex flex-col">
                  <span className="truncate font-mono text-[var(--sf-text-strong)]" title={item.name}>
                    {item.name}
                  </span>
                  <span>
                    {item.detail === 'legacy-doc' || item.detail === 'legacy-ppt'
                      ? strings.legacyDocHint
                      : strings.skipReasons[item.reason]}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Inline first-use / connection-switch confirmation */}
      {showConfirmBanner && settings.provider && (
        <div
          data-sf-docs-confirm-card="true"
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-accent)' }}
          className="flex flex-col gap-2 rounded-lg border p-2.5"
        >
          {activation?.needsConfirm && (
            <p className="text-[11.5px] font-medium" style={{ color: 'var(--sf-warn)' }}>
              {strings.pausedSwitchedHint}
            </p>
          )}
          <p className="text-[12px] leading-snug text-[var(--sf-text-strong)]">
            {formatConfirmMessage(settings.provider, strings)}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a
              href={privacyPolicyUrl(settings.language)}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: 'var(--sf-accent)' }}
              className="text-[11px] underline-offset-2 hover:underline"
            >
              {strings.privacyLinkLabel}
            </a>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                data-sf-docs-confirm-cancel="true"
                onClick={() => {
                  setPendingConfirmSetId(null);
                  if (activation?.needsConfirm) void handleDeactivate();
                }}
                style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
                className="h-7 cursor-pointer rounded-md border px-2 text-[11.5px] text-[var(--sf-text-muted)]"
              >
                {strings.keepOffButton}
              </button>
              <button
                type="button"
                data-sf-docs-confirm-accept="true"
                disabled={busy}
                onClick={() =>
                  void handleActivate(
                    confirmTargetSetId,
                    settings.provider ? connectionIdentity(settings.provider) : undefined,
                  )
                }
                className="sf-btn-primary h-7 cursor-pointer rounded-md px-2.5 text-[11.5px] font-medium"
              >
                {activation?.needsConfirm ? strings.confirmResumeButton : strings.confirmButton}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Activation bar for selected set */}
      {selectedSet && !showConfirmBanner && (
        <div
          data-sf-docs-activation-bar="true"
          style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-border)' }}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              aria-hidden="true"
              style={{
                backgroundColor:
                  isSelectedActive && activation?.enabled
                    ? 'var(--sf-ok)'
                    : isSelectedActive
                      ? 'var(--sf-warn)'
                      : 'var(--sf-text-faint)',
              }}
              className="h-2 w-2 shrink-0 rounded-full"
            />
            <span className="truncate text-[11.5px] font-medium text-[var(--sf-text-strong)]">
              {isSelectedActive
                ? activation?.enabled
                  ? `${strings.statusActive} · ${strings.formatDocCount(enabledDocs.length)}`
                  : strings.statusPaused
                : `${strings.offOption} · ${strings.formatDocCount(enabledDocs.length)}`}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {isSelectedActive ? (
              <>
                <button
                  type="button"
                  data-sf-docs-pause-toggle="true"
                  disabled={busy}
                  onClick={() => void handleToggleEnabled(!activation?.enabled)}
                  style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
                  className="h-7 cursor-pointer rounded-md border px-2 text-[11.5px] font-medium text-[var(--sf-text-strong)]"
                >
                  {activation?.enabled ? strings.pauseButton : strings.resumeButton}
                </button>
                <button
                  type="button"
                  data-sf-docs-deactivate="true"
                  disabled={busy}
                  onClick={() => void handleDeactivate()}
                  style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
                  className="h-7 cursor-pointer rounded-md border px-2 text-[11.5px] text-[var(--sf-text-muted)]"
                >
                  {strings.turnOffButton}
                </button>
              </>
            ) : (
              <button
                type="button"
                data-sf-docs-activate="true"
                disabled={busy || enabledDocs.length === 0 || gate !== 'active'}
                title={
                  gate === 'no-connection'
                    ? strings.noConnectionHint
                    : gate === 'consent-required'
                      ? strings.needsConsentHint
                      : undefined
                }
                onClick={() => void handleActivate(selectedSet.id)}
                className="sf-btn-primary h-7 cursor-pointer rounded-md px-2.5 text-[11.5px] font-medium disabled:cursor-not-allowed disabled:opacity-50"
              >
                {strings.useSetButton}
              </button>
            )}
          </div>
        </div>
      )}

      {errorMsg && (
        <p role="alert" className="text-[11.5px]" style={{ color: 'var(--sf-err)' }}>
          {errorMsg}
        </p>
      )}

      {/* Document list */}
      {selectedSet && docs.length > 6 && (
        <div className="relative flex items-center">
          <span className="pointer-events-none absolute left-2.5 text-[var(--sf-text-faint)]">
            <SearchIcon size={12} />
          </span>
          <input
            type="search"
            value={filterQuery}
            placeholder={strings.searchPlaceholder}
            onChange={(e) => setFilterQuery(e.target.value)}
            style={FIELD_STYLE}
            className="sf-field-focus h-7 w-full rounded-md border pr-2 pl-7 text-[11.5px] text-[var(--sf-text-strong)] focus:outline-none"
          />
        </div>
      )}

      {selectedSet && docs.length === 0 && (
        <p className="py-1 text-[11.5px] text-[var(--sf-text-muted)]">{strings.emptySetHint}</p>
      )}

      {selectedSet && filteredDocs.length > 0 && (
        <ul
          data-sf-docs-list="true"
          style={{ borderColor: 'var(--sf-border)' }}
          className="sf-scroll flex max-h-[200px] flex-col divide-y divide-[var(--sf-border-subtle)] overflow-y-auto rounded-lg border"
        >
          {filteredDocs.some((doc) => doc.warnings?.includes('secrets-redacted')) && (
            <li className="px-2 py-1 text-[11px] text-[var(--sf-warn)]">{strings.removedSecrets}</li>
          )}
          {filteredDocs.map((doc) => (
            <li
              key={doc.id}
              data-sf-doc-row="true"
              className="flex min-w-0 items-center gap-2 px-2 py-1.5 text-[11.5px]"
            >
              <input
                type="checkbox"
                aria-label={strings.toggleDocLabel(doc.title)}
                checked={doc.enabled}
                onChange={() => void handleToggleDoc(doc)}
                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--sf-accent)]"
              />
              <span
                style={{ backgroundColor: 'var(--sf-bg-subtle)', color: 'var(--sf-text-muted)' }}
                className="shrink-0 rounded px-1 py-0.5 font-mono text-[9.5px] font-semibold"
              >
                {docKindBadge(doc)}
              </span>
              <span
                title={doc.title}
                data-sf-doc-title="true"
                className={`flex min-w-0 flex-1 ${
                  doc.enabled ? 'text-[var(--sf-text-strong)]' : 'text-[var(--sf-text-faint)] line-through'
                }`}
              >
                {/* Shorten the folder path first so files in the same folder stay distinguishable. */}
                {doc.title.includes('/') && (
                  <span className="min-w-0 truncate">{doc.title.slice(0, doc.title.lastIndexOf('/') + 1)}</span>
                )}
                <span className="max-w-full shrink-0 truncate">{doc.title.slice(doc.title.lastIndexOf('/') + 1)}</span>
              </span>
              {doc.truncated && (
                <span
                  title={strings.truncatedBadge}
                  style={{ color: 'var(--sf-warn)' }}
                  className="shrink-0 text-[10px] font-medium"
                >
                  {doc.ocrPages ? strings.ocrBadge(doc.ocrPages) : strings.truncatedBadge}
                </span>
              )}
              <span className="shrink-0 tabular-nums text-[10.5px] text-[var(--sf-text-faint)]">
                {strings.formatTokensShort(doc.approxTokens)}
              </span>
              <button
                type="button"
                aria-label={strings.removeDocLabel(doc.title)}
                onClick={() => void handleDeleteDoc(doc)}
                className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-[var(--sf-text-faint)] hover:text-[var(--sf-err)]"
              >
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Storage meter & Delete all footer */}
      <div
        style={{ borderColor: 'var(--sf-border-subtle)' }}
        className="flex flex-col gap-1.5 border-t pt-2 text-[11px] text-[var(--sf-text-muted)]"
      >
        <span>{strings.parsedLocallyNote}</span>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <div
              style={{ backgroundColor: 'var(--sf-bg-subtle)' }}
              className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full"
            >
              <div
                style={{
                  width: `${stats.totalBytes > 0 ? Math.max(4, usedPercent) : 0}%`,
                  backgroundColor: usedPercent > 85 ? 'var(--sf-warn)' : 'var(--sf-accent)',
                }}
                className="h-full rounded-full"
              />
            </div>
            <span data-sf-docs-storage-text="true" className="whitespace-nowrap tabular-nums">
              {strings.formatStorageUsed(formatUsedMb(stats.totalBytes), formatMaxMb(stats.maxBytes))}
            </span>
          </div>
          {sets.length > 0 && !confirmDeleteAll && (
            <button
              type="button"
              data-sf-docs-delete-all="true"
              onClick={() => setConfirmDeleteAll(true)}
              style={{ color: 'var(--sf-err)' }}
              className="shrink-0 cursor-pointer font-medium hover:underline"
            >
              {strings.deleteAllButton}
            </button>
          )}
        </div>
        {confirmDeleteAll && (
          <div
            role="alertdialog"
            style={{ backgroundColor: 'var(--sf-bg-subtle)', borderColor: 'var(--sf-err)' }}
            className="flex flex-col gap-1.5 rounded-lg border p-2"
          >
            <p className="text-[11.5px] text-[var(--sf-text-strong)]">{strings.deleteAllConfirm}</p>
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(false)}
                style={{ backgroundColor: 'var(--sf-surface)', borderColor: 'var(--sf-border)' }}
                className="h-6 cursor-pointer rounded border px-2 text-[11px] text-[var(--sf-text-strong)]"
              >
                {strings.cancelButton}
              </button>
              <button
                type="button"
                data-sf-docs-confirm-delete-all="true"
                disabled={busy}
                onClick={() => void handleDeleteAll()}
                style={{ backgroundColor: 'var(--sf-err)', color: 'var(--sf-on-err)' }}
                className="h-6 cursor-pointer rounded px-2 text-[11px] font-semibold disabled:cursor-default disabled:opacity-50"
              >
                {strings.deleteButton}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
