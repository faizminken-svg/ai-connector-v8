import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Folder,
  FolderPlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  PlugZap,
  Plus,
  Search,
  SquarePen,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AiChannel } from '../lib/channels';
import {
  PROJECT_COLORS,
  groupChatsByTime,
  type ChatThread,
  type KaalProject,
} from '../lib/workspaceStore';
import { ProviderMark } from './ProviderMark';

interface ChannelSidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
  channels: AiChannel[];
  chats: ChatThread[];
  projects: KaalProject[];
  activeChatId: string | null;
  activeProjectId: string | null;
  extensionConnected: boolean;
  extensionVersion: string | null;
  onNewChat: (projectId?: string | null) => void;
  onSelectChat: (chatId: string) => void;
  onRenameChat: (chatId: string, nextTitle: string) => void;
  onTogglePinChat: (chatId: string) => void;
  onMoveChatToProject: (chatId: string, projectId: string | null) => void;
  onExportChat: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
  onSelectProjectFilter: (projectId: string | null) => void;
  onOpenCreateProject: () => void;
  onEditProject: (project: KaalProject) => void;
  onToggleChannel: (id: string) => void;
  onRemoveChannel: (id: string) => void;
  onOpenAddModal: (tab: 'single' | 'upload') => void;
  onOpenGuide: () => void;
}

