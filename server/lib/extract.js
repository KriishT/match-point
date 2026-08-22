// Extraction: free-text shelter notes -> structured tags + adopter-facing summary.
//
// HARD RULE: a tag is only `true` or `false` when the notes actually say so.
// Silence is `unknown`. Never infer from breed, age, or vibe.
//
// This is a deterministic sentence-level rule engine rather than an LLM call,
// because the rule engine can *prove* the rule: every non-unknown tag carries
// the verbatim sentence that produced it, so shelter staff can audit it, and it
// cannot invent a temperament nobody observed.

export const UNKNOWN = 'unknown';

// Tag catalogue. `polarity` tells the UI/scorer whether `true` is good news.
export const TAG_META = {
  good_with_cats: { label: 'Good with cats', type: 'bool', polarity: 'positive', noun: 'cats' },
  good_with_dogs: { label: 'Good with dogs', type: 'bool', polarity: 'positive', noun: 'other dogs' },
  good_with_kids: { label: 'Good with kids', type: 'bool', polarity: 'positive', noun: 'children' },
  house_trained: { label: 'House-trained', type: 'bool', polarity: 'positive', noun: 'house training' },
  leash_reactive: { label: 'Leash reactive', type: 'bool', polarity: 'negative', noun: 'leash behaviour' },
  resource_guarding: { label: 'Resource guarding', type: 'bool', polarity: 'negative', noun: 'resource guarding' },
  energy_level: { label: 'Energy level', type: 'enum', polarity: 'neutral', noun: 'energy level' },
  medical_flags: { label: 'Medical flags', type: 'medical', polarity: 'negative', noun: 'medical history' },
};

export const TAG_KEYS = Object.keys(TAG_META);

// --- text utilities -------------------------------------------------------

