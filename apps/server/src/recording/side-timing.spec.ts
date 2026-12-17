import { answerTiming, sideTiming } from './side-timing';

const event = (eventType: string, at: number, payload: unknown = {}) => ({eventType, eventAt: new Date(at), payload});
const open = event('side_task_opened', 200);
const release = event('side_task_released', 100);
const visit = { reactionTimeVersion: 'item_v2', firstViewedAt: new Date(5000).toISOString(),
  lastViewedAt: new Date(6000).toISOString(), viewCount: 2, cumulativeViewDurationMs: 300 };
const click = { ...visit, clientAnsweredAt: visit.lastViewedAt, reactionTimeMsV2: 0 };

it('flags storage loss or a changed visit origin without replacing click timing', () => {
  const answer = event('side_task_answered', 400, answerTiming(click));
  expect(sideTiming([event('side_task_opened', 200, {...visit,firstViewedAt:visit.lastViewedAt})],answer))
    .toMatchObject({viewContinuityRisk:true,reactionTimeMsV2:0});
  expect(sideTiming([],event('side_task_answered',400,answerTiming({...click,storageUnavailable:true}))))
    .toMatchObject({viewContinuityRisk:true});
  expect(sideTiming([open]).viewContinuityRisk).toBeNull();
});

it('keeps zero and uses the click snapshot despite missing or late opens and client clock skew', () => {
  const answer = event('side_task_answered', 400, answerTiming(click));
  expect(sideTiming([event('side_task_opened', 450, visit)], answer, release)).toMatchObject({
    ...click, reactionTimeMs: 0, arrivalToAnswerMs: 300,
  });
});

it('never substitutes a panel duration for missing or corrupt v2 timing', () => {
  for (const value of [null, -1, 301, '10']) {
    const answer = event('side_task_answered', 400, answerTiming({...click, reactionTimeMsV2:value}));
    expect(sideTiming([open], answer)).toMatchObject({reactionTimeVersion:'item_v2', reactionTimeMs:null});
  }
});

it('keeps legacy timings separate and ignores post-answer panel visits', () => {
  const answer = event('side_task_answered', 400);
  const late = event('side_task_opened', 500);
  expect(sideTiming([open,late],answer)).toMatchObject({reactionTimeVersion:'panel_v1',reactionTimeMs:200,reactionTimeMsV2:null});
  expect(sideTiming([late],answer)).toMatchObject({reactionTimeMs:null,openedAt:null});
});

it('takes the latest unanswered visit snapshot without adding duplicate or reordered reports', () => {
  const end = event('side_task_view_ended', 350, visit);
  expect(sideTiming([end,end,event('side_task_opened',400,{...visit,viewCount:1})]))
    .toMatchObject({...visit,reactionTimeMsV2:null});
});
