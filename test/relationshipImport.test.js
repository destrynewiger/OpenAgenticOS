import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resetForTests } from '../src/db.js';
import * as db from '../src/models.js';
import { importRelationshipWorkspace } from '../src/workspaceRelationshipImport.js';

beforeEach(() => resetForTests());

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test('relationship workspace import creates saved champions, activities, and artifacts from local Rootly outputs', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-intel-'));
  const daily = path.join(root, 'Daily Targets');
  const rootly = path.join(root, 'rootly_pd_targets');

  write(path.join(daily, 'rootly_signal_engine_v2', 'data', 'accounts.json'), JSON.stringify([{
    account: 'Reltio',
    domain: 'reltio.com',
    tier: 'Hot',
    primary_signal: 'Visible stack includes PagerDuty and Kubernetes.',
    secondary_signal: 'Senior engineering coverage found.',
    tech_stack: ['PagerDuty', 'Kubernetes'],
    rootly_angle: 'Data incidents widen quickly.',
    last_updated: '2026-06-18',
  }], null, 2));
  write(path.join(daily, 'rootly_signal_engine_v2', 'data', 'prospects.json'), JSON.stringify([{
    full_name: 'Praveen Grover',
    title: 'Senior Vice President Engineering',
    company: 'Reltio',
    company_domain: 'reltio.com',
    linkedin_url: 'https://www.linkedin.com/in/praveengrover',
    email: 'not found',
    mobile: 'not found',
    primary_signal: 'Engineering ownership is visible.',
    why_them: 'Senior engineering owner.',
    best_angle: 'Keep incident response on one thread.',
    source: 'Amplemarket search_people',
  }], null, 2));
  write(path.join(daily, 'rootly_signal_engine_v2', 'data', 'sumble_briefs_2026-06-18.json'), JSON.stringify({
    reltio: {
      company: 'Reltio',
      fitLabel: 'Possible fit',
      brief: {
        angle: 'Rootly can reduce manual incident work.',
        intel: 'Engineering growth and heavy Kubernetes usage.',
        best_fit_teams: 'Platform engineering',
      },
    },
  }, null, 2));
  write(path.join(daily, 'daily_account_briefs', '2026-06-18.md'), `# Rootly Daily Target Account Briefs - 2026-06-18

## Reltio

### Who to contact
- [Praveen Grover](https://www.linkedin.com/in/praveengrover) - Senior Vice President Engineering
`);
  write(path.join(daily, 'alex_email_drafts', '2026-06-18.md'), `# Alex Email Drafts - 2026-06-18

## Reltio - Praveen Grover

To: not found
LinkedIn: https://www.linkedin.com/in/praveengrover
Mobile: not found
Subject: Reltio incident workflow
`);
  write(path.join(daily, 'rootly_signal_engine_v2', 'runs', '2026-06-18.md'), `# Rootly Signal Engine v2 Run - 2026-06-18

- Kept five new accounts after visible signal review: Reltio.
`);
  write(path.join(rootly, 'pagerduty_customer_targets.md'), `Reltio is on the target list.`);

  const out = importRelationshipWorkspace({ dailyTargetsDir: daily, rootlyTargetsDir: rootly });
  assert.equal(out.accounts, 1);

  const account = db.listAccounts({ q: 'Reltio' })[0];
  assert.ok(account);
  assert.match(account.incident_stack, /PagerDuty/);
  assert.ok(db.listRelationshipEdges(account.id).some((row) => /known_champion|prior_outreach/.test(row.kind)));
  assert.ok(db.listRelationshipActivities(account.id).some((row) => row.kind === 'daily_brief'));
  assert.ok(db.listAccountArtifacts(account.id).some((row) => row.kind === 'email_draft'));
});
