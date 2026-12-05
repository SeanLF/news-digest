const inRange = (p: string, max: number): boolean => /^\d{1,3}$/.test(p) && Number(p) >= 1 && Number(p) <= max;
export function isValidDate(s: string): boolean {
  const segs = s.split("-");
  if (segs.length !== 3) return false;
  const [y, m, d] = segs as [string, string, string];
  return /^\d{4}$/.test(y) && inRange(m, 12) && inRange(d, 31);
}
