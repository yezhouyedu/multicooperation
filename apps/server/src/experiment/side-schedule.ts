import { BadRequestException } from '@nestjs/common';
import type { ExperimentConfig } from '@prisma/client';

export function freezeSchedule(config: Partial<ExperimentConfig> | null) {
  const schedule = {
    version: 'formal40_v2' as string,
    workDurationMinutes: config?.workDurationMinutes ?? 20,
    sideTaskContinuousIntervalSec: config?.sideTaskContinuousIntervalSec ?? 30,
    sideTaskContinuousJitterSec: config?.sideTaskContinuousJitterSec ?? 5,
    sideTaskBatchTriggerSec: config?.sideTaskBatchTriggerSec ?? 180,
    sideTaskBatchSizes: config?.sideTaskBatchSizes ?? '10,15,15',
    sideTaskScrollDurationSec: config?.sideTaskScrollDurationSec ?? 12,
    sideTaskHoldSec: config?.sideTaskHoldSec ?? 5,
    sideTaskFadeSec: config?.sideTaskFadeSec ?? 2,
    sideTaskContinuousPauseSec: config?.sideTaskContinuousPauseSec ?? 15,
    sideTaskBatchPauseSec: config?.sideTaskBatchPauseSec ?? 60,
  };
  for (const [key, value] of Object.entries(schedule)) {
    if (key === 'version' || key === 'sideTaskBatchSizes') continue;
    const min = ['sideTaskContinuousJitterSec', 'sideTaskHoldSec', 'sideTaskFadeSec'].includes(key) ? 0 : 1;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > 86400)
      throw new BadRequestException(`${key} 必须是 ${min} 到 86400 之间的整数`);
  }
  const interval = schedule.sideTaskContinuousIntervalSec;
  if (interval <= 2 * schedule.sideTaskContinuousJitterSec)
    throw new BadRequestException('到达间隔必须大于随机偏移的两倍，避免题目重叠或乱序');
  if (39 * interval + 30 > schedule.workDurationMinutes * 60)
    throw new BadRequestException('工作段无法容纳40题并为末题保留30秒，请调整工作时长或到达间隔');
  return schedule;
}

export function scheduleSnapshot(snapshot: unknown) {
  const schedule = (snapshot as { sideSchedule?: ReturnType<typeof freezeSchedule> } | null)?.sideSchedule;
  if(schedule?.version === 'formal60_v3') return schedule;
  return schedule?.version === 'formal40_v2' ? schedule : null;
}

export function arrivalSeconds(order: number, interval: number, jitter: number, random: number) {
  const offset = order === 1 || order === 40 ? 0 : Math.floor(random * (2 * jitter + 1)) - jitter;
  return (order - 1) * interval + offset;
}
