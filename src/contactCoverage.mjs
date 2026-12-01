// Read-only inventory projection. Reuses the engine's canonical people groups;
// never guesses identity from names, domains, or another company's CRM.
export function buildContactCoverage({ accounts, contacts, sources, people, sourceAvailable = false }, observedAt) {
  const base = { schema: 'byteport.contact-coverage/1', observed_at: observedAt,
    scope: 'Existing source-linked Byteport account and person inventory; not verified current employment, outreach eligibility, complete TAM or live CRM sync.',
    target: { minimum: 3, maximum: 12 }, enrichment_queue: null };
  const unavailable = () => ({ ...base, state: 'unavailable', account_count: null, source_linked_people: null,
    linked_contact_rows: null, duplicate_source_links: null, duplicate_contact_rows: null,
    accounts_at_target: null, accounts_below_target: null, accounts_above_target: null,
    accounts_without_contacts: null, accounts_unknown: null, missing_contact_links: null,
    conflicting_account_links: null, missing_account_links: null, rows: [] });
  if (!sourceAvailable || ![accounts, contacts, sources, people?.groups].every(Array.isArray)) return unavailable();
  const accountMap = new Map(accounts.map(a => [a.id, a]));
  const contactMap = new Map(contacts.map(c => [c.id, c]));
  const accepted = sources.filter(s => s.brand === 'byteport' && ['matched', 'inserted'].includes(s.status)
    && s.account_id != null && (s.record_type !== 'person' || s.contact_id != null));
  const cohort = new Map([...new Set(accepted.map(s => s.account_id))].map(id => [id, { account_id: id,
    contact_count: null, state: 'unknown', source_record_count: 0, identities: new Set(), contacts: new Set(), invalid: !accountMap.has(id) }]));
  const groupForContact = new Map();
  for (const group of people.groups) for (const row of group.rows || []) {
    if (row.account_id === group.account_id) groupForContact.set(row.id, group);
  }
  let missing = 0, conflicting = 0, personLinks = 0;
  const uniqueLinks = new Set(), allPeople = new Set(), allContacts = new Set();
  for (const source of accepted) {
    const account = cohort.get(source.account_id); account.source_record_count++;
    if (source.record_type !== 'person') continue;
    personLinks++;
    uniqueLinks.add(`${source.account_id}:${source.contact_id}`);
    const contact = contactMap.get(source.contact_id), group = groupForContact.get(source.contact_id);
    if (!contact || !group) { missing++; account.invalid = true; continue; }
    if (contact.account_id !== source.account_id || group.account_id !== source.account_id) {
      conflicting++; account.invalid = true; continue;
    }
    account.contacts.add(contact.id); account.identities.add(group.canonical_id);
    allContacts.add(contact.id); allPeople.add(group.canonical_id);
  }
  const rows = [...cohort.values()].sort((a, b) => a.account_id - b.account_id).map(a => {
    const n = a.invalid ? null : a.identities.size;
    return { account_id: a.account_id, contact_count: n,
      state: n === null ? 'unknown' : n < 3 ? 'below-target' : n > 12 ? 'above-target' : 'at-target',
      source_record_count: a.source_record_count };
  });
  const unknown = rows.filter(r => r.contact_count === null).length;
  return { ...base, state: unknown ? 'partial' : 'measured', account_count: rows.length,
    source_linked_people: allPeople.size, linked_contact_rows: allContacts.size,
    duplicate_source_links: personLinks - uniqueLinks.size,
    duplicate_contact_rows: allContacts.size - allPeople.size,
    accounts_at_target: rows.filter(r => r.state === 'at-target').length,
    accounts_below_target: rows.filter(r => r.state === 'below-target').length,
    accounts_above_target: rows.filter(r => r.state === 'above-target').length,
    accounts_without_contacts: rows.filter(r => r.contact_count === 0).length,
    accounts_unknown: unknown, missing_contact_links: missing, conflicting_account_links: conflicting,
    missing_account_links: [...cohort.keys()].filter(id => !accountMap.has(id)).length, rows };
}
