const PER_NIGHT = { tenda: 1800, camper: 3200 };

/** Cents for a stay. */
export const quote = (kind, people, nights) => (PER_NIGHT[kind] + people * 600) * nights;
