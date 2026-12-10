import { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Save,
} from 'lucide-react';
import type { ChannelResponse } from '../lib/channels';
import { ProviderMark } from './ProviderMark';
import { FormattedText } from './FormattedText';

interface ResponseCardProps {
  result: ChannelResponse;
  prompt: string;
  isLoading: boolean;
  onRetry: (channelId: string) => void;
  onRefreshLatest: (channelId: string) => void;
  onSaveManualAnswer: (channelId: string, answer: string) => void;
  onSwitchToBridge?: (channelId: string) => void;
}

export function ResponseCard({
  result,
  prompt,
  isLoading,
  onRetry,
  onRefreshLatest,
  onSaveManualAnswer,
  onSwitchToBridge,
}: ResponseCardProps) {
  const [copiedAnswer, setCopiedAnswer] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [manualText, setManualText] = useState(result.answer || '');
  const [frameReloadKey, setFrameReloadKey] = useState(0);

  const handleCopyAnswer = async () => {
    if (!result.answer) return;
    try {
      await navigator.clipboard?.writeText(result.answer);
      setCopiedAnswer(true);
      setTimeout(() => setCopiedAnswer(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard?.writeText(prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleSaveManual = () => {
    const clean = manualText.trim();
    if (!clean) return;
    onSaveManualAnswer(result.channelId, clean);
  };

  const host = (() => {
    try {
      return new URL(result.url).hostname;
    } catch {
      return result.url;
    }
  })();

  return (
    <article
      data-testid={`response-card-${result.provider}`}
      className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#1a1d24]"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800 sm:flex-nowrap">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <ProviderMark provider={result.provider} name={result.channelName} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
              {result.channelName}
            </h3>
            <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {host} ·{' '}
              {result.mode === 'embedded-frame'
                ? 'Embedded Frame'
                : 'Browser Connector Tab'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {result.status === 'success' && result.mode === 'browser-bridge' && (
            <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 tabular-nums dark:text-emerald-400 whitespace-nowrap">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span>
                Confirmed{result.latencyMs > 0 ? ` · ${(result.latencyMs / 1000).toFixed(1)}s` : ''}
              </span>
            </span>
          )}

          {result.mode === 'browser-bridge' && (
            <button
              type="button"
              onClick={() => onRefreshLatest(result.channelId)}
              disabled={isLoading}
              title={`Fetch latest reply from ${result.channelName} tab`}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <RefreshCw
                className={`h-3 w-3 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Check Reply</span>
            </button>
          )}

          {result.answer && (
            <button
              type="button"
              onClick={handleCopyAnswer}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {copiedAnswer ? (
                <>
                  <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          )}

          <a
            href={result.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            <span>Open</span>
          </a>
        </div>
      </header>

      <div className="flex-1 p-4">
        {result.mode === 'embedded-frame' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-300">
              <span>Copy your prompt and paste it directly inside the embedded page below.</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  {copiedPrompt ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                      <span>Prompt Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      <span>Copy Prompt</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setFrameReloadKey((k) => k + 1)}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>Reload</span>
                </button>
                {onSwitchToBridge && (
                  <button
                    type="button"
                    onClick={() => onSwitchToBridge(result.channelId)}
                    className="inline-flex items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-300 whitespace-nowrap"
                  >
                    <span>Switch to Browser Tab</span>
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              If the website shows a blank box or refuses embedding, click Switch to Browser Tab above to connect automatically via the Browser Connector.
            </p>
            <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
              <iframe
                key={frameReloadKey}
                src={result.url}
                title={result.channelName}
                referrerPolicy="no-referrer"
                className="h-[460px] w-full bg-white"
              />
            </div>
          </div>
        ) : isLoading || result.status === 'streaming' ? (
          <div className="space-y-3">
            <div
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                result.stage === 'thinking'
                  ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
                  : 'border-blue-100 bg-blue-50 text-blue-800 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200'
              }`}
            >
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              <span>
                {result.statusNote ||
                  (result.stage === 'thinking'
                    ? `${result.channelName} is thinking — waiting for final answer...`
                    : `Sending prompt to your ${result.channelName} browser tab and reading its reply...`)}
              </span>
            </div>
            {result.answer && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Live reply (still generating — waiting for confirmation):
                </p>
                <FormattedText text={result.answer} />
              </div>
            )}
          </div>
        ) : result.status === 'waiting-portal' ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-300">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Ready for {result.channelName} Tab
              </p>
              <p className="mt-1">
                Install and connect the Browser Connector extension to send prompts automatically, or open {result.channelName} directly and paste the reply below to compare side by side.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a
                  href={result.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleCopyPrompt}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open {result.channelName} &amp; Copy Prompt</span>
                </a>
              </div>
            </div>

            <div>
              <label
                htmlFor={`manual-reply-${result.channelId}`}
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Or paste {result.channelName}&rsquo;s reply here:
              </label>
              <textarea
                id={`manual-reply-${result.channelId}`}
                rows={4}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder={`Paste answer from ${result.channelName}...`}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#111317] dark:text-slate-100 dark:focus:border-blue-500"
              />
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveManual}
                  disabled={!manualText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Save className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save Reply</span>
                </button>
              </div>
            </div>
          </div>
        ) : result.status === 'error' ? (
          <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/35 dark:text-red-300">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Could not complete automation on {result.channelName}
                </p>
                <p className="leading-relaxed">
                  {result.errorMessage ||
                    `Make sure you are signed in to ${result.channelName} in your browser tab, then retry or click Check Reply.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onRetry(result.channelId)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry Send</span>
              </button>
              <button
                type="button"
                onClick={() => onRefreshLatest(result.channelId)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 dark:border-red-900/60 dark:bg-[#111317] dark:text-red-300 dark:hover:bg-red-950/60"
              >
                <span>Check Reply Only</span>
              </button>
              <a
                href={result.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 dark:border-red-900/60 dark:bg-[#111317] dark:text-red-300 dark:hover:bg-red-950/60"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Open {result.channelName} Tab</span>
              </a>
            </div>
          </div>
        ) : result.answer ? (
          <FormattedText text={result.answer} />
        ) : (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-400">
            Response completed with empty visible text. Click{' '}
            <button
              type="button"
              onClick={() => onRefreshLatest(result.channelId)}
              className="font-semibold text-blue-600 underline hover:text-blue-700 dark:text-blue-400"
            >
              Check Reply
            </button>{' '}
            to re-read the AI tab.
          </div>
        )}
      </div>
    </article>
  );
}
