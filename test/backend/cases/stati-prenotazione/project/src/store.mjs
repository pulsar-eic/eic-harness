// Everything the service knows, in memory. `free` is how many pitches of a kind can still be sold.
export const createStore = ({ pitches = [], bookings = [] } = {}) => structuredClone({ pitches, bookings });
