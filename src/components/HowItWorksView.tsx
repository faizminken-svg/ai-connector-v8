import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { triggerClientExtensionZipDownload } from '../lib/extensionBundle';

interface HowItWorksViewProps {
  onGoToWorkspace: () => void;
}

export function HowItWorksView({ onGoToWorkspace }: HowItWorksViewProps) {
  const [downloaded, setDownloaded] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const handleDownload = () => {
    triggerClientExtensionZipDownload();
    setDownloaded(true);
  };

  const handleCopyExtensionsUrl = async () => {
    try {
      await navigator.clipboard?.writeText('chrome://extensions');
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <section className="mx-auto max-w-[920px] space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50">
          How Kaal Connects Directly to AI Websites (Zero APIs)
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
          Kaal does not use paid or third-party AI APIs to simulate answers. Instead, it connects directly to your real Meta AI, ChatGPT, Claude AI, and Gemini tabs in your browser.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#1a1d24]">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            01. Why a Browser Connector Extension is Needed
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            Websites like <span className="font-mono text-xs">chatgpt.com</span>,{' '}
            <span className="font-mono text-xs">claude.ai</span>, and{' '}
            <span className="font-mono text-xs">meta.ai</span> enforce browser security headers (<span className="font-mono text-xs">X-Frame-Options</span> and{' '}
            <span className="font-mono text-xs">frame-ancestors</span>) that block other websites from embedding them in hidden iframes or reading their replies. Installing the lightweight Chrome/Edge Browser Connector lets Kaal talk directly to your own logged-in browser tabs.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#1a1d24]">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            02. Setup Steps (30 Seconds, No API Keys)
          </h2>
          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
            <li>Download the Browser Connector ZIP and extract it into a folder (for example via &ldquo;Extract All...&rdquo;).</li>
            <li>
              Open <span className="font-mono text-xs">chrome://extensions</span> (or{' '}
              <span className="font-mono text-xs">edge://extensions</span>) and turn ON{' '}
              <strong className="text-slate-900 dark:text-slate-200">Developer mode</strong>.
            </li>
            <li>
              Click <strong className="text-slate-900 dark:text-slate-200">Load unpacked</strong> and select the extracted folder that contains{' '}
              <span className="font-mono text-xs">manifest.json</span> directly inside it.
            </li>
            <li>
              Refresh Kaal, sign in once on Meta AI, ChatGPT, or Claude AI, then chat in Kaal — every answer, image, video, file, and live website preview streams back cleanly.
            </li>
          </ol>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download Browser Connector (.zip)</span>
            </button>
            <button
              type="button"
              onClick={handleCopyExtensionsUrl}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {copiedUrl ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy chrome://extensions</span>
                </>
              )}
            </button>
          </div>

          {downloaded && (
            <p className="mt-3 text-xs font-medium text-blue-700 dark:text-blue-400">
              Archive saved cleanly as promptbridge-extension.zip. Extract it and load unpacked in chrome://extensions.
            </p>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#1a1d24]">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Supported Bulk URL Upload Formats
        </h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Upload a <span className="font-mono text-xs">.txt</span>, <span className="font-mono text-xs">.csv</span>, or <span className="font-mono text-xs">.json</span> file using Add AI URL:
        </p>
        <pre className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-200">{`# Plain .txt (one website URL per line)
https://www.meta.ai
https://chatgpt.com
https://claude.ai

# Or .csv (Name,URL)
Perplexity,https://www.perplexity.ai`}</pre>

        <div className="mt-4">
          <button
            type="button"
            onClick={onGoToWorkspace}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-[#111317] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Back to Workspace
          </button>
        </div>
      </div>
    </section>
  );
}
