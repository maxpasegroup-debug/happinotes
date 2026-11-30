const stages = ['QUEUED', 'BUILDING', 'DEPLOYING', 'RUNNING'] as const;
type Stage = typeof stages[number];

function StageIcon({ stage, animate }: { stage: Stage; animate: boolean }) {
  const icons = {
    QUEUED: <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 6v6l4 2" className={animate ? 'origin-center motion-safe:animate-[spin_8s_steps(8,end)_infinite]' : undefined} />
    </>,
    BUILDING: <g className={animate ? 'origin-center motion-safe:animate-[spin_4s_linear_infinite]' : undefined}>
      <path d="m10 3-.5 2-2 .9-1.8-1L3.6 8.5l1.6 1.4-.2 2.1.2 2.1-1.6 1.4 2.1 3.6 1.8-1 2 .9.5 2h4l.5-2 2-.9 1.8 1 2.1-3.6-1.6-1.4.2-2.1-.2-2.1 1.6-1.4-2.1-3.6-1.8 1-2-.9-.5-2z" />
      <circle cx="12" cy="12" r="3" />
    </g>,
    DEPLOYING: <>
      <path d="M5 17v3h14v-3" />
      <path d="M12 15V6m-5 5 5-5 5 5" className={animate ? 'motion-safe:animate-bounce' : undefined} />
    </>,
    RUNNING: <>
      <circle cx="12" cy="12" r="6" className={animate ? 'origin-center motion-safe:animate-[ping_2s_ease-out_infinite]' : undefined} />
      <circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
    </>,
  };
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{icons[stage]}</svg>;
}

export default function DeploymentStages({ status, live }: { status: string; live: boolean }) {
  const currentStage = status === 'SUCCESS' ? 'RUNNING' : status === 'WAITING' ? 'QUEUED' : status;
  const currentIndex = stages.findIndex(stage => stage === currentStage);
  return <ol aria-label="Deployment stages" className="mt-5 flex flex-wrap gap-2">
    {stages.map((stage, index) => {
      const current = index === currentIndex;
      const complete = index < currentIndex;
      const tone = current
        ? stage === 'RUNNING' ? 'border-success/40 bg-success/10 text-success-700 dark:text-success-400' : 'border-primary/40 bg-primary/10 text-primary'
        : 'border-divider text-default-500';
      return <li key={stage} aria-current={current ? 'step' : undefined} className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium ${tone}`}>
        <span className="font-mono text-[10px] tabular-nums">0{index + 1}</span>
        {complete ? <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4 4 10-10" /></svg> : <StageIcon stage={stage} animate={current && live} />}
        {stage}{complete && <span className="sr-only"> completed</span>}
      </li>;
    })}
  </ol>;
}
