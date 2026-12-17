type EventRow = { eventType: string; eventAt: Date; payload: unknown };

function object(value: unknown) {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function iso(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString() : null;
}

function ms(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function answerTiming(value: unknown) {
  const data = object(value);
  if (data.reactionTimeVersion !== 'item_v2') return {};
  const marker = { reactionTimeVersion: 'item_v2', clientAnsweredAt: iso(data.clientAnsweredAt),
    ...(data.storageUnavailable === true ? { storageUnavailable: true } : {}) };
  const firstViewedAt = iso(data.firstViewedAt);
  const lastViewedAt = iso(data.lastViewedAt);
  const viewCount = ms(data.viewCount);
  const total = ms(data.cumulativeViewDurationMs);
  const rt = ms(data.reactionTimeMsV2);
  if (!firstViewedAt || !lastViewedAt || !viewCount || total === null ||
      rt === null || total < rt || !marker.clientAnsweredAt) return marker;
  return { ...marker, firstViewedAt, lastViewedAt, viewCount,
    cumulativeViewDurationMs: total, reactionTimeMsV2: rt };
}

export function sideTiming(logs: EventRow[], answer?: EventRow, release?: EventRow) {
  const visits = logs.filter(l => l.eventType === 'side_task_opened' || l.eventType === 'side_task_view_ended');
  const opens = visits.filter(l => l.eventType === 'side_task_opened' && (!answer || l.eventAt <= answer.eventAt));
  const legacy = answer ? opens.at(-1) : opens[0];
  // A delayed opening or closing event must never supersede the click snapshot.
  const snapshot = answer ? object(answer.payload) : visits.map(l => object(l.payload))
    .filter(v => v.reactionTimeVersion === 'item_v2')
    .sort((a,b) => (ms(b.viewCount) ?? 0) - (ms(a.viewCount) ?? 0) ||
      (ms(b.cumulativeViewDurationMs) ?? 0) - (ms(a.cumulativeViewDurationMs) ?? 0))[0];
  const v2 = snapshot?.reactionTimeVersion === 'item_v2';
  const lastViewedAt = v2 ? iso(snapshot.lastViewedAt) : null;
  const reactionTimeMsV2 = v2 && answer ? ms(snapshot.reactionTimeMsV2) : null;
  const evidence = visits.map(v => object(v.payload)).filter(v => v.reactionTimeVersion === 'item_v2');
  return {
    viewContinuityRisk: v2 ? snapshot.storageUnavailable === true || evidence.some(v =>
      v.storageUnavailable === true || iso(v.firstViewedAt) !== iso(snapshot.firstViewedAt) ||
      (ms(v.viewCount) ?? 0) > (ms(snapshot.viewCount) ?? 0)) : null,
    reactionTimeVersion: v2 ? 'item_v2' : answer || legacy ? 'panel_v1' : null,
    firstViewedAt: v2 ? iso(snapshot.firstViewedAt) : null,
    lastViewedAt,
    clientAnsweredAt: v2 && answer ? iso(snapshot.clientAnsweredAt) : null,
    viewCount: v2 ? ms(snapshot.viewCount) : null,
    cumulativeViewDurationMs: v2 ? ms(snapshot.cumulativeViewDurationMs) : null,
    reactionTimeMsV2,
    arrivalToAnswerMs: answer && release ? ms(answer.eventAt.getTime() - release.eventAt.getTime()) : null,
    openedAt: v2 ? lastViewedAt : legacy?.eventAt.toISOString() ?? null,
    reactionTimeMs: v2 ? reactionTimeMsV2 : answer && legacy ? answer.eventAt.getTime() - legacy.eventAt.getTime() : null,
  };
}
