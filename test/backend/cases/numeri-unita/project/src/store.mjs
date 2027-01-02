// Everything the service knows, in memory.
export const createStore = ({ customers = [], orders = [], roasts = [] } = {}) => structuredClone({ customers, orders, roasts });
