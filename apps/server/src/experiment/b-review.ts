import type { SessionSegmentState, TaskAssignment } from '@prisma/client';

export const reviewVersion = 'formal_work_300_v2';
export const reviewWindowMs = 300000;
type Segment = Pick<SessionSegmentState, 'phase' | 'type' | 'segmentIndex' | 'startedAt' | 'endsAt' | 'completedAt'>;
type ReviewTask = Pick<TaskAssignment, 'bAssignedAt' | 'aSubmittedAt' | 'bViewedAInfoAt' | 'bViewedAMaterialsAt' | 'bCompletedAt'>;

// A completed legacy segment uses its recorded stop. V2 also caps late polling at the deadline.
export function bReview(task: ReviewTask, segments: Segment[], now = new Date(), legacyStart?: Date | null) {
  const assigned = task.bAssignedAt ?? legacyStart;
  if (!assigned || !Number.isFinite(assigned.getTime())) return null;
  const start = assigned.getTime();
  const stop = Math.min(now.getTime(), task.bCompletedAt?.getTime() ?? Infinity);
  const intervals = segments.filter(s => s.phase === 'FORMAL' && s.type === 'WORK' && s.startedAt && (s.completedAt || s.endsAt))
    .map(s => ({
      index: s.segmentIndex, from: s.startedAt!.getTime(),
      to: Math.min((s.completedAt ?? s.endsAt)!.getTime(), task.bAssignedAt ? s.endsAt?.getTime() ?? Infinity : Infinity),
    })).sort((a,b) => a.from - b.from);
  let cursor = start, elapsed = 0, paused = 0;
  let completed: Date | null = null, segmentIndex: number | null = null;
  for (const interval of intervals) {
    const from = Math.max(cursor, interval.from);
    const to = Math.min(stop, interval.to);
    if (to <= from) continue;
    if (!completed) {
      paused += from - cursor;
      if (elapsed + to - from >= reviewWindowMs) {
        completed = new Date(from + reviewWindowMs - elapsed);
        segmentIndex = interval.index;
      }
    }
    elapsed += to - from;
    cursor = to;
  }
  if (!completed && intervals.some(s => s.index === 5 && s.to <= stop)) {
    paused += Math.max(0, Math.max(...intervals.map(s => s.to)) - cursor);
  } else if (!completed && !task.bCompletedAt && intervals.some(s => s.to >= start)) {
    paused += Math.max(0, stop - cursor);
  }
  const gate = completed && task.aSubmittedAt ? new Date(Math.max(+completed, +task.aSubmittedAt)) : null;
  const early = (at?: Date | null) => !at || !intervals.length ? null : !gate || at < gate;
  const views = [task.bViewedAInfoAt, task.bViewedAMaterialsAt].filter((d): d is Date => !!d).sort((a,b) => +a - +b);
  return {
    bTimingVersion: task.bAssignedAt ? reviewVersion : 'legacy_wall_clock',
    bEffectiveWorkMs: elapsed, bPausedDurationMs: paused,
    bReviewRemainingSeconds: Math.ceil(Math.max(0, reviewWindowMs - elapsed) / 1000),
    bReviewThresholdAt: completed as Date | null, bReviewSegmentIndex: segmentIndex, bCorrectedCanSubmitAt: gate,
    bEarlyViewFlag: early(views[0]), bEarlySubmitFlag: early(task.bCompletedAt),
  };
}
