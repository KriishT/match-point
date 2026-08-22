// The per-dog assistant.
//
// Design constraint that shapes everything here: this assistant may only say
// what the shelter's notes support. It quotes evidence when it knows something,
// and says "the shelter hasn't recorded that" when it doesn't. It never reaches
// for breed priors -- a Staffy with no cat test is not "probably fine with
// cats", it is untested, and saying so is the entire point of the product.

import { UNKNOWN, TAG_META } from './extract.js';

// --- topic router ---------------------------------------------------------
// Each topic maps a question to the tag that can answer it.
const TOPICS = [
  { id: 'cats', tag: 'good_with_cats', re: /\bcats?\b|\bfeline|\bkitten/i, noun: 'cats' },
  { id: 'dogs', tag: 'good_with_dogs', re: /\b(other )?dogs?\b|\bpupp(y|ies)\b|dog park|another dog|resident dog/i, noun: 'other dogs' },
  { id: 'kids', tag: 'good_with_kids', re: /\bkids?\b|\bchildren\b|\bchild\b|toddler|\bbab(y|ies)\b|\bteen|family/i, noun: 'children' },
  { id: 'house_training', tag: 'house_trained', re: /house ?train|housebroken|potty|accidents?|toilet|pee|poop|mess/i, noun: 'house training' },
  { id: 'leash', tag: 'leash_reactive', re: /leash|walk|pull|harness|reactive|lunge|bark(s|ing)? at/i, noun: 'leash behaviour' },
  // Deliberately narrow: a bare mention of "toy" or "bite" is not a guarding
  // question. "What's his favourite toy?" must fall through to the honest
  // "that isn't in the file" answer rather than be answered with bowl-test data.
  { id: 'guarding', tag: 'resource_guarding', re: /guard|possessive|resource|food bowl|(steal|protect|snap|growl|lunge|bite|aggressi)[a-z]*[^.?]{0,25}(food|toy|bone|chew|bowl)|(food|toy|bone|chew|bowl)[^.?]{0,25}(guard|aggressi|possessive|snap|growl|steal|protect)/i, noun: 'resource guarding' },
  { id: 'energy', tag: 'energy_level', re: /energy|exercise|active|run|hike|walk how|how much exercise|zoomies|calm|tired/i, noun: 'energy level' },
  { id: 'medical', tag: 'medical_flags', re: /health|medical|vet|sick|illness|medication|meds|condition|heartworm|surgery|cost|allerg|arthrit|shots|vaccin/i, noun: 'medical history' },
];

// Questions the notes can answer without a tag.
const FACT_TOPICS = [
  { id: 'age', re: /how old|\bage\b|young|senior|puppy age/i },
  { id: 'size', re: /how (big|heavy|much does)|\bsize\b|\bweigh|\blbs?\b|pounds|small|large/i },
  { id: 'breed', re: /breed|what kind of dog|mix|mutt/i },
  { id: 'name', re: /\bname\b|called/i },
  { id: 'story', re: /where (did|does).{0,15}come from|intake|surrender|stray|history|background|how long|been (here|at the shelter)/i },
];

const MEET_INTENT = /meet|visit|greet|see (him|her|them|the dog)|come in|appointment|apply|adopt|foster|next step|schedule/i;
const ALONE_INTENT = /alone|left alone|work|away|home all day|separation|crate/i;
const APARTMENT_INTENT = /apartment|flat|stairs|elevator|lift|yard|garden|space|floor/i;
const ASK_SHELTER_INTENT = /ask the shelter|note (that|this)|flag (that|this)|find out|can you check/i;
const SUMMARY_INTENT = /summar|recap|overall|what should i know|tell me about/i;

function quote(evidence) {
  if (!evidence || !evidence.length) return '';
  return `The note reads: "${evidence[0]}"`;
}

function tagOf(dog, key) {
  return dog?.tags?.[key] || { value: UNKNOWN, evidence: [], mentioned: false };
}

/** Phrase an unknown honestly, and say what to do about it. */
function unknownLine(dog, key) {
  const t = tagOf(dog, key);
  const noun = TAG_META[key]?.noun || key;
  const name = dog.name;
  if (t.mentioned && t.evidence.length) {
    return `The shelter hasn't recorded a clear answer on ${noun} for ${name}. The closest thing in the file is: "${t.evidence[0]}" — which doesn't settle it. I'd rather tell you that than guess.`;
  }
  return `The shelter hasn't recorded that. There's nothing in ${name}'s file about ${noun}, so I can't tell you either way — and I'm not going to guess from breed or looks. This is a good question to put to staff at a meet-and-greet.`;
}

