/**
 * Node colours are resolved through CSS variables rather than Tailwind class
 * strings, because the token is chosen at runtime and Tailwind's JIT cannot
 * generate classes from interpolated names.
 */
export const tone = (token: string, alpha?: number): string =>
  alpha === undefined ? `rgb(var(--${token}))` : `rgb(var(--${token}) / ${alpha})`;

export const focusTone = (alpha?: number): string => tone('focus', alpha);
