import type { ChannelProvider } from '../lib/channels';

interface ProviderMarkProps {
  provider: ChannelProvider;
  name: string;
  size?: 'sm' | 'md';
}

const PROVIDER_STYLES: Record<
  ChannelProvider,
  { bg: string; text: string; abbr: string }
> = {
  chatgpt: {
    bg: 'bg-emerald-50 border-emerald-200 dark:bg-emerald-950/60 dark:border-emerald-800/70',
    text: 'text-emerald-800 dark:text-emerald-300',
    abbr: 'CG',
  },
  claude: {
    bg: 'bg-amber-50 border-amber-200 dark:bg-amber-950/60 dark:border-amber-800/70',
    text: 'text-amber-900 dark:text-amber-300',
    abbr: 'CL',
  },
  meta: {
    bg: 'bg-blue-50 border-blue-200 dark:bg-blue-950/60 dark:border-blue-800/70',
    text: 'text-blue-800 dark:text-blue-300',
    abbr: 'MA',
  },
  gemini: {
    bg: 'bg-indigo-50 border-indigo-200 dark:bg-indigo-950/60 dark:border-indigo-800/70',
    text: 'text-indigo-800 dark:text-indigo-300',
    abbr: 'GM',
  },
  perplexity: {
    bg: 'bg-teal-50 border-teal-200 dark:bg-teal-950/60 dark:border-teal-800/70',
    text: 'text-teal-800 dark:text-teal-300',
    abbr: 'PX',
  },
  grok: {
    bg: 'bg-slate-100 border-slate-300 dark:bg-slate-800 dark:border-slate-700',
    text: 'text-slate-900 dark:text-slate-200',
    abbr: 'GK',
  },
  deepseek: {
    bg: 'bg-sky-50 border-sky-200 dark:bg-sky-950/60 dark:border-sky-800/70',
    text: 'text-sky-800 dark:text-sky-300',
    abbr: 'DS',
  },
  custom: {
    bg: 'bg-slate-100 border-slate-200 dark:bg-slate-800 dark:border-slate-700',
    text: 'text-slate-700 dark:text-slate-300',
    abbr: 'AI',
  },
};

export function ProviderMark({ provider, name, size = 'md' }: ProviderMarkProps) {
  const style = PROVIDER_STYLES[provider] ?? PROVIDER_STYLES.custom;
  const label =
    provider === 'custom' && name.trim().length >= 2
      ? name.trim().slice(0, 2).toUpperCase()
      : style.abbr;

  const sizeClass =
    size === 'sm' ? 'h-6 w-6 rounded-md text-[10px]' : 'h-8 w-8 rounded-lg text-xs';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center border font-mono font-semibold tracking-tight ${sizeClass} ${style.bg} ${style.text}`}
    >
      {label}
    </span>
  );
}
