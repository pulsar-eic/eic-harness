const milligrams = ({ quantity, unit }) => Math.round(quantity * (unit === 'g' ? 1000 : 1_000_000));

// 0.5 * 16.15 is not exact, and half a cent would be lost: twelve digits are more than any price has.
const centsOf = (line) => Math.round(Number(((milligrams(line) * line.pricePerKg) / 10_000).toPrecision(12)));

export function salesReport(store) {
  const totals = new Map();
  let weight = 0;
  for (const { currency, lines } of store.orders) {
    totals.set(currency, totals.get(currency) ?? 0);
    for (const line of lines) {
      totals.set(currency, totals.get(currency) + centsOf(line));
      weight += milligrams(line);
    }
  }
  return { totals: [...totals].map(([currency, cents]) => ({ currency, cents })), kilos: weight / 1_000_000 };
}
