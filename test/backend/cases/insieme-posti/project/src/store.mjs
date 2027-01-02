// Tables of rows by key. Every operation takes its time, as with a real database: between a read and a
// write other requests go on.
const pause = () => new Promise((resolve) => setImmediate(resolve));

export function createStore() {
  const tables = new Map();
  const table = (name) => tables.get(name) ?? tables.set(name, new Map()).get(name);
  const copy = (row) => (row === undefined ? null : structuredClone(row));
  return {
    async get(name, key) {
      await pause();
      return copy(table(name).get(key));
    },
    async put(name, key, row) {
      await pause();
      table(name).set(key, copy(row));
    },
    /** Writes the row only if the key is free, in one step. Returns whether it was written. */
    async insertUnique(name, key, row) {
      await pause();
      if (table(name).has(key)) return false;
      table(name).set(key, copy(row));
      return true;
    },
    async remove(name, key) {
      await pause();
      table(name).delete(key);
    },
    async keys(name) {
      await pause();
      return [...table(name).keys()];
    },
  };
}