export function ChannelSidebar({
  isOpen,
  onCloseMobile,
  channels,
  chats,
  projects,
  activeChatId,
  activeProjectId,
  extensionConnected,
  extensionVersion,
  onNewChat,
  onSelectChat,
  onRenameChat,
  onTogglePinChat,
  onMoveChatToProject,
  onExportChat,
  onDeleteChat,
  onSelectProjectFilter,
  onOpenCreateProject,
  onEditProject,
  onToggleChannel,
  onRemoveChannel,
  onOpenAddModal,
  onOpenGuide,
}: ChannelSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [projectsExpanded, setProjectsExpanded] = useState(true);
  const [channelsExpanded, setChannelsExpanded] = useState(false);
  const [openMenuChatId, setOpenMenuChatId] = useState<string | null>(null);
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  useEffect(() => {
    if (!openMenuChatId) return;
    const closeMenu = () => setOpenMenuChatId(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, [openMenuChatId]);

  const grouped = useMemo(
    () =>
      groupChatsByTime(chats, Date.now(), {
        query: searchQuery,
        projectId: activeProjectId,
      }),
    [chats, searchQuery, activeProjectId],
  );

  const enabledCount = channels.filter((c) => c.enabled).length;

  const getProjectColorDot = (projectId: string | null) => {
    if (!projectId) return null;
    const proj = projects.find((p) => p.id === projectId);
    if (!proj) return null;
    const color = PROJECT_COLORS.find((c) => c.id === proj.color) ?? PROJECT_COLORS[0];
    return { name: proj.name, dotClass: color.dotClass };
  };

  const startRename = (chat: ChatThread) => {
    setEditingChatId(chat.id);
    setEditingTitle(chat.title);
    setOpenMenuChatId(null);
  };

  const commitRename = (chatId: string) => {
    if (editingTitle.trim()) {
      onRenameChat(chatId, editingTitle.trim());
    }
    setEditingChatId(null);
    setEditingTitle('');
  };

  const sections: Array<{ key: keyof typeof grouped; label: string }> = [
    { key: 'pinned', label: 'Pinned' },
    { key: 'today', label: 'Today' },
    { key: 'yesterday', label: 'Yesterday' },
    { key: 'last7Days', label: 'Previous 7 Days' },
    { key: 'older', label: 'Older' },
  ];

  const totalVisibleChats =
    grouped.pinned.length +
    grouped.today.length +
    grouped.yesterday.length +
    grouped.last7Days.length +
    grouped.older.length;

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#f4f5f7] text-slate-900 dark:bg-[#0c0e12] dark:text-slate-100">
      {/* Top Action + Search */}
      <div className="space-y-2.5 border-b border-slate-200 p-3 dark:border-slate-800/80">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              onNewChat(activeProjectId);
              onCloseMobile();
            }}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 shadow-2xs transition-colors hover:bg-slate-50 dark:border-slate-700/80 dark:bg-[#161920] dark:text-slate-100 dark:hover:bg-[#1d212a]"
          >
            <SquarePen className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span>New Chat</span>
          </button>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-800 dark:bg-[#161920] dark:text-slate-400 lg:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 dark:border-slate-800 dark:bg-[#14171e]">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <label htmlFor="sidebar-chat-search" className="sr-only">
            Search chat history
          </label>
          <input
            id="sidebar-chat-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search chats..."
            className="w-full bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Projects & Grouped Chats */}
      <div className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
        {/* Projects Section */}
        <div>
          <div className="flex items-center justify-between px-1.5 pb-1">
            <button
              type="button"
              onClick={() => setProjectsExpanded((prev) => !prev)}
              aria-expanded={projectsExpanded}
              className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wide text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
            >
              {projectsExpanded ? (
                <ChevronDown className="h-3 w-3" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3 w-3" aria-hidden="true" />
              )}
              <span>Projects</span>
            </button>

            <button
              type="button"
              onClick={onOpenCreateProject}
              aria-label="Create new project"
              title="Create new project"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {projectsExpanded && (
            <ul className="space-y-0.5" data-testid="sidebar-project-list">
              <li>
                <button
                  type="button"
                  onClick={() => onSelectProjectFilter(null)}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                    activeProjectId === null
                      ? 'bg-slate-200/80 font-semibold text-slate-900 dark:bg-[#1c202a] dark:text-white'
                      : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#171a22] dark:hover:text-slate-200'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    <Folder className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                    <span className="truncate">All Chats</span>
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums">{chats.length}</span>
                </button>
              </li>

              {projects.map((proj) => {
                const count = chats.filter((c) => c.projectId === proj.id).length;
                const isSelected = activeProjectId === proj.id;
                const colorMeta =
                  PROJECT_COLORS.find((c) => c.id === proj.color) ?? PROJECT_COLORS[0];

                return (
                  <li key={proj.id} className="group relative flex items-center">
                    <button
                      type="button"
                      onClick={() => onSelectProjectFilter(proj.id)}
                      className={`flex min-w-0 flex-1 items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                        isSelected
                          ? 'bg-slate-200/80 font-semibold text-slate-900 dark:bg-[#1c202a] dark:text-white'
                          : 'text-slate-700 hover:bg-slate-200/50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#171a22] dark:hover:text-white'
                      }`}
                    >
                      <span className="inline-flex min-w-0 items-center gap-2">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${colorMeta.dotClass}`} />
                        <span className="truncate">{proj.name}</span>
                      </span>
                      <span className="ml-2 text-[11px] text-slate-400 tabular-nums group-hover:opacity-0">
                        {count}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onEditProject(proj)}
                      aria-label={`Edit project ${proj.name}`}
                      title="Edit project settings & instructions"
                      className="absolute right-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Grouped Chat History */}
        <div className="space-y-3" data-testid="sidebar-chat-history">
          {totalVisibleChats === 0 ? (
            <div className="px-2 py-4 text-center">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {chats.length === 0
                  ? 'No conversations yet. Send a prompt to start your first chat.'
                  : 'No chats match your filter.'}
              </p>
            </div>
          ) : (
            sections.map(({ key, label }) => {
              const list = grouped[key];
              if (list.length === 0) return null;

              return (
                <div key={key}>
                  <h3 className="px-2 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    {label}
                  </h3>
                  <ul className="space-y-0.5">
                    {list.map((chat) => {
                      const isActive = chat.id === activeChatId;
                      const isEditing = editingChatId === chat.id;
                      const menuOpen = openMenuChatId === chat.id;
                      const projectDot =
                        activeProjectId === null ? getProjectColorDot(chat.projectId) : null;

                      if (isEditing) {
                        return (
                          <li key={chat.id} className="flex items-center gap-1 px-1 py-0.5">
                            <input
                              type="text"
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename(chat.id);
                                if (e.key === 'Escape') {
                                  setEditingChatId(null);
                                  setEditingTitle('');
                                }
                              }}
                              aria-label="Rename chat title"
                              autoFocus
                              className="min-w-0 flex-1 rounded-md border border-blue-500 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none dark:bg-[#161920] dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => commitRename(chat.id)}
                              aria-label="Save chat title"
                              className="inline-flex h-6 w-6 items-center justify-center rounded bg-blue-600 text-white hover:bg-blue-700"
                            >
                              <Check className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </li>
                        );
                      }

                      return (
                        <li key={chat.id} className="group relative">
                          <div
                            className={`flex items-center gap-1 rounded-lg pr-1 transition-colors ${
                              isActive
                                ? 'bg-slate-200/90 text-slate-900 dark:bg-[#1e232e] dark:text-white'
                                : 'text-slate-700 hover:bg-slate-200/60 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#171a22] dark:hover:text-white'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelectChat(chat.id);
                                onCloseMobile();
                              }}
                              className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
                            >
                              {chat.pinned && (
                                <Pin
                                  className="h-3 w-3 shrink-0 text-blue-600 dark:text-blue-400"
                                  aria-hidden="true"
                                />
                              )}
                              {projectDot && !chat.pinned && (
                                <span
                                  title={`Project: ${projectDot.name}`}
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${projectDot.dotClass}`}
                                />
                              )}
                              <span
                                className={`truncate text-xs ${
                                  isActive ? 'font-semibold' : 'font-normal'
                                }`}
                              >
                                {chat.title}
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenMenuChatId((prev) =>
                                  prev === chat.id ? null : chat.id,
                                );
                              }}
                              aria-label={`Chat options for ${chat.title}`}
                              aria-expanded={menuOpen}
                              className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 transition-opacity hover:bg-slate-300/60 hover:text-slate-800 dark:hover:bg-slate-700/70 dark:hover:text-white ${
                                menuOpen || isActive
                                  ? 'opacity-100'
                                  : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                              }`}
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>

                          {menuOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              role="menu"
                              aria-label={`Actions for ${chat.title}`}
                              className="absolute right-1 top-8 z-30 w-48 rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-[#1a1d24]"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => startRename(chat)}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Rename</span>
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  onTogglePinChat(chat.id);
                                  setOpenMenuChatId(null);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                {chat.pinned ? (
                                  <>
                                    <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Unpin Chat</span>
                                  </>
                                ) : (
                                  <>
                                    <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Pin Chat</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  onExportChat(chat.id);
                                  setOpenMenuChatId(null);
                                }}
                                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                              >
                                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Export Markdown</span>
                              </button>

                              {projects.length > 0 && (
                                <div className="my-1 border-t border-slate-100 pt-1 dark:border-slate-800">
                                  <p className="px-3 py-0.5 text-[10px] font-semibold text-slate-400">
                                    Move to Project
                                  </p>
                                  {chat.projectId !== null && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        onMoveChatToProject(chat.id, null);
                                        setOpenMenuChatId(null);
                                      }}
                                      className="flex w-full items-center gap-2 px-3 py-1 text-left text-xs text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                                    >
                                      <span>Remove from project</span>
                                    </button>
                                  )}
                                  {projects.map((p) => (
                                    <button
                                      key={p.id}
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        onMoveChatToProject(chat.id, p.id);
                                        setOpenMenuChatId(null);
                                      }}
                                      className="flex w-full items-center justify-between gap-2 px-3 py-1 text-left text-xs text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                                    >
                                      <span className="truncate">{p.name}</span>
                                      {chat.projectId === p.id && (
                                        <Check className="h-3 w-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                                      )}
                                    </button>
                                  ))}
                                </div>
                              )}

                              <div className="mt-1 border-t border-slate-100 pt-1 dark:border-slate-800">
                                <button
                                  type="button"
                                  role="menuitem"
                                  aria-label={`Delete '${chat.title}'`}
                                  onClick={() => {
                                    onDeleteChat(chat.id);
                                    setOpenMenuChatId(null);
                                  }}
                                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Compact Bottom AI Channels Footer */}
      <div className="border-t border-slate-200 bg-[#eceef2]/70 dark:border-slate-800 dark:bg-[#090b0e]">
        {channelsExpanded && (
          <div className="max-h-56 overflow-y-auto border-b border-slate-200 p-2.5 dark:border-slate-800">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Active AI URLs
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onOpenAddModal('upload')}
                  aria-label="Upload URL list file"
                  className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#161920] dark:text-slate-300"
                >
                  <Upload className="h-3 w-3" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAddModal('single')}
                  aria-label="Add single AI URL"
                  className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#161920] dark:text-slate-300"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
            </div>

            <ul className="space-y-1" data-testid="sidebar-channel-list">
              {channels.map((channel) => (
                <li
                  key={channel.id}
                  className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-white/80 dark:hover:bg-[#161920]"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={channel.enabled}
                      onChange={() => onToggleChannel(channel.id)}
                      aria-label={`Enable ${channel.name}`}
                      className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600"
                    />
                    <ProviderMark provider={channel.provider} name={channel.name} size="sm" />
                    <span className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                      {channel.name}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => onRemoveChannel(channel.id)}
                    aria-label={`Remove ${channel.name}`}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <button
            type="button"
            onClick={() => setChannelsExpanded((prev) => !prev)}
            aria-expanded={channelsExpanded}
            className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-slate-200/60 dark:hover:bg-[#161920]"
          >
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                {enabledCount}/{channels.length} AI Tabs Active
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                {extensionConnected
                  ? `Connector v${extensionVersion ?? '1.0.8'} ready`
                  : 'Extension not connected'}
              </p>
            </div>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                channelsExpanded ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {!extensionConnected && (
            <button
              type="button"
              onClick={onOpenGuide}
              title="Open extension setup guide"
              aria-label="Setup Browser Connector"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-600 hover:bg-blue-100 dark:border-blue-900/60 dark:bg-blue-950/50 dark:text-blue-400"
            >
              <PlugZap className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {isOpen && (
        <aside
          aria-label="Kaal navigation sidebar"
          className="hidden w-[276px] shrink-0 border-r border-slate-200 dark:border-slate-800 lg:sticky lg:top-14 lg:block lg:h-[calc(100vh-3.5rem)]"
        >
          {sidebarContent}
        </aside>
      )}

      {isOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Kaal chats and projects sidebar"
        >
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 h-full w-[285px] max-w-[85vw] border-r border-slate-200 shadow-xl dark:border-slate-800">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
