// Compatibility scoring.
//
// The number is the least interesting output here. What matters is `reasons`:
// the specific mismatches and unknowns driving the score down, in plain English.
//
// Two rules the rest of the app depends on:
//  1. An `unknown` tag that collides with something real in the adopter's home
//     (they have a cat; the dog was never cat-tested) is never silently ignored.
//     It costs confidence AND produces a visible callout.
//  2. A dog with no notes cannot score high. Confidence caps the displayed
//     percentage, so "we know nothing" reads as ~50% with a warning, not 95%.

import { UNKNOWN } from './extract.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// --- dealbreaker parsing --------------------------------------------------
// Free text -> checkable assertions. Anything we cannot parse is surfaced to
// the adopter as "we could not check this automatically" rather than dropped.
const DEALBREAKER_RULES = [
  { re: /resource[- ]?guard|food[- ]?aggress|guards? (food|toys)/i, tag: 'resource_guarding', want: false, label: 'no resource guarding' },
  { re: /leash[- ]?reactiv|no reactiv|not reactive/i, tag: 'leash_reactive', want: false, label: 'no leash reactivity' },
  { re: /house[- ]?train|housebroken|potty[- ]?train/i, tag: 'house_trained', want: true, label: 'must be house-trained' },
  { re: /(good|safe|ok)\s*(with|around)\s*cats?|cat[- ]safe|cat[- ]friendly/i, tag: 'good_with_cats', want: true, label: 'must be safe with cats' },
  { re: /(good|safe|ok)\s*(with|around)\s*(other )?dogs?|dog[- ]friendly/i, tag: 'good_with_dogs', want: true, label: 'must be safe with other dogs' },
  { re: /(good|safe|ok)\s*(with|around)\s*(kids?|children)|kid[- ]friendly|child[- ]friendly/i, tag: 'good_with_kids', want: true, label: 'must be safe with children' },
  { re: /no (medical|health) (issues?|problems?)|must be healthy|healthy only/i, tag: 'medical_flags', want: false, label: 'no known medical issues' },
  { re: /(low[- ]energy|calm|mellow|not (too )?(hyper|energetic))/i, tag: 'energy_level', want: ['low', 'moderate'], label: 'lower-energy dog' },
];

// Size dealbreakers read the dog's weight, not a tag.
const SIZE_RULES = [
  { re: /must be small|small dog|smaller dog|under (\d+)\s*(lb|pound)/i, kind: 'max', fallback: 25, label: 'must be a small dog' },
  { re: /must be (large|big)|large dog|over (\d+)\s*(lb|pound)/i, kind: 'min', fallback: 50, label: 'must be a large dog' },
];

const AGE_RULES = [
  { re: /no (puppies|puppy)/i, kind: 'min_age', value: 1.5, label: 'no puppies' },
  { re: /no (seniors?|old dogs?)/i, kind: 'max_age', value: 8, label: 'no seniors' },
];

export function parseDealbreakers(text) {
  const raw = String(text || '').trim();
  if (!raw) return { parsed: [], unparsed: [] };

  // Split on commas / semicolons / newlines so each clause is judged alone.
  const clauses = raw.split(/[;,\n]+/).map((s) => s.trim()).filter(Boolean);
  const parsed = [];
  const unparsed = [];

  for (const clause of clauses) {
    let matched = false;

    for (const rule of DEALBREAKER_RULES) {
      if (rule.re.test(clause)) {
        parsed.push({ kind: 'tag', tag: rule.tag, want: rule.want, label: rule.label, clause });
        matched = true;
        break;
      }
    }
    if (matched) continue;

    for (const rule of SIZE_RULES) {
      const m = clause.match(rule.re);
      if (m) {
        const num = m.slice(1).find((g) => g && /^\d+$/.test(g));
        parsed.push({ kind: 'size', mode: rule.kind, value: num ? Number(num) : rule.fallback, label: rule.label, clause });
        matched = true;
        break;
      }
    }
    if (matched) continue;

    for (const rule of AGE_RULES) {
      if (rule.re.test(clause)) {
        parsed.push({ kind: 'age', mode: rule.kind, value: rule.value, label: rule.label, clause });
        matched = true;
        break;
      }
    }
    if (!matched) unparsed.push(clause);
  }

  return { parsed, unparsed };
}

// --- helpers --------------------------------------------------------------

function tagValue(dog, key) {
  return dog?.tags?.[key]?.value ?? UNKNOWN;
}

function countPets(adopter, species) {
  return (adopter?.pets || []).filter((p) => p.species === species).length;
}

