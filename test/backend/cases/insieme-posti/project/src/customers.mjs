import { Refused } from './errors.mjs';

/** One account for each address. */
export async function register(store, { email, name }) {
  if (!(await store.insertUnique('customers', email, { name }))) throw new Refused('Indirizzo già registrato');
  return email;
}
