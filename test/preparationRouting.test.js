import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { resetForTests, getDb } from '../src/db.js';
import { createAccount, addContact } from '../src/models.js';
import { reconcilePipeline, listPipelineJobs, runPreparationBatch, routePreparation } from '../src/gtmPipeline.js';

beforeEach(() => resetForTests());
const policy = { preferred_pending_limit: 2, minimum_queue_advantage: 1 };
function contacts(count, notes = 'Byteport commercial demo preparation') {
  const account = createAccount({ name: 'Routing example', notes });
  for (let i = 0; i < count; i++) addContact(account.id, { name: `Person ${i}`, title: 'VP Engineering', email: `person${i}@example.com` });
  return account;
}
test('actual pipeline prefers fit then distributes preparation overflow and remains stable', () => {
  contacts(8);
  reconcilePipeline({ preparationRouting: policy });
  const jobs = listPipelineJobs().rows;
  assert.equal(jobs.find(j => j.person_name === 'Person 0').owner_id, 'alex-newiger');
  const overflow = jobs.filter(j => j.preparation_routing.reason === 'preferred_preparation_queue_overflow');
  assert.ok(overflow.some(j => j.owner_id === 'katherine-talent'));
  assert.ok(overflow.some(j => j.owner_id === 'scott-n'));
  assert.ok(overflow.every(j => j.play === 'byteport_workflow_research' && j.play_lane === 'byteport-commercial-operator'));
  assert.ok(jobs.every(j => j.owner_id !== 'john-bacchi' && j.execution_state === 'held' && !j.business_completion_confirmed));
  assert.equal(reconcilePipeline({ preparationRouting: policy }).changed, 0);
  runPreparationBatch({ limit: 3 });
  assert.equal(reconcilePipeline({ preparationRouting: policy }).changed, 0);
  assert.deepEqual(listPipelineJobs().rows.map(j => [j.id, j.owner_id]).sort(), jobs.map(j => [j.id, j.owner_id]).sort());
});
test('new intake uses real existing pending queue instead of resetting capacity per run', () => {
  const account = contacts(4);
  reconcilePipeline({ preparationRouting: policy });
  const before = listPipelineJobs().rows;
  const pending = Object.fromEntries(['alex-newiger', 'katherine-talent', 'scott-n'].map(id => [id, before.filter(j => j.owner_id === id).length]));
  addContact(account.id, { name: 'New VP', title: 'VP', email: 'new@example.com' });
  reconcilePipeline({ preparationRouting: policy });
  const added = listPipelineJobs().rows.find(j => j.person_name === 'New VP');
  assert.deepEqual(added.preparation_routing.pending_at_assignment, pending);
  assert.notEqual(added.owner_id, 'alex-newiger');
});
test('explicit owner, recruiting purpose, suppression and legacy scope remain protected', () => {
  contacts(4, 'Byteport recruiting play\nOwner: Katherine');
  reconcilePipeline({ preparationRouting: policy });
  assert.ok(listPipelineJobs().rows.every(j => j.owner_id === 'katherine-talent' && j.assignment_status === 'recorded_preparation_assignment'));
  getDb().prepare('UPDATE accounts SET do_not_contact=1').run();
  reconcilePipeline({ preparationRouting: policy });
  assert.ok(listPipelineJobs().rows.every(j => j.status === 'held' && !j.preparation_routing));
});
test('John needs exact-person Byteport preparation scope; unknown queue depth is not availability', () => {
  const registry = Object.fromEntries(['alex-newiger', 'katherine-talent', 'scott-n', 'john-bacchi'].map(id => [id, { display_name: id, lane: id }]));
  const description = { owner_id: 'alex-newiger', byteport_scope: true, assignment_status: 'suggested', play: 'byteport_workflow_research', blockers: [] };
  const pending = { 'alex-newiger': 20, 'katherine-talent': 20, 'scott-n': 20, 'john-bacchi': 0 };
  assert.equal(routePreparation(description, { sources: [] }, pending, registry).owner_id, 'alex-newiger');
  const source = { applicability: 'exact_person', brand: 'byteport', status: 'matched', record: { byteport_preparation_scope: true, eligible_preparation_owners: ['john-bacchi'] } };
  assert.equal(routePreparation(description, { sources: [source] }, pending, registry).owner_id, 'john-bacchi');
  assert.equal(routePreparation(description, { sources: [source] }, {}, registry).owner_id, 'alex-newiger');
  assert.equal(routePreparation({ ...description, byteport_scope: false }, { sources: [source] }, pending, registry).owner_id, 'alex-newiger');
  assert.throws(() => routePreparation(description, { sources: [] }, pending, registry, { minimum_queue_advantage: 0 }), /Invalid/);
});