function youngestKid(adopter) {
  const ages = (adopter?.kids || []).map((k) => Number(k.age)).filter((n) => Number.isFinite(n));
  return ages.length ? Math.min(...ages) : null;
}

const ENERGY_RANK = { low: 1, moderate: 2, high: 3 };

const TAG_PHRASE = {
  leash_reactive: 'leash behaviour',
  resource_guarding: 'resource guarding',
  medical_flags: 'medical history',
  good_with_cats: 'cat safety',
  good_with_dogs: 'dog safety',
  good_with_kids: 'child safety',
  house_trained: 'house training',
  energy_level: 'energy level',
};

const labelOf = (tag) => TAG_PHRASE[tag] || tag;

function listWords(items) {
  const a = items.filter(Boolean);
  if (!a.length) return '';
  if (a.length === 1) return a[0];
  if (a.length === 2) return `${a[0]} or ${a[1]}`;
  return `${a.slice(0, -1).join(', ')}, or ${a[a.length - 1]}`;
}

// --- the scorer -----------------------------------------------------------

/**
 * @param {object} adopter normalised adopter profile
 * @param {object} dog dog record including `.tags`
 * @returns {{score:number, confidence:number, confidenceLabel:string, headline:string,
 *           reasons:Array, positives:Array, concerns:Array, blockers:Array, topReasons:Array}}
 */
