import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, X } from 'lucide-react';
import type { RenderJobState, RenderStage } from '../shared/types';

interface RenderProgressDrawerProps {
  isOpen: boolean;
  job: RenderJobState | null;
  onClose: () => void;
}

const STAGES: Array<{ id: RenderStage; label: string }> = [
  { id: 'analyzing_beats', label: 'Analyzing Beats' },
  { id: 'generating_scenes', label: 'Generating Scene Clips' },
  { id: 'stitching_ffmpeg', label: 'Stitching with FFmpeg' },
  { id: 'completed', label: 'Done' },
];

const STAGE_ORDER: Record<RenderStage, number> = {
  queued: 0,
  analyzing_beats: 1,
  generating_scenes: 2,
  stitching_ffmpeg: 3,
  completed: 4,
  failed: 2,
};

export function RenderProgressDrawer({ isOpen, job, onClose }: RenderProgressDrawerProps) {
  const currentRank = job ? STAGE_ORDER[job.stage] : 0;

  return (
    <AnimatePresence>
      {isOpen && job && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs"
          />

          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            aria-label="Render progress"
            className="fixed top-0 right-0 z-50 flex h-full w-full max-w-md flex-col border-l border-white/[0.1] bg-[#0D0D10] shadow-2xl"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
              <div>
                <h2 className="text-sm font-semibold text-white">Live Render Queue</h2>
                <p className="font-mono text-[11px] text-zinc-500">
                  {job.jobId} · {job.providerId} · {job.resolution}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close progress drawer"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {/* Overall progress bar */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-white">{job.message}</span>
                  <span className="font-mono text-cyan-300 tabular-nums">{job.progressPct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className={`h-full transition-all duration-300 ${
                      job.stage === 'failed'
                        ? 'bg-rose-500'
                        : job.stage === 'completed'
                          ? 'bg-emerald-400'
                          : 'bg-cyan-400'
                    }`}
                    style={{ width: `${job.progressPct}%` }}
                  />
                </div>
              </div>

              {/* Pipeline Stage Checklist */}
              <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                <p className="text-xs font-medium text-zinc-400">Pipeline Stages</p>
                {STAGES.map((st, idx) => {
                  const stageRank = idx + 1;
                  const done = job.stage === 'completed' || currentRank > stageRank;
                  const active = job.stage === st.id && job.stage !== 'completed';
                  return (
                    <div
                      key={st.id}
                      className={`flex items-center justify-between rounded-lg px-3 py-2 text-xs ${
                        active
                          ? 'bg-cyan-400/[0.08] text-cyan-200 border border-cyan-400/25'
                          : done
                            ? 'text-zinc-200'
                            : 'text-zinc-500'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        {done ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                        ) : active ? (
                          <Loader2 className="h-4 w-4 text-cyan-400 animate-spin shrink-0" />
                        ) : (
                          <span className="h-4 w-4 rounded-full border border-zinc-700 shrink-0" />
                        )}
                        {st.id === 'generating_scenes' && job.currentSceneIndex > 0
                          ? `Generating Scene ${job.currentSceneIndex}/${job.totalScenes}`
                          : st.label}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Per-Scene Status Grid */}
              <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                <p className="text-xs font-medium text-zinc-400">Scene Jobs</p>
                <div className="grid grid-cols-2 gap-2">
                  {Object.entries(job.sceneStates).map(([sceneId, st], idx) => (
                    <div
                      key={sceneId}
                      className="flex items-center justify-between rounded-md border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[11px] font-mono"
                    >
                      <span className="text-zinc-300">S{String(idx + 1).padStart(2, '0')}</span>
                      <span className="flex items-center gap-1.5">
                        {st.status === 'rendered' && (
                          <span className="text-emerald-400">Done</span>
                        )}
                        {st.status === 'generating' && (
                          <span className="text-cyan-300 flex items-center gap-1">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Gen
                          </span>
                        )}
                        {st.status === 'retrying' && (
                          <span className="text-amber-300 flex items-center gap-1">
                            <RefreshCw className="h-3 w-3 animate-spin" />
                            Retry {st.retryCount}
                          </span>
                        )}
                        {st.status === 'failed' && (
                          <span className="text-rose-400 flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" />
                            Failed
                          </span>
                        )}
                        {st.status === 'pending' && <span className="text-zinc-500">Queued</span>}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Timestamped Worker Event Log */}
              <div className="space-y-2 border-t border-white/[0.06] pt-4">
                <p className="text-xs font-medium text-zinc-400">Worker Event Stream</p>
                <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#09090B] p-3 font-mono text-[11px] max-h-56 overflow-y-auto">
                  {job.logs.map((entry, idx) => (
                    <div key={idx} className="flex gap-2 leading-relaxed">
                      <span className="text-zinc-600 shrink-0 tabular-nums">{entry.timestamp}</span>
                      <span
                        className={
                          entry.level === 'error'
                            ? 'text-rose-400'
                            : entry.level === 'warn'
                              ? 'text-amber-300'
                              : entry.level === 'success'
                                ? 'text-emerald-300'
                                : 'text-zinc-300'
                        }
                      >
                        {entry.message}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
