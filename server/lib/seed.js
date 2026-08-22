// Demo seed. Every dog here exists to demonstrate a specific behaviour:
// a rich profile, a sparse one, a dealbreaker violation, a medical flag, an
// unknown that collides with the demo adopter's cat, and so on.
import fs from 'node:fs';
import path from 'node:path';
import { db, uid, nowIso, hashPassword } from './store.js';
import { extractProfile } from './extract.js';

export const DEMO_SHELTER = { email: 'kriish2205@gmail.com', password: 'petzen2026' };
export const DEMO_ADOPTER = { email: 'tkriish@gmail.com', password: 'demo1234' };

const photo = (name) => `/api/photo/${encodeURIComponent(name.toLowerCase())}.svg`;

// Real portrait URLs (placedog.net — stable, distinct per dog).
// Nala keeps a deliberately broken URL so the broken-photo fallback stays testable.
const PHOTOS = {
  Biscuit: 'https://placedog.net/800/800?id=12',
  Juniper: 'https://placedog.net/800/800?id=21',
  Rocket: 'https://placedog.net/800/800?id=33',
  Tank: 'https://placedog.net/800/800?id=45',
  Ghost: 'https://placedog.net/800/800?id=54',
  Willow: 'https://placedog.net/800/800?id=67',
  Pepper: 'https://placedog.net/800/800?id=78',
  Moose: 'https://placedog.net/800/800?id=89',
  Clover: 'https://placedog.net/800/800?id=91',
  Bruno: 'https://placedog.net/800/800?id=102',
  Marigold: 'https://placedog.net/800/800?id=115',
};
const dogPhoto = (name) => PHOTOS[name] || photo(name);

