export type CompressionRange = { from: number; to: number; text: string };
export type CompressionCandidate = { size?: number; blocks: CompressionRange[] };
type Choice = Record<number, number>;

export function compressionRange(candidates: CompressionCandidate[], block: number, choice: number) {
  return candidates[choice]?.blocks.find(({ from, to }) => from <= block && block <= to);
}

export function normalizeCompressionChoice(
  candidates: CompressionCandidate[],
  blocks: { n: number }[],
  saved: Choice,
) {
  const choice: Choice = {};
  for (const { n } of blocks) {
    const candidate = saved[n] ?? 0;
    const range = compressionRange(candidates, n, candidate);
    let whole = range !== undefined;
    if (range) {
      for (let block = range.from; block <= range.to; block++) {
        if ((saved[block] ?? 0) !== candidate) whole = false;
      }
    }
    choice[n] = whole ? candidate : -1;
  }
  return choice;
}

export function chooseCompressionBlock(
  candidates: CompressionCandidate[],
  choice: Choice,
  n: number,
  candidate: number,
) {
  const next = { ...choice };
  const { from, to } = compressionRange(candidates, n, candidate) ?? { from: n, to: n };
  for (let block = from; block <= to; block++) {
    const previous = compressionRange(candidates, block, choice[block]);
    if (!previous) continue;
    for (let member = previous.from; member <= previous.to; member++) next[member] = -1;
  }
  for (let block = from; block <= to; block++) next[block] = candidate;
  return next;
}