function splitSentences(text) {
  if (!text) return [];
  return String(text)
    .replace(/\r/g, '\n')
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Rule sets are evaluated per sentence in a fixed order:
//   explicit-unknown  ->  false  ->  true
// Order matters. "not tested with cats" contains both a negation and the topic;
// it must resolve to unknown, never to false.
const RULES = {
  good_with_cats: {
    topic: /\bcats?\b|\bfeline|\bkittens?\b/i,
    unknown: [
      /not (been )?(cat[- ])?tested/i,
      /untested (with|around) cats?/i,
      /(has|had) ?n[o'’]t been around cats?/i,
      /no (info|information|history) (on|about|with) cats?/i,
      /unknown (with|around) cats?/i,
      /cat[- ]test(ing)? pending/i,
      /never (been )?(around|tested with) cats?/i,
    ],
    false: [
      /not (good|safe|suitable|ok|okay|appropriate) (with|around|for) cats?/i,
      /\bno cats?\b/i,
      /chas(e|es|ed|ing)[^.]{0,30}cats?/i,
      /(cannot|can ?not|can[' ]?t|should ?n[o'’]t|must not) (be placed |go |live )?(in a home )?(with|around) cats?/i,
      /cat[- ](reactive|aggressive)/i,
      /high prey drive/i,
      /prey drive[^.]{0,30}cats?/i,
      /(fixat|lunge|goes after|went after)[a-z]*[^.]{0,40}cats?/i,
      /not cat[- ]safe/i,
      /killed a cat/i,
    ],
    true: [
      /(good|great|fine|safe|okay|ok|gentle|comfortable|calm|tolerant|friendly)\s*(with|around)\s*cats?/i,
      /cat[- ](friendly|safe)/i,
      /(lived|lives|living|coexist[a-z]*|shared a home)\s*(peacefully\s*)?with (a |an |the )?cats?/i,
      /(ignor[a-z]*|no issues? with|no problems? with|does well with|did well with|gets along with|got along with)\s*(the |a )?cats?/i,
      /passed (a |the )?cat test/i,
      /cat[- ]tested,? ?passed/i,
    ],
  },
  good_with_dogs: {
    topic: /\bdogs?\b|\bpupp(y|ies)\b|\bcanine|dog[- ]park|playgroup/i,
    unknown: [
      /not (been )?(dog[- ])?tested/i,
      /untested with (other )?dogs?/i,
      /no (info|information|history) (on|about|with) (other )?dogs?/i,
      /unknown (with|around) (other )?dogs?/i,
      /(has|had) ?n[o'’]t (been|met) (around )?(other )?dogs?/i,
      /playgroup (pending|not yet)/i,
      /never (been )?(around|tested with) (other )?dogs?/i,
    ],
    false: [
      /not (good|safe|suitable|ok|okay|appropriate) (with|around) (other )?dogs?/i,
      /no (other )?dogs? in (the )?home/i,
      /dog[- ](reactive|aggressive|selective)/i,
      /(cannot|can ?not|can[' ]?t|should ?n[o'’]t|must not) (be placed |go |live )?(in a home )?(with|around) (other )?dogs?/i,
      /only (pet|dog) (home|household)/i,
      /(fights?|fought|scuffl[a-z]+|snapp[a-z]+|lunge[a-z]*|growl[a-z]*)[^.]{0,30}(at|with)[^.]{0,25}dogs?/i,
      /does ?n[o'’]t (like|do well with|tolerate) (other )?dogs?/i,
    ],
    true: [
      /(good|great|fine|safe|okay|ok|gentle|friendly|social|playful|tolerant)\s*(with|around)\s*(other )?dogs?/i,
      /dog[- ](friendly|social)/i,
      /(lived|lives|living)\s*with (other )?dogs?/i,
      /(plays?|played|playing)\s*(well\s*)?(with|in)\s*(other )?(dogs?|playgroup)/i,
      /(no issues? with|no problems? with|does well with|did well with|gets along with|got along with)\s*(other )?dogs?/i,
      /passed playgroup/i,
      /enjoys? (the )?dog park/i,
    ],
  },
  good_with_kids: {
    topic: /\bkids?\b|\bchildren\b|\bchild\b|\btoddler|\bteen|\bbab(y|ies)\b/i,
    unknown: [
      /not (been )?(kid|child)[- ]?tested/i,
      /untested with (kids?|children)/i,
      /no (info|information|history) (on|about|with) (kids?|children)/i,
      /unknown (with|around) (kids?|children)/i,
      /(has|had) ?n[o'’]t been around (kids?|children)/i,
      /never (been )?around (kids?|children)/i,
    ],
    false: [
      /not (good|safe|suitable|ok|okay|appropriate|recommended) (with|around|for) (kids?|children)/i,
      /\bno (young )?(kids?|children)\b/i,
      /(cannot|can ?not|can[' ]?t|should ?n[o'’]t|must not) (be placed |go )?(in a home )?with (kids?|children)/i,
      /(kids?|children) (over|above|older than) \d+/i,
      /no (kids?|children) under \d+/i,
      /adults?[- ]only (home|household)/i,
      /(nipp[a-z]+|snapp[a-z]+|growl[a-z]+|jump[a-z]* on)[^.]{0,25}(kids?|children)/i,
      /(afraid|fearful|nervous|scared) (of|around) (kids?|children)/i,
      /overwhelmed by (kids?|children|young)/i,
    ],
    true: [
      /(good|great|fine|safe|okay|ok|gentle|patient|wonderful|sweet|tolerant|loving)\s*(with|around)\s*(young )?(kids?|children)/i,
      /(kid|child|family)[- ]friendly/i,
      /(lived|lives|living)\s*with (kids?|children)/i,
      /(no issues? with|no problems? with|does well with|did well with|great with)\s*(kids?|children)/i,
    ],
  },
  house_trained: {
    topic: /house ?(broken|trained|training)|potty|housetrain|accidents?|marks? (in|indoors)|soil[a-z]*/i,
    unknown: [
      /house ?training (status )?(unknown|not (assessed|known|evaluated))/i,
      /unknown house ?(training|broken)/i,
      /(unclear|not sure|no way to know) if house ?trained/i,
      /no (info|information) (on|about) house ?training/i,
    ],
    false: [
      /not house ?(broken|trained)/i,
      /is ?n[o'’]t house ?(broken|trained)/i,
      /needs? house ?training/i,
      /(has|having|had) accidents? (in|indoors|in the kennel|in his|in her)/i,
      /marks? (indoors|in the house)/i,
      /soils? (his|her|the) (kennel|crate)/i,
      /working on house ?training/i,
    ],
    true: [
      /(is |fully |appears |seems )?house ?(broken|trained)\b/i,
      /potty ?trained/i,
      /no accidents? (in|reported|indoors|so far)/i,
      /reliably house ?trained/i,
      /asks? to go out/i,
    ],
  },
  leash_reactive: {
    topic: /leash|walk(s|ed|ing)?\b|harness|pull(s|ed|ing)?\b/i,
    unknown: [
      /leash (behaviou?r|manners) (unknown|not (assessed|evaluated|observed))/i,
      /not (yet )?(leash[- ])?(walked|assessed on leash)/i,
      /no (info|information) (on|about) leash/i,
    ],
    // `true` means the dog IS reactive, so the reactive cues live under `true`.
    true: [
      /leash[- ]reactiv/i,
      /reactive on (the |a )?leash/i,
      /(lunge|lunges|lunged|lunging|bark(s|ed|ing)?|growl(s|ed|ing)?)[^.]{0,30}(at|toward|towards)[^.]{0,20}(dogs?|people|bikes?|cars?|strangers?|skateboards?)/i,
      /barrier reactiv/i,
      /reactive to (dogs?|people|bikes?|cars?)/i,
      /difficult to walk (past|near|by)/i,
      /pulls hard/i,
    ],
    false: [
      /(walks?|walked|walking) (well|nicely|politely|beautifully|great|calmly)/i,
      /no leash reactivity/i,
      /not leash[- ]reactive/i,
      /loose[- ]leash/i,
      /(great|good|excellent) on (a |the )?leash/i,
      /does ?n[o'’]t pull/i,
    ],
  },
  resource_guarding: {
    topic: /guard[a-z]*|possessive|food bowl|resource|toys?\b|chew[a-z]*|bone|trade|snapp?[a-z]*|\bbite\b|\bbit\b/i,
    unknown: [
      /(resource )?guarding (unknown|not (assessed|evaluated|tested))/i,
      /food bowl (test )?(not (done|performed)|pending)/i,
      /no (info|information) (on|about) (resource )?guarding/i,
    ],
    true: [
      /resource[- ]guard[a-z]*/i,
      /guards? (his|her|its|the)? ?(food|bowl|toys?|bones?|chews?|bed|space|people)/i,
      /(food|toy|bowl)[- ]?aggressi[a-z]*/i,
      /possessive (over|of|about|with)/i,
      /(snapp?[a-z]+|growl[a-z]+|lunge[a-z]+|bit|bites?)[^.]{0,40}(food|bowl|toy|bone|chew|approach)/i,
      /guards? resources/i,
      /stiffen[a-z]*[^.]{0,20}(food|bowl|bone)/i,
    ],
    false: [
      /no (resource )?guarding/i,
      /(does|did) ?n[o'’]t guard/i,
      /passed (the )?food bowl (test|assessment)/i,
      /(handled|touched|removed)[^.]{0,30}(food|bowl|toy)[^.]{0,30}(without|no) (issue|incident|reaction)/i,
      /(trades?|traded|will trade) (items?|toys?|willingly)/i,
      /shares? (food|toys?)/i,
    ],
  },
};

// Energy level gets its own enum resolver.
const ENERGY_RULES = {
  topic: /energy|active|activity|exercise|walk|run|hik|play|couch|calm|mellow|lazy|zoomies|athletic|stamina|sedentary|nap/i,
  unknown: [
    /energy (level )?(unknown|not (assessed|observed))/i,
    /no (info|information) (on|about) (energy|activity)/i,
  ],
  high: [
    /high[- ]energy/i,
    /very (active|energetic)/i,
    /needs? (a job|lots of exercise|a lot of exercise|significant exercise|an active home|serious exercise)/i,
    /tireless|boundless energy|high drive|athletic|zoomies/i,
    /(loves?|enjoys?) (to run|running|hiking|long hikes?|long runs?)/i,
    /(would|will) (do best with|need) (an? )?(very )?active/i,
    /\d+\+? ?(hours?|miles?) (of )?(exercise|running|walking)/i,
  ],
  moderate: [
    /moderate[- ]?(energy|activity)/i,
    /medium[- ]energy/i,
    /(two|2|a couple of) (daily )?walks? (a|per) day/i,
    /(enjoys?|likes?) (daily )?walks?/i,
    /average energy/i,
    /moderately active/i,
    /content with (daily )?walks?/i,
  ],
  low: [
    /low[- ]energy/i,
    /couch potato/i,
    /\b(calm|mellow|laid[- ]back|relaxed|quiet|sedentary|lazy)\b/i,
    /(short|brief) (walks?|strolls?)/i,
    /prefers? (naps?|lounging|the couch|sleeping)/i,
  ],
};

// Medical vocabulary -> human-readable flag.
const MEDICAL_TERMS = [
  [/heartworm[- ](positive|treatment)|\bhw\+/i, 'Heartworm positive / under treatment'],
  [/hip dysplasia/i, 'Hip dysplasia'],
  [/elbow dysplasia/i, 'Elbow dysplasia'],
  [/arthriti|degenerative joint/i, 'Arthritis'],
  [/luxating patella/i, 'Luxating patella'],
  [/seizure|epilep/i, 'Seizure history / epilepsy'],
  [/diabet/i, 'Diabetes'],
  [/thyroid/i, 'Thyroid condition'],
  [/heart murmur/i, 'Heart murmur'],
  [/(kidney|renal) (disease|failure|insufficiency)/i, 'Kidney disease'],
  [/allerg/i, 'Allergies'],
  [/(skin|ear) infection|otitis|hot spots?/i, 'Skin/ear infection history'],
  [/dental (disease|extraction|cleaning)|periodontal|teeth (removed|extracted)/i, 'Dental disease / extractions'],
  [/\bmass\b|tumou?r|lipoma|cancer|carcinoma|lymphoma/i, 'Mass / tumour noted'],
  [/\bivdd\b|disc disease|back (injury|problems?)/i, 'Spinal / disc issue'],
  [/cherry eye|entropion|cataract|glaucoma/i, 'Eye condition'],
  [/\bblind\b|vision loss|visually impaired/i, 'Vision impairment'],
  [/\bdeaf\b|hearing loss/i, 'Hearing impairment'],
  [/tripod|amputat|missing (a )?(leg|limb)/i, 'Limb amputation'],
  [/kennel cough|bordetella|upper respiratory/i, 'Upper respiratory infection (treated)'],
  [/(special|prescription) diet|hydrolyzed/i, 'Requires prescription/special diet'],
  [/(daily|ongoing|lifelong) (medication|meds)|on (medication|meds)\b/i, 'Ongoing medication'],
  [/giardia|parasites?\b|worms\b|hookworm|roundworm/i, 'Parasites (treated)'],
  [/obes|overweight|underweight|weight management/i, 'Weight management'],
  [/\blimp\b|lame(ness)?|old (fracture|injury)/i, 'Orthopaedic / old injury'],
  [/separation anxiety/i, 'Separation anxiety'],
];

const MEDICAL_CLEAR = [
  /no known (medical|health) (issues?|problems?|concerns?)/i,
  /clean bill of health/i,
  /no (health|medical) concerns?/i,
  /medically clear(ed)?/i,
  /(vet|medical) exam[^.]{0,30}(normal|unremarkable|clear)/i,
  /healthy (and|,)? ?(spayed|neutered|active|young|adult)/i,
];

const MEDICAL_UNKNOWN = [
  /(medical|health) (history|records?) (are |is )?(unknown|unavailable|not available|none)/i,
  /no (medical|vet) records?/i,
  /(stray|found|surrendered)[^.]{0,50}no (history|records?)/i,
  /awaiting (vet|medical) (exam|review)/i,
  /vet (exam|check) (is )?(pending|scheduled)/i,
];

// --- resolver -------------------------------------------------------------

function matches(sentence, patterns = []) {
  for (const re of patterns) if (re.test(sentence)) return true;
  return false;
}

function resolveBoolTag(key, sentences) {
  const rules = RULES[key];
  const evidence = [];
  let mentioned = false;
  let verdict = UNKNOWN;
  let sawExplicitUnknown = false;

  for (const s of sentences) {
    if (!rules.topic.test(s)) continue;
    mentioned = true;

    if (matches(s, rules.unknown)) { sawExplicitUnknown = true; evidence.push(s); continue; }

    if (matches(s, rules.false)) {
      // A negative observation always beats a positive one. When two notes
      // disagree, the cautious reading is the one that protects the placement.
      if (verdict !== false) evidence.unshift(s); else evidence.push(s);
      verdict = false;
      continue;
    }

    if (matches(s, rules.true)) {
      if (verdict === UNKNOWN) { verdict = true; evidence.unshift(s); }
      else evidence.push(s);
      continue;
    }

    evidence.push(s); // topic discussed, polarity unclear -> stays unknown
  }

  const conflict = verdict === false && sentences.some((s) => rules.topic.test(s) && matches(s, rules.true));

  return {
    value: verdict,
    evidence: evidence.slice(0, 3),
    mentioned,
    explicitUnknown: verdict === UNKNOWN && (sawExplicitUnknown || mentioned),
    conflict,
  };
}

function resolveEnergy(sentences) {
  const evidence = [];
  let mentioned = false;
  let sawExplicitUnknown = false;
  const hits = { high: 0, moderate: 0, low: 0 };

  for (const s of sentences) {
    if (!ENERGY_RULES.topic.test(s)) continue;
    mentioned = true;
    if (matches(s, ENERGY_RULES.unknown)) { sawExplicitUnknown = true; evidence.push(s); continue; }
    let matchedAny = false;
    for (const level of ['high', 'moderate', 'low']) {
      if (matches(s, ENERGY_RULES[level])) {
        hits[level] += 1;
        if (!matchedAny) evidence.unshift(s);
        matchedAny = true;
      }
    }
    if (!matchedAny) evidence.push(s);
  }

  const ranked = Object.entries(hits).sort((a, b) => b[1] - a[1]);
  const value = ranked[0][1] > 0 ? ranked[0][0] : UNKNOWN;

  return {
    value,
    evidence: evidence.slice(0, 3),
    mentioned,
    explicitUnknown: value === UNKNOWN && (sawExplicitUnknown || mentioned),
    conflict: hits.high > 0 && hits.low > 0,
  };
}

function resolveMedical(sentences) {
  const details = [];
  const evidence = [];
  let mentioned = false;
  let cleared = false;
  let sawExplicitUnknown = false;

  for (const s of sentences) {
    if (matches(s, MEDICAL_UNKNOWN)) { sawExplicitUnknown = true; mentioned = true; evidence.push(s); continue; }
    if (matches(s, MEDICAL_CLEAR)) { cleared = true; mentioned = true; evidence.push(s); }
    for (const [re, label] of MEDICAL_TERMS) {
      if (label && re.test(s)) {
        mentioned = true;
        if (!details.includes(label)) { details.push(label); evidence.unshift(s); }
      }
    }
  }

  let value = UNKNOWN;
  if (details.length) value = true;
  else if (cleared && !sawExplicitUnknown) value = false;

  return {
    value,
    details,
    evidence: evidence.slice(0, 4),
    mentioned,
    explicitUnknown: value === UNKNOWN && (sawExplicitUnknown || mentioned),
    conflict: false,
  };
}

/**
 * Extract structured tags from a dog's free-text notes.
 * @param {{intake_notes?:string, medical_notes?:string, behavior_notes?:string}} notes
 */
export function extractTags(notes = {}) {
  const behaviourText = [notes.intake_notes, notes.behavior_notes].filter(Boolean).join(' \n ');
  const medicalText = [notes.medical_notes, notes.intake_notes].filter(Boolean).join(' \n ');
  const allText = [notes.intake_notes, notes.medical_notes, notes.behavior_notes].filter(Boolean).join(' \n ');

  const behaviourSentences = splitSentences(behaviourText);
  const medicalSentences = splitSentences(medicalText);
  const allSentences = splitSentences(allText);

  const tags = {};
  for (const key of TAG_KEYS) {
    if (key === 'energy_level') tags[key] = resolveEnergy(behaviourSentences);
    else if (key === 'medical_flags') tags[key] = resolveMedical(medicalSentences);
    else if (key === 'house_trained') tags[key] = resolveBoolTag(key, allSentences);
    else tags[key] = resolveBoolTag(key, behaviourSentences);
  }
  return tags;
}

/** Fraction of the profile that is actually known, 0..1. Drives confidence. */
export function knownFraction(tags) {
  const values = TAG_KEYS.map((k) => tags?.[k]?.value);
  const known = values.filter((v) => v !== undefined && v !== UNKNOWN).length;
  return TAG_KEYS.length ? known / TAG_KEYS.length : 0;
}

// --- adopter-facing summary ----------------------------------------------

function listPhrase(items) {
  const a = items.filter(Boolean);
  if (!a.length) return '';
  if (a.length === 1) return a[0];
  if (a.length === 2) return `${a[0]} and ${a[1]}`;
  return `${a.slice(0, -1).join(', ')}, and ${a[a.length - 1]}`;
}

/**
 * Plain-English summary card generated only from tags + the notes themselves.
 * Two sections, plus an explicit inventory of what the shelter has NOT recorded.
 */
export function buildSummary(dog, tags) {
  const name = dog?.name || 'This dog';
  const health = [];
  const behavior = [];
  const unknowns = [];

  // ---- Health
  const med = tags.medical_flags;
  if (med.value === true && med.details.length) {
    health.push(`${name}'s records note ${listPhrase(med.details.map((d) => d.toLowerCase()))}.`);
    health.push('Ask the shelter what ongoing care and cost this involves before you commit.');
  } else if (med.value === false) {
    health.push(`The shelter records no known medical issues for ${name}.`);
  } else {
    health.push(med.mentioned
      ? `${name}'s medical notes exist but do not establish a clear health picture.`
      : `The shelter has not recorded medical information for ${name}.`);
    unknowns.push('medical history');
  }

  const energy = tags.energy_level;
  if (energy.value !== UNKNOWN) {
    const phrase = {
      high: 'a high energy level, so plan for real daily exercise',
      moderate: 'a moderate energy level, so daily walks and play should suit',
      low: 'a low energy level, happy with short walks and downtime',
    }[energy.value];
    health.push(`Staff describe ${phrase}.`);
  } else {
    unknowns.push('energy level');
  }

  // ---- Behaviour
  const social = [];
  for (const key of ['good_with_cats', 'good_with_dogs', 'good_with_kids']) {
    const t = tags[key];
    const noun = TAG_META[key].noun;
    if (t.value === true) social.push(`does well with ${noun}`);
    else if (t.value === false) social.push(`is not a fit for homes with ${noun}`);
    else unknowns.push(`whether ${name} is safe with ${noun}`);
  }
  if (social.length) behavior.push(`${name} ${listPhrase(social)}.`);

  if (tags.house_trained.value === true) behavior.push(`${name} is house-trained.`);
  else if (tags.house_trained.value === false) behavior.push(`${name} is not yet house-trained and will need a training plan.`);
  else unknowns.push('house training');

  if (tags.leash_reactive.value === true) behavior.push(`${name} is leash reactive, so expect to manage walks around other dogs or traffic.`);
  else if (tags.leash_reactive.value === false) behavior.push(`${name} walks well on a leash.`);
  else unknowns.push('leash behaviour');

  if (tags.resource_guarding.value === true) behavior.push(`${name} has guarded food or possessions. That is trainable, but it matters a great deal in a home with kids or other pets.`);
  else if (tags.resource_guarding.value === false) behavior.push(`${name} has been assessed around food and toys without guarding.`);
  else unknowns.push('resource guarding');

  if (!behavior.length) {
    // "No behaviour notes" and "notes that settle nothing" are different
    // claims. Saying the former when notes exist is its own small dishonesty.
    const hasBehaviourText = Boolean(dog?.behavior_notes || dog?.intake_notes);
    behavior.push(hasBehaviourText
      ? `The shelter's notes on ${name} do not settle any of the standard behaviour checks yet. You can read them in full below.`
      : `The shelter has not recorded behaviour observations for ${name} yet.`);
  }

  const unknownLine = unknowns.length
    ? `The shelter has not recorded: ${listPhrase(unknowns)}. That is genuinely unknown rather than a red flag, but ask about anything on this list that matters to your home.`
    : `The shelter has recorded every profile field for ${name}.`;

  return {
    health: health.join(' '),
    behavior: behavior.join(' '),
    unknowns: unknownLine,
    unknownList: unknowns,
    generatedAt: new Date().toISOString(),
  };
}

/** Full extraction pass for one dog row. */
export function extractProfile(dog) {
  const tags = extractTags({
    intake_notes: dog.intake_notes,
    medical_notes: dog.medical_notes,
    behavior_notes: dog.behavior_notes,
  });
  return { tags, summary: buildSummary(dog, tags), confidence: knownFraction(tags) };
}
