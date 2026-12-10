import type { ChannelResponse, PromptRun } from './channels';

export type ProjectColor =
  | 'blue'
  | 'emerald'
  | 'amber'
  | 'rose'
  | 'violet'
  | 'slate';

export interface KaalProject {
  id: string;
  name: string;
  description: string;
  instructions: string;
  color: ProjectColor;
  createdAt: number;
  updatedAt: number;
}

export interface ChatThread {
  id: string;
  title: string;
  projectId: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  turns: PromptRun[];
}

export interface PromptTemplate {
  id: string;
  title: string;
  category: 'Writing' | 'Coding' | 'Analysis' | 'Language' | 'Custom';
  prompt: string;
  isCustom?: boolean;
}

export interface GroupedChats {
  pinned: ChatThread[];
  today: ChatThread[];
  yesterday: ChatThread[];
  last7Days: ChatThread[];
  older: ChatThread[];
}

export const PROJECT_COLORS: Array<{
  id: ProjectColor;
  label: string;
  dotClass: string;
  softBgClass: string;
}> = [
  {
    id: 'blue',
    label: 'Cobalt',
    dotClass: 'bg-blue-600 dark:bg-blue-400',
    softBgClass: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
  },
  {
    id: 'emerald',
    label: 'Emerald',
    dotClass: 'bg-emerald-600 dark:bg-emerald-400',
    softBgClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  {
    id: 'amber',
    label: 'Amber',
    dotClass: 'bg-amber-500 dark:bg-amber-400',
    softBgClass: 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  },
  {
    id: 'rose',
    label: 'Crimson',
    dotClass: 'bg-rose-600 dark:bg-rose-400',
    softBgClass: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  },
  {
    id: 'violet',
    label: 'Indigo',
    dotClass: 'bg-indigo-600 dark:bg-indigo-400',
    softBgClass: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
  },
  {
    id: 'slate',
    label: 'Graphite',
    dotClass: 'bg-slate-500 dark:bg-slate-400',
    softBgClass: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
];

export const DEFAULT_PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: 'tpl_summarize',
    title: 'Summarize in 5 Bullets',
    category: 'Analysis',
    prompt: 'Summarize the following clearly in 5 concise bullet points with key takeaways:\n\n',
  },
  {
    id: 'tpl_code_review',
    title: 'Code Review & Bugs',
    category: 'Coding',
    prompt: 'Review this code for bugs, security risks, and cleaner structure. Provide fixed code:\n\n',
  },
  {
    id: 'tpl_roman_urdu',
    title: 'Explain in Roman Urdu',
    category: 'Language',
    prompt: 'Explain this topic clearly in simple Roman Urdu with practical real-life examples:\n\n',
  },
  {
    id: 'tpl_action_plan',
    title: 'Step-by-Step Plan',
    category: 'Writing',
    prompt: 'Create a practical step-by-step action plan with timeline and priorities for:\n\n',
  },
  {
    id: 'tpl_compare',
    title: 'Pros, Cons & Verdict',
    category: 'Analysis',
    prompt: 'Compare these options in a clear table with pros, cons, pricing/effort, and your final recommendation:\n\n',
  },
];

export function deriveChatTitle(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-*#>:]+/, '')
    .trim();
  if (!cleaned) return 'New Chat';
  if (cleaned.length <= 46) return cleaned;

  const slice = cleaned.slice(0, 46);
  const lastSpace = slice.lastIndexOf(' ');
  const cutoff = lastSpace >= 20 ? slice.slice(0, lastSpace) : slice;
  return `${cutoff.trim()}...`;
}

export function buildEffectivePrompt(
  rawPrompt: string,
  project: KaalProject | null | undefined,
  applyInstructions = true,
): string {
  const cleanPrompt = rawPrompt.trim();
  if (!cleanPrompt) return '';
  if (!project || !applyInstructions) return cleanPrompt;
  const instructions = project.instructions.trim();
  if (!instructions) return cleanPrompt;

  return `[Project: ${project.name}]\nInstructions: ${instructions}\n\nRequest:\n${cleanPrompt}`;
}

