import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  HelpCircle,
  PlugZap,
  RefreshCw,
} from 'lucide-react';
import {
  DEFAULT_CHANNELS,
  type AiChannel,
  type ChannelMode,
  type ChannelResponse,
  type PromptRun,
} from './lib/channels';
import { triggerClientExtensionZipDownload } from './lib/extensionBundle';
import { TopBar, type AppView } from './components/TopBar';
import { ChannelSidebar } from './components/ChannelSidebar';
import { PromptComposer } from './components/PromptComposer';
import { ResponseCard } from './components/ResponseCard';
import { AddChannelModal } from './components/AddChannelModal';
import { ChannelDirectoryView } from './components/ChannelDirectoryView';
import { HistoryView } from './components/HistoryView';
import { HowItWorksView } from './components/HowItWorksView';

const CHANNELS_STORAGE_KEY = 'promptbridge.channels.v1';
const HISTORY_STORAGE_KEY = 'promptbridge.history.v1';
const LATEST_EXTENSION_VERSION = '1.0.8';

function loadSavedChannels(): AiChannel[] {
  try {
    const raw = localStorage.getItem(CHANNELS_STORAGE_KEY);
    if (!raw) return DEFAULT_CHANNELS;
    const parsed = JSON.parse(raw) as AiChannel[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    // Ignore storage error
  }
  return DEFAULT_CHANNELS;
}

function loadSavedHistory(): PromptRun[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PromptRun[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

interface LoadingEntry {
  runId: string;
  channelId: string;
}

export default function App() {
  const [channels, setChannels] = useState<AiChannel[]>(loadSavedChannels);
  const [history, setHistory] = useState<PromptRun[]>(loadSavedHistory);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(() => {
    const saved = loadSavedHistory();
    return saved[0]?.id ?? null;
  });

  const [activeView, setActiveView] = useState<AppView>('workspace');
  const [prompt, setPrompt] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [loadingEntries, setLoadingEntries] = useState<LoadingEntry[]>([]);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalTab, setAddModalTab] = useState<'single' | 'upload'>('single');

  const [extensionConnected, setExtensionConnected] = useState(false);
  const [extensionVersion, setExtensionVersion] = useState<string | null>(null);
  const [extensionDownloaded, setExtensionDownloaded] = useState(false);

  const ackTimersRef = useRef<Record<string, number>>({});
  const pingTimeoutRef = useRef<number | null>(null);
  const extensionConnectedRef = useRef(false);

  useEffect(() => {
    extensionConnectedRef.current = extensionConnected;
  }, [extensionConnected]);

  useEffect(() => {
    try {
      localStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(channels));
    } catch {
      // Ignore quota issues
    }
  }, [channels]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.slice(0, 25)));
    } catch {
      // Ignore quota issues
    }
  }, [history]);

  const clearAckTimerKey = useCallback((timerKey: string) => {
    const timer = ackTimersRef.current[timerKey];
    if (timer) {
      window.clearTimeout(timer);
      delete ackTimersRef.current[timerKey];
    }
  }, []);

  const clearAckTimersForRun = useCallback(
    (runId: string) => {
      const prefix = `${runId}:`;
      for (const key of Object.keys(ackTimersRef.current)) {
        if (key.startsWith(prefix)) {
          clearAckTimerKey(key);
        }
      }
    },
    [clearAckTimerKey],
  );

  const clearAllAckTimers = useCallback(() => {
    for (const key of Object.keys(ackTimersRef.current)) {
      window.clearTimeout(ackTimersRef.current[key]);
      delete ackTimersRef.current[key];
    }
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data as {
        type?: string;
        version?: string;
        runId?: string;
        error?: string;
        result?: ChannelResponse;
      };
      if (!data || typeof data !== 'object') return;

      if (data.type === 'PROMPTBRIDGE_EXTENSION_READY') {
        if (pingTimeoutRef.current) {
          window.clearTimeout(pingTimeoutRef.current);
          pingTimeoutRef.current = null;
        }
        setExtensionConnected(true);
        setExtensionVersion(data.version || '1.0.0');
        setValidationError((prev) =>
          prev && /extension|connector|refresh/i.test(prev) ? null : prev,
        );
        return;
      }

      if (data.type === 'PROMPTBRIDGE_EXTENSION_INVALIDATED') {
        clearAllAckTimers();
        if (pingTimeoutRef.current) {
          window.clearTimeout(pingTimeoutRef.current);
          pingTimeoutRef.current = null;
        }
        setExtensionConnected(false);
        setExtensionVersion(null);
        setLoadingEntries([]);
        setValidationError(
          data.error ||
            'Browser Connector extension was reloaded or updated. Click Refresh Page once to reconnect.',
        );
        return;
      }

      if (data.type === 'PROMPTBRIDGE_DISPATCH_ACK' && data.runId) {
        clearAckTimersForRun(data.runId);
        return;
      }

      if (data.type === 'PROMPTBRIDGE_DISPATCH_ERROR') {
        if (data.runId) {
          clearAckTimersForRun(data.runId);
          setLoadingEntries((prev) =>
            prev.filter((entry) => entry.runId !== data.runId),
          );
          setHistory((prev) =>
            prev.map((run) => {
              if (run.id !== data.runId) return run;
              return {
                ...run,
                results: run.results.map((item) =>
                  item.status === 'streaming'
                    ? {
                        ...item,
                        status: 'error' as const,
                        errorMessage:
                          data.error || 'Browser Connector could not reach background script.',
                      }
                    : item,
                ),
              };
            }),
          );
        }
        setValidationError(
          data.error ||
            'Could not communicate with Browser Connector extension. Try clicking Refresh Page.',
        );
        return;
      }

      if (
        (data.type === 'PROMPTBRIDGE_CHANNEL_UPDATE' ||
          data.type === 'PROMPTBRIDGE_CHANNEL_DONE') &&
        data.runId &&
        data.result
      ) {
        const incoming = data.result;
        const targetRunId = data.runId;
        clearAckTimerKey(`${targetRunId}:${incoming.channelId}`);

        setHistory((prev) =>
          prev.map((run) => {
            if (run.id !== targetRunId) return run;
            const exists = run.results.some((r) => r.channelId === incoming.channelId);
            const updatedResults = exists
              ? run.results.map((r) =>
                  r.channelId === incoming.channelId ? incoming : r,
                )
              : [...run.results, incoming];
            return { ...run, results: updatedResults };
          }),
        );

        if (data.type === 'PROMPTBRIDGE_CHANNEL_DONE') {
          setLoadingEntries((prev) =>
            prev.filter(
              (entry) =>
                !(
                  entry.runId === targetRunId &&
                  entry.channelId === incoming.channelId
                ),
            ),
          );
        }
      }
    };

    window.addEventListener('message', handleMessage);

    const sendPing = (checkDisconnect = false) => {
      if (checkDisconnect && extensionConnectedRef.current) {
        if (pingTimeoutRef.current) {
          window.clearTimeout(pingTimeoutRef.current);
        }
        pingTimeoutRef.current = window.setTimeout(() => {
          pingTimeoutRef.current = null;
          setExtensionConnected(false);
          setExtensionVersion(null);
        }, 800);
      }
      window.postMessage({ type: 'PROMPTBRIDGE_PING' }, window.location.origin);
    };

    sendPing(false);
    const t1 = window.setTimeout(() => sendPing(false), 350);
    const t2 = window.setTimeout(() => sendPing(false), 1200);
    const onFocus = () => sendPing(true);
    window.addEventListener('focus', onFocus);

    return () => {
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('focus', onFocus);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      if (pingTimeoutRef.current) {
        window.clearTimeout(pingTimeoutRef.current);
      }
      clearAllAckTimers();
    };
  }, [clearAckTimerKey, clearAckTimersForRun, clearAllAckTimers]);

  const activeChannels = useMemo(
    () => channels.filter((c) => c.enabled),
    [channels],
  );

  const activeRun = useMemo(() => {
    if (!history.length) return null;
    return history.find((run) => run.id === selectedRunId) ?? history[0];
  }, [history, selectedRunId]);

  const loadingChannelIds = useMemo(() => {
    if (!activeRun) return [];
    return loadingEntries
      .filter((entry) => entry.runId === activeRun.id)
      .map((entry) => entry.channelId);
  }, [loadingEntries, activeRun]);

  const isSendingCurrentRun = loadingChannelIds.length > 0;

  const isInsideIframe =
    typeof window !== 'undefined' && window.self !== window.top;
  const isOutdatedExtension =
    extensionConnected &&
    extensionVersion !== null &&
    extensionVersion !== LATEST_EXTENSION_VERSION;

  const openAddModal = (tab: 'single' | 'upload' = 'single') => {
    setAddModalTab(tab);
    setAddModalOpen(true);
  };

  const handleToggleChannel = (id: string) => {
    setChannels((prev) =>
      prev.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c)),
    );
  };

  const handleRemoveChannel = (id: string) => {
    setChannels((prev) => prev.filter((c) => c.id !== id));
  };

  const handleChangeChannelMode = (id: string, mode: ChannelMode) => {
    setChannels((prev) =>
      prev.map((c) => (c.id === id ? { ...c, mode } : c)),
    );
  };

  const handleAddChannels = (newOnes: AiChannel[]) => {
    setChannels((prev) => [...prev, ...newOnes]);
    setValidationError(null);
  };

  const scheduleDispatchAckCheck = (runId: string, list: AiChannel[]) => {
    for (const ch of list) {
      const timerKey = `${runId}:${ch.id}`;
      clearAckTimerKey(timerKey);
      ackTimersRef.current[timerKey] = window.setTimeout(() => {
        delete ackTimersRef.current[timerKey];
        setLoadingEntries((prev) =>
          prev.filter(
            (entry) => !(entry.runId === runId && entry.channelId === ch.id),
          ),
        );
        setValidationError(
          'Browser Connector did not acknowledge dispatch. If you updated the extension, click Refresh Page once to reconnect.',
        );
        setHistory((prev) =>
          prev.map((run) => {
            if (run.id !== runId) return run;
            return {
              ...run,
              results: run.results.map((item) =>
                item.channelId === ch.id && item.status === 'streaming'
                  ? {
                      ...item,
                      status: 'error' as const,
                      errorMessage:
                        'Browser Connector did not respond in time. Refresh this page once and click Retry Send.',
                    }
                  : item,
              ),
            };
          }),
        );
      }, 2200);
    }
  };

  const dispatchViaExtension = (
    runId: string,
    cleanPrompt: string,
    targetChannels: AiChannel[],
  ) => {
    setLoadingEntries((prev) => {
      const filtered = prev.filter(
        (entry) =>
          !(
            entry.runId === runId &&
            targetChannels.some((c) => c.id === entry.channelId)
          ),
      );
      return [
        ...filtered,
        ...targetChannels.map((c) => ({ runId, channelId: c.id })),
      ];
    });
    scheduleDispatchAckCheck(runId, targetChannels);
    window.postMessage(
      {
        type: 'PROMPTBRIDGE_DISPATCH',
        runId,
        prompt: cleanPrompt,
        channels: targetChannels.map((c) => ({
          id: c.id,
          name: c.name,
          url: c.url,
          provider: c.provider,
        })),
      },
      window.location.origin,
    );
  };

  const handleBroadcast = () => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      setValidationError('Please type a prompt before sending.');
      return;
    }
    if (activeChannels.length === 0) {
      setValidationError('Enable or add at least one AI URL first.');
      return;
    }
    setValidationError(null);

    const pendingRunIds = Array.from(
      new Set(loadingEntries.map((entry) => entry.runId)),
    );
    if (pendingRunIds.length > 0) {
      for (const oldRunId of pendingRunIds) {
        clearAckTimersForRun(oldRunId);
        window.postMessage(
          { type: 'PROMPTBRIDGE_CANCEL_RUN', runId: oldRunId },
          window.location.origin,
        );
      }
      setLoadingEntries([]);
      setHistory((prev) =>
        prev.map((run) => {
          if (!pendingRunIds.includes(run.id)) return run;
          return {
            ...run,
            results: run.results.map((r) =>
              r.status === 'streaming'
                ? r.answer
                  ? {
                      ...r,
                      status: 'success' as const,
                      stage: 'confirmed' as const,
                      statusNote: 'Stopped early on new prompt',
                    }
                  : {
                      ...r,
                      status: 'error' as const,
                      stage: 'error' as const,
                      errorMessage: 'Cancelled when a new prompt was sent.',
                    }
                : r,
            ),
          };
        }),
      );
    }

    const runId = `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const bridgeChannels = activeChannels.filter((c) => c.mode === 'browser-bridge');

    const initialResults: ChannelResponse[] = activeChannels.map((channel) => {
      if (channel.mode === 'embedded-frame') {
        return {
          channelId: channel.id,
          channelName: channel.name,
          url: channel.url,
          provider: channel.provider,
          mode: channel.mode,
          status: 'success',
          stage: 'confirmed',
          answer: '',
          latencyMs: 0,
        };
      }
      if (extensionConnected) {
        return {
          channelId: channel.id,
          channelName: channel.name,
          url: channel.url,
          provider: channel.provider,
          mode: channel.mode,
          status: 'streaming',
          stage: 'queued',
          statusNote: 'Waiting for Browser Connector...',
          answer: '',
          latencyMs: 0,
        };
      }
      return {
        channelId: channel.id,
        channelName: channel.name,
        url: channel.url,
        provider: channel.provider,
        mode: channel.mode,
        status: 'waiting-portal',
        answer: '',
        latencyMs: 0,
      };
    });

    const newRun: PromptRun = {
      id: runId,
      prompt: trimmed,
      createdAt: Date.now(),
      results: initialResults,
    };

    setHistory((prev) => [newRun, ...prev.slice(0, 24)]);
    setSelectedRunId(runId);

    if (extensionConnected && bridgeChannels.length > 0) {
      dispatchViaExtension(runId, trimmed, bridgeChannels);
      return;
    }

    if (bridgeChannels.length > 0) {
      navigator.clipboard?.writeText(trimmed).catch(() => {});
    }
  };

  const handleRetryChannel = (channelId: string) => {
    if (!activeRun) return;
    const channel = channels.find((c) => c.id === channelId);
    if (!channel) return;
    if (!extensionConnected) {
      setValidationError(
        'Browser Connector extension is not connected yet. Install/enable it and refresh the page.',
      );
      return;
    }

    setValidationError(null);
    setHistory((prev) =>
      prev.map((run) => {
        if (run.id !== activeRun.id) return run;
        return {
          ...run,
          results: run.results.map((r) =>
            r.channelId === channelId
              ? {
                  ...r,
                  mode: 'browser-bridge',
                  status: 'streaming',
                  statusNote: `Retrying ${channel.name}...`,
                  errorMessage: undefined,
                }
              : r,
          ),
        };
      }),
    );

    dispatchViaExtension(activeRun.id, activeRun.prompt, [channel]);
  };

  const handleRefreshLatestChannel = (channelId: string) => {
    if (!activeRun) return;
    const channel = channels.find((c) => c.id === channelId);
    if (!channel) return;
    if (!extensionConnected) {
      setValidationError(
        'Browser Connector extension is not connected yet. Install/enable it and refresh the page.',
      );
      return;
    }

    setValidationError(null);
    setLoadingEntries((prev) => {
      const filtered = prev.filter(
        (entry) => !(entry.runId === activeRun.id && entry.channelId === channelId),
      );
      return [...filtered, { runId: activeRun.id, channelId }];
    });
    setHistory((prev) =>
      prev.map((run) => {
        if (run.id !== activeRun.id) return run;
        return {
          ...run,
          results: run.results.map((r) =>
            r.channelId === channelId
              ? {
                  ...r,
                  status: 'streaming',
                  statusNote: `Checking latest reply in ${channel.name} tab...`,
                  errorMessage: undefined,
                }
              : r,
          ),
        };
      }),
    );

    scheduleDispatchAckCheck(activeRun.id, [channel]);
    window.postMessage(
      {
        type: 'PROMPTBRIDGE_POLL_LATEST',
        runId: activeRun.id,
        prompt: activeRun.prompt,
        channels: [
          {
            id: channel.id,
            name: channel.name,
            url: channel.url,
            provider: channel.provider,
          },
        ],
      },
      window.location.origin,
    );
  };

  const handleSwitchToBridge = (channelId: string) => {
    handleChangeChannelMode(channelId, 'browser-bridge');
    if (!activeRun) return;
    const channel = channels.find((c) => c.id === channelId);
    if (!channel) return;

    if (extensionConnected) {
      handleRetryChannel(channelId);
    } else {
      setHistory((prev) =>
        prev.map((run) => {
          if (run.id !== activeRun.id) return run;
          return {
            ...run,
            results: run.results.map((r) =>
              r.channelId === channelId
                ? {
                    ...r,
                    mode: 'browser-bridge',
                    status: 'waiting-portal',
                  }
                : r,
            ),
          };
        }),
      );
    }
  };

  const handleSaveManualAnswer = (channelId: string, answer: string) => {
    if (!activeRun) return;
    setHistory((prev) =>
      prev.map((run) => {
        if (run.id !== activeRun.id) return run;
        return {
          ...run,
          results: run.results.map((r) =>
            r.channelId === channelId
              ? {
                  ...r,
                  status: 'success',
                  answer,
                  errorMessage: undefined,
                }
              : r,
          ),
        };
      }),
    );
  };

  const handleDownloadExtension = () => {
    triggerClientExtensionZipDownload();
    setExtensionDownloaded(true);
  };

  const handleRefreshPage = () => {
    window.location.reload();
  };

  const showExtensionBanner =
    activeChannels.some((c) => c.mode === 'browser-bridge') && !extensionConnected;

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans text-slate-900">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenAddModal={() => openAddModal('single')}
      />

      {activeView === 'workspace' && (
        <div className="mx-auto flex max-w-[1440px] flex-col lg:flex-row">
          <ChannelSidebar
            channels={channels}
            history={history}
            selectedRunId={activeRun?.id ?? null}
            onToggleChannel={handleToggleChannel}
            onRemoveChannel={handleRemoveChannel}
            onOpenAddModal={openAddModal}
            onSelectRun={(runId) => {
              setSelectedRunId(runId);
              setActiveView('workspace');
            }}
          />

          <main className="min-w-0 flex-1 space-y-5 p-4 sm:p-6">
            {isInsideIframe && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 text-xs text-blue-950">
                <p className="min-w-0 flex-1">
                  <strong>Recommended:</strong> Open PromptBridge in its own full browser tab so Browser Connector extension messaging is never blocked by preview frames.
                </p>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Full Browser Tab</span>
                </a>
              </div>
            )}

            {showExtensionBanner ? (
              <section
                aria-label="Browser Connector setup"
                className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3">
                  <PlugZap
                    className="mt-0.5 h-5 w-5 shrink-0 text-blue-600"
                    aria-hidden="true"
                  />
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Connect Your Open AI Tabs (Zero API Keys)
                    </h2>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                      Install the Chrome/Edge Browser Connector extension (v{LATEST_EXTENSION_VERSION}) so PromptBridge automatically types your prompt into Meta AI, ChatGPT, Claude AI, and Gemini and brings every reply, image, video, file, and preview right back here.
                    </p>
                    {extensionDownloaded && (
                      <p className="mt-1.5 text-xs font-medium text-blue-700">
                        Downloaded promptbridge-extension.zip — extract it, open chrome://extensions, enable Developer mode, click Load unpacked, then refresh this page.
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadExtension}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download Connector ZIP</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('guide')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Setup Guide</span>
                  </button>
                </div>
              </section>
            ) : isOutdatedExtension ? (
              <section
                aria-label="Extension update available"
                className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="text-xs text-amber-950">
                  <p className="font-semibold">
                    Browser Connector update ready: v{LATEST_EXTENSION_VERSION} (running v{extensionVersion})
                  </p>
                  <p className="mt-0.5 leading-relaxed">
                    Download the latest ZIP to get fixes for duplicate typing, ChatGPT reply capture, tables, files, videos, and live previews, then click Reload in chrome://extensions and Refresh Page.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadExtension}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download v{LATEST_EXTENSION_VERSION}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRefreshPage}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Refresh Page</span>
                  </button>
                </div>
              </section>
            ) : extensionConnected ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-900">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                  <span>
                    Browser Connector <span className="font-mono font-semibold">v{extensionVersion}</span> connected · Prompts route directly to your active AI browser tabs.
                  </span>
                </div>
              </div>
            ) : null}

            <PromptComposer
              prompt={prompt}
              onChangePrompt={(val) => {
                setPrompt(val);
                if (validationError) setValidationError(null);
              }}
              onSubmit={handleBroadcast}
              isSending={isSendingCurrentRun}
              activeCount={activeChannels.length}
              validationError={validationError}
              onRefreshPage={handleRefreshPage}
            />

            {!activeRun ? (
              <section className="rounded-xl border border-slate-200 bg-white p-8 text-center">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Ready to Broadcast to {activeChannels.length} AI{' '}
                  {activeChannels.length === 1 ? 'Website' : 'Websites'}
                </h2>
                <p className="mx-auto mt-1.5 max-w-lg text-sm text-slate-500">
                  Write a prompt above and click Send to All. Every enabled AI URL will receive your prompt and display its formatted reply, code preview, tables, images, video, or files side by side.
                </p>
              </section>
            ) : (
              <section aria-label="AI responses" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-display text-sm font-semibold text-slate-900">
                      Prompt: <span className="font-normal text-slate-700">{activeRun.prompt}</span>
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                      {activeRun.results.filter((r) => r.status === 'success').length} of{' '}
                      {activeRun.results.length} completed ·{' '}
                      {new Date(activeRun.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  {activeRun.results.map((result) => (
                    <ResponseCard
                      key={`${activeRun.id}-${result.channelId}`}
                      result={result}
                      prompt={activeRun.prompt}
                      isLoading={loadingChannelIds.includes(result.channelId)}
                      onRetry={handleRetryChannel}
                      onRefreshLatest={handleRefreshLatestChannel}
                      onSaveManualAnswer={handleSaveManualAnswer}
                      onSwitchToBridge={handleSwitchToBridge}
                    />
                  ))}
                </div>
              </section>
            )}
          </main>
        </div>
      )}

      {activeView === 'channels' && (
        <ChannelDirectoryView
          channels={channels}
          onToggleChannel={handleToggleChannel}
          onChangeMode={handleChangeChannelMode}
          onRemoveChannel={handleRemoveChannel}
          onOpenAddModal={openAddModal}
        />
      )}

      {activeView === 'history' && (
        <HistoryView
          history={history}
          onOpenRun={(runId) => {
            setSelectedRunId(runId);
            setActiveView('workspace');
          }}
          onDeleteRun={(runId) => {
            setHistory((prev) => prev.filter((r) => r.id !== runId));
            if (selectedRunId === runId) {
              setSelectedRunId(null);
            }
          }}
          onClearAll={() => {
            setHistory([]);
            setSelectedRunId(null);
          }}
        />
      )}

      {activeView === 'guide' && (
        <HowItWorksView onGoToWorkspace={() => setActiveView('workspace')} />
      )}

      <AddChannelModal
        isOpen={addModalOpen}
        initialTab={addModalTab}
        existingChannels={channels}
        onClose={() => setAddModalOpen(false)}
        onAddChannels={handleAddChannels}
      />
    </div>
  );
}
