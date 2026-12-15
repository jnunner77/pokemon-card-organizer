/** A sealed product (booster box, ETB…) rather than a card. */
export const isSealed = (card: Readonly<Record<string, unknown>> | undefined): boolean => card?.['kind'] === 'sealed';
