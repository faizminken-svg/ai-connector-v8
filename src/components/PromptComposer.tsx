import { useRef, useState } from 'react';
import type { ChangeEvent, ClipboardEvent, DragEvent, FormEvent, KeyboardEvent } from 'react';
import {
  BookmarkPlus,
  Check,
  FileText,
  Film,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type { AiChannel, PromptAttachment } from '../lib/channels';
import { formatFileSize } from '../lib/attachments';
import {
  PROJECT_COLORS,
  type KaalProject,
  type PromptTemplate,
} from '../lib/workspaceStore';

interface PromptComposerProps {
  prompt: string;
  onChangePrompt: (value: string) => void;
  attachments: PromptAttachment[];
  onAddFiles: (files: File[]) => void;
  onRemoveAttachment: (attachmentId: string) => void;
  isProcessingAttachments?: boolean;
  onSubmit: () => void;
  isSending: boolean;
  channels: AiChannel[];
  onToggleChannel: (channelId: string) => void;
  activeProject: KaalProject | null;
  applyProjectInstructions: boolean;
  onToggleApplyInstructions: () => void;
  templates: PromptTemplate[];
  onSaveCustomTemplate: (title: string, prompt: string) => void;
  onDeleteCustomTemplate: (templateId: string) => void;
  validationError: string | null;
  onRefreshPage?: () => void;
  hasActiveChat: boolean;
}

export function PromptComposer({
  prompt,
  onChangePrompt,
  attachments,
  onAddFiles,
  onRemoveAttachment,
  isProcessingAttachments = false,
  onSubmit,
  isSending,
  channels,
  onToggleChannel,
  activeProject,
  applyProjectInstructions,
  onToggleApplyInstructions,
  templates,
  onSaveCustomTemplate,
  onDeleteCustomTemplate,
  validationError,
  onRefreshPage,
  hasActiveChat,
}: PromptComposerProps) {
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [newTplTitle, setNewTplTitle] = useState('');
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeCount = channels.filter((c) => c.enabled).length;

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      onSubmit();
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    if (picked.length > 0) {
      onAddFiles(picked);
    }
    e.target.value = '';
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement | HTMLElement>) => {
    const dt = e.clipboardData;
    if (!dt) return;

    const extractedFiles: File[] = [];
    if (dt.files && dt.files.length > 0) {
      for (const file of Array.from(dt.files)) {
        extractedFiles.push(file);
      }
    } else if (dt.items && dt.items.length > 0) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) extractedFiles.push(f);
        }
      }
    }

    if (extractedFiles.length > 0) {
      const hasPlainText = Boolean(dt.getData('text/plain')?.trim());
      if (!hasPlainText) {
        e.preventDefault();
      }
      onAddFiles(extractedFiles);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLElement>) => {
    if (e.dataTransfer?.types?.includes('Files')) {
      e.preventDefault();
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsDraggingOver(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    setIsDraggingOver(false);
    const dropped = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
    if (dropped.length > 0) {
      e.preventDefault();
      onAddFiles(dropped);
    }
  };

  const showRefreshButton =
    Boolean(onRefreshPage) &&
    Boolean(validationError) &&
    /refresh|reload|reconnect|updated|invalidated/i.test(validationError || '');

  const projectColor = activeProject
    ? PROJECT_COLORS.find((c) => c.id === activeProject.color) ?? PROJECT_COLORS[0]
    : null;

  const handleConfirmSaveTemplate = () => {
    const title = newTplTitle.trim();
    const content = prompt.trim();
    if (!title || !content) return;
    onSaveCustomTemplate(title, content);
    setNewTplTitle('');
    setSavingTemplate(false);
  };

  return (
    <section
      aria-label="Prompt composer"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative rounded-2xl border p-3.5 shadow-sm transition-colors ${
        isDraggingOver
          ? 'border-blue-500 bg-blue-50/70 dark:border-blue-400 dark:bg-blue-950/30'
          : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-[#1a1d24]'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        aria-label="Upload images, videos, or files"
        accept="image/*,video/*,audio/*,.pdf,.txt,.md,.csv,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.py,.js,.ts,.tsx,.jsx,.html,.css,.sql,.zip"
        onChange={handleFileChange}
        className="sr-only"
      />

      {/* Functions / Prompt Templates Popover */}
      {templatesOpen && (
        <div
          role="dialog"
          aria-label="Prompt functions and templates"
          className="mb-3 rounded-xl border border-slate-200 bg-slate-50/90 p-3 dark:border-slate-700 dark:bg-[#12151b]"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Prompt Functions &amp; Saved Templates
            </span>
            <button
              type="button"
              onClick={() => setTemplatesOpen(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((tpl) => (
              <div
                key={tpl.id}
                className="flex items-center justify-between gap-1 rounded-lg border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-[#1a1d24]"
              >
                <button
                  type="button"
                  onClick={() => {
                    const next = prompt.trim()
                      ? `${tpl.prompt}${prompt.trim()}`
                      : tpl.prompt;
                    onChangePrompt(next);
                    setTemplatesOpen(false);
                  }}
                  className="min-w-0 flex-1 rounded px-1.5 py-1 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <span className="block truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {tpl.title}
                  </span>
                  <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                    {tpl.category}
                  </span>
                </button>
                {tpl.isCustom && (
                  <button
                    type="button"
                    onClick={() => onDeleteCustomTemplate(tpl.id)}
                    aria-label={`Delete template ${tpl.title}`}
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                  >
                    <Trash2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>

          {prompt.trim() && (
            <div className="mt-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-800">
              {savingTemplate ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newTplTitle}
                    onChange={(e) => setNewTplTitle(e.target.value)}
                    placeholder="Template name (e.g. Daily Standup)..."
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-[#111317] dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={handleConfirmSaveTemplate}
                    disabled={!newTplTitle.trim()}
                    className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>Save</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSavingTemplate(false)}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setSavingTemplate(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save current prompt as template</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <form onSubmit={handleFormSubmit} noValidate>
        {/* Active AI Selector Bar + Project Instructions Toggle */}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {channels.map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => onToggleChannel(ch.id)}
                aria-pressed={ch.enabled}
                className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  ch.enabled
                    ? 'border-blue-600/40 bg-blue-50 text-blue-800 dark:border-blue-500/50 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-slate-200 bg-slate-50 text-slate-500 line-through hover:text-slate-700 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-500 dark:hover:text-slate-300'
                }`}
              >
                {ch.name}
              </button>
            ))}
          </div>

          {activeProject && activeProject.instructions.trim() && (
            <button
              type="button"
              onClick={onToggleApplyInstructions}
              aria-pressed={applyProjectInstructions}
              title={activeProject.instructions}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                applyProjectInstructions
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-400'
              }`}
            >
              {projectColor && (
                <span className={`h-2 w-2 rounded-full ${projectColor.dotClass}`} />
              )}
              <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
              <span>
                Instructions: {applyProjectInstructions ? 'On' : 'Off'}
              </span>
            </button>
          )}
        </div>

        {/* Pending Attachments Preview Strip */}
        {(attachments.length > 0 || isProcessingAttachments) && (
          <div
            data-testid="composer-attachments-strip"
            className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/80 p-2 dark:border-slate-800 dark:bg-[#111317]"
          >
            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex max-w-[220px] items-center gap-2 rounded-lg border border-slate-200 bg-white p-1.5 pr-2 dark:border-slate-700 dark:bg-[#1a1d24]"
              >
                {att.kind === 'image' && att.dataUrl ? (
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className="h-9 w-9 shrink-0 rounded object-cover"
                  />
                ) : att.kind === 'video' ? (
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded bg-slate-900 text-blue-400">
                    <Film className="h-4 w-4" aria-hidden="true" />
                  </span>
                ) : (
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    <FileText className="h-4 w-4" aria-hidden="true" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-slate-800 dark:text-slate-100">
                    {att.name}
                  </p>
                  <p className="text-[10px] text-slate-500 tabular-nums dark:text-slate-400">
                    {formatFileSize(att.size)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  aria-label={`Remove ${att.name}`}
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-red-600 dark:hover:bg-slate-800 dark:hover:text-red-400"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
            {isProcessingAttachments && (
              <span className="inline-flex items-center gap-1.5 px-2 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Preparing file...</span>
              </span>
            )}
          </div>
        )}

        <label htmlFor="broadcast-prompt-input" className="sr-only">
          Message Kaal
        </label>
        <textarea
          id="broadcast-prompt-input"
          rows={hasActiveChat ? 2 : 3}
          value={prompt}
          onChange={(e) => onChangePrompt(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder={
            hasActiveChat
              ? 'Reply, paste an image (Ctrl+V), or drop files to send to your active AIs...'
              : 'Ask anything or paste/attach images, videos, or files for Meta AI, ChatGPT, Claude AI, and Gemini...'
          }
          className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700/80 dark:bg-[#111317] dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-blue-500 dark:focus:bg-[#111317]"
        />

        {validationError && (
          <div
            role="alert"
            className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            <span>{validationError}</span>
            {showRefreshButton && (
              <button
                type="button"
                onClick={onRefreshPage}
                className="inline-flex items-center gap-1 rounded-md bg-red-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-800 whitespace-nowrap"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Refresh Page</span>
              </button>
            )}
          </div>
        )}

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach images, videos, or files"
              title="Attach images, videos, or documents (or paste with Ctrl+V)"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Paperclip className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>Attach</span>
            </button>

            <button
              type="button"
              onClick={() => setTemplatesOpen((prev) => !prev)}
              aria-expanded={templatesOpen}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Wand2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>Functions</span>
            </button>

            <span className="text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {activeCount === 0
                ? 'Select at least 1 AI'
                : `${activeCount} active · Ctrl+V paste or drop files`}
            </span>
          </div>

          <button
            type="submit"
            disabled={isProcessingAttachments}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60 dark:hover:bg-blue-500 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            {isSending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Send New</span>
              </>
            ) : (
              <>
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Send</span>
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
}

