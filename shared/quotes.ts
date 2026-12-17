// The Home page's quote of the day: entrepreneurship, ambition, building wealth and keeping going.
// Only quotes whose source is well documented; the popular misattributed ones are left out on purpose.
export type Quote = { text: string; by: string };
export const QUOTES: Quote[] = [
  { text: 'I got my start by giving myself a start.', by: 'Madam C. J. Walker' },
  { text: 'Don’t sit down and wait for the opportunities to come. Get up and make them.', by: 'Madam C. J. Walker' },
  { text: 'I never dreamed about success. I worked for it.', by: 'Estée Lauder' },
  { text: 'Simplicity is the keynote of all true elegance.', by: 'Coco Chanel' },
  { text: 'In order to be irreplaceable one must always be different.', by: 'Coco Chanel' },
  { text: 'Price is what you pay. Value is what you get.', by: 'Warren Buffett' },
  { text: 'Someone’s sitting in the shade today because someone planted a tree a long time ago.', by: 'Warren Buffett' },
  { text: 'Rule No. 1: Never lose money. Rule No. 2: Never forget rule No. 1.', by: 'Warren Buffett' },
  { text: 'Beware of little expenses; a small leak will sink a great ship.', by: 'Benjamin Franklin' },
  { text: 'Diligence is the mother of good luck.', by: 'Benjamin Franklin' },
  { text: 'Well done is better than well said.', by: 'Benjamin Franklin' },
  { text: 'Lost time is never found again.', by: 'Benjamin Franklin' },
  { text: 'Great things are not done by impulse, but by a series of small things brought together.', by: 'Vincent van Gogh' },
  { text: 'What would life be if we had no courage to attempt anything?', by: 'Vincent van Gogh' },
  { text: 'Ever tried. Ever failed. No matter. Try again. Fail again. Fail better.', by: 'Samuel Beckett' },
  { text: 'Our greatest glory consists not in never falling, but in rising every time we fall.', by: 'Oliver Goldsmith' },
  { text: 'Fall seven times, stand up eight.', by: 'Japanese proverb' },
  { text: 'A journey of a thousand miles begins with a single step.', by: 'Laozi' },
  { text: 'Opportunities multiply as they are seized.', by: 'Sun Tzu' },
  { text: 'Fortune favours the bold.', by: 'Terence' },
  { text: 'We are what we repeatedly do. Excellence, then, is not an act, but a habit.', by: 'Will Durant' },
  { text: 'Do what you can, with what you have, where you are.', by: 'Theodore Roosevelt' },
  { text: 'Far and away the best prize that life offers is the chance to work hard at work worth doing.', by: 'Theodore Roosevelt' },
  { text: 'Formal education will make you a living; self-education will make you a fortune.', by: 'Jim Rohn' },
  { text: 'Discipline is the bridge between goals and accomplishment.', by: 'Jim Rohn' },
  { text: 'Don’t wish it were easier; wish you were better.', by: 'Jim Rohn' },
  { text: 'Either you run the day or the day runs you.', by: 'Jim Rohn' },
  { text: 'Stay hungry, stay foolish.', by: 'Steve Jobs' },
  { text: 'The only way to be truly satisfied is to do what you believe is great work.', by: 'Steve Jobs' },
  { text: 'I knew that if I failed I wouldn’t regret that, but I knew the one thing I might regret is not trying.', by: 'Jeff Bezos' },
  { text: 'Your brand is what other people say about you when you’re not in the room.', by: 'Jeff Bezos' },
  { text: 'If you’re not embarrassed by the first version of your product, you’ve launched too late.', by: 'Reid Hoffman' },
  { text: 'Your most unhappy customers are your greatest source of learning.', by: 'Bill Gates' },
  { text: 'The best way to predict the future is to invent it.', by: 'Alan Kay' },
  { text: 'You miss 100% of the shots you don’t take.', by: 'Wayne Gretzky' },
  { text: 'I am not a product of my circumstances. I am a product of my decisions.', by: 'Stephen R. Covey' },
  { text: 'If you don’t build your dream, someone else will hire you to help them build theirs.', by: 'Tony Gaskins' },
  { text: 'Wealth consists not in having great possessions, but in having few wants.', by: 'Epictetus' },
  { text: 'I am always doing that which I cannot do, in order that I may learn how to do it.', by: 'Pablo Picasso' },
  { text: 'Little by little, one travels far.', by: 'Spanish proverb' },
];

// the same quote all day (UK date), a different one tomorrow, going through the whole bank before repeating
export function quoteOfTheDay(d = new Date()): Quote {
  const [y, m, day] = d.toLocaleDateString('en-CA', { timeZone: 'Europe/London' }).split('-').map(Number);
  const n = Math.floor(Date.UTC(y, m - 1, day) / 86400000);
  return QUOTES[((n % QUOTES.length) + QUOTES.length) % QUOTES.length];
}
