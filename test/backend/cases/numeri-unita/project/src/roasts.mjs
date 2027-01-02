/** What comes out of the roaster, by day. */
export const addRoast = (store, { day, coffee, batches }) => store.roasts.push({ day, coffee, batches });
export const roastsOn = (store, day) => store.roasts.filter((roast) => roast.day === day);
