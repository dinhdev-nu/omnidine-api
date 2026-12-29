// Rates are fractions here, with six decimal places of precision.
// A quote only guards writes. Prices and totals always come from server snapshots.
export function matchesOrderQuote(
  quote: string | undefined,
  rates: { tax_rate: number; service_charge_rate: number },
  items: readonly { unit_price: number }[],
): boolean {
  if (quote === undefined) return true;
  return (
    quote ===
    [
      Math.round(rates.tax_rate * 1_000_000),
      Math.round(rates.service_charge_rate * 1_000_000),
      ...items.map((item) => item.unit_price),
    ].join(',')
  );
}
