// Everything the service knows, in memory.
export const createStore = ({ members = [], visits = [] } = {}) => structuredClone({ members, visits });