// name, age, breed, sex, weight, size, photo, intake_date, intake/medical/behaviour notes
const DOG_ROWS = [
  {
    name: 'Biscuit', age: 4, breed: 'Terrier mix', sex: 'Male', weight: 22, size: 'Small',
    photo: dogPhoto('Biscuit'), intake_date: '2026-06-02',
    intake_notes: 'Owner surrender following a house move. Family reported no problems at home.',
    medical_notes: 'Neutered, up to date on vaccines. No known medical issues.',
    behavior_notes: 'Sweet, steady little dog. Fully house trained, no accidents in the kennel. Walks well on leash and does not pull. Moderate energy, enjoys daily walks and a play session. Did well with other dogs in playgroup. Gentle with children at the adoption event. Passed the food bowl test with no guarding, and will trade items willingly. Not tested with cats.',
  },
  {
    name: 'Juniper', age: 3, breed: 'Beagle mix', sex: 'Female', weight: 30, size: 'Medium',
    photo: dogPhoto('Juniper'), intake_date: '2026-05-18',
    intake_notes: 'Returned by a foster who moved abroad. Lived in a home with two cats and a senior dog.',
    medical_notes: 'Spayed, vaccines current. No known medical issues.',
    behavior_notes: 'Great with cats, lived peacefully with two of them for a year. Good with other dogs, plays well in playgroup. Gentle with children. Fully house trained. Walks well on a leash. Moderate energy, content with daily walks. Passed the food bowl test with no guarding.',
  },
  {
    name: 'Rocket', age: 2, breed: 'Husky mix', sex: 'Male', weight: 55, size: 'Large',
    photo: dogPhoto('Rocket'), intake_date: '2026-07-09',
    intake_notes: 'Found as a stray, no owner came forward. Escaped the yard twice while in foster.',
    medical_notes: 'Neutered on intake. Healthy, active young adult.',
    behavior_notes: 'High-energy dog who needs a job and serious exercise, loves to run. Leash reactive; lunges and barks at other dogs on walks. Lunged at and chased the shelter cat during an introduction. House trained. Would do best with a very active adopter.',
  },
  {
    name: 'Tank', age: 5, breed: 'American Bulldog mix', sex: 'Male', weight: 78, size: 'Large',
    photo: dogPhoto('Tank'), intake_date: '2026-04-27',
    intake_notes: 'Owner surrender, cited a bite incident over a chew toy.',
    medical_notes: 'Neutered. Dental cleaning done on intake, two teeth extracted.',
    behavior_notes: 'Guards his food bowl and has snapped when approached while eating. Resource guarding is clear and consistent. Otherwise affectionate with staff. House trained. Moderate energy. Not tested with cats. Has not been around children.',
  },
  {
    // The honesty showcase: nothing is recorded, so nothing may be claimed.
    name: 'Ghost', age: null, breed: 'Unknown', sex: 'Male', weight: null, size: '',
    photo: dogPhoto('Ghost'), intake_date: '2026-08-14',
    intake_notes: '',
    medical_notes: '',
    behavior_notes: '',
  },
  {
    name: 'Willow', age: 10, breed: 'Labrador mix', sex: 'Female', weight: 45, size: 'Medium',
    photo: dogPhoto('Willow'), intake_date: '2026-03-11',
    intake_notes: 'Surrendered when her owner entered care. Lived with a cat for eight years.',
    medical_notes: 'Spayed. Arthritis in both hips, on daily medication. Dental disease treated. Otherwise stable.',
    behavior_notes: 'Low energy, a real couch potato who prefers naps and short walks. Great with cats. Gentle with children. Fully house trained. Walks nicely on a leash. No resource guarding, shares toys happily.',
  },
  {
    name: 'Pepper', age: 1, breed: 'Border Collie mix', sex: 'Female', weight: 18, size: 'Small',
    photo: dogPhoto('Pepper'), intake_date: '2026-07-30',
    intake_notes: 'Part of a litter surrendered at four months, returned once for being too much for the home.',
    medical_notes: 'Spayed, vaccines current. No known medical issues.',
    behavior_notes: 'High-energy puppy with boundless energy, needs a job and an active home. Is not house trained yet and has accidents indoors. Plays well with other dogs. Has not been around children. Not tested with cats.',
  },
  {
    name: 'Moose', age: 6, breed: 'Great Pyrenees mix', sex: 'Male', weight: 85, size: 'Extra large',
    photo: dogPhoto('Moose'), intake_date: '2026-06-21',
    intake_notes: 'Transferred from a rural partner shelter that was over capacity.',
    medical_notes: 'Heartworm positive, currently under treatment. Neutered. Needs restricted activity until treatment completes.',
    behavior_notes: 'Calm, mellow dog who prefers lounging. Good with other dogs. Walks well on a leash. House trained. Not tested with cats.',
  },
  {
    name: 'Clover', age: 3, breed: 'Spaniel mix', sex: 'Female', weight: 26, size: 'Small',
    photo: dogPhoto('Clover'), intake_date: '2026-05-05',
    intake_notes: 'Owner surrender after a change in working hours.',
    medical_notes: 'Spayed, vaccines current. Separation anxiety noted by the foster; on a behaviour plan.',
    behavior_notes: 'Good with cats, lived with one. Good with other dogs. Gentle with children. House trained. Moderate energy, enjoys daily walks. Walks well on a leash. No resource guarding.',
  },
  {
    // Partially sparse: an intake line and nothing else.
    name: 'Nala', age: 4, breed: 'Shepherd mix', sex: 'Female', weight: 40, size: 'Medium',
    photo: 'https://images.invalid.example/nala-broken.jpg', intake_date: '2026-08-01',
    intake_notes: 'Stray intake, no records available. Awaiting vet exam and behaviour assessment.',
    medical_notes: '',
    behavior_notes: '',
  },
  {
    name: 'Bruno', age: 7, breed: 'Boxer mix', sex: 'Male', weight: 60, size: 'Large',
    photo: dogPhoto('Bruno'), intake_date: '2026-04-02',
    intake_notes: 'Surrendered after a family relocation to a no-pets building.',
    medical_notes: 'Neutered. Old fracture in the left hind leg, healed, occasional limp after long walks.',
    behavior_notes: 'Dog-selective and does not do well with other dogs; scuffled with a kennel mate. Great with children, lived with two. Fully house trained. Walks well on a leash. Moderate energy. No resource guarding, will trade items willingly.',
  },
  {
    name: 'Marigold', age: 2, breed: 'Dachshund mix', sex: 'Female', weight: 14, size: 'Small',
    photo: dogPhoto('Marigold'), intake_date: '2026-08-09',
    intake_notes: 'Transferred in from a hoarding case, limited history available.',
    medical_notes: 'Spayed. Treated for parasites on intake. Vet exam otherwise unremarkable.',
    behavior_notes: 'Shy at first, warms up quickly with staff. Leash behaviour not yet assessed. Resource guarding not assessed.',
  },
];