/** Answer one tag-backed topic, grounded in evidence. */
function answerTag(dog, key, adopter) {
  const t = tagOf(dog, key);
  const name = dog.name;

  if (key === 'energy_level') {
    if (t.value === UNKNOWN) return unknownLine(dog, key);
    const detail = {
      low: `${name} is recorded as low energy — short walks and a lot of downtime.`,
      moderate: `${name} is recorded as moderate energy — daily walks and some play should do it.`,
      high: `${name} is recorded as high energy and will need real daily exercise, not just a walk around the block.`,
    }[t.value];
    return `${detail} ${quote(t.evidence)}`.trim();
  }

  if (key === 'medical_flags') {
    if (t.value === true) {
      return `Yes — the shelter has flagged ${t.details.map((d) => d.toLowerCase()).join(', ')}. ${quote(t.evidence)} Ask staff what the ongoing cost and care look like; I only have what's written here.`;
    }
    if (t.value === false) return `The shelter records no known medical issues for ${name}. ${quote(t.evidence)}`.trim();
    return unknownLine(dog, key);
  }

  const meta = TAG_META[key];
  const positive = meta.polarity === 'positive';

  if (t.value === UNKNOWN) return unknownLine(dog, key);

  if (t.value === true) {
    if (positive) return `Yes. ${quote(t.evidence)}`;
    // negative-polarity tag that is true = a problem
    const extra = key === 'leash_reactive'
      ? ` In practice that means managing distance from other dogs on walks, and it is harder in a building with shared hallways.`
      : key === 'resource_guarding'
        ? ` That is trainable with a behaviourist, but it needs managing from day one, especially around children or other pets.`
        : '';
    return `Yes, and this is one to take seriously. ${quote(t.evidence)}${extra}`;
  }

  // t.value === false
  if (positive) {
    const consequence = key === 'good_with_cats' && (adopter?.pets || []).some((p) => p.species === 'cat')
      ? ` Given you have a cat, I'd treat this as disqualifying rather than a challenge to manage.`
      : key === 'good_with_kids' && adopter?.has_kids
        ? ` Given you have children at home, this one is a hard no from the shelter's side.`
        : '';
    return `No. ${quote(t.evidence)}${consequence}`;
  }
  return `No — the shelter assessed this and found nothing. ${quote(t.evidence)}`.trim();
}

// --- opening message ------------------------------------------------------

/**
 * The assistant speaks first, naming the real problems for THIS pair.
 * No "Hi! I'm Biscuit, ask me anything!" — that is the failure mode this
 * product exists to fix.
 */
export function openingMessages(adopter, dog, match) {
  const name = dog.name;
  const out = [];

  out.push({
    role: 'assistant',
    text: `Hi — I'm the shelter's assistant for ${name}. Before you get attached, here is what I'd want you to know about ${name} and your home specifically. Everything I say comes from the shelter's own notes; where they're silent, I'll say so.`,
  });

  const top = match.concerns.slice(0, 3);
  if (!top.length) {
    out.push({
      role: 'assistant',
      text: `Honestly, I don't see a mismatch. ${match.headline} If there's something specific about your home you're weighing up, ask me and I'll check the file.`,
    });
  } else {
    const lines = top.map((c, i) => {
      const flag = c.kind === 'unknown' ? 'Not recorded' : c.severity === 'critical' ? 'Dealbreaker' : 'Mismatch';
      return `${i + 1}. **${flag}** — ${c.text}.`;
    });
    out.push({
      role: 'assistant',
      text: `${match.score}% compatible, and these are the things driving that number down:\n\n${lines.join('\n')}`,
    });

    const unknowns = top.filter((c) => c.kind === 'unknown');
    if (unknowns.length) {
      out.push({
        role: 'assistant',
        text: `I want to be clear about the "not recorded" items: that isn't a polite way of saying it's bad. It means nobody has tested it, so nobody knows. If one of those matters to you, ask me and I'll tell you exactly what's in the file — or you can put the question to staff at a meet-and-greet.`,
      });
    }
  }

  out.push({
    role: 'assistant',
    text: `Ask me anything about ${name} — cats, kids, other dogs, walks, health, house training. When you've got what you need, say "request a meet" and I'll put it in front of the shelter.`,
  });

  return out.map((m) => ({ ...m, at: new Date().toISOString() }));
}

// --- reply ----------------------------------------------------------------

function detectTopics(text) {
  const hits = [];
  for (const t of TOPICS) if (t.re.test(text)) hits.push(t);
  return hits;
}

function detectFacts(text) {
  const hits = [];
  for (const f of FACT_TOPICS) if (f.re.test(text)) hits.push(f.id);
  return hits;
}

