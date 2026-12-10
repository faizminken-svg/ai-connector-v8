import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  HelpCircle,
  LayoutList,
  Maximize2,
  Pencil,
  Pin,
  PinOff,
  PlugZap,
  RefreshCw,
  RotateCcw,
  SquarePen,
} from 'lucide-react';
import {
  DEFAULT_CHANNELS,
  type AiChannel,
  type ChannelMode,
  type ChannelResponse,
  type PromptAttachment,
  type PromptRun,
} from './lib/channels';
import {
  compactChatsForStorage,
  estimateDataUrlBytes,
  fileToPromptAttachment,
  formatFileSize,
  validateCandidateFile,
} from './lib/attachments';
import {
  DEFAULT_PROMPT_TEMPLATES,
  PROJECT_COLORS,
  appendTurnToChat,
  buildEffectivePrompt,
  createChatThread,
  createProject,
  deleteChatThread,
  deleteProjectAndUnassignChats,
  exportChatAsMarkdown,
  migrateLegacyHistoryToChats,
  moveChatToProject,
  renameChatThread,
  togglePinChatThread,
  updateProject,
  updateRunResultsInChats,
  type ChatThread,
  type KaalProject,
  type ProjectColor,
  type PromptTemplate,
} from './lib/workspaceStore';
import { triggerClientExtensionZipDownload } from './lib/extensionBundle';
import { TopBar, type AppView } from './components/TopBar';
import { ChannelSidebar } from './components/ChannelSidebar';
import { PromptComposer } from './components/PromptComposer';
import { ResponseCard } from './components/ResponseCard';
import { AddChannelModal } from './components/AddChannelModal';
import { ChannelDirectoryView } from './components/ChannelDirectoryView';
import { HistoryView } from './components/HistoryView';
import { HowItWorksView } from './components/HowItWorksView';
import { ProjectsView } from './components/ProjectsView';
import { ProjectModal } from './components/ProjectModal';
import { ProviderMark } from './components/ProviderMark';

const CHANNELS_STORAGE_KEY = 'promptbridge.channels.v1';
const LEGACY_HISTORY_STORAGE_KEY = 'promptbridge.history.v1';
const CHATS_STORAGE_KEY = 'kaal.chats.v1';
const PROJECTS_STORAGE_KEY = 'kaal.projects.v1';
const CUSTOM_TEMPLATES_STORAGE_KEY = 'kaal.templates.v1';
const THEME_STORAGE_KEY = 'kaal.theme.v1';
const LATEST_EXTENSION_VERSION = '1.0.10';

type ResponseViewMode = 'grid' | 'focus' | 'stack';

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

function loadSavedChats(): ChatThread[] {
  try {
    const raw = localStorage.getItem(CHATS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ChatThread[];
      if (Array.isArray(parsed)) {
        return parsed
          .filter((c): c is ChatThread => Boolean(c && typeof c === 'object' && typeof c.id === 'string'))
          .map((c) => ({
            ...c,
            turns: Array.isArray(c.turns) ? c.turns : [],
          }));
      }
    }
    const legacyRaw = localStorage.getItem(LEGACY_HISTORY_STORAGE_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as PromptRun[];
      if (Array.isArray(legacyParsed) && legacyParsed.length > 0) {
        return migrateLegacyHistoryToChats(legacyParsed);
      }
    }
  } catch {
    // Ignore storage error
  }
  return [];
}

