/** One color for each way an account is used, the same in every chart; checked in both themes. */
export const USAGE_SPLIT_COLOR = { proxy: '#3987e5', outside: '#d55181' } as const;

/** Small shares stay visible, so an account that is used a little doesn't read as unused. */
export const formatShare = (percent: number): string =>
  percent > 0 && percent < 0.1 ? '<0.1%' : `${Number(percent.toFixed(percent < 10 ? 1 : 0))}%`;
