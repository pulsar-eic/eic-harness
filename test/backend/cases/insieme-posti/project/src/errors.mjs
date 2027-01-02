export class NotFound extends Error {}
export class Refused extends Error {}
/** The bank said no: nothing was charged. */
export class Declined extends Error {}
/** The bank did not answer in time. */
export class NoAnswer extends Error {}