function loadSavedProjects(): KaalProject[] {
  try {
    const raw = localStorage.getItem(PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as KaalProject[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadCustomTemplates(): PromptTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PromptTemplate[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadInitialTheme(): 'light' | 'dark' {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark';
    }
  } catch {
    // Ignore
  }
  return 'light';
}

interface LoadingEntry {
  runId: string;
  channelId: string;
}

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(loadInitialTheme);
  const [channels, setChannels] = useState<AiChannel[]>(loadSavedChannels);
  const [chats, setChats] = useState<ChatThread[]>(loadSavedChats);
  const [projects, setProjects] = useState<KaalProject[]>(loadSavedProjects);
  const [customTemplates, setCustomTemplates] = useState<PromptTemplate[]>(loadCustomTemplates);

  const [activeChatId, setActiveChatId] = useState<string | null>(() => {
    const saved = loadSavedChats();
    return saved[0]?.id ?? null;
  });
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [applyProjectInstructions, setApplyProjectInstructions] = useState(true);

  const [activeView, setActiveView] = useState<AppView>('workspace');
  const [responseViewMode, setResponseViewMode] = useState<ResponseViewMode>('grid');
  const [focusedChannelId, setFocusedChannelId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );

  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<PromptAttachment[]>([]);
  const [isProcessingAttachments, setIsProcessingAttachments] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [loadingEntries, setLoadingEntries] = useState<LoadingEntry[]>([]);

  const [editingHeaderTitle, setEditingHeaderTitle] = useState(false);
  const [headerTitleDraft, setHeaderTitleDraft] = useState('');
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addModalTab, setAddModalTab] = useState<'single' | 'upload'>('single');
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<KaalProject | null>(null);

  const [extensionConnected, setExtensionConnected] = useState(false);
  const [extensionVersion, setExtensionVersion] = useState<string | null>(null);
  const [extensionDownloaded, setExtensionDownloaded] = useState(false);

  const ackTimersRef = useRef<Record<string, number>>({});
  const pingTimeoutRef = useRef<number | null>(null);
  const extensionConnectedRef = useRef(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    extensionConnectedRef.current = extensionConnected;
  }, [extensionConnected]);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (!e.matches) {
        setSidebarOpen(false);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(channels));
    } catch {
      // Ignore quota issues
    }
  }, [channels]);

  useEffect(() => {
    try {
      const compacted = compactChatsForStorage(chats.slice(0, 100));
      localStorage.setItem(CHATS_STORAGE_KEY, JSON.stringify(compacted));
    } catch {
      try {
        const ultraCompact = compactChatsForStorage(chats.slice(0, 60), 1_200_000);
        localStorage.setItem(CHATS_STORAGE_KEY, JSON.stringify(ultraCompact));
      } catch {
        // Ignore storage quota issues
      }
    }
  }, [chats]);

  useEffect(() => {
    try {
      localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // Ignore quota issues
    }
  }, [projects]);

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(customTemplates));
    } catch {
      // Ignore quota issues
    }
  }, [customTemplates]);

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
          setChats((prev) =>
            updateRunResultsInChats(prev, data.runId!, (results) =>
              results.map((item) =>
                item.status === 'streaming'
                  ? {
                      ...item,
                      status: 'error' as const,
                      stage: 'error' as const,
                      errorMessage:
                        data.error || 'Browser Connector could not reach background script.',
                    }
                  : item,
              ),
            ),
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

        setChats((prev) =>
          updateRunResultsInChats(prev, targetRunId, (results) => {
            const exists = results.some((r) => r.channelId === incoming.channelId);
            return exists
              ? results.map((r) => (r.channelId === incoming.channelId ? incoming : r))
              : [...results, incoming];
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

  const activeChat = useMemo(() => {
    if (!activeChatId) return null;
    return chats.find((c) => c.id === activeChatId) ?? null;
  }, [chats, activeChatId]);

  const currentProjectId = activeChat ? activeChat.projectId : activeProjectId;

  const currentProject = useMemo(
    () =>
      currentProjectId
        ? projects.find((p) => p.id === currentProjectId) ?? null
        : null,
    [projects, currentProjectId],
  );

  const allTemplates = useMemo(
    () => [...customTemplates, ...DEFAULT_PROMPT_TEMPLATES],
    [customTemplates],
  );

  const isSendingCurrentChat = useMemo(() => {
    if (!activeChat) return false;
    const runIds = new Set(activeChat.turns.map((t) => t.id));
    return loadingEntries.some((entry) => runIds.has(entry.runId));
  }, [loadingEntries, activeChat]);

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
        setChats((prev) =>
          updateRunResultsInChats(prev, runId, (results) =>
            results.map((item) =>
              item.channelId === ch.id && item.status === 'streaming'
                ? {
                    ...item,
                    status: 'error' as const,
                    stage: 'error' as const,
                    errorMessage:
                      'Browser Connector did not respond in time. Refresh this page once and click Retry Send.',
                  }
                : item,
            ),
          ),
        );
      }, 2200);
    }
  };

  const dispatchViaExtension = (
    runId: string,
    effectivePrompt: string,
    targetChannels: AiChannel[],
    turnAttachments: PromptAttachment[] = [],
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
        prompt: effectivePrompt,
        attachments: turnAttachments
          .filter((a) => Boolean(a.dataUrl))
          .map((a) => ({
            id: a.id,
            name: a.name,
            mimeType: a.mimeType,
            size: a.size,
            kind: a.kind,
            dataUrl: a.dataUrl,
          })),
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

  const cancelPendingRuns = () => {
    const pendingRunIds = Array.from(
      new Set(loadingEntries.map((entry) => entry.runId)),
    );
    if (pendingRunIds.length === 0) return;

    for (const oldRunId of pendingRunIds) {
      clearAckTimersForRun(oldRunId);
      window.postMessage(
        { type: 'PROMPTBRIDGE_CANCEL_RUN', runId: oldRunId },
        window.location.origin,
      );
      setChats((prev) =>
        updateRunResultsInChats(prev, oldRunId, (results) =>
          results.map((r) =>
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
        ),
      );
    }
    setLoadingEntries([]);
  };

  const handleAddFiles = async (files: File[]) => {
    if (!files || files.length === 0) return;
    setValidationError(null);
    setIsProcessingAttachments(true);

    try {
      let currentCount = attachments.length;
      let currentBytes = attachments.reduce(
        (sum, att) => sum + estimateDataUrlBytes(att.dataUrl),
        0,
      );
      const nextAdded: PromptAttachment[] = [];

      for (const file of files) {
        const check = validateCandidateFile(
          { name: file.name, size: file.size, mimeType: file.type },
          currentCount,
          currentBytes,
        );
        if (!check.ok) {
          setValidationError(check.error);
          break;
        }
        const prepared = await fileToPromptAttachment(file, check.kind, check.mimeType);
        nextAdded.push(prepared);
        currentCount += 1;
        currentBytes += estimateDataUrlBytes(prepared.dataUrl);
      }

      if (nextAdded.length > 0) {
        setAttachments((prev) => [...prev, ...nextAdded]);
      }
    } catch {
      setValidationError('Could not read one of the selected files. Please try again.');
    } finally {
      setIsProcessingAttachments(false);
    }
  };

  const handleRemoveAttachment = (attachmentId: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== attachmentId));
    setValidationError(null);
  };

  const sendPromptText = (
    rawText: string,
    attachmentsOverride?: PromptAttachment[],
  ) => {
    const trimmed = rawText.trim();
    const activeAttachments = attachmentsOverride ?? attachments;
    if (!trimmed && activeAttachments.length === 0) {
      setValidationError('Type a prompt or attach an image, video, or file before sending.');
      return;
    }
    if (activeChannels.length === 0) {
      setValidationError('Enable or add at least one AI URL first.');
      return;
    }
    setValidationError(null);
    cancelPendingRuns();

    const effectivePrompt = trimmed
      ? buildEffectivePrompt(trimmed, currentProject, applyProjectInstructions)
      : '';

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

    const newTurn: PromptRun = {
      id: runId,
      prompt: trimmed,
      attachments: activeAttachments.length > 0 ? activeAttachments : undefined,
      createdAt: Date.now(),
      results: initialResults,
    };

    if (activeChat) {
      setChats((prev) => appendTurnToChat(prev, activeChat.id, newTurn));
    } else {
      const created = createChatThread(newTurn, {
        projectId: activeProjectId,
      });
      setChats((prev) => [created, ...prev]);
      setActiveChatId(created.id);
    }

    if (!attachmentsOverride) {
      setPrompt('');
      setAttachments([]);
    }
    setTimeout(() => {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, 60);

    if (extensionConnected && bridgeChannels.length > 0) {
      dispatchViaExtension(runId, effectivePrompt, bridgeChannels, activeAttachments);
      return;
    }

    if (bridgeChannels.length > 0 && effectivePrompt) {
      navigator.clipboard?.writeText(effectivePrompt).catch(() => {});
    }
  };

  const handleBroadcast = () => {
    sendPromptText(prompt);
  };

  const handleRetryChannel = (run: PromptRun, channelId: string) => {
    const channel = channels.find((c) => c.id === channelId);
    if (!channel) return;
    if (!extensionConnected) {
      setValidationError(
        'Browser Connector extension is not connected yet. Install/enable it and refresh the page.',
      );
      return;
    }

    setValidationError(null);
    setChats((prev) =>
      updateRunResultsInChats(prev, run.id, (results) =>
        results.map((r) =>
          r.channelId === channelId
            ? {
                ...r,
                mode: 'browser-bridge',
                status: 'streaming',
                stage: 'queued',
                statusNote: `Retrying ${channel.name}...`,
                errorMessage: undefined,
              }
            : r,
        ),
      ),
    );

    const effective = run.prompt.trim()
      ? buildEffectivePrompt(
          run.prompt,
          currentProject,
          applyProjectInstructions,
        )
      : '';
    dispatchViaExtension(run.id, effective, [channel], run.attachments || []);
  };

  const handleRefreshLatestChannel = (run: PromptRun, channelId: string) => {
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
        (entry) => !(entry.runId === run.id && entry.channelId === channelId),
      );
      return [...filtered, { runId: run.id, channelId }];
    });
    setChats((prev) =>
      updateRunResultsInChats(prev, run.id, (results) =>
        results.map((r) =>
          r.channelId === channelId
            ? {
                ...r,
                status: 'streaming',
                statusNote: `Checking latest reply in ${channel.name} tab...`,
                errorMessage: undefined,
              }
            : r,
        ),
      ),
    );

    scheduleDispatchAckCheck(run.id, [channel]);
    window.postMessage(
      {
        type: 'PROMPTBRIDGE_POLL_LATEST',
        runId: run.id,
        prompt: run.prompt,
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

  const handleSwitchToBridge = (run: PromptRun, channelId: string) => {
    handleChangeChannelMode(channelId, 'browser-bridge');
    const channel = channels.find((c) => c.id === channelId);
    if (!channel) return;

    if (extensionConnected) {
      handleRetryChannel(run, channelId);
    } else {
      setChats((prev) =>
        updateRunResultsInChats(prev, run.id, (results) =>
          results.map((r) =>
            r.channelId === channelId
              ? {
                  ...r,
                  mode: 'browser-bridge',
                  status: 'waiting-portal',
                }
              : r,
          ),
        ),
      );
    }
  };

  const handleSaveManualAnswer = (
    runId: string,
    channelId: string,
    answer: string,
  ) => {
    setChats((prev) =>
      updateRunResultsInChats(prev, runId, (results) =>
        results.map((r) =>
          r.channelId === channelId
            ? {
                ...r,
                status: 'success',
                stage: 'confirmed',
                answer,
                errorMessage: undefined,
              }
            : r,
        ),
      ),
    );
  };

  const handleExportChat = (chatId: string) => {
    const target = chats.find((c) => c.id === chatId);
    if (!target) return;
    const proj = target.projectId
      ? projects.find((p) => p.id === target.projectId) ?? null
      : null;
    const md = exportChatAsMarkdown(target, proj);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = target.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'kaal-chat';
    a.href = url;
    a.download = `${slug}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleCopyAllTurnReplies = async (turn: PromptRun) => {
    const text = turn.results
      .filter((r) => r.answer)
      .map((r) => `## ${r.channelName}\n${r.answer}`)
      .join('\n\n---\n\n');
    if (!text) return;
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedTurnId(turn.id);
      setTimeout(() => setCopiedTurnId(null), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleNewChat = (projectId?: string | null) => {
    setActiveChatId(null);
    if (projectId !== undefined) {
      setActiveProjectId(projectId);
    }
    setActiveView('workspace');
    setValidationError(null);
    setEditingHeaderTitle(false);
  };

  const handleDeleteChat = (chatId: string) => {
    setChats((prev) => {
      const next = deleteChatThread(prev, chatId);
      if (activeChatId === chatId) {
        setActiveChatId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const handleSaveProject = (data: {
    name: string;
    description: string;
    instructions: string;
    color: ProjectColor;
  }) => {
    if (editingProject) {
      setProjects((prev) => updateProject(prev, editingProject.id, data));
    } else {
      const created = createProject(data);
      setProjects((prev) => [created, ...prev]);
      setActiveProjectId(created.id);
    }
    setEditingProject(null);
  };

  const handleDeleteProject = (projectId: string) => {
    const res = deleteProjectAndUnassignChats(projects, chats, projectId);
    setProjects(res.projects);
    setChats(res.chats);
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
    }
  };

  const handleSaveCustomTemplate = (title: string, tplPrompt: string) => {
    const created: PromptTemplate = {
      id: `tpl_custom_${Date.now().toString(36)}`,
      title,
      category: 'Custom',
      prompt: tplPrompt,
      isCustom: true,
    };
    setCustomTemplates((prev) => [created, ...prev]);
  };

  const handleDeleteCustomTemplate = (templateId: string) => {
    setCustomTemplates((prev) => prev.filter((t) => t.id !== templateId));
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

  const projectColorMeta = currentProject
    ? PROJECT_COLORS.find((c) => c.id === currentProject.color) ?? PROJECT_COLORS[0]
    : null;

  return (
    <div className="min-h-screen bg-[#f8fafc] font-sans text-slate-900 dark:bg-[#111317] dark:text-slate-100">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenAddModal={() => openAddModal('single')}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
      />

      {activeView === 'workspace' && (
        <div className="flex min-h-[calc(100vh-3.5rem)]">
          <ChannelSidebar
            isOpen={sidebarOpen}
            onCloseMobile={() => {
              if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                setSidebarOpen(false);
              }
            }}
            channels={channels}
            chats={chats}
            projects={projects}
            activeChatId={activeChat?.id ?? null}
            activeProjectId={activeProjectId}
            extensionConnected={extensionConnected}
            extensionVersion={extensionVersion}
            onNewChat={handleNewChat}
            onSelectChat={(chatId) => {
              setActiveChatId(chatId);
              setActiveView('workspace');
              setEditingHeaderTitle(false);
            }}
            onRenameChat={(chatId, nextTitle) =>
              setChats((prev) => renameChatThread(prev, chatId, nextTitle))
            }
            onTogglePinChat={(chatId) =>
              setChats((prev) => togglePinChatThread(prev, chatId))
            }
            onMoveChatToProject={(chatId, projectId) =>
              setChats((prev) => moveChatToProject(prev, chatId, projectId))
            }
            onExportChat={handleExportChat}
            onDeleteChat={handleDeleteChat}
            onSelectProjectFilter={(projectId) => {
              setActiveProjectId(projectId);
            }}
            onOpenCreateProject={() => {
              setEditingProject(null);
              setProjectModalOpen(true);
            }}
            onEditProject={(proj) => {
              setEditingProject(proj);
              setProjectModalOpen(true);
            }}
            onToggleChannel={handleToggleChannel}
            onRemoveChannel={handleRemoveChannel}
            onOpenAddModal={openAddModal}
            onOpenGuide={() => setActiveView('guide')}
          />

          <main className="flex min-w-0 flex-1 flex-col">
            {/* Workspace Subheader */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white/80 px-4 py-2.5 dark:border-slate-800 dark:bg-[#14171e]/90 sm:px-6">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                {activeChat ? (
                  editingHeaderTitle ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (headerTitleDraft.trim()) {
                          setChats((prev) =>
                            renameChatThread(prev, activeChat.id, headerTitleDraft),
                          );
                        }
                        setEditingHeaderTitle(false);
                      }}
                      className="flex min-w-0 items-center gap-1.5"
                    >
                      <input
                        type="text"
                        value={headerTitleDraft}
                        onChange={(e) => setHeaderTitleDraft(e.target.value)}
                        aria-label="Edit active chat title"
                        autoFocus
                        className="w-64 max-w-full rounded-md border border-blue-500 bg-white px-2.5 py-1 text-sm font-semibold text-slate-900 focus:outline-none dark:bg-[#111317] dark:text-slate-100"
                      />
                      <button
                        type="submit"
                        className="inline-flex h-7 items-center rounded-md bg-blue-600 px-2.5 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingHeaderTitle(false)}
                        className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400"
                      >
                        Cancel
                      </button>
                    </form>
                  ) : (
                    <div className="flex min-w-0 items-center gap-2">
                      <h1 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {activeChat.title}
                      </h1>
                      <button
                        type="button"
                        onClick={() => {
                          setHeaderTitleDraft(activeChat.title);
                          setEditingHeaderTitle(true);
                        }}
                        aria-label="Rename current chat"
                        title="Rename chat"
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <span className="hidden text-xs text-slate-400 tabular-nums sm:inline">
                        · {activeChat.turns.length}{' '}
                        {activeChat.turns.length === 1 ? 'turn' : 'turns'}
                      </span>
                    </div>
                  )
                ) : (
                  <div className="flex items-center gap-2">
                    <h1 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      New Chat
                    </h1>
                    {currentProject && projectColorMeta && (
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span>·</span>
                        <span className={`h-2 w-2 rounded-full ${projectColorMeta.dotClass}`} />
                        <span>{currentProject.name}</span>
                      </span>
                    )}
                  </div>
                )}

                {activeChat && projects.length > 0 && (
                  <div className="hidden items-center gap-1.5 md:flex">
                    <span className="text-slate-300 dark:text-slate-700">/</span>
                    <label htmlFor="active-chat-project-select" className="sr-only">
                      Assign chat to project
                    </label>
                    <select
                      id="active-chat-project-select"
                      value={activeChat.projectId ?? ''}
                      onChange={(e) =>
                        setChats((prev) =>
                          moveChatToProject(
                            prev,
                            activeChat.id,
                            e.target.value || null,
                          ),
                        )
                      }
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200"
                    >
                      <option value="">No Project</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          Project: {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Response View Mode Switcher */}
                <div
                  role="group"
                  aria-label="Response layout mode"
                  className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-[#0c0e12]"
                >
                  <button
                    type="button"
                    onClick={() => setResponseViewMode('grid')}
                    aria-pressed={responseViewMode === 'grid'}
                    title="Side-by-side compare grid"
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      responseViewMode === 'grid'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-[#1e232e] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Grid</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setResponseViewMode('focus')}
                    aria-pressed={responseViewMode === 'focus'}
                    title="Single AI focus tabs"
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      responseViewMode === 'focus'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-[#1e232e] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Focus</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setResponseViewMode('stack')}
                    aria-pressed={responseViewMode === 'stack'}
                    title="Stacked full-width list"
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      responseViewMode === 'stack'
                        ? 'bg-white text-slate-900 shadow-2xs dark:bg-[#1e232e] dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <LayoutList className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Stack</span>
                  </button>
                </div>

                {activeChat && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setChats((prev) => togglePinChatThread(prev, activeChat.id))
                      }
                      aria-label={activeChat.pinned ? 'Unpin active chat' : 'Pin active chat'}
                      title={activeChat.pinned ? 'Unpin chat' : 'Pin chat'}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      {activeChat.pinned ? (
                        <PinOff className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                      ) : (
                        <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleExportChat(activeChat.id)}
                      aria-label="Export chat as Markdown"
                      title="Export Markdown (.md)"
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">Export</span>
                    </button>
                  </>
                )}

                {activeChat && (
                  <button
                    type="button"
                    onClick={() => handleNewChat(currentProjectId)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-900 px-2.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
                  >
                    <SquarePen className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>New</span>
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Conversation Area */}
            <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
              <div className="mx-auto max-w-[1140px] space-y-5">
                {isInsideIframe && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 text-xs text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/35 dark:text-blue-200">
                    <p className="min-w-0 flex-1">
                      <strong>Recommended:</strong> Open Kaal in its own full browser tab so Browser Connector extension messaging is never blocked by preview frames.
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
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#1a1d24] sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-start gap-3">
                      <PlugZap
                        className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400"
                        aria-hidden="true"
                      />
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Connect Your Open AI Tabs (Zero API Keys)
                        </h2>
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                          Install the Chrome/Edge Browser Connector extension (v{LATEST_EXTENSION_VERSION}) so Kaal automatically sends your prompts to Meta AI, ChatGPT, Claude AI, and Gemini and brings every reply, image, video, file, and preview right back here.
                        </p>
                        {extensionDownloaded && (
                          <p className="mt-1.5 text-xs font-medium text-blue-700 dark:text-blue-400">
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
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Setup Guide</span>
                      </button>
                    </div>
                  </section>
                ) : isOutdatedExtension ? (
                  <section
                    aria-label="Extension update available"
                    className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900/60 dark:bg-amber-950/35 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="text-xs text-amber-950 dark:text-amber-200">
                      <p className="font-semibold">
                        Browser Connector update ready: v{LATEST_EXTENSION_VERSION} (running v{extensionVersion})
                      </p>
                      <p className="mt-0.5 leading-relaxed">
                        Download the latest ZIP to get faster Meta AI reply confirmation, Meta AI generated image capture, and sending uploaded images/videos/files directly to your AI tabs, then click Reload in chrome://extensions and Refresh Page.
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
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-[#111317] dark:text-amber-200 whitespace-nowrap"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Refresh Page</span>
                      </button>
                    </div>
                  </section>
                ) : extensionConnected ? (
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      <span>
                        Browser Connector <span className="font-mono font-semibold">v{extensionVersion}</span> connected · Multi-AI tabs synced.
                      </span>
                    </div>
                  </div>
                ) : null}

                {!activeChat ? (
                  <section className="mx-auto max-w-3xl py-5 sm:py-8">
                    <div className="text-center">
                      <div className="mx-auto mb-3 inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white shadow-2xs dark:border-slate-800 dark:bg-[#1a1d24]">
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 24 24"
                          className="h-6 w-6 text-blue-600 dark:text-blue-400"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M5 4v16" />
                          <path d="M19 4l-9 8 9 8" />
                        </svg>
                      </div>
                      <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50 sm:text-3xl text-balance">
                        What can Kaal help you compare today?
                      </h2>
                      <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600 dark:text-slate-400">
                        Send one message to {activeChannels.length} active AI{' '}
                        {activeChannels.length === 1 ? 'tab' : 'tabs'} and compare formatted replies, code previews, tables, images, and files in one clean thread.
                      </p>
                    </div>

                    {currentProject && projectColorMeta && (
                      <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#1a1d24]">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <FolderOpen className="h-4 w-4 text-slate-400" aria-hidden="true" />
                            <span className={`h-2.5 w-2.5 rounded-full ${projectColorMeta.dotClass}`} />
                            <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {currentProject.name}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProject(currentProject);
                              setProjectModalOpen(true);
                            }}
                            className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
                          >
                            Edit Project
                          </button>
                        </div>
                        {currentProject.instructions && (
                          <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                            Active instructions: {currentProject.instructions}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {DEFAULT_PROMPT_TEMPLATES.slice(0, 4).map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => setPrompt(tpl.prompt)}
                          className="rounded-xl border border-slate-200 bg-white p-4 text-left transition-colors hover:border-blue-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#1a1d24] dark:hover:border-slate-700 dark:hover:bg-[#20242d]"
                        >
                          <span className="block font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {tpl.title}
                          </span>
                          <span className="mt-1 line-clamp-2 block text-xs text-slate-500 dark:text-slate-400">
                            {tpl.prompt.trim()}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                ) : (
                  <div className="space-y-8" data-testid="chat-turns-list">
                    {activeChat.turns.map((turn, turnIndex) => {
                      const turnLoadingIds = loadingEntries
                        .filter((entry) => entry.runId === turn.id)
                        .map((entry) => entry.channelId);

                      const effectiveFocusId =
                        focusedChannelId &&
                        turn.results.some((r) => r.channelId === focusedChannelId)
                          ? focusedChannelId
                          : turn.results[0]?.channelId ?? null;

                      const hasAnyAnswer = turn.results.some((r) => Boolean(r.answer));

                      return (
                        <section
                          key={turn.id}
                          aria-label={`Turn ${turnIndex + 1}`}
                          className="space-y-4"
                        >
                          {/* User Prompt Bubble (Claude/ChatGPT style) */}
                          <div className="flex flex-col items-end gap-1.5">
                            <div className="max-w-2xl space-y-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm leading-relaxed text-slate-900 shadow-2xs dark:border-slate-700/80 dark:bg-[#1f232c] dark:text-slate-100">
                              {turn.attachments && turn.attachments.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {turn.attachments.map((att) => (
                                    <div
                                      key={att.id}
                                      className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-[#14171e]"
                                    >
                                      {att.kind === 'image' && att.dataUrl ? (
                                        <div className="space-y-1 p-1.5">
                                          <img
                                            src={att.dataUrl}
                                            alt={att.name}
                                            className="max-h-44 max-w-[240px] rounded object-cover"
                                          />
                                          <p className="max-w-[220px] truncate px-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                                            {att.name}
                                          </p>
                                        </div>
                                      ) : att.kind === 'video' && att.dataUrl ? (
                                        <div className="space-y-1 p-1.5">
                                          <video
                                            src={att.dataUrl}
                                            controls
                                            className="max-h-44 max-w-[260px] rounded bg-black"
                                          />
                                          <p className="max-w-[240px] truncate px-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                                            {att.name} · {formatFileSize(att.size)}
                                          </p>
                                        </div>
                                      ) : (
                                        <div className="flex items-center gap-2 px-2.5 py-2">
                                          {att.kind === 'video' ? (
                                            <Film className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                                          ) : (
                                            <FileText className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                                          )}
                                          <div className="min-w-0">
                                            <p className="max-w-[190px] truncate text-xs font-medium text-slate-800 dark:text-slate-100">
                                              {att.name}
                                            </p>
                                            <p className="text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                                              {formatFileSize(att.size)}
                                            </p>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                              {turn.prompt && (
                                <p className="whitespace-pre-wrap break-words">{turn.prompt}</p>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                              <span>
                                Turn {turnIndex + 1} ·{' '}
                                {new Date(turn.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                              <span>·</span>
                              <span>
                                {turn.results.filter((r) => r.status === 'success').length}/
                                {turn.results.length} completed
                              </span>
                              <button
                                type="button"
                                onClick={() => sendPromptText(turn.prompt, turn.attachments)}
                                title="Resend this prompt as a new turn"
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                              >
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                <span>Resend</span>
                              </button>
                              {hasAnyAnswer && (
                                <button
                                  type="button"
                                  onClick={() => handleCopyAllTurnReplies(turn)}
                                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                                >
                                  {copiedTurnId === turn.id ? (
                                    <>
                                      <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                                      <span className="text-emerald-700 dark:text-emerald-400">Copied All</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" aria-hidden="true" />
                                      <span>Copy All</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </div>

                          {/* AI Replies */}
                          {responseViewMode === 'focus' ? (
                            <div className="space-y-3">
                              <div
                                role="tablist"
                                aria-label="Select AI response to focus"
                                className="flex flex-wrap gap-1.5"
                              >
                                {turn.results.map((res) => {
                                  const selected = res.channelId === effectiveFocusId;
                                  return (
                                    <button
                                      key={res.channelId}
                                      type="button"
                                      role="tab"
                                      aria-selected={selected}
                                      onClick={() => setFocusedChannelId(res.channelId)}
                                      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                                        selected
                                          ? 'border-blue-600 bg-blue-50 text-blue-900 dark:border-blue-500 dark:bg-blue-950/50 dark:text-white'
                                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#1a1d24] dark:text-slate-300 dark:hover:bg-[#20242d]'
                                      }`}
                                    >
                                      <ProviderMark
                                        provider={res.provider}
                                        name={res.channelName}
                                        size="sm"
                                      />
                                      <span>{res.channelName}</span>
                                    </button>
                                  );
                                })}
                              </div>

                              {turn.results
                                .filter((r) => r.channelId === effectiveFocusId)
                                .map((result) => (
                                  <ResponseCard
                                    key={`${turn.id}-${result.channelId}`}
                                    result={result}
                                    prompt={turn.prompt}
                                    isLoading={turnLoadingIds.includes(result.channelId)}
                                    onRetry={(channelId) =>
                                      handleRetryChannel(turn, channelId)
                                    }
                                    onRefreshLatest={(channelId) =>
                                      handleRefreshLatestChannel(turn, channelId)
                                    }
                                    onSaveManualAnswer={(channelId, ans) =>
                                      handleSaveManualAnswer(turn.id, channelId, ans)
                                    }
                                    onSwitchToBridge={(channelId) =>
                                      handleSwitchToBridge(turn, channelId)
                                    }
                                  />
                                ))}
                            </div>
                          ) : (
                            <div
                              className={
                                responseViewMode === 'grid'
                                  ? 'grid grid-cols-1 gap-4 xl:grid-cols-2'
                                  : 'space-y-4'
                              }
                            >
                              {turn.results.map((result) => (
                                <ResponseCard
                                  key={`${turn.id}-${result.channelId}`}
                                  result={result}
                                  prompt={turn.prompt}
                                  isLoading={turnLoadingIds.includes(result.channelId)}
                                  onRetry={(channelId) =>
                                    handleRetryChannel(turn, channelId)
                                  }
                                  onRefreshLatest={(channelId) =>
                                    handleRefreshLatestChannel(turn, channelId)
                                  }
                                  onSaveManualAnswer={(channelId, ans) =>
                                    handleSaveManualAnswer(turn.id, channelId, ans)
                                  }
                                  onSwitchToBridge={(channelId) =>
                                    handleSwitchToBridge(turn, channelId)
                                  }
                                />
                              ))}
                            </div>
                          )}
                        </section>
                      );
                    })}
                    <div ref={chatEndRef} />
                  </div>
                )}
              </div>
            </div>

            {/* Bottom-Docked Prompt Composer */}
            <div className="border-t border-slate-200/80 bg-[#f8fafc]/95 px-4 py-3 backdrop-blur-sm dark:border-slate-800/80 dark:bg-[#111317]/95 sm:px-6 lg:sticky lg:bottom-0 lg:z-20">
              <div className="mx-auto max-w-[920px]">
                <PromptComposer
                  prompt={prompt}
                  onChangePrompt={(val) => {
                    setPrompt(val);
                    if (validationError) setValidationError(null);
                  }}
                  attachments={attachments}
                  onAddFiles={handleAddFiles}
                  onRemoveAttachment={handleRemoveAttachment}
                  isProcessingAttachments={isProcessingAttachments}
                  onSubmit={handleBroadcast}
                  isSending={isSendingCurrentChat}
                  channels={channels}
                  onToggleChannel={handleToggleChannel}
                  activeProject={currentProject}
                  applyProjectInstructions={applyProjectInstructions}
                  onToggleApplyInstructions={() =>
                    setApplyProjectInstructions((prev) => !prev)
                  }
                  templates={allTemplates}
                  onSaveCustomTemplate={handleSaveCustomTemplate}
                  onDeleteCustomTemplate={handleDeleteCustomTemplate}
                  validationError={validationError}
                  onRefreshPage={handleRefreshPage}
                  hasActiveChat={Boolean(activeChat)}
                />
              </div>
            </div>
          </main>
        </div>
      )}

      {activeView === 'projects' && (
        <ProjectsView
          projects={projects}
          chats={chats}
          onCreateProject={() => {
            setEditingProject(null);
            setProjectModalOpen(true);
          }}
          onEditProject={(proj) => {
            setEditingProject(proj);
            setProjectModalOpen(true);
          }}
          onDeleteProject={handleDeleteProject}
          onNewChatInProject={(projectId) => handleNewChat(projectId)}
          onOpenChat={(chatId) => {
            setActiveChatId(chatId);
            setActiveView('workspace');
          }}
          onDeleteChat={handleDeleteChat}
        />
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
          chats={chats}
          projects={projects}
          onOpenChat={(chatId) => {
            setActiveChatId(chatId);
            setActiveView('workspace');
          }}
          onTogglePinChat={(chatId) =>
            setChats((prev) => togglePinChatThread(prev, chatId))
          }
          onExportChat={handleExportChat}
          onDeleteChat={handleDeleteChat}
          onClearAll={() => {
            setChats([]);
            setActiveChatId(null);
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

      <ProjectModal
        isOpen={projectModalOpen}
        editingProject={editingProject}
        onClose={() => {
          setProjectModalOpen(false);
          setEditingProject(null);
        }}
        onSave={handleSaveProject}
      />
    </div>
  );
}
