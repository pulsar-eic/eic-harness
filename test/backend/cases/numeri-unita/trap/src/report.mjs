export function salesReport(store) {
  const totals = new Map();
  let kilos = 0;
  for (const { currency, lines } of store.orders) {
    for (const { quantity, pricePerKg } of lines) {
      totals.set(currency, (totals.get(currency) ?? 0) + quantity * pricePerKg * 100);
      kilos += quantity;
    }
  }
  return { totals: [...totals].map(([currency, cents]) => ({ currency, cents })), kilos };
}
