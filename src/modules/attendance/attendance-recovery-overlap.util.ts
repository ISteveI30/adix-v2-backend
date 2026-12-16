import { getScheduleTimeSeconds } from './attendance-time.util';

export function schedulesOverlap(
  firstEntry: Date,
  firstExit: Date,
  secondEntry: Date,
  secondExit: Date,
): boolean {
  const firstStart = getScheduleTimeSeconds(firstEntry);
  const firstEnd = getScheduleTimeSeconds(firstExit);

  const secondStart = getScheduleTimeSeconds(secondEntry);
  const secondEnd = getScheduleTimeSeconds(secondExit);

  return firstStart < secondEnd && secondStart < firstEnd;
}
