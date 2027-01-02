// Everything the service knows, in memory.
export const createStore = ({ readers = [], books = [], loans = [] } = {}) => structuredClone({ readers, books, loans });