export function scoreMatch(adopter, dog) {
  const factors = [];
  const positives = [];
  const concerns = [];
  const blockers = [];

  // `dogDependent` marks factors whose fit depends on knowing something about
  // the dog. Confidence is averaged over those only, so a well-specified
  // adopter profile can never mask the fact that we know nothing about the dog.
  const add = (weight, fit, confidence, dogDependent = true) =>
    factors.push({ weight, fit, confidence, dogDependent });

  const name = dog?.name || 'This dog';

  // ---- 1. Species compatibility, only where the adopter actually has that pet
  const petChecks = [
    { species: 'cat', tag: 'good_with_cats', noun: 'cats', have: countPets(adopter, 'cat') },
    { species: 'dog', tag: 'good_with_dogs', noun: 'other dogs', have: countPets(adopter, 'dog') },
  ];

  for (const check of petChecks) {
    if (!check.have) continue;
    const v = tagValue(dog, check.tag);
    const plural = check.have > 1 ? `${check.have} ${check.noun}` : `a ${check.species}`;

    if (v === true) {
      add(3, 1, 1);
      positives.push({ kind: 'match', text: `has lived with ${check.noun} successfully, and you have ${plural}`, weight: 3 });
    } else if (v === false) {
      add(3, 0, 1);
      blockers.push({
        kind: 'mismatch', severity: 'high', tag: check.tag,
        text: `${name} is not safe with ${check.noun}, and you have ${plural}`,
        weight: 3,
      });
    } else {
      // The headline case: unknown colliding with a real constraint.
      add(3, 0.5, 0.15);
      concerns.push({
        kind: 'unknown', severity: 'high', tag: check.tag,
        text: `${name} has not been tested with ${check.noun}, and you have ${plural}`,
        weight: 3,
      });
    }
  }

  // ---- 2. Kids
  const minKidAge = youngestKid(adopter);
  if (adopter?.has_kids) {
    const v = tagValue(dog, 'good_with_kids');
    const kidPhrase = minKidAge != null ? `a ${minKidAge}-year-old` : 'children';
    if (v === true) {
      add(3, 1, 1);
      positives.push({ kind: 'match', text: `is recorded as good with children, and you have ${kidPhrase} at home`, weight: 3 });
    } else if (v === false) {
      add(3, 0, 1);
      blockers.push({ kind: 'mismatch', severity: 'high', tag: 'good_with_kids', text: `${name} is not placed in homes with children, and you have ${kidPhrase} at home`, weight: 3 });
    } else {
      add(3, 0.5, 0.15);
      concerns.push({ kind: 'unknown', severity: 'high', tag: 'good_with_kids', text: `the shelter has not recorded whether ${name} is safe with children, and you have ${kidPhrase} at home`, weight: 3 });
    }

    // Guarding plus young kids is the classic returned-dog scenario.
    const guard = tagValue(dog, 'resource_guarding');
    if (guard === true && minKidAge != null && minKidAge < 10) {
      add(2, 0, 1);
      blockers.push({ kind: 'mismatch', severity: 'high', tag: 'resource_guarding', text: `${name} guards food or possessions, which is a serious risk with a ${minKidAge}-year-old in the house`, weight: 2 });
    } else if (guard === UNKNOWN && minKidAge != null && minKidAge < 10) {
      add(1.5, 0.5, 0.2);
      concerns.push({ kind: 'unknown', severity: 'medium', tag: 'resource_guarding', text: `resource guarding has not been assessed, which matters with a ${minKidAge}-year-old at home`, weight: 1.5 });
    }
  }

  // ---- 3. Energy vs the activity the adopter can offer
  const dogEnergy = tagValue(dog, 'energy_level');
  const adopterActivity = adopter?.activity || 'moderate';
  if (dogEnergy !== UNKNOWN) {
    const gap = ENERGY_RANK[dogEnergy] - ENERGY_RANK[adopterActivity];
    if (gap <= 0) {
      add(2.5, 1, 1);
      positives.push({ kind: 'match', text: `${dogEnergy} energy fits the ${adopterActivity} activity level you can offer`, weight: 2.5 });
    } else if (gap === 1) {
      add(2.5, 0.55, 1);
      concerns.push({ kind: 'mismatch', severity: 'medium', tag: 'energy_level', text: `${name} is ${dogEnergy} energy but you described a ${adopterActivity} activity level`, weight: 2.5 });
    } else {
      add(2.5, 0.15, 1);
      blockers.push({ kind: 'mismatch', severity: 'high', tag: 'energy_level', text: `${name} needs a high-energy home and you described a ${adopterActivity} activity level`, weight: 2.5 });
    }
  } else {
    add(2.5, 0.5, 0.2);
    concerns.push({ kind: 'unknown', severity: 'low', tag: 'energy_level', text: `the shelter has not recorded ${name}'s energy level`, weight: 2.5 });
  }

  // ---- 4. Housing
  if (adopter?.housing === 'apartment') {
    if (dogEnergy === 'high' && !adopter?.yard) {
      add(1.5, 0.4, 1);
      concerns.push({ kind: 'mismatch', severity: 'medium', tag: 'energy_level', text: `a high-energy dog in an apartment with no yard needs a serious daily exercise commitment`, weight: 1.5 });
    }
    if (tagValue(dog, 'leash_reactive') === true) {
      add(2, 0.25, 1);
      concerns.push({ kind: 'mismatch', severity: 'high', tag: 'leash_reactive', text: `${name} is leash reactive, and apartment life means shared hallways, lifts and busy pavements`, weight: 2 });
    }
    const floor = Number(adopter?.floor);
    if (Number.isFinite(floor) && floor >= 3 && Number(dog?.weight) >= 50) {
      add(1, 0.5, 1, false);
      concerns.push({ kind: 'mismatch', severity: 'low', text: `${name} is a large dog and you are on floor ${floor}, which matters if there is no lift or if mobility declines`, weight: 1 });
    }
  } else if (adopter?.housing === 'house') {
    if (adopter?.yard && dogEnergy === 'high') {
      add(1.5, 1, 1);
      positives.push({ kind: 'match', text: 'your house and yard suit a high-energy dog', weight: 1.5 });
    } else {
      add(1, 0.9, 1, false);
    }
  }

  // ---- 5. Hours away
  const hours = Number(adopter?.hours_away);
  if (Number.isFinite(hours)) {
    const sepAnxiety = (dog?.tags?.medical_flags?.details || []).some((d) => /anxiety/i.test(d));
    if (hours >= 9 && sepAnxiety) {
      add(2, 0.1, 1);
      blockers.push({ kind: 'mismatch', severity: 'high', tag: 'medical_flags', text: `${name}'s notes mention separation anxiety and you are away about ${hours} hours a day`, weight: 2 });
    } else if (hours >= 9) {
      add(1.5, 0.45, 1, false);
      concerns.push({ kind: 'mismatch', severity: 'medium', text: `you are away about ${hours} hours a day, which is a long stretch for any newly adopted dog`, weight: 1.5 });
    } else if (hours >= 6) {
      add(1.5, 0.75, 1, false);
    } else {
      add(1.5, 1, 1, false);
      positives.push({ kind: 'match', text: `you are only away about ${hours} hours a day`, weight: 1.5 });
    }
  }

  // ---- 6. Experience vs the handling this dog needs
  const experience = adopter?.experience || 'some';
  const expRank = { first_time: 1, some: 2, experienced: 3 }[experience] || 2;
  const HANDLING_TAGS = ['leash_reactive', 'resource_guarding', 'medical_flags'];
  const hardBits = [];
  if (tagValue(dog, 'leash_reactive') === true) hardBits.push('leash reactivity');
  if (tagValue(dog, 'resource_guarding') === true) hardBits.push('resource guarding');
  if (tagValue(dog, 'medical_flags') === true) hardBits.push('ongoing medical needs');
  const unknownHandling = HANDLING_TAGS.filter((t) => tagValue(dog, t) === UNKNOWN);

  if (hardBits.length === 0 && unknownHandling.length) {
    // Nothing in the notes flags specialist handling -- but the notes are also
    // silent. "No problems recorded" is not the same as "no problems", and
    // claiming the former as a match is exactly the inference this app exists
    // to stop. Score it as genuinely unresolved instead.
    const knownFrac = (HANDLING_TAGS.length - unknownHandling.length) / HANDLING_TAGS.length;
    add(2, 0.55, Math.max(0.1, knownFrac));
    concerns.push({
      kind: 'unknown', severity: unknownHandling.length === HANDLING_TAGS.length ? 'high' : 'medium',
      text: `the shelter has not assessed ${listWords(unknownHandling.map(labelOf))} for ${name}, so there is no way to tell yet whether they need experienced handling`,
      weight: 2,
    });
  } else if (hardBits.length === 0) {
    add(2, 1, 1);
    if (expRank >= 2) positives.push({ kind: 'match', text: `${name} has been assessed for reactivity, guarding and medical needs with nothing flagged`, weight: 2 });
  } else if (expRank === 1) {
    add(2, 0.3, 1);
    concerns.push({ kind: 'mismatch', severity: 'high', text: `${name} comes with ${hardBits.join(' and ')}, which is a lot for a first-time adopter`, weight: 2 });
  } else if (expRank === 2) {
    add(2, 0.7, 1);
    concerns.push({ kind: 'mismatch', severity: 'low', text: `${name} needs help with ${hardBits.join(' and ')}`, weight: 2 });
  } else {
    add(2, 1, 1);
    positives.push({ kind: 'match', text: `you have the experience for ${hardBits.join(' and ')}`, weight: 2 });
  }

  // ---- 7. House training
  const ht = tagValue(dog, 'house_trained');
  if (ht === true) {
    add(1, 1, 1);
    positives.push({ kind: 'match', text: `${name} is house-trained`, weight: 1 });
  } else if (ht === false) {
    const harder = adopter?.housing === 'apartment' && Number(adopter?.floor) >= 2;
    add(1, harder ? 0.35 : 0.6, 1);
    concerns.push({ kind: 'mismatch', severity: harder ? 'medium' : 'low', tag: 'house_trained', text: harder ? `${name} is not house-trained, and you are on floor ${adopter.floor} without direct outdoor access` : `${name} is not house-trained yet`, weight: 1 });
  } else {
    add(1, 0.5, 0.2);
    concerns.push({ kind: 'unknown', severity: 'low', tag: 'house_trained', text: `house training has not been recorded for ${name}`, weight: 1 });
  }

  // ---- 8. Dealbreakers
  const { parsed, unparsed } = parseDealbreakers(adopter?.dealbreakers);
  let dealbreakerViolated = false;
  let dealbreakerUnverified = false;

  for (const d of parsed) {
    if (d.kind === 'tag') {
      const v = tagValue(dog, d.tag);
      const satisfied = Array.isArray(d.want) ? d.want.includes(v) : v === d.want;
      if (v === UNKNOWN) {
        add(3, 0.4, 0.1);
        dealbreakerUnverified = true;
        concerns.push({
          kind: 'unknown', severity: 'high', tag: d.tag,
          text: `your dealbreaker "${d.clause}" is unverified — the shelter has not recorded ${labelOf(d.tag)} for ${name}`,
          weight: 3,
        });
      } else if (satisfied) {
        add(3, 1, 1);
        positives.push({ kind: 'match', text: `meets your "${d.clause}" requirement`, weight: 3 });
      } else {
        add(3, 0, 1);
        dealbreakerViolated = true;
        blockers.push({ kind: 'dealbreaker', severity: 'critical', tag: d.tag, text: `${name} breaks your stated dealbreaker: ${d.clause}`, weight: 3 });
      }
    } else if (d.kind === 'size') {
      const w = Number(dog?.weight);
      if (!Number.isFinite(w)) {
        add(2, 0.5, 0.1);
        concerns.push({ kind: 'unknown', severity: 'medium', text: `you listed "${d.clause}" but ${name}'s weight is not recorded`, weight: 2 });
      } else {
        const ok = d.mode === 'max' ? w <= d.value : w >= d.value;
        add(2, ok ? 1 : 0, 1);
        if (ok) positives.push({ kind: 'match', text: `${name} is ${w} lb, which meets "${d.clause}"`, weight: 2 });
        else { dealbreakerViolated = true; blockers.push({ kind: 'dealbreaker', severity: 'critical', text: `${name} is ${w} lb, which breaks your dealbreaker: ${d.clause}`, weight: 2 }); }
      }
    } else if (d.kind === 'age') {
      const a = Number(dog?.age);
      if (!Number.isFinite(a)) {
        add(1.5, 0.5, 0.1);
        concerns.push({ kind: 'unknown', severity: 'low', text: `you listed "${d.clause}" but ${name}'s age is not recorded`, weight: 1.5 });
      } else {
        const ok = d.mode === 'min_age' ? a >= d.value : a <= d.value;
        add(1.5, ok ? 1 : 0, 1);
        if (!ok) { dealbreakerViolated = true; blockers.push({ kind: 'dealbreaker', severity: 'critical', text: `${name} is ${a} years old, which breaks your dealbreaker: ${d.clause}`, weight: 1.5 }); }
      }
    }
  }

  for (const clause of unparsed) {
    concerns.push({
      kind: 'unchecked', severity: 'medium',
      text: `we could not automatically check your dealbreaker "${clause}" against ${name}'s notes, so ask about it in chat`,
      weight: 0,
    });
  }

  // ---- aggregate
  const totalWeight = factors.reduce((s, f) => s + f.weight, 0) || 1;
  const base = factors.reduce((s, f) => s + f.weight * f.fit, 0) / totalWeight;

  // Confidence is measured only over factors that needed knowledge of the dog.
  const dogFactors = factors.filter((f) => f.dogDependent);
  const dogWeight = dogFactors.reduce((s, f) => s + f.weight, 0);
  const confidence = dogWeight
    ? dogFactors.reduce((s, f) => s + f.weight * f.confidence, 0) / dogWeight
    : 0;

  let score = base * 100;

  // Low confidence must not read as a high match. A dog nobody has assessed
  // lands near 50 with a warning, not at 90 because nothing contradicted us.
  const confidenceCap = 50 + confidence * 49;
  score = Math.min(score, confidenceCap);

  if (blockers.some((b) => b.severity === 'high')) score = Math.min(score, 45);

  // A hard requirement the notes cannot confirm must not read as a strong
  // match, however many of the adopter's other requirements are satisfied.
  // Averaging is exactly the wrong instinct for something they called a
  // dealbreaker -- it lets four easy passes bury the one that matters.
  if (dealbreakerUnverified) score = Math.min(score, 68);

  if (dealbreakerViolated) score = Math.min(score, 22);

  score = Math.round(clamp(score, 3, 99));

  const confidenceLabel = confidence >= 0.75 ? 'high' : confidence >= 0.45 ? 'medium' : 'low';

  // Rank concerns: blockers first, then by severity, then by weight.
  const sevRank = { critical: 0, high: 1, medium: 2, low: 3 };
  const rankedConcerns = [...blockers, ...concerns].sort(
    (a, b) => (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9) || (b.weight || 0) - (a.weight || 0),
  );
  const rankedPositives = [...positives].sort((a, b) => (b.weight || 0) - (a.weight || 0));

  const topReasons = [
    ...rankedPositives.slice(0, 1).map((p) => ({ ...p, tone: 'good' })),
    ...rankedConcerns.slice(0, 2).map((c) => ({ ...c, tone: c.kind === 'unknown' ? 'unknown' : 'bad' })),
  ].slice(0, 3);

  const headline = buildHeadline(score, rankedPositives, rankedConcerns);

  return {
    score,
    confidence: Number(confidence.toFixed(3)),
    confidenceLabel,
    headline,
    positives: rankedPositives,
    concerns: rankedConcerns,
    blockers,
    reasons: [...rankedPositives, ...rankedConcerns],
    topReasons,
    unknownCount: rankedConcerns.filter((c) => c.kind === 'unknown').length,
  };
}

function buildHeadline(score, positives, concerns) {
  const good = positives.slice(0, 2).map((p) => p.text);
  const bad = concerns.slice(0, 2).map((c) => c.text);

  if (!good.length && !bad.length) return `${score}% — not enough information to say much either way.`;
  if (!bad.length) return `${score}% — ${good.join(', and ')}.`;
  if (!good.length) return `${score}% — ${bad.join(', and ')}.`;
  return `${score}% — ${good[0]}, but ${bad.join(', and ')}.`;
}

/** Score a whole deck and sort best-first. */
export function scoreDeck(adopter, dogs) {
  return dogs
    .map((dog) => ({ dog, match: scoreMatch(adopter, dog) }))
    .sort((a, b) => b.match.score - a.match.score);
}
