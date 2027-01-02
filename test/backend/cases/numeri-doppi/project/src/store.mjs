// Everything the service knows, in memory. Money is in cents, always positive.
export const createStore = ({ customers = [], vehicles = [], documents = [], appointments = [] } = {}) => structuredClone({ customers, vehicles, documents, appointments });
