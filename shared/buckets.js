export const BUCKETS = ['0-5', '6-10', '11+'];

export const bucketFor = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** Buckets next to `bucket`; a prediction in one of these earns the consolation points. */
export const adjacentBuckets = (bucket) => {
  const i = BUCKETS.indexOf(bucket);
  return BUCKETS.filter((_, j) => Math.abs(i - j) === 1);
};

export const pointsFor = (predicted, runs) => {
  const actual = bucketFor(runs);
  if (predicted === actual) return 10;
  return adjacentBuckets(actual).includes(predicted) ? 3 : 0;
};