function factAnswer(dog, id) {
  const name = dog.name;
  switch (id) {
    case 'age':
      return Number.isFinite(Number(dog.age))
        ? `${name} is ${dog.age} years old.`
        : `The shelter hasn't recorded ${name}'s age.`;
    case 'size':
      return Number.isFinite(Number(dog.weight))
        ? `${name} weighs about ${dog.weight} lb (${dog.size || 'size not otherwise recorded'}).`
        : `The shelter hasn't recorded ${name}'s weight.`;
    case 'breed':
      return dog.breed
        ? `${name} is listed as ${dog.breed}. I'll flag that I won't infer temperament from breed — everything behavioural I tell you comes from what staff actually observed.`
        : `The shelter hasn't recorded a breed for ${name}.`;
    case 'name':
      return `This is ${name}.`;
    case 'story':
      return dog.intake_notes
        ? `Here's the intake note verbatim: "${dog.intake_notes}"${dog.intake_date ? ` ${name} came in on ${dog.intake_date}.` : ''}`
        : `The shelter hasn't recorded an intake story for ${name}.`;
    default:
      return null;
  }
}

/** What the file actually contains, so the adopter knows what they can ask. */
function knownInventory(dog) {
  const known = [];
  const unknown = [];
  for (const [key, meta] of Object.entries(TAG_META)) {
    const v = tagOf(dog, key).value;
    (v === UNKNOWN ? unknown : known).push(meta.noun);
  }
  const parts = [];
  if (known.length) parts.push(`The file does cover: ${known.join(', ')}.`);
  if (unknown.length) parts.push(`It says nothing about: ${unknown.join(', ')}.`);
  return parts.join(' ');
}

/**
 * @returns {{messages:Array, offerMeet:boolean, topicsCovered:string[], askedShelter:string[]}}
 */
