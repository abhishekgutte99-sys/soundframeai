import type { WorkflowStep } from '../shared/types';

interface StudioHeaderProps {
  activeStep: WorkflowStep;
  onSelectStep: (step: WorkflowStep) => void;
  hasAudio: boolean;
  hasScenes: boolean;
  isRendering: boolean;
  onOpenProgressDrawer: () => void;
  onPrimaryAction: () => void;
  primaryActionLabel: string;
}

const STEP_ITEMS: Array<{ id: WorkflowStep; num: string; label: string }> = [
  { id: 'upload', num: '1', label: 'Upload' },
  { id: 'direct', num: '2', label: 'Direct' },
  { id: 'storyboard', num: '3', label: 'Storyboard' },
  { id: 'render', num: '4', label: 'Render' },
];

export function StudioHeader({
  activeStep,
  onSelectStep,
  hasAudio,
  hasScenes,
  isRendering,
  onOpenProgressDrawer,
  onPrimaryAction,
  primaryActionLabel,
}: StudioHeaderProps) {
  return (
    <header className="sticky top-0 z-40 h-16 w-full border-b border-white/[0.08] bg-[#09090B]/90 backdrop-blur-xl">
      <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-8 px-6">
        {/* Zone 1: Single-line brand wordmark */}
        <button
          type="button"
          onClick={() => onSelectStep('upload')}
          className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 hover:text-cyan-300 transition-colors cursor-pointer"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          SoundFrame
        </button>

        {/* Zone 2: Clean single-line workflow & blueprint links */}
        <nav aria-label="Studio workflow" className="hidden md:flex items-center gap-6 text-sm font-medium">
          {STEP_ITEMS.map((item) => {
            const isActive = activeStep === item.id;
            const disabled =
              (item.id === 'direct' && !hasAudio) ||
              (item.id === 'storyboard' && !hasScenes) ||
              (item.id === 'render' && !hasScenes);

            return (
              <button
                key={item.id}
                type="button"
                disabled={disabled}
                onClick={() => onSelectStep(item.id)}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? 'text-white'
                    : disabled
                      ? 'text-zinc-600 cursor-not-allowed'
                      : 'text-zinc-400 hover:text-zinc-100 cursor-pointer'
                }`}
              >
                <span className={`font-mono text-xs mr-1.5 ${isActive ? 'text-cyan-400' : 'text-zinc-600'}`}>
                  {item.num}.
                </span>
                {item.label}
                {isActive && (
                  <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-cyan-400" />
                )}
              </button>
            );
          })}

          <span className="h-4 w-px bg-white/[0.1]" aria-hidden="true" />

          <button
            type="button"
            onClick={() => onSelectStep('blueprint')}
            className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              activeStep === 'blueprint' ? 'text-white' : 'text-zinc-400 hover:text-zinc-100'
            }`}
          >
            Architecture
            {activeStep === 'blueprint' && (
              <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-cyan-400" />
            )}
          </button>
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={isRendering ? onOpenProgressDrawer : onPrimaryAction}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-400 text-[#09090B] hover:bg-cyan-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRendering ? 'View Progress' : primaryActionLabel}
          </button>
        </div>
      </div>
    </header>
  );
}