function buildDog(shelterId, row, status = 'live') {
  const profile = extractProfile(row);
  return {
    id: uid('dog'),
    shelter_id: shelterId,
    ...row,
    tags: profile.tags,
    summary: profile.summary,
    confidence: profile.confidence,
    status,
    reviewed: status === 'live',
    edits: [],
    created_at: nowIso(),
    updated_at: nowIso(),
  };
}

export function seed({ force = false } = {}) {
  const data = db.data;
  if (data.shelters.length && !force) return { seeded: false, reason: 'already seeded' };

  if (force) {
    data.shelters.length = 0;
    data.adopters.length = 0;
    data.dogs.length = 0;
    data.swipes.length = 0;
    data.chats.length = 0;
    data.requests.length = 0;
    data.sessions.length = 0;
    data.audit.length = 0;
  }

  const shelter = {
    id: uid('shl'),
    name: 'Pet Zen Rescue',
    email: DEMO_SHELTER.email,
    password_hash: hashPassword(DEMO_SHELTER.password),
    contact_name: 'Dana Whitfield',
    contact_email: process.env.SHELTER_CONTACT_EMAIL || DEMO_SHELTER.email,
    address: '414 Ferry Street, Buffalo, NY',
    phone: '(716) 555-0142',
    roster_sheet_id: '',
    arcade_user_id: process.env.ARCADE_USER_ID || '',
    created_at: nowIso(),
  };
  data.shelters.push(shelter);

  // Two dogs stay in draft so the review-before-live flow has something to show.
  DOG_ROWS.forEach((row, i) => {
    const status = row.name === 'Marigold' || row.name === 'Nala' ? 'draft' : 'live';
    data.dogs.push(buildDog(shelter.id, row, status));
  });

  const adopter = {
    id: uid('adp'),
    name: 'Priya Raman',
    email: DEMO_ADOPTER.email,
    password_hash: hashPassword(DEMO_ADOPTER.password),
    housing: 'apartment',
    floor: 3,
    yard: false,
    hours_away: 9,
    pets: [{ species: 'cat', note: 'Mochi, 6 years old, shy and territorial' }],
    has_kids: false,
    kids: [],
    experience: 'first_time',
    activity: 'moderate',
    dealbreakers: 'no resource guarding',
    created_at: nowIso(),
  };
  data.adopters.push(adopter);

  db.flushNow();

  // Write the roster spreadsheet to disk so the upload flow can be demoed with
  // a real file that matches what a shelter would actually export.
  writeSeedCsv();

  return { seeded: true, shelter: shelter.email, adopter: adopter.email, dogs: data.dogs.length };
}

export function writeSeedCsv() {
  const headers = ['Name', 'Age', 'Breed', 'Sex', 'Weight', 'Size', 'Photo URL', 'Intake Date', 'Intake Notes', 'Medical Notes', 'Behavior Notes'];
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(',')];
  for (const r of DOG_ROWS) {
    lines.push([r.name, r.age, r.breed, r.sex, r.weight, r.size, r.photo, r.intake_date, r.intake_notes, r.medical_notes, r.behavior_notes].map(esc).join(','));
  }
  const outDir = path.join(db.paths.DATA_DIR, '..', '..', 'sample-data');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, 'petzen-roster.csv');
  fs.writeFileSync(outFile, lines.join('\n'), 'utf8');
  return outFile;
}

// Allow `npm run seed`
if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const force = process.argv.includes('--force');
  const res = seed({ force });
  console.log(JSON.stringify(res, null, 2));
  console.log('Sample roster written to sample-data/petzen-roster.csv');
}
