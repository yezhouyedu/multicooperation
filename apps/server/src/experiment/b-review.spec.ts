import { bReview } from './b-review';

const at = (ms: number) => new Date(ms);
const task = { bAssignedAt: at(0), aSubmittedAt: at(0), bCompletedAt: null, bViewedAInfoAt: null, bViewedAMaterialsAt: null };
const work = (segmentIndex: number, start: number, end: number) => ({
  phase: 'FORMAL' as const, type: 'WORK' as const, segmentIndex, startedAt: at(start), endsAt: at(end), completedAt: null,
});
describe('B effective review clock', () => {
  const rows = [work(1, -60000, 120000), { ...work(2, 120000, 220000), type: 'BREAK' as const }, work(3, 240000, 600000)];
  it('pauses during break and instructions and resumes at 180s', () => {
    for (const ms of [120000, 180000, 239999, 240000]) {
      expect(bReview(task, rows, at(ms))).toMatchObject({ bReviewRemainingSeconds: 180, bCorrectedCanSubmitAt: null });
    }
    expect(bReview(task, rows, at(419999))).toMatchObject({ bReviewRemainingSeconds: 1, bCorrectedCanSubmitAt: null });
    expect(bReview(task, rows, at(420000))).toMatchObject({ bReviewRemainingSeconds: 0, bCorrectedCanSubmitAt: at(420000), bPausedDurationMs: 120000 });
  });
  it('handles late A, missing A, two pauses, duplicates and a late poll', () => {
    const segments = [{ ...work(1, 0, 100000), completedAt: at(115000) }, work(3, 200000, 300000), work(3, 200000, 300000), work(5, 400000, 700000)];
    expect(bReview({ ...task, aSubmittedAt: null }, segments, at(500000))).toMatchObject({ bReviewThresholdAt: at(500000), bCorrectedCanSubmitAt: null });
    expect(bReview({ ...task, aSubmittedAt: at(520000) }, segments, at(540000))?.bCorrectedCanSubmitAt).toEqual(at(520000));
    expect(bReview(task, [work(5, 0, 100000)], at(1000000))?.bCorrectedCanSubmitAt).toBeNull();
  });
  it.each([[104286, 85673, 309821, 360438, false], [153610, 87899, 245619, 351571, true]])(
    'reconstructs the pretrial after %i ms', (first, pause, view, submit, early) => {
      const old = { ...task, bAssignedAt: null, bViewedAInfoAt: at(view + pause), bCompletedAt: at(submit + pause) };
      expect(bReview(old, [work(1, 0, first), work(3, first + pause, 900000)], at(900000), at(0))).toMatchObject({
        bCorrectedCanSubmitAt: at(300000 + pause), bEffectiveWorkMs: submit, bEarlyViewFlag: early, bEarlySubmitFlag: false,
      });
    });
});
