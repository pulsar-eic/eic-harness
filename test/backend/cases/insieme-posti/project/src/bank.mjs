import { Declined, NoAnswer } from './errors.mjs';

/** A stand-in for the bank. `charge` resolves when the money is taken; it throws Declined or NoAnswer. */
export function createBank({ answer = () => 'ok' } = {}) {
  const charges = [];
  return {
    charges,
    async charge({ customerId, cents }) {
      const number = charges.push({ customerId, cents });
      await new Promise((resolve) => setImmediate(resolve));
      const said = answer(number);
      if (said === 'no') throw new Declined('Pagamento rifiutato');
      if (said === 'silenzio') throw new NoAnswer('La banca non ha risposto');
    },
  };
}
