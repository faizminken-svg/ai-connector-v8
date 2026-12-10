import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  Pin,
  PinOff,
  Search,
  Trash2,
} from 'lucide-react';
import {
  PROJECT_COLORS,
  matchesChatSearch,
  type ChatThread,
  type KaalProject,
} from '../lib/workspaceStore';

interface HistoryViewProps {
  chats: ChatThread[];
  projects: KaalProject[];
  onOpenChat: (chatId: string) => void;
  onTogglePinChat: (chatId: string) => void;
  onExportChat: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
  onClearAll: () => void;
}

export function HistoryView({
  chats,
  projects,
  onOpenChat,
  onTogglePinChat,
  onExportChat,
  onDeleteChat,
  onClearAll,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const filtered = useMemo(() => {
    return chats
      .filter((chat) => {
        if (projectFilter === 'unassigned' && chat.projectId !== null) return false;
        if (
          projectFilter !== 'all' &&
          projectFilter !== 'unassigned' &&
          chat.projectId !== projectFilter
        ) {
          return false;
        }
        return matchesChatSearch(chat, query);
      })
      .slice()
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt - a.updatedAt;
      });
  }, [chats, projectFilter, query]);

  const getProject = (projectId: string | null) =>
    projectId ? projects.find((p) => p.id === projectId) ?? null : null;

  return (
    <section className="mx-auto max-w-[1040px] space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50">
            Chat History
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Search across every conversation, filter by project, export Markdown transcripts, or delete old chats.
          </p>
        </div>

        {chats.length > 0 && (
          <div className="flex items-center gap-2">
            {confirmClearAll ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClearAll(false);
                  }}
                  className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                >
                  Confirm Delete All ({chats.length})
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-300"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 dark:border-red-900/60 dark:bg-[#1a1d24] dark:text-red-400 dark:hover:bg-red-950/30 whitespace-nowrap"
              >
                Delete All Chats
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="flex flex-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-[#1a1d24]">
          <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <label htmlFor="history-search-input" className="sr-only">
            Search chat history
          </label>
          <input
            id="history-search-input"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chat titles, prompts, or AI replies..."
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        </div>

        {projects.length > 0 && (
          <div>
            <label htmlFor="history-project-filter" className="sr-only">
              Filter by project
            </label>
            <select
              id="history-project-filter"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="h-full min-h-[40px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-[#1a1d24] dark:text-slate-200 sm:w-52"
            >
              <option value="all">All Projects</option>
              <option value="unassigned">Unassigned Chats</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-[#1a1d24]">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            {chats.length === 0 ? 'No chat history yet.' : 'No chats match your search.'}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Start a new chat in Workspace to compare replies and save multi-turn threads automatically.
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {filtered.map((chat) => {
            const latestTurn = chat.turns[chat.turns.length - 1];
            const project = getProject(chat.projectId);
            const colorMeta = project
              ? PROJECT_COLORS.find((c) => c.id === project.color) ?? PROJECT_COLORS[0]
              : null;

            return (
              <li
                key={chat.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-[#1a1d24] dark:hover:border-slate-700"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {chat.pinned && (
                      <Pin
                        className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400"
                        aria-label="Pinned chat"
                      />
                    )}
                    <p className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {chat.title}
                    </p>
                  </div>

                  {latestTurn && (
                    <p className="mt-1 truncate text-xs text-slate-600 dark:text-slate-400">
                      Latest: {latestTurn.prompt}
                    </p>
                  )}

                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    <span>
                      {chat.turns.length} {chat.turns.length === 1 ? 'turn' : 'turns'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(chat.updatedAt).toLocaleString()}</span>
                    {project && colorMeta && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                          <span className={`h-2 w-2 rounded-full ${colorMeta.dotClass}`} />
                          <span>{project.name}</span>
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenChat(chat.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <span>Open Chat</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onTogglePinChat(chat.id)}
                    aria-label={chat.pinned ? `Unpin '${chat.title}'` : `Pin '${chat.title}'`}
                    title={chat.pinned ? 'Unpin chat' : 'Pin chat'}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  >
                    {chat.pinned ? (
                      <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Pin className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onExportChat(chat.id)}
                    aria-label={`Export '${chat.title}'`}
                    title="Export Markdown"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteChat(chat.id)}
                    aria-label={`Delete '${chat.title}'`}
                    title="Delete chat"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
