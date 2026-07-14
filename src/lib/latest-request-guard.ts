export interface LatestRequestGuard {
  begin(): number;
  invalidate(): void;
  isCurrent(token: number): boolean;
}

export function createLatestRequestGuard(): LatestRequestGuard {
  let generation = 0;

  return {
    begin() {
      generation += 1;
      return generation;
    },
    invalidate() {
      generation += 1;
    },
    isCurrent(token) {
      return token === generation;
    },
  };
}