export function migrateLegacyHistoryToChats(runs: PromptRun[]): ChatThread[] {
  if (!Array.isArray(runs) || runs.length === 0) return [];

  return runs
    .filter((run) => run && typeof run.id === 'string' && typeof run.prompt === 'string')
    .map((run) => ({
      id: `chat_${run.id}`,
      title: deriveChatTitle(run.prompt),
      projectId: null,
      pinned: false,
      createdAt: typeof run.createdAt === 'number' ? run.createdAt : Date.now(),
      updatedAt: typeof run.createdAt === 'number' ? run.createdAt : Date.now(),
      turns: [run],
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function createChatThread(
  initialTurn: PromptRun,
  options?: {
    chatId?: string;
    projectId?: string | null;
    title?: string;
  },
): ChatThread {
  const now = initialTurn.createdAt || Date.now();
  const fallbackTitle =
    initialTurn.prompt.trim() ||
    (initialTurn.attachments && initialTurn.attachments.length > 0
      ? `Attachment: ${initialTurn.attachments[0].name}`
      : 'New Chat');
  return {
    id: options?.chatId || `chat_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: options?.title?.trim() || deriveChatTitle(fallbackTitle),
    projectId: options?.projectId ?? null,
    pinned: false,
    createdAt: now,
    updatedAt: now,
    turns: [initialTurn],
  };
}

export function appendTurnToChat(
  chats: ChatThread[],
  chatId: string,
  turn: PromptRun,
): ChatThread[] {
  return chats.map((chat) => {
    if (chat.id !== chatId) return chat;
    return {
      ...chat,
      updatedAt: turn.createdAt || Date.now(),
      turns: [...chat.turns, turn],
    };
  });
}

export function updateRunResultsInChats(
  chats: ChatThread[],
  runId: string,
  updater: (results: ChannelResponse[]) => ChannelResponse[],
): ChatThread[] {
  return chats.map((chat) => {
    const hasRun = chat.turns.some((t) => t.id === runId);
    if (!hasRun) return chat;
    return {
      ...chat,
      turns: chat.turns.map((t) =>
        t.id === runId ? { ...t, results: updater(t.results) } : t,
      ),
    };
  });
}

export function renameChatThread(
  chats: ChatThread[],
  chatId: string,
  nextTitle: string,
): ChatThread[] {
  const clean = nextTitle.trim();
  if (!clean) return chats;
  return chats.map((chat) =>
    chat.id === chatId ? { ...chat, title: clean } : chat,
  );
}

export function togglePinChatThread(
  chats: ChatThread[],
  chatId: string,
): ChatThread[] {
  return chats.map((chat) =>
    chat.id === chatId ? { ...chat, pinned: !chat.pinned } : chat,
  );
}

export function moveChatToProject(
  chats: ChatThread[],
  chatId: string,
  projectId: string | null,
): ChatThread[] {
  return chats.map((chat) =>
    chat.id === chatId ? { ...chat, projectId } : chat,
  );
}

export function deleteChatThread(
  chats: ChatThread[],
  chatId: string,
): ChatThread[] {
  return chats.filter((chat) => chat.id !== chatId);
}

export function createProject(input: {
  name: string;
  description?: string;
  instructions?: string;
  color?: ProjectColor;
  now?: number;
}): KaalProject {
  const timestamp = input.now ?? Date.now();
  return {
    id: `proj_${timestamp.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim() || 'Untitled Project',
    description: (input.description ?? '').trim(),
    instructions: (input.instructions ?? '').trim(),
    color: input.color ?? 'blue',
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function updateProject(
  projects: KaalProject[],
  projectId: string,
  patch: Partial<Pick<KaalProject, 'name' | 'description' | 'instructions' | 'color'>>,
  now = Date.now(),
): KaalProject[] {
  return projects.map((proj) => {
    if (proj.id !== projectId) return proj;
    return {
      ...proj,
      name: patch.name !== undefined ? patch.name.trim() || proj.name : proj.name,
      description: patch.description !== undefined ? patch.description.trim() : proj.description,
      instructions: patch.instructions !== undefined ? patch.instructions.trim() : proj.instructions,
      color: patch.color ?? proj.color,
      updatedAt: now,
    };
  });
}

export function deleteProjectAndUnassignChats(
  projects: KaalProject[],
  chats: ChatThread[],
  projectId: string,
): { projects: KaalProject[]; chats: ChatThread[] } {
  return {
    projects: projects.filter((p) => p.id !== projectId),
    chats: chats.map((c) => (c.projectId === projectId ? { ...c, projectId: null } : c)),
  };
}

export function matchesChatSearch(chat: ChatThread, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (chat.title.toLowerCase().includes(q)) return true;
  return chat.turns.some(
    (turn) =>
      turn.prompt.toLowerCase().includes(q) ||
      turn.results.some(
        (res) =>
          res.channelName.toLowerCase().includes(q) ||
          res.answer.toLowerCase().includes(q),
      ),
  );
}

function getStartOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function groupChatsByTime(
  chats: ChatThread[],
  now = Date.now(),
  options?: { query?: string; projectId?: string | null },
): GroupedChats {
  const query = options?.query ?? '';
  const projectFilter = options?.projectId;

  const filtered = chats
    .filter((chat) => {
      if (projectFilter !== undefined && projectFilter !== null) {
        if (chat.projectId !== projectFilter) return false;
      }
      return matchesChatSearch(chat, query);
    })
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const todayStart = getStartOfLocalDay(now);
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  const sevenDaysStart = todayStart - 7 * 24 * 60 * 60 * 1000;

  const grouped: GroupedChats = {
    pinned: [],
    today: [],
    yesterday: [],
    last7Days: [],
    older: [],
  };

  for (const chat of filtered) {
    if (chat.pinned) {
      grouped.pinned.push(chat);
      continue;
    }
    const ts = chat.updatedAt || chat.createdAt;
    if (ts >= todayStart) {
      grouped.today.push(chat);
    } else if (ts >= yesterdayStart) {
      grouped.yesterday.push(chat);
    } else if (ts >= sevenDaysStart) {
      grouped.last7Days.push(chat);
    } else {
      grouped.older.push(chat);
    }
  }

  return grouped;
}

export function exportChatAsMarkdown(
  chat: ChatThread,
  project?: KaalProject | null,
): string {
  const lines: string[] = [
    `# ${chat.title}`,
    '',
    `- Created: ${new Date(chat.createdAt).toLocaleString()}`,
    `- Last updated: ${new Date(chat.updatedAt).toLocaleString()}`,
  ];

  if (project) {
    lines.push(`- Project: ${project.name}`);
    if (project.instructions) {
      lines.push(`- Project instructions: ${project.instructions}`);
    }
  }

  lines.push('');

  chat.turns.forEach((turn, idx) => {
    lines.push(`---`);
    lines.push(`## Turn ${idx + 1} (${new Date(turn.createdAt).toLocaleTimeString()})`);
    lines.push('');
    lines.push(`**Prompt:**`);
    if (turn.attachments && turn.attachments.length > 0) {
      lines.push(
        `_Attachments: ${turn.attachments.map((a) => `${a.name} (${a.kind})`).join(', ')}_`,
      );
    }
    if (turn.prompt) {
      lines.push(turn.prompt);
    }
    lines.push('');

    for (const res of turn.results) {
      lines.push(`### ${res.channelName} (${res.url})`);
      if (res.answer) {
        lines.push(res.answer);
      } else if (res.errorMessage) {
        lines.push(`_Error: ${res.errorMessage}_`);
      } else {
        lines.push(`_No reply captured yet._`);
      }
      lines.push('');
    }
  });

  return lines.join('\n');
}
