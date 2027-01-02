// Everything the service knows, in memory. Money is in cents.
export const createStore = ({ articles = [], loads = [], sales = [] } = {}) => structuredClone({ articles, loads, sales });
