/** Round a money amount to the nearest cent. */
export function roundMoney(amount: number): number {
  if (!Number.isFinite(amount)) return 0
  return Math.round(amount * 100) / 100
}

/** Format a money amount with exactly two decimal places (no $). */
export function formatMoney(amount: number): string {
  return roundMoney(amount).toFixed(2)
}
