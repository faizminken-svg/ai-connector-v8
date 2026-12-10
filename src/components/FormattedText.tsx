import { Fragment, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Film,
  ImageIcon,
  Maximize2,
  RefreshCw,
  Volume2,
  X,
} from 'lucide-react';
import {
  buildHtmlPreviewSrcDoc,
  buildReactPreviewSrcDoc,
  getCodeFileMeta,
  isPreviewableHtmlCode,
  isPreviewableReactCode,
  parseMarkdownBlocks,
  type InlineSegment,
} from '../lib/formatMarkdown';

function InlineContent({ segments }: { segments: InlineSegment[] }) {
  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.type === 'bold') {
          return (
            <strong key={idx} className="font-semibold text-slate-900 dark:text-slate-50">
              {seg.value}
            </strong>
          );
        }
        if (seg.type === 'italic') {
          return (
            <em key={idx} className="italic text-slate-800 dark:text-slate-200">
              {seg.value}
            </em>
          );
        }
        if (seg.type === 'code') {
          return (
            <code
              key={idx}
              className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800 dark:bg-slate-800 dark:text-slate-200"
            >
              {seg.value}
            </code>
          );
        }
        if (seg.type === 'link') {
          return (
            <a
              key={idx}
              href={seg.href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-blue-600 underline decoration-blue-300 underline-offset-2 hover:text-blue-700 dark:text-blue-400 dark:decoration-blue-700 dark:hover:text-blue-300"
            >
              {seg.label}
            </a>
          );
        }
        return <Fragment key={idx}>{seg.value}</Fragment>;
      })}
    </>
  );
}

// Preview srcdoc builders imported from ../lib/formatMarkdown

function inferImageFilename(src: string): string {
  if (src.startsWith('data:image/webp')) return 'ai-image.webp';
  if (src.startsWith('data:image/jpeg') || src.startsWith('data:image/jpg')) return 'ai-image.jpg';
  if (src.startsWith('data:image/svg+xml')) return 'ai-image.svg';
  return 'ai-image.png';
}

