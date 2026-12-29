const CANONICAL_SPECIALTIES = [
  { name: 'General physician', description: 'Primary medical assessment, chronic care, and multidisciplinary referral' },
  { name: 'Gynecologist', description: 'Reproductive, obstetric, and gynecological consultation' },
  { name: 'Dermatologist', description: 'Skin, hair, nail, and allergic dermatological disorders' },
  { name: 'Pediatricians', description: 'Infant, child, and adolescent clinical care and immunizations' },
  { name: 'Neurologist', description: 'Brain, headache, seizure, nerve, and neurological conditions' },
  { name: 'Gastroenterologist', description: 'Digestive tract, reflux, liver, and gastrointestinal conditions' }
];

export async function up(knex) {
  for (const spec of CANONICAL_SPECIALTIES) {
    await knex('specialties')
      .insert(spec)
      .onConflict('name')
      .ignore();
  }
}

export async function down(knex) {
  await knex('specialties')
    .whereIn('name', CANONICAL_SPECIALTIES.map((s) => s.name))
    .del();
}
