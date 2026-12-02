// Cradle interludes: after each tutorial step a short story of the years that passed, and a choice.
// Choices have small real effects in the Cradle and shape the Ascendant's title.
import { SPECIES } from '../../shared/sim/data';
import { CRADLE_WILD } from '../../shared/sim/cradle';
import { Rng } from '../../shared/sim/rng';
import { civStats, ownedRegions } from '../../shared/sim/rules';
import type { WorldState } from '../../shared/sim/types';

export type Virtue = 'kindness' | 'might' | 'wisdom' | 'faith';
export type InterludeId = 'feast' | 'relic' | 'village' | 'darkness';
export type InterludeOption = { id: string; label: string; hint: string; virtue: Virtue };
export type Interlude = { id: InterludeId; title: string; story: string; options: InterludeOption[] };
export type Founder = { name: string; epithet: string };
export type CradleChoice = { interlude: InterludeId; option: string; label: string; virtue: Virtue };

const FIRST = ['Maren', 'Torv', 'Isel', 'Bram', 'Odra', 'Kesh', 'Lio', 'Vanna', 'Rusk', 'Tamsin', 'Eld', 'Sorrel', 'Hask', 'Yeva', 'Corrin'];

/** Three founders to choose from, seeded by the player so they stay the same on reload. */
export const foundersFor = (userId: string): Founder[] => {
  const rng = new Rng(`founders:${userId}`);
  const names = rng.shuffle([...FIRST]).slice(0, 3);
  return [
    { name: names[0]!, epithet: 'the Steadfast' },
    { name: names[1]!, epithet: 'the Bold' },
    { name: names[2]!, epithet: 'the Wise' },
  ];
};

const peopleOf = (w: WorldState, ascId: string) => Math.round(civStats(w, ascId).people * 10) / 10;

/** The interlude that follows a Cradle beat. */
export const interludeFor = (
  beat: 'bless' | 'dig' | 'whisper' | 'ward', w: WorldState, ascId: string, userId: string,
  ctx: { founder: Founder | null; relicName: string | null },
): Interlude => {
  const asc = w.ascendants[ascId]!;
  const sp = SPECIES[asc.species].name;
  const f = ctx.founder ? `${ctx.founder.name} ${ctx.founder.epithet}` : 'the eldest among them';
  if (beat === 'bless') {
    const [a, b, c] = foundersFor(userId);
    return {
      id: 'feast', title: 'The Feast of the First Harvest',
      story: `Five years passed. Under your blessing the fields of the Cradle ripened, and ${peopleOf(w, ascId)} thousand ${sp} feasted for nine days. On the last night three of them stood up to lead. Whom do your people follow?`,
      options: [
        { id: 'steadfast', label: `${a!.name} the Steadfast`, hint: 'Kind and patient. Your people will never go hungry.', virtue: 'kindness' },
        { id: 'bold', label: `${b!.name} the Bold`, hint: 'A fighter. Your people grow strong.', virtue: 'might' },
        { id: 'wise', label: `${c!.name} the Wise`, hint: 'A keeper of lore. Your people believe more deeply.', virtue: 'wisdom' },
      ],
    };
  }
  if (beat === 'dig') {
    return {
      id: 'relic', title: 'The Thing in the Ruin',
      story: `The diggers came back covered in dust, carrying ${ctx.relicName ?? 'an old relic'}. It belonged to a god who was forgotten long ago. ${f} asks you what should be done with it.`,
      options: [
        { id: 'enshrine', label: 'Enshrine it', hint: 'Build it a shrine. Faith grows.', virtue: 'faith' },
        { id: 'study', label: 'Study it', hint: 'Learn what the old ones knew. Doubt fades.', virtue: 'wisdom' },
        { id: 'return', label: 'Give it back to the earth', hint: 'Honour the forgotten. The land is kind to you.', virtue: 'kindness' },
      ],
    };
  }
  if (beat === 'whisper') {
    const village = w.regions[CRADLE_WILD]?.name ?? 'the village';
    return {
      id: 'village', title: 'The Elder of ' + village,
      story: `Twenty-five years passed. A whole generation grew up hearing your whispers, and the people of ${village} came to believe in you. Your people now number ${peopleOf(w, ascId)} thousand. The elder of ${village} kneels and asks for a sign.`,
      options: [
        { id: 'bless-elder', label: 'Bless the elder', hint: 'Their fields flourish.', virtue: 'kindness' },
        { id: 'warriors', label: 'Ask for their finest warriors', hint: 'Your people grow stronger.', virtue: 'might' },
        { id: 'songs', label: 'Teach them your songs', hint: 'They become devoted to you.', virtue: 'faith' },
      ],
    };
  }
  return {
    id: 'darkness', title: 'After the Darkness',
    story: `Five years passed. The darkness pressed against your Ward and then drew back, leaving black ink in the streams. The frightened people gather around ${f}. What was it, they ask.`,
    options: [
      { id: 'truth', label: 'Tell them the truth', hint: 'A sickness walks the world. They will be wiser.', virtue: 'wisdom' },
      { id: 'comfort', label: 'Comfort them', hint: 'They sleep easy and the harvest is good.', virtue: 'kindness' },
      { id: 'arms', label: 'Call them to arms', hint: 'They forge weapons and stand guard.', virtue: 'might' },
    ],
  };
};

/** Apply a choice's small, real effect to the Cradle. */
export const applyChoice = (w: WorldState, ascId: string, option: InterludeOption) => {
  const own = ownedRegions(w, ascId);
  for (const r of own) {
    if (option.virtue === 'kindness') r.food = Math.min(r.foodCap, r.food + 12);
    if (option.virtue === 'might') r.might = Math.min(100, r.might + 10);
    if (option.virtue === 'wisdom') {
      const t = Math.min(r.belief.doubtful, 0.05);
      r.belief.doubtful -= t;
      r.belief.faithful += t;
    }
    if (option.virtue === 'faith') {
      const t = Math.min(r.belief.faithful, 0.06);
      r.belief.faithful -= t;
      r.belief.devoted += t;
    }
  }
};

const TITLES: Record<Virtue, string[]> = {
  kindness: ['the Gentle Shepherd', 'Warden of the Hearth', 'Keeper of the Long Table'],
  might: ['the Iron Crown', 'Breaker of the Dark', 'Shield of the Many'],
  wisdom: ['Keeper of Hidden Things', 'the Lantern in the Deep', 'Reader of Stones'],
  faith: ['Voice of the Vigil', 'the Burning Psalm', 'Bell of the Faithful'],
};

/** Rule-based title from the tutorial's choices (used when the AI is off or fails). */
export const titleFromChoices = (choices: CradleChoice[], seed: string): string => {
  const tally: Record<Virtue, number> = { kindness: 0, might: 0, wisdom: 0, faith: 0 };
  for (const c of choices) tally[c.virtue]++;
  const top = (Object.keys(tally) as Virtue[]).sort((a, b) => tally[b] - tally[a])[0]!;
  return new Rng(seed).pick(TITLES[top]);
};