function ImageBlockView({ alt, src }: { alt: string; src: string }) {
  const [loadFailed, setLoadFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const isHttp = /^https?:\/\//i.test(src);

  const handleDownloadImage = () => {
    try {
      const a = document.createElement('a');
      a.href = src;
      a.download = inferImageFilename(src);
      a.rel = 'noopener noreferrer';
      a.target = '_blank';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      // Ignore download failure
    }
  };

  return (
    <>
      <figure className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-[#111317]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-[#161920]">
          <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span className="truncate">{alt || 'Generated Image'}</span>
          </span>
          <div className="flex items-center gap-1.5">
            {!loadFailed && (
              <button
                type="button"
                onClick={() => setZoomed(true)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                <span>Expand</span>
              </button>
            )}
            {!isHttp ? (
              <button
                type="button"
                onClick={handleDownloadImage}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>Download</span>
              </button>
            ) : (
              <a
                href={src}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                <span>Open Image</span>
              </a>
            )}
          </div>
        </div>

        {loadFailed ? (
          <div className="p-4 text-xs text-slate-600 dark:text-slate-400">
            Could not display external image directly in this frame.{' '}
            {isHttp && (
              <a
                href={src}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-600 underline hover:text-blue-700 dark:text-blue-400"
              >
                Open image in new tab
              </a>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center bg-slate-100/70 p-2 dark:bg-[#0d0f14]">
            <img
              src={src}
              alt={alt || 'Generated AI image'}
              referrerPolicy="no-referrer"
              onError={() => setLoadFailed(true)}
              className="max-h-[420px] w-auto max-w-full rounded object-contain"
            />
          </div>
        )}
      </figure>

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt || 'Expanded AI image'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 p-4"
          onClick={() => setZoomed(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-auto rounded-xl border border-slate-200 bg-white p-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex items-center justify-between gap-4">
              <span className="truncate text-xs font-semibold text-slate-800">
                {alt || 'AI Generated Image'}
              </span>
              <button
                type="button"
                onClick={() => setZoomed(false)}
                aria-label="Close image preview"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <img
              src={src}
              alt={alt || 'Generated AI image'}
              referrerPolicy="no-referrer"
              className="max-h-[78vh] w-auto max-w-full rounded object-contain"
            />
          </div>
        </div>
      )}
    </>
  );
}

function VideoBlockView({ title, src }: { title: string; src: string }) {
  const [failed, setFailed] = useState(false);
  const isHttp = /^https?:\/\//i.test(src);

  return (
    <figure className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-[#111317]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-[#161920]">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
          <Film className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <span className="truncate">{title}</span>
        </span>
        <a
          href={src}
          target="_blank"
          rel="noopener noreferrer"
          download={isHttp ? undefined : 'ai-video.mp4'}
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
          <span>{isHttp ? 'Open Video' : 'Download Video'}</span>
        </a>
      </div>
      {failed ? (
        <div className="p-4 text-xs text-slate-600 dark:text-slate-400">
          Could not play this video directly inside the card.{' '}
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-blue-600 underline hover:text-blue-700 dark:text-blue-400"
          >
            Open video in new tab
          </a>
        </div>
      ) : (
        <div className="bg-slate-950 p-2">
          <video
            src={src}
            controls
            playsInline
            onError={() => setFailed(true)}
            className="mx-auto max-h-[380px] w-full rounded"
          />
        </div>
      )}
    </figure>
  );
}

function AudioBlockView({ title, src }: { title: string; src: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-[#111317]">
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
          <Volume2 className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <span className="truncate">{title}</span>
        </span>
        <a
          href={src}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
        >
          <Download className="h-3 w-3" aria-hidden="true" />
          <span>Download</span>
        </a>
      </div>
      <audio src={src} controls className="w-full" />
    </div>
  );
}

function FileBlockView({ filename, src }: { filename: string; src: string }) {
  const isHttp = /^https?:\/\//i.test(src);
  const extMatch = /\.([a-z0-9]{1,6})(?:$|[?#])/i.exec(filename);
  const extLabel = extMatch ? extMatch[1].toUpperCase() : 'FILE';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 dark:border-slate-800 dark:bg-[#111317]">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white font-mono text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200">
          {extLabel}
        </span>
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">{filename}</p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">AI generated attachment</p>
        </div>
      </div>
      <a
        href={src}
        download={isHttp ? undefined : filename}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#1a1d24] dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
      >
        {isHttp ? (
          <>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open / Download</span>
          </>
        ) : (
          <>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download File</span>
          </>
        )}
      </a>
    </div>
  );
}

function CodeBlockView({
  language,
  code,
  pairedCss = '',
  pairedJs = '',
}: {
  language: string;
  code: string;
  pairedCss?: string;
  pairedJs?: string;
}) {
  const [copied, setCopied] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [expandedModal, setExpandedModal] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);

  const fileMeta = useMemo(() => getCodeFileMeta(language, code), [language, code]);
  const canPreviewHtml = isPreviewableHtmlCode(language, code);
  const canPreviewReact = !canPreviewHtml && isPreviewableReactCode(language, code);
  const canPreview = canPreviewHtml || canPreviewReact;
  const isSvg = language.toLowerCase() === 'svg' || code.trim().toLowerCase().startsWith('<svg');

  const previewSrcDoc = useMemo(() => {
    if (canPreviewHtml) {
      return buildHtmlPreviewSrcDoc(language, code, pairedCss, pairedJs);
    }
    if (canPreviewReact) {
      return buildReactPreviewSrcDoc(code, pairedCss);
    }
    return '';
  }, [canPreviewHtml, canPreviewReact, language, code, pairedCss, pairedJs]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleDownloadCodeFile = () => {
    try {
      const content =
        canPreviewHtml && !isSvg && pairedCss && !code.toLowerCase().includes('<html')
          ? previewSrcDoc
          : code;
      const blob = new Blob([content], { type: fileMeta.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileMeta.filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch {
      // Ignore download failure
    }
  };

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950 text-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-1.5 text-xs">
          <span className="font-mono font-medium uppercase tracking-wide text-slate-300">
            {fileMeta.label}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {canPreview && (
              <>
                <button
                  type="button"
                  onClick={() => setShowPreview((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded bg-blue-600 px-2 py-1 text-xs font-medium text-white hover:bg-blue-500 whitespace-nowrap"
                >
                  {showPreview ? (
                    <>
                      <Code2 className="h-3 w-3" aria-hidden="true" />
                      <span>Show Code</span>
                    </>
                  ) : (
                    <>
                      <Eye className="h-3 w-3" aria-hidden="true" />
                      <span>Live Preview</span>
                    </>
                  )}
                </button>
                {showPreview && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPreviewKey((k) => k + 1)}
                      aria-label="Reload live preview"
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setExpandedModal(true)}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
                    >
                      <Maximize2 className="h-3 w-3" aria-hidden="true" />
                      <span>Expand</span>
                    </button>
                  </>
                )}
              </>
            )}
            <button
              type="button"
              onClick={handleDownloadCodeFile}
              className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
            >
              <Download className="h-3 w-3" aria-hidden="true" />
              <span>Download .{fileMeta.ext}</span>
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
            >
              {copied ? (
                <>
                  <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                  <span className="text-emerald-300">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  <span>Copy Code</span>
                </>
              )}
            </button>
          </div>
        </div>

        {showPreview && canPreview ? (
          <iframe
            key={previewKey}
            title={canPreviewReact ? 'Generated React Preview' : 'Generated Website Preview'}
            srcDoc={previewSrcDoc}
            sandbox="allow-scripts"
            className="h-[380px] w-full bg-white"
          />
        ) : (
          <pre className="max-h-[360px] overflow-auto p-3 font-mono text-xs leading-relaxed text-slate-100">
            <code>{code}</code>
          </pre>
        )}
      </div>

      {expandedModal && canPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Expanded Live Preview"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4"
          onClick={() => setExpandedModal(false)}
        >
          <div
            className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <span className="text-sm font-semibold text-slate-900">
                Full Live Preview ({fileMeta.filename})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadCodeFile}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download .{fileMeta.ext}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExpandedModal(false)}
                  aria-label="Close expanded preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </header>
            <iframe
              title="Expanded Generated Preview"
              srcDoc={previewSrcDoc}
              sandbox="allow-scripts"
              className="w-full flex-1 bg-white"
            />
          </div>
        </div>
      )}
    </>
  );
}

export function FormattedText({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);

  const siblingCss = useMemo(
    () =>
      blocks
        .filter((b): b is Extract<typeof b, { type: 'codeblock' }> => b.type === 'codeblock' && b.language === 'css')
        .map((b) => b.code)
        .join('\n'),
    [blocks],
  );
  const siblingJs = useMemo(
    () =>
      blocks
        .filter(
          (b): b is Extract<typeof b, { type: 'codeblock' }> =>
            b.type === 'codeblock' && (b.language === 'js' || b.language === 'javascript'),
        )
        .map((b) => b.code)
        .join('\n'),
    [blocks],
  );

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-800 dark:text-slate-200">
      {blocks.map((block, idx) => {
        if (block.type === 'image') {
          return <ImageBlockView key={idx} alt={block.alt} src={block.src} />;
        }
        if (block.type === 'video') {
          return <VideoBlockView key={idx} title={block.title} src={block.src} />;
        }
        if (block.type === 'audio') {
          return <AudioBlockView key={idx} title={block.title} src={block.src} />;
        }
        if (block.type === 'file') {
          return <FileBlockView key={idx} filename={block.filename} src={block.src} />;
        }
        if (block.type === 'codeblock') {
          return (
            <CodeBlockView
              key={idx}
              language={block.language}
              code={block.code}
              pairedCss={siblingCss}
              pairedJs={siblingJs}
            />
          );
        }
        if (block.type === 'hr') {
          return <hr key={idx} className="my-2 border-slate-200 dark:border-slate-800" />;
        }
        if (block.type === 'heading') {
          return (
            <h4 key={idx} className="pt-1 text-sm font-semibold text-slate-900 dark:text-slate-50">
              <InlineContent segments={block.segments} />
            </h4>
          );
        }
        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={idx}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-300"
            >
              {block.lines.map((qLine, qIdx) => (
                <p key={qIdx}>
                  <InlineContent segments={qLine} />
                </p>
              ))}
            </blockquote>
          );
        }
        if (block.type === 'table') {
          return (
            <div key={idx} className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700 dark:border-slate-800 dark:bg-[#111317] dark:text-slate-200">
                    {block.headers.map((cell, cIdx) => (
                      <th key={cIdx} className="px-3 py-2">
                        <InlineContent segments={cell} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white dark:divide-slate-800 dark:bg-[#1a1d24]">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx} className="hover:bg-slate-50/70 dark:hover:bg-[#111317]/60">
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 text-slate-700 dark:text-slate-300">
                          <InlineContent segments={cell} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={idx} className="list-disc space-y-1.5 pl-5">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>
                  <InlineContent segments={item} />
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={idx} className="list-decimal space-y-1.5 pl-5">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>
                  <InlineContent segments={item} />
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={idx}>
            <InlineContent segments={block.segments} />
          </p>
        );
      })}
    </div>
  );
}
