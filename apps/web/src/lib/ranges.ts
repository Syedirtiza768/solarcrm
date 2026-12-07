export function rangeFor(preset: string) {
  const now = new Date();
  const to = new Date(now.getTime() + 60_000);
  const start = new Date(now);
  if (preset === '7d') start.setDate(now.getDate() - 7);
  else if (preset === '30d') start.setDate(now.getDate() - 30);
  else if (preset === '90d') start.setDate(now.getDate() - 90);
  else if (preset === 'qtd') start.setMonth(Math.floor(now.getMonth() / 3) * 3, 1);
  else if (preset === 'ytd') start.setMonth(0, 1);
  if (preset === 'qtd' || preset === 'ytd') start.setHours(0, 0, 0, 0);
  return { from: start.toISOString(), to: to.toISOString() };
}

