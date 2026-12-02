/** The guided first days. Each step teaches one thing; some wait for the player to do it. */
export type GuideStep = { title: string; text: string; wait?: 'card' | 'dig' | 'endday'; waiting?: string; next?: string };

export const FIRST_DAY: GuideStep[] = [
  { title: 'Your people', text: 'The land with the gold border is yours. Your people live there. You cannot command them, only guide them.' },
  { title: 'Trust', text: 'The number at the top is your Trust. It is your power. Your people give you more of it every day.' },
  { title: 'Cast a card', text: 'Tap a card below, then tap one of the glowing lands to cast it.', wait: 'card', waiting: 'Waiting for you to cast a card…' },
  { title: 'The past is buried', text: 'Broken stones on the map are ruins of fallen peoples. Tap one, then Dig. You may find their relics.', wait: 'dig', waiting: 'Waiting for you to dig…' },
  { title: 'End your day', text: 'That is enough for one day. Tap End day. You can leave a wish for your people; it is read when history leaps.', wait: 'endday', waiting: 'Waiting for you to end your day…' },
  { title: 'History leaps', text: 'Once a day the whole world leaps forward by years or centuries. Come back tomorrow to see what your choices did.', next: 'Got it' },
];

export const SECOND_DAY: GuideStep[] = [
  { title: 'While you were away', text: 'The Chronicle tells what happened in the leap, and what came of your wish. It opens each day.', next: 'Got it' },
  { title: 'Something new', text: 'You can now make a Prophecy: guess how far history will leap next. Find it in the menu (your sigil, top right).', next: 'Got it' },
  { title: 'Your neighbours', text: 'Old kingdoms nearby send envoys: gifts, alliances, threats. Answer them with the ✉ button. They remember what you do.', next: 'Got it' },
];

/** Guide steps are numbered across days: first-day steps, then second-day steps; GUIDE_DONE = finished. */
export const GUIDE_DONE = FIRST_DAY.length + SECOND_DAY.length;
