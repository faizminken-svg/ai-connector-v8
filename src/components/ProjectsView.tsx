import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  FolderOpen,
  FolderPlus,
  MessageSquarePlus,
  Pencil,
  Search,
  Trash2,
} from 'lucide-react';
import {
  PROJECT_COLORS,
  type ChatThread,
  type KaalProject,
} from '../lib/workspaceStore';

interface ProjectsViewProps {
  projects: KaalProject[];
  chats: ChatThread[];
  onCreateProject: () => void;
  onEditProject: (project: KaalProject) => void;
  onDeleteProject: (projectId: string) => void;
  onNewChatInProject: (projectId: string) => void;
  onOpenChat: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
}

export function ProjectsView({
  projects,
  chats,
  onCreateProject,
  onEditProject,
  onDeleteProject,
  onNewChatInProject,
  onOpenChat,
  onDeleteChat,
}: ProjectsViewProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    projects[0]?.id ?? null,
  );
  const [search, setSearch] = useState('');

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null,
    [projects, selectedProjectId],
  );

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.instructions.toLowerCase().includes(q),
    );
  }, [projects, search]);

  const projectChats = useMemo(() => {
    if (!selectedProject) return [];
    return chats
      .filter((c) => c.projectId === selectedProject.id)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [chats, selectedProject]);

  const getColorMeta = (colorId: KaalProject['color']) =>
    PROJECT_COLORS.find((c) => c.id === colorId) ?? PROJECT_COLORS[0];

  return (
    <section className="mx-auto max-w-[1200px] space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50">
            Projects
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Organize chats into dedicated workspaces with reusable custom instructions for all connected AIs.
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateProject}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 dark:hover:bg-blue-500 whitespace-nowrap"
        >
          <FolderPlus className="h-4 w-4" aria-hidden="true" />
          <span>New Project</span>
        </button>
      </div>

      {projects.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-[#1a1d24]">
          <FolderOpen
            className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-500"
            aria-hidden="true"
          />
          <h2 className="mt-3 font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            No projects yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Create a project for coding, trading research, client work, or language learning to keep related chats and custom instructions in one place.
          </p>
          <button
            type="button"
            onClick={onCreateProject}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Create First Project</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-5">
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-[#1a1d24]">
              <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
              <label htmlFor="projects-search-input" className="sr-only">
                Search projects
              </label>
              <input
                id="projects-search-input"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search projects..."
                className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
              />
            </div>

            <ul className="space-y-2">
              {filteredProjects.map((project) => {
                const count = chats.filter((c) => c.projectId === project.id).length;
                const isSelected = selectedProject?.id === project.id;
                const colorMeta = getColorMeta(project.color);

                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedProjectId(project.id)}
                      className={`w-full rounded-xl border p-4 text-left transition-colors ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/30'
                          : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-[#1a1d24] dark:hover:bg-[#20242d]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-full ${colorMeta.dotClass}`}
                          />
                          <span className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {project.name}
                          </span>
                        </div>
                        <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400 shrink-0">
                          {count} {count === 1 ? 'chat' : 'chats'}
                        </span>
                      </div>

                      {project.description && (
                        <p className="mt-1.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-400">
                          {project.description}
                        </p>
                      )}
                      {project.instructions && (
                        <p className="mt-2 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          Instructions: {project.instructions}
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {selectedProject && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#1a1d24] lg:col-span-7">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`h-3 w-3 shrink-0 rounded-full ${getColorMeta(selectedProject.color).dotClass}`}
                    />
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-50">
                      {selectedProject.name}
                    </h2>
                  </div>
                  {selectedProject.description && (
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                      {selectedProject.description}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onNewChatInProject(selectedProject.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>New Chat</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditProject(selectedProject)}
                    aria-label={`Edit ${selectedProject.name}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteProject(selectedProject.id)}
                    aria-label={`Delete ${selectedProject.name}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:bg-[#111317] dark:text-red-400 dark:hover:bg-red-950/30 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Project Instructions
                </h3>
                {selectedProject.instructions ? (
                  <p className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-300">
                    {selectedProject.instructions}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    No custom instructions set.{' '}
                    <button
                      type="button"
                      onClick={() => onEditProject(selectedProject)}
                      className="font-medium text-blue-600 underline hover:text-blue-700 dark:text-blue-400"
                    >
                      Add instructions
                    </button>
                  </p>
                )}
              </div>

              <div className="pt-1">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Chats in this Project ({projectChats.length})
                </h3>
                {projectChats.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    No chats assigned here yet. Click New Chat above to start one, or move an existing chat from the sidebar menu.
                  </p>
                ) : (
                  <ul className="mt-2.5 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {projectChats.map((chat) => (
                      <li
                        key={chat.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-[#111317]/60"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                            {chat.title}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                            {chat.turns.length} {chat.turns.length === 1 ? 'turn' : 'turns'} ·{' '}
                            {new Date(chat.updatedAt).toLocaleDateString()}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenChat(chat.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                          >
                            <span>Open</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteChat(chat.id)}
                            aria-label={`Delete '${chat.title}'`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
