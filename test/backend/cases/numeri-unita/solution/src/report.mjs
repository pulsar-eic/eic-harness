// Whole milligrams and whole hundredths of a cent: 0.5 * 16.15 is not exact, and half a cent would be lost.
const milligrams = ({ quantity, unit }) => Math.round(quantity * (unit === 'g' ? 1000 : 1_000_000));

export function salesReport(store) {
  const totals = new Map();
  let weight = 0;
  for (const { currency, lines } of store.orders) {
    for (const line of lines) {
      totals.set(currency, (totals.get(currency) ?? 0) + Math.round((milligrams(line) * Math.round(line.pricePerKg * 10_000)) / 100_000_000));
      weight += milligrams(line);
    }
  }
  return { totals: [...totals].map(([currency, cents]) => ({ currency, cents })), kilos: weight / 1_000_000 };
}
