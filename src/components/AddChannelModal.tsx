import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Check, FileUp, Globe, Loader2, Plus, X } from 'lucide-react';
import {
  QUICK_PRESETS,
  createChannelFromUrl,
  detectChannelProfile,
  normalizeAndValidateUrl,
  normalizeChannelCompareKey,
  parseUploadedUrlsText,
  type AiChannel,
  type ChannelMode,
} from '../lib/channels';

interface AddChannelModalProps {
  isOpen: boolean;
  initialTab?: 'single' | 'upload';
  existingChannels: AiChannel[];
  onClose: () => void;
  onAddChannels: (channels: AiChannel[]) => void;
}

interface ProbeResponse {
  reachable: boolean;
  iframeAllowed: boolean;
  httpStatus?: number;
  title?: string;
  note: string;
}

const INTERSTITIAL_TITLE_REGEX =
  /just a moment|attention required|access denied|security check|cloudflare|enable cookies|403|404/i;

export function AddChannelModal({
  isOpen,
  initialTab = 'single',
  existingChannels,
  onClose,
  onAddChannels,
}: AddChannelModalProps) {
  const [tab, setTab] = useState<'single' | 'upload'>(initialTab);
  const [urlInput, setUrlInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [modeOverride, setModeOverride] = useState<ChannelMode>('browser-bridge');
  const [error, setError] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [probeReport, setProbeReport] = useState<ProbeResponse | null>(null);

  const [bulkText, setBulkText] = useState('');
  const [bulkFeedback, setBulkFeedback] = useState<string | null>(null);

  const probeAbortRef = useRef<AbortController | null>(null);
  const probeSeqRef = useRef(0);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
      setError(null);
      setBulkFeedback(null);
      setProbeReport(null);
    } else {
      probeAbortRef.current?.abort();
      probeAbortRef.current = null;
      probeSeqRef.current += 1;
      setProbing(false);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    return () => {
      probeAbortRef.current?.abort();
    };
  }, []);

  if (!isOpen) {
    return null;
  }

  const existingKeys = new Set(
    existingChannels.map((c) => normalizeChannelCompareKey(c.url)),
  );

  const validationPreview = urlInput.trim()
    ? normalizeAndValidateUrl(urlInput)
    : null;
  const detectedPreview =
    validationPreview && validationPreview.ok
      ? detectChannelProfile(validationPreview.url)
      : null;

  const handleTestUrl = async () => {
    setError(null);
    setProbeReport(null);

    const validated = normalizeAndValidateUrl(urlInput);
    if (!validated.ok) {
      setError(validated.error);
      return;
    }

    probeAbortRef.current?.abort();
    const controller = new AbortController();
    probeAbortRef.current = controller;
    const seq = ++probeSeqRef.current;

    setProbing(true);
    try {
      const res = await fetch('/api/probe-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: validated.url }),
        signal: controller.signal,
      });
      const data = (await res.json()) as ProbeResponse & { error?: string };
      if (controller.signal.aborted || seq !== probeSeqRef.current) {
        return;
      }
      if (!res.ok) {
        setError(data.error || 'Could not inspect URL.');
      } else {
        setProbeReport(data);
        if (data.iframeAllowed) {
          setModeOverride('embedded-frame');
        } else {
          setModeOverride('browser-bridge');
        }
        if (
          !nameInput.trim() &&
          data.title &&
          !INTERSTITIAL_TITLE_REGEX.test(data.title)
        ) {
          setNameInput(data.title.slice(0, 32));
        }
      }
    } catch (err) {
      if (controller.signal.aborted || seq !== probeSeqRef.current) {
        return;
      }
      setError(
        err instanceof Error ? err.message : 'Unable to reach URL probe endpoint.',
      );
    } finally {
      if (seq === probeSeqRef.current) {
        setProbing(false);
      }
    }
  };

  const handleAddSingle = (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const created = createChannelFromUrl(urlInput, nameInput, modeOverride);
    if (!created.ok) {
      setError(created.error);
      return;
    }

    const compareKey = normalizeChannelCompareKey(created.channel.url);
    if (existingKeys.has(compareKey)) {
      setError(`${created.channel.name} (${created.channel.hostname}) is already in your list.`);
      return;
    }

    onAddChannels([created.channel]);
    setUrlInput('');
    setNameInput('');
    setProbeReport(null);
    onClose();
  };

  const handleQuickAdd = (preset: { name: string; url: string }) => {
    const compareKey = normalizeChannelCompareKey(preset.url);
    if (existingKeys.has(compareKey)) {
      return;
    }
    const created = createChannelFromUrl(preset.url, preset.name, 'browser-bridge');
    if (created.ok) {
      onAddChannels([created.channel]);
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setBulkText(text);
      setBulkFeedback(null);
      setError(null);
    } catch {
      setError('Could not read the selected file.');
    }
  };

  const handleImportBulk = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBulkFeedback(null);

    const parsed = parseUploadedUrlsText(bulkText);
    if (parsed.entries.length === 0) {
      setError(
        'No valid http(s) URLs found. Paste one URL per line or upload a .txt, .csv, or .json file.',
      );
      return;
    }

    const seenBatch = new Set<string>();
    const newChannels: AiChannel[] = [];
    for (const entry of parsed.entries) {
      const compareKey = normalizeChannelCompareKey(entry.url);
      if (existingKeys.has(compareKey) || seenBatch.has(compareKey)) {
        continue;
      }
      seenBatch.add(compareKey);
      const created = createChannelFromUrl(entry.url, entry.name);
      if (created.ok) {
        newChannels.push(created.channel);
      }
    }

    if (newChannels.length === 0) {
      setBulkFeedback('All uploaded URLs are already connected in your workspace.');
      return;
    }

    onAddChannels(newChannels);
    setBulkText('');
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-channel-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-[#1a1d24]"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div>
            <h2
              id="add-channel-modal-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-slate-100"
            >
              Add AI Website URL
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Connect a single AI website or upload a list of URLs (.txt, .csv, .json).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="border-b border-slate-200 px-5 dark:border-slate-800">
          <div className="flex gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => {
                setTab('single');
                setError(null);
              }}
              className={`border-b-2 py-2.5 transition-colors whitespace-nowrap ${
                tab === 'single'
                  ? 'border-blue-600 text-slate-900 font-semibold dark:border-blue-400 dark:text-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Single URL
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('upload');
                setError(null);
              }}
              className={`border-b-2 py-2.5 transition-colors whitespace-nowrap ${
                tab === 'upload'
                  ? 'border-blue-600 text-slate-900 font-semibold dark:border-blue-400 dark:text-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Upload URLs File / Bulk Paste
            </button>
          </div>
        </div>

        <div className="p-5">
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {error}
            </div>
          )}

          {tab === 'single' ? (
            <div className="space-y-5">
              <form onSubmit={handleAddSingle} className="space-y-4">
                <div>
                  <label
                    htmlFor="single-ai-url"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    AI Website URL
                  </label>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      id="single-ai-url"
                      type="text"
                      value={urlInput}
                      onChange={(e) => {
                        setUrlInput(e.target.value);
                        setProbeReport(null);
                        setError(null);
                      }}
                      placeholder="https://www.meta.ai or https://chatgpt.com"
                      className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#111317] dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500"
                    />
                    <button
                      type="button"
                      onClick={handleTestUrl}
                      disabled={probing || !urlInput.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      {probing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Check Site</span>
                    </button>
                  </div>
                </div>

                {detectedPreview && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-300">
                    Detected: <strong>{detectedPreview.name}</strong> ·{' '}
                    {modeOverride === 'embedded-frame'
                      ? 'Embedded Frame (iframe)'
                      : 'Browser Connector Tab Mode'}
                  </div>
                )}

                {probeReport && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      probeReport.iframeAllowed
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300'
                    }`}
                  >
                    {probeReport.note}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="single-ai-name"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Display Name (optional)
                    </label>
                    <input
                      id="single-ai-name"
                      type="text"
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder={detectedPreview?.name || 'e.g. Meta AI'}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#111317] dark:text-slate-100 dark:focus:border-blue-500"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="single-ai-mode"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Connection Mode
                    </label>
                    <select
                      id="single-ai-mode"
                      value={modeOverride}
                      onChange={(e) => setModeOverride(e.target.value as ChannelMode)}
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#111317] dark:text-slate-100 dark:focus:border-blue-500"
                    >
                      <option value="browser-bridge">Browser Tab (Recommended)</option>
                      <option value="embedded-frame">Embedded Frame (iframe)</option>
                    </select>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-300 dark:hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add AI Website</span>
                  </button>
                </div>
              </form>

              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Quick-Add Popular AI URLs
                </p>
                <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {QUICK_PRESETS.map((preset) => {
                    const alreadyAdded = existingKeys.has(
                      normalizeChannelCompareKey(preset.url),
                    );
                    return (
                      <button
                        key={preset.url}
                        type="button"
                        disabled={alreadyAdded}
                        onClick={() => handleQuickAdd(preset)}
                        className={`flex items-center justify-between rounded-lg border px-2.5 py-2 text-left text-xs transition-colors ${
                          alreadyAdded
                            ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-default dark:border-slate-800 dark:bg-[#111317] dark:text-slate-500'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-blue-300 hover:bg-blue-50/40 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:border-blue-600 dark:hover:bg-blue-950/30'
                        }`}
                      >
                        <span className="truncate font-medium">{preset.name}</span>
                        {alreadyAdded ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                        ) : (
                          <Plus className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <form onSubmit={handleImportBulk} className="space-y-4">
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-center dark:border-slate-700 dark:bg-[#111317]">
                <label
                  htmlFor="bulk-url-file"
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <FileUp className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <span>Choose .txt, .csv, or .json URL File</span>
                </label>
                <input
                  id="bulk-url-file"
                  type="file"
                  accept=".txt,.csv,.json,text/plain,text/csv,application/json"
                  onChange={handleFileUpload}
                  className="sr-only"
                />
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Or paste URLs directly below (one per line, CSV Name,URL, or JSON array).
                </p>
              </div>

              <div>
                <label
                  htmlFor="bulk-url-textarea"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  URLs to Import
                </label>
                <textarea
                  id="bulk-url-textarea"
                  rows={6}
                  value={bulkText}
                  onChange={(e) => {
                    setBulkText(e.target.value);
                    setError(null);
                    setBulkFeedback(null);
                  }}
                  placeholder={`https://www.meta.ai\nhttps://chatgpt.com\nhttps://claude.ai\nPerplexity,https://www.perplexity.ai`}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#111317] dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500"
                />
              </div>

              {bulkFeedback && (
                <p className="text-xs font-medium text-amber-800 dark:text-amber-300">{bulkFeedback}</p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Import AI URLs</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