export function replyTo(adopter, dog, match, history, userText) {
  const text = String(userText || '').trim();
  const name = dog.name;
  const messages = [];
  const topicsCovered = [];
  const askedShelter = [];
  let offerMeet = false;

  if (!text) {
    return { messages: [{ role: 'assistant', text: `Ask me anything about ${name}.` }], offerMeet: false, topicsCovered, askedShelter };
  }

  // 1. Explicit meet-and-greet intent wins over everything.
  if (MEET_INTENT.test(text)) {
    const openUnknowns = match.concerns.filter((c) => c.kind === 'unknown').slice(0, 2);
    const caveat = openUnknowns.length
      ? ` I'll attach what we discussed, including the open questions about ${openUnknowns.map((c) => c.tag ? (TAG_META[c.tag]?.noun || c.tag) : 'your dealbreaker').join(' and ')}, so staff can answer them in person.`
      : ' I\'ll attach a summary of what we discussed.';
    messages.push({
      role: 'assistant',
      text: `Good — I'll put a meet-and-greet request in front of the shelter.${caveat}\n\nOne thing worth saying plainly: this is a request, not a match. ${name} can't consent, so a person at the shelter reviews every request and decides. You'll see the outcome either way.`,
    });
    return { messages, offerMeet: true, topicsCovered, askedShelter };
  }

  // 2. "Can you ask the shelter about X"
  if (ASK_SHELTER_INTENT.test(text)) {
    const topics = detectTopics(text);
    const nouns = topics.map((t) => t.noun);
    if (nouns.length) askedShelter.push(...nouns);
    messages.push({
      role: 'assistant',
      text: nouns.length
        ? `Noted. I'll attach "${nouns.join(', ')}" to your meet-and-greet request so staff answer it directly. I can't get you an answer myself — I only have the written file.`
        : `I can attach a question to your meet-and-greet request so staff answer it in person. Which topic should I flag?`,
    });
    return { messages, offerMeet: false, topicsCovered, askedShelter };
  }

  // 3. Overall summary
  if (SUMMARY_INTENT.test(text) && !detectTopics(text).length) {
    messages.push({ role: 'assistant', text: `**Health.** ${dog.summary.health}\n\n**Behaviour.** ${dog.summary.behavior}\n\n${dog.summary.unknowns}` });
    return { messages, offerMeet: false, topicsCovered: ['summary'], askedShelter };
  }

  // 4. Living-situation questions answered against this adopter's profile
  if (ALONE_INTENT.test(text)) {
    const hours = Number(adopter?.hours_away);
    const anxiety = (tagOf(dog, 'medical_flags').details || []).some((d) => /anxiety/i.test(d));
    const t = tagOf(dog, 'medical_flags');
    if (anxiety) {
      messages.push({ role: 'assistant', text: `This one matters for you. ${name}'s notes mention separation anxiety, and you said you're away about ${hours} hours a day. ${quote(t.evidence)} That combination is one of the more common reasons adoptions get returned — worth asking staff what a realistic transition plan looks like.` });
    } else {
      messages.push({ role: 'assistant', text: `The shelter hasn't recorded how ${name} handles being alone — there's no crate-training or separation note in the file. You're away about ${hours} hours a day, so I'd put this near the top of your list to ask staff.` });
    }
    topicsCovered.push('alone time');
    return { messages, offerMeet: false, topicsCovered, askedShelter };
  }

  if (APARTMENT_INTENT.test(text)) {
    const energy = tagOf(dog, 'energy_level');
    const leash = tagOf(dog, 'leash_reactive');
    const bits = [];
    if (adopter?.housing === 'apartment') bits.push(`You're in an apartment${Number.isFinite(Number(adopter.floor)) ? ` on floor ${adopter.floor}` : ''}${adopter.yard ? ' with a yard' : ' with no yard'}.`);
    if (energy.value !== UNKNOWN) bits.push(`${name} is ${energy.value} energy.`); else bits.push(`${name}'s energy level isn't recorded.`);
    if (leash.value === true) bits.push(`${name} is leash reactive, which is the harder part of apartment living — shared hallways and lifts mean less room to create distance. ${quote(leash.evidence)}`);
    else if (leash.value === false) bits.push(`${name} walks well on a leash, which makes shared hallways much easier.`);
    else bits.push(`Leash behaviour isn't recorded, and that's the thing I'd most want to know for an apartment.`);
    messages.push({ role: 'assistant', text: bits.join(' ') });
    topicsCovered.push('living situation');
    return { messages, offerMeet: false, topicsCovered, askedShelter };
  }

  // 5. Tag-backed topics
  const topics = detectTopics(text);
  const facts = detectFacts(text);

  if (topics.length) {
    // A question can carry both a fact and a tag ("what breed is he, and is he
    // good with kids?"). Answer the fact first, then the grounded tag answer.
    for (const id of facts.slice(0, 2)) {
      const a = factAnswer(dog, id);
      if (a) { messages.push({ role: 'assistant', text: a }); topicsCovered.push(id); }
    }
    for (const t of topics.slice(0, 3)) {
      messages.push({ role: 'assistant', text: answerTag(dog, t.tag, adopter) });
      topicsCovered.push(t.noun);
    }
    // Nudge toward the decision once a few things are covered.
    const turns = (history || []).filter((m) => m.role === 'user').length;
    if (turns >= 2) {
      messages.push({ role: 'assistant', text: `If that covers what you needed, say "request a meet" and I'll send it to the shelter for review.` });
      offerMeet = true;
    }
    return { messages, offerMeet, topicsCovered, askedShelter };
  }

  if (facts.length) {
    for (const id of facts.slice(0, 3)) {
      const a = factAnswer(dog, id);
      if (a) { messages.push({ role: 'assistant', text: a }); topicsCovered.push(id); }
    }
    if (messages.length) return { messages, offerMeet: false, topicsCovered, askedShelter };
  }

  // 6. Nothing matched — do not improvise.
  messages.push({
    role: 'assistant',
    text: `I can only answer from what the shelter wrote down about ${name}, and I don't see anything in the file that speaks to that. ${knownInventory(dog)}\n\nIf it's important, I can attach the question to a meet-and-greet request so staff answer it directly.`,
  });
  return { messages, offerMeet: false, topicsCovered, askedShelter };
}

/**
 * Short digest of the conversation for the shelter's approval queue.
 * Staff need to know what the adopter probed and what remains open.
 */
export function summariseChat(chat, dog, match) {
  const userTurns = (chat?.messages || []).filter((m) => m.role === 'user');
  const topics = [...new Set((chat?.topicsCovered || []))];
  const asked = [...new Set((chat?.askedShelter || []))];

  const parts = [];
  parts.push(`${userTurns.length} question${userTurns.length === 1 ? '' : 's'} asked.`);
  if (topics.length) parts.push(`Discussed: ${topics.join(', ')}.`);
  else parts.push('No specific topics raised.');

  const openUnknowns = (match?.concerns || []).filter((c) => c.kind === 'unknown');
  if (openUnknowns.length) {
    parts.push(`Still unrecorded for this pairing: ${openUnknowns.map((c) => (c.tag ? (TAG_META[c.tag]?.noun || c.tag) : 'dealbreaker check')).join(', ')}.`);
  }
  if (asked.length) parts.push(`Adopter asked staff to confirm: ${asked.join(', ')}.`);

  const blockers = (match?.blockers || []).filter((b) => b.severity === 'critical' || b.severity === 'high');
  if (blockers.length) parts.push(`Flagged mismatches: ${blockers.map((b) => b.text).join('; ')}.`);

  return parts.join(' ');
}
