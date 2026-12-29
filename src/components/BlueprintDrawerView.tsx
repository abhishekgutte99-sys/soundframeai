import { useEffect, useState } from 'react';
import { Check, Copy, Loader2 } from 'lucide-react';

interface BlueprintDoc {
  key: string;
  label: string;
  subtitle: string;
}

const DOC_TABS: BlueprintDoc[] = [
  {
    key: 'architecture',
    label: 'Architecture & Tree',
    subtitle: 'Mermaid diagram & production folder layout',
  },
  {
    key: 'prisma',
    label: 'Prisma SQL Schema',
    subtitle: 'Users, Projects, AudioTracks, Scenes, RenderJobs',
  },
  {
    key: 'directorSchema',
    label: 'Director JSON Schema',
    subtitle: 'Formal Draft 2020-12 contract for structured cuts',
  },
  {
    key: 'ffmpegWorker',
    label: 'FFmpeg Worker',
    subtitle: 'Beat-matched trim, xfade transitions & ASS captions',
  },
  {
    key: 'videoProvider',
    label: 'Video Provider Adapter',
    subtitle: 'Mock default + Kling, Runway, Luma, Sora, Wan',
  },
  {
    key: 'pythonAudio',
    label: 'Python Audio Worker',
    subtitle: 'librosa BPM/beat analysis & Whisper timestamps',
  },
];

export function BlueprintDrawerView() {
  const [activeKey, setActiveKey] = useState<string>('architecture');
  const [filePath, setFilePath] = useState<string>('');
  const [content, setContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    fetch(`/api/blueprints/${activeKey}`)
      .then(async (res) => {
        const data = (await res.json()) as { path?: string; content?: string; error?: string };
        if (!res.ok) throw new Error(data.error || 'Could not load blueprint file.');
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        setFilePath(data.path || '');
        setContent(data.content || '');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load blueprint.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeKey]);

  const handleCopy = () => {
    void navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const activeDoc = DOC_TABS.find((t) => t.key === activeKey) ?? DOC_TABS[0];

  return (
    <section className="mx-auto max-w-[1440px] px-6 py-8 space-y-6">
      <div className="space-y-1">
        <p className="text-xs font-mono text-cyan-400">Engineering Deliverables</p>
        <h1 className="text-2xl lg:text-3xl font-bold tracking-tight text-white">
          System Architecture & Source Specifications
        </h1>
        <p className="text-sm text-zinc-400 max-w-2xl">
          Inspect and copy the live repository deliverables: architecture diagram, PostgreSQL Prisma schema, AI Director JSON Schema contract, FFmpeg assembly worker, modular video provider interface, and Python DSP worker.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <nav className="lg:col-span-3 space-y-1.5" aria-label="Blueprint documents">
          {DOC_TABS.map((doc) => {
            const active = doc.key === activeKey;
            return (
              <button
                key={doc.key}
                type="button"
                onClick={() => setActiveKey(doc.key)}
                className={`w-full rounded-lg border px-4 py-3 text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-cyan-400/50 bg-cyan-400/[0.08] text-white'
                    : 'border-white/[0.06] bg-[#111114] text-zinc-400 hover:border-white/[0.16] hover:text-zinc-200'
                }`}
              >
                <p className="text-xs font-semibold">{doc.label}</p>
                <p className="text-[11px] text-zinc-500 mt-0.5">{doc.subtitle}</p>
              </button>
            );
          })}
        </nav>

        <div className="lg:col-span-9 rounded-xl border border-white/[0.08] bg-[#111114] overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3">
            <div>
              <p className="text-xs font-semibold text-white">{activeDoc.label}</p>
              <p className="font-mono text-[11px] text-zinc-500">{filePath}</p>
            </div>
            <button
              type="button"
              disabled={!content}
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-white/[0.12] text-zinc-200 hover:bg-white/[0.06] disabled:opacity-50 cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy File'}
            </button>
          </div>

          <div className="p-5 bg-[#09090B] max-h-[68vh] overflow-auto">
            {isLoading ? (
              <div className="flex items-center gap-2 py-12 justify-center text-xs text-zinc-400">
                <Loader2 className="h-4 w-4 animate-spin text-cyan-400" />
                Loading repository file…
              </div>
            ) : error ? (
              <p className="text-xs text-rose-400">{error}</p>
            ) : (
              <pre className="font-mono text-xs text-zinc-300 leading-relaxed whitespace-pre">
                {content}
              </pre>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
