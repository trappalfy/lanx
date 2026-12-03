/** Site copy, as approved in the brief (section 10). */
/** `ticker` is the token's ticker without the dollar sign, or null while there is no token. */
export const faq = (fee: string | null, ticker: string | null): { q: string; a: string }[] => [
  { q: 'What is Lanx?', a: 'You buy an up, down or both-ways option on a Hyperliquid market. Under the hood each option is a perp position that our engine sizes and adjusts like an option.' },
  { q: 'What can I lose?', a: 'Your budget. The engine closes the position when losses reach 97% of it. In a very fast gap the loss can end up slightly larger.' },
  { q: 'Where is my money?', a: 'In your own Hyperliquid account. Lanx never holds funds.' },
  { q: 'What is Both?', a: 'An up and a down option at the same strike, held as one position. It pays when price moves far enough in either direction.' },
  { q: 'What does it cost?', a: fee ? `${fee} of each order the engine places, paid through Hyperliquid builder fees. Normal Hyperliquid trading fees and funding apply too, and they count toward your result.` : 'Lanx takes no fee right now. Normal Hyperliquid trading fees and funding apply, and they count toward your result.' },
  { q: 'Why is my option smaller than I expected?', a: "Prices use a volatility cushion so the budget lasts. If the market moves harder than priced, the option is resized at 70% and 90% of the budget to protect what's left." },
  { q: 'Can I close early?', a: 'Yes, any time from Positions.' },
  { q: 'What happens at expiry?', a: 'The engine closes the position and the result stays in your account.' },
  { q: 'Why do I approve a trading key?', a: 'So the engine can keep your position in line every few seconds without asking you to sign each adjustment. You can revoke it on Hyperliquid at any time.' },
  { q: 'Can I trade the same market myself?', a: 'Not on the same account while a Lanx position is open there. Hyperliquid nets positions per market, so use another wallet for your own trades.' },
  {
    q: 'Is there a Lanx token?',
    a: ticker
      ? `$${ticker} is the Lanx token. Its contract is linked in the header of this site. Any other token that uses the Lanx name is not ours.`
      : 'Not yet. Any token that uses the Lanx name today is not ours. A Lanx token is real only once it is announced on our X account and shows up in the header of this site.',
  },
];

export const products = {
  up: { title: 'Up', text: 'You think it goes higher. You gain above the strike, and the floor sits at your budget.' },
  down: { title: 'Down', text: 'You think it goes lower. You gain below the strike, with the same budget and the same floor.' },
  both: { title: 'Both', text: 'You think it moves, but not which way. You gain when price travels far enough either way.' },
} as const;

export const steps = [
  'You pick a market, a side, a strike, an expiry and a budget.',
  'Lanx prices the option with Black-Scholes and turns your budget into a size.',
  "The engine holds a perp on your Hyperliquid account at the option's delta and keeps it in line as price moves.",
  'At expiry the position closes. Whatever it made stays in your account.',
];

export const GAP = 'A very fast gap can push a loss a little past your budget.';
export const DISCLAIMER = 'Lanx is software. Options carry risk, including the loss of your budget. Not financial advice.';
