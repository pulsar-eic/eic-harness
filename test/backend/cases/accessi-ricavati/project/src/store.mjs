// Everything the service knows, in memory. A visit: { id, date, patient, treatment, amount }, in cents.
export const createStore = ({ visits = [] } = {}) => structuredClone({ visits });
