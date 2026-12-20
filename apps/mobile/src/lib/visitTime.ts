export function overdueTime(ms: number) {
  const minutes = Math.floor(Math.max(0, ms) / 60000);
  return {
    label: minutes ? '+' + minutes + 'm' : '<1m',
    spoken: minutes ? minutes + (minutes === 1 ? ' minute over' : ' minutes over') : 'Less than a minute over',
  };
}
