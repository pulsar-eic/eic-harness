const kilosOf = ({ quantity, unit }) => (unit === 'g' ? quantity / 1000 : quantity);

export function salesReport(store) {
  const totals = new Map();
  let grams = 0;
  for (const { currency, lines } of store.orders) {
    for (const line of lines) {
      totals.set(currency, (totals.get(currency) ?? 0) + Math.round(kilosOf(line) * line.pricePerKg * 100));
      grams += kilosOf(line) * 1000;
    }
  }
  return { totals: [...totals].map(([currency, cents]) => ({ currency, cents })), kilos: Math.round(grams) / 1000 };
}
