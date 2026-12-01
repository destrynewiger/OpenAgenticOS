import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCsvToObjects } from '../src/csv.js';
import { writeRootlyApolloWave2Artifacts } from '../src/rootlyApolloWave2Export.js';

test('writeRootlyApolloWave2Artifacts writes dated and latest wave 2 artifacts', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-wave2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(path.join(dir, 'rootly_pd_wave2_apollo_send_prep_latest.csv'), [
    'window_order,send_phase,name,company,title,apollo_person_id,linkedin_url,recommended_channel,title_check_required,safe_opener,guardrail,research_verified,verified_title,verification_notes,log_command',
    '1,wave2,James Lok,Reltio,VP Engineering or Director of Platform Engineering,APOLLO_SEARCH_REQUIRED,https://www.linkedin.com/in/james-lok-72710b217,Apollo or approved provider,yes,"Saw you lead platform/engineering at Reltio.","Guardrail",yes,EVP Global Engineering and TechOps,"Verified from public web.","python3 /tmp/log"',
    '7,wave2,Harness Lead 2,Harness,Head of SRE or Staff Engineer,apollo-live-id,https://www.linkedin.com/in/sunil-mareddy-881671b6/,Apollo or approved provider,yes,"Existing opener","Existing guardrail",yes,Staff Database Engineer,"Carry this forward.","python3 /tmp/log-2"',
  ].join('\n'));

  const out = writeRootlyApolloWave2Artifacts({
    rootlyTargetsDir: dir,
    generatedAt: '2026-06-24T00:26:00Z',
    warmTargets: {
      actionableRows: [
        {
          account: 'Reltio',
          rootly_priority_score: 200,
          intro_score: 53,
          via: 'Don Bulmer @ Reltio',
          execution_lane: 'stage_new_packet',
          rootly_priority_tier: 'Tier 3, broad enterprise',
          recommendation_reason: 'already on JJ target list; strong Rootly fit; usable warm path',
          suggested_angle: 'Reliability and incident posture',
          rationale: 'Warm intro path',
        },
        {
          account: 'Harness',
          rootly_priority_score: 190,
          intro_score: 53,
          via: 'Gleb Brichko @ Harness',
          execution_lane: 'stage_new_packet',
          rootly_priority_tier: '',
          recommendation_reason: 'strong Rootly fit; usable warm path',
          suggested_angle: 'Ownership during incidents',
          rationale: 'Warm intro path',
        },
        {
          account: 'Existing Queue Co',
          rootly_priority_score: 175,
          intro_score: 60,
          via: 'Warm Person @ Existing Queue Co',
          execution_lane: 'already_queued',
        },
      ],
    },
  });

  assert.equal(out.prepRowCount, 4);
  assert.equal(out.stagedAccounts.length, 2);
  assert.ok(fs.existsSync(out.prepCsvFile));
  assert.ok(fs.existsSync(out.stagingPacketFile));
  assert.ok(fs.existsSync(out.searchBriefFile));
  assert.ok(fs.existsSync(out.fillGuideFile));
  assert.ok(fs.existsSync(out.lookupSheetFile));
  assert.ok(fs.existsSync(out.lookupCsvFile));
  assert.ok(fs.existsSync(out.fillSessionPacketFile));
  assert.ok(fs.existsSync(out.fillSessionOnePagerFile));
  assert.ok(fs.existsSync(out.minimumFillPassFile));
  assert.ok(fs.existsSync(out.statusFile));
  assert.ok(fs.existsSync(out.executionPacketFile));
  assert.ok(fs.existsSync(out.latestPrepCsvFile));
  assert.ok(fs.existsSync(out.latestStagingPacketFile));
  assert.ok(fs.existsSync(out.latestSearchBriefFile));
  assert.ok(fs.existsSync(out.latestFillGuideFile));
  assert.ok(fs.existsSync(out.latestLookupSheetFile));
  assert.ok(fs.existsSync(out.latestLookupCsvFile));
  assert.ok(fs.existsSync(out.latestFillSessionPacketFile));
  assert.ok(fs.existsSync(out.latestFillSessionOnePagerFile));
  assert.ok(fs.existsSync(out.latestMinimumFillPassFile));
  assert.ok(fs.existsSync(out.latestStatusFile));
  assert.ok(fs.existsSync(out.latestExecutionPacketFile));
  assert.ok(fs.existsSync(out.legacyLatestFillSessionPacketFile));
  assert.ok(fs.existsSync(out.legacyLatestExecutionPacketFile));

  const prep = parseCsvToObjects(fs.readFileSync(out.prepCsvFile, 'utf8')).records;
  assert.equal(prep.length, 4);
  assert.equal(prep[0].company, 'Reltio');
  assert.equal(prep[0].name, 'James Lok');
  assert.equal(prep[0].apollo_person_id, 'APOLLO_SEARCH_REQUIRED');
  assert.equal(prep[0].linkedin_url, 'https://www.linkedin.com/in/james-lok-72710b217');
  assert.equal(prep[0].verified_title, 'EVP Global Engineering and TechOps');
  assert.equal(prep[2].window_order, '3');
  assert.equal(prep[3].apollo_person_id, 'apollo-live-id');
  assert.equal(prep[3].window_order, '4');
  assert.equal(prep[3].verification_notes, 'Carry this forward.');
  assert.equal(prep[0].log_command, 'python3 /tmp/log');
  assert.equal(fs.readFileSync(out.latestPrepCsvFile, 'utf8'), fs.readFileSync(out.prepCsvFile, 'utf8'));

  const packet = fs.readFileSync(out.stagingPacketFile, 'utf8');
  assert.match(packet, /Rootly Apollo - Wave 2 Staging Packet/);
  assert.match(packet, /Don Bulmer @ Reltio/);
  assert.match(packet, /build_rootly_wave2_candidate_packet\.py --merge-preview/);
  assert.doesNotMatch(packet, /Existing Queue Co/);
  assert.equal(fs.readFileSync(out.latestStagingPacketFile, 'utf8'), packet);

  const brief = fs.readFileSync(out.searchBriefFile, 'utf8');
  assert.match(brief, /rows 1-2 in prep CSV/);
  assert.match(brief, /"James Lok" Reltio/);
  assert.match(brief, /Head of SRE Harness/);
  assert.match(brief, /build_rootly_wave2_candidate_packet\.py --merge-preview/);
  assert.equal(fs.readFileSync(out.latestSearchBriefFile, 'utf8'), brief);

  const fillGuide = fs.readFileSync(out.fillGuideFile, 'utf8');
  assert.match(fillGuide, /Rootly Wave 2 - One-Sheet Fill Guide/);
  assert.match(fillGuide, /Lookup CSV: `rootly_pd_wave2_apollo_lookup_sheet_latest\.csv`/);
  assert.match(fillGuide, /Operator note: `~\/hermes-workspace\/state\/ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest\.md`/);
  assert.match(fillGuide, /Generated packet: `~\/hermes-workspace\/state\/rootly_wave2_fill_session_packet_latest\.md`/);
  assert.match(fillGuide, /Current ready rows: 1 \/ 4/);
  assert.match(fillGuide, /Rows still missing Apollo Person ID: 3/);
  assert.match(fillGuide, /Rows still missing LinkedIn URL: 2/);
  assert.match(fillGuide, /Connector: Don Bulmer @ Reltio/);
  assert.match(fillGuide, /Why now: already on JJ target list; strong Rootly fit; usable warm path/);
  assert.match(fillGuide, /#### Row 1 - James Lok/);
  assert.match(fillGuide, /Apollo search: `"James Lok" Reltio`/);
  assert.match(fillGuide, /Current LinkedIn: `https:\/\/www\.linkedin\.com\/in\/james-lok-72710b217`/);
  assert.match(fillGuide, /Verified title so far: EVP Global Engineering and TechOps/);
  assert.match(fillGuide, /#### Row 4 - Harness Lead 2/);
  assert.match(fillGuide, /Apollo search: `Head of SRE Harness`/);
  assert.match(fillGuide, /Current blocker: none\./);
  assert.match(fillGuide, /build_rootly_wave2_candidate_packet\.py --status-only/);
  assert.equal(fs.readFileSync(out.latestFillGuideFile, 'utf8'), fillGuide);

  const lookupSheet = fs.readFileSync(out.lookupSheetFile, 'utf8');
  assert.match(lookupSheet, /Apollo ID Lookup Sheet/);
  assert.match(lookupSheet, /\*\*Lookup CSV:\*\* `rootly_pd_wave2_apollo_lookup_sheet_latest\.csv`/);
  assert.match(lookupSheet, /\*\*Operator note:\*\* `~\/hermes-workspace\/state\/ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest\.md`/);
  assert.match(lookupSheet, /\*\*Generated packet:\*\* `~\/hermes-workspace\/state\/rootly_wave2_fill_session_packet_latest\.md`/);
  assert.match(lookupSheet, /\| 1 \| Reltio \| James Lok \|/);
  assert.match(lookupSheet, /"James Lok" Reltio/);
  assert.match(lookupSheet, /Verified from public web\./);
  assert.match(lookupSheet, /\| 4 \| Harness \| Harness Lead 2 \|/);
  assert.match(lookupSheet, /Head of SRE Harness/);
  assert.match(lookupSheet, /Carry this forward\./);
  assert.equal(fs.readFileSync(out.latestLookupSheetFile, 'utf8'), lookupSheet);

  const lookupCsv = parseCsvToObjects(fs.readFileSync(out.lookupCsvFile, 'utf8')).records;
  assert.equal(lookupCsv.length, 4);
  assert.deepEqual(Object.keys(lookupCsv[0]), [
    'order',
    'company',
    'name',
    'title_target',
    'linkedin_url',
    'apollo_search_query',
    'apollo_person_id',
    'status',
    'verified_title',
    'verification_notes',
    'is_held',
  ]);
  assert.equal(lookupCsv[0].apollo_search_query, '"James Lok" Reltio');
  assert.equal(lookupCsv[0].apollo_person_id, '');
  assert.equal(lookupCsv[0].status, 'needs_fill');
  assert.equal(lookupCsv[3].apollo_search_query, 'Head of SRE Harness');
  assert.equal(lookupCsv[3].apollo_person_id, 'apollo-live-id');
  assert.equal(lookupCsv[3].status, 'ready');
  assert.equal(lookupCsv[3].is_held, 'no');
  assert.equal(fs.readFileSync(out.latestLookupCsvFile, 'utf8'), fs.readFileSync(out.lookupCsvFile, 'utf8'));

  const fillSessionPacket = fs.readFileSync(out.fillSessionPacketFile, 'utf8');
  assert.match(fillSessionPacket, /Operator Fill Session Packet \(4 Fillable Rows\)/);
  assert.match(fillSessionPacket, /### Row 1 — James Lok \(Reltio\)/);
  assert.match(fillSessionPacket, /### Row 4 — Harness Lead 2 \(Harness\)/);
  assert.match(fillSessionPacket, /Apollo search query: `"James Lok" Reltio`/);
  assert.match(fillSessionPacket, /Verified title: EVP Global Engineering and TechOps/);
  assert.match(fillSessionPacket, /apply_rootly_wave2_fill_patch\.py --patch-csv/);
  assert.match(fillSessionPacket, /python3 .*apply_rootly_wave2_fill_patch\.py\n/);
  assert.doesNotMatch(fillSessionPacket, /rootly_pd_wave2_apollo_fill_patch_\d{4}-\d{2}-\d{2}\.csv/);
  assert.doesNotMatch(fillSessionPacket, /Send to /);
  assert.equal(fs.readFileSync(out.latestFillSessionPacketFile, 'utf8'), fillSessionPacket);
  assert.equal(fs.readFileSync(out.legacyLatestFillSessionPacketFile, 'utf8'), fillSessionPacket);

  const fillSessionOnePager = fs.readFileSync(out.fillSessionOnePagerFile, 'utf8');
  assert.match(fillSessionOnePager, /Apollo Fill Session One-Pager \(2026-06-24\)/);
  assert.match(fillSessionOnePager, /\| 1 \| Reltio \| James Lok \| Ready except Apollo Person ID \|/);
  assert.match(fillSessionOnePager, /### Row 1 — James Lok \(Reltio\)/);
  assert.match(fillSessionOnePager, /Apollo query: `"James Lok" Reltio`/);
  assert.match(fillSessionOnePager, /Quick-start:/);
  assert.match(fillSessionOnePager, /open 'https:\/\/app\.apollo\.io\/#\/people\?q=%22James%20Lok%22%20Reltio'/);
  assert.equal(fs.readFileSync(out.latestFillSessionOnePagerFile, 'utf8'), fillSessionOnePager);

  const minimumFillPass = fs.readFileSync(out.minimumFillPassFile, 'utf8');
  assert.match(minimumFillPass, /Rootly Wave 2 — Minimum Apollo ID Pass/);
  assert.match(minimumFillPass, /1\. James Lok — VP Engineering or Director of Platform Engineering/);
  assert.match(minimumFillPass, /Quick-start: `open 'https:\/\/app\.apollo\.io\/#\/people\?q=%22James%20Lok%22%20Reltio'`/);
  assert.match(minimumFillPass, /## Leave for the longer pass/);
  assert.match(minimumFillPass, /3\. Harness Lead 2 — Ready/);
  assert.equal(fs.readFileSync(out.latestMinimumFillPassFile, 'utf8'), minimumFillPass);

  const status = fs.readFileSync(out.statusFile, 'utf8');
  assert.match(status, /Rootly Wave 2 Packet Status/);
  assert.match(status, /Ready rows: 1/);
  assert.match(status, /Blocked rows: 3/);
  assert.match(status, /Apollo IDs complete: 1 \/ 4/);
  assert.match(status, /LinkedIn URLs complete: 2 \/ 4/);
  assert.match(status, /Fill LinkedIn URLs and Apollo Person IDs for the 3 fillable blocked row\(s\)/);
  assert.match(status, /### Row 1 - James Lok/);
  assert.match(status, /Current LinkedIn URL: `https:\/\/www\.linkedin\.com\/in\/james-lok-72710b217`/);
  assert.match(status, /Apollo quick-start: `open 'https:\/\/app\.apollo\.io\/#\/people\?q=%22James%20Lok%22%20Reltio'`/);
  assert.match(status, /### Row 2 - Reltio Lead 2/);
  assert.match(status, /Current LinkedIn URL: missing/);
  assert.equal(fs.readFileSync(out.latestStatusFile, 'utf8'), status);

  const executionPacket = fs.readFileSync(out.executionPacketFile, 'utf8');
  assert.match(executionPacket, /10-Minute Execution Packet/);
  assert.match(executionPacket, /Lookup CSV: `rootly_pd_wave2_apollo_lookup_sheet_latest\.csv`/);
  assert.match(executionPacket, /Operator note: `~\/hermes-workspace\/state\/ROOTLY_WAVE2_APOLLO_ID_FILL_SESSION_latest\.md`/);
  assert.match(executionPacket, /Generated packet: `~\/hermes-workspace\/state\/rootly_wave2_fill_session_packet_latest\.md`/);
  assert.match(executionPacket, /Lookup sheet: `rootly_pd_wave2_apollo_lookup_sheet_latest\.md`/);
  assert.match(executionPacket, /## Wave 1: Arm booking link first/);
  assert.match(executionPacket, /ROOTLY_BOOKING_LINK_CREATION_PACKET_latest\.md/);
  assert.match(executionPacket, /Copy the real Rootly 20-minute link to the clipboard/);
  assert.match(executionPacket, /rootly_apollo_unblock_and_next3\.py --clipboard/);
  assert.match(executionPacket, /rootly_apollo_gate_status\.py/);
  assert.match(executionPacket, /1\/4 rows ready/);
  assert.match(executionPacket, /\*\*Only prep\/fill here until the booking-link gate clears\.\*\*/);
  assert.match(executionPacket, /"James Lok" Reltio/);
  assert.match(executionPacket, /apply_rootly_wave2_fill_patch\.py --patch-csv/);
  assert.match(executionPacket, /python3 .*apply_rootly_wave2_fill_patch\.py\n/);
  assert.doesNotMatch(executionPacket, /rootly_pd_wave2_apollo_fill_patch_\d{4}-\d{2}-\d{2}\.csv/);
  assert.ok(
    executionPacket.indexOf('## Wave 1: Arm booking link first') < executionPacket.indexOf('## Wave 2: Fill Apollo Person IDs'),
  );
  assert.equal(fs.readFileSync(out.latestExecutionPacketFile, 'utf8'), executionPacket);
  assert.equal(fs.readFileSync(out.legacyLatestExecutionPacketFile, 'utf8'), executionPacket);
});

test('writeRootlyApolloWave2Artifacts uses title-based Apollo queries for placeholder lead rows', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rootly-wave2-placeholder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const out = writeRootlyApolloWave2Artifacts({
    rootlyTargetsDir: dir,
    generatedAt: '2026-06-25T03:06:00Z',
    warmTargets: {
      actionableRows: [
        {
          account: 'Constructor',
          rootly_priority_score: 210,
          intro_score: 51,
          via: 'Warm Person @ Constructor',
          execution_lane: 'stage_new_packet',
          recommendation_reason: 'strong Rootly fit; needs fresh Wave 2 prep',
          suggested_angle: 'incident ownership and response coordination',
        },
      ],
    },
  });

  const lookupSheet = fs.readFileSync(out.lookupSheetFile, 'utf8');
  assert.match(lookupSheet, /\| 1 \| Constructor \| Constructor Lead 1 \|.*\| Head of Platform Constructor \|/);
  assert.match(lookupSheet, /\| 2 \| Constructor \| Constructor Lead 2 \|.*\| Head of SRE Constructor \|/);
  assert.doesNotMatch(lookupSheet, /"Constructor Lead 1" Constructor/);
  assert.doesNotMatch(lookupSheet, /"Constructor Lead 2" Constructor/);

  const lookupCsv = parseCsvToObjects(fs.readFileSync(out.lookupCsvFile, 'utf8')).records;
  assert.equal(lookupCsv[0].apollo_search_query, 'Head of Platform Constructor');
  assert.equal(lookupCsv[1].apollo_search_query, 'Head of SRE Constructor');

  const fillSessionPacket = fs.readFileSync(out.fillSessionPacketFile, 'utf8');
  assert.match(fillSessionPacket, /Apollo search query: `Head of Platform Constructor`/);
  assert.match(fillSessionPacket, /Apollo search query: `Head of SRE Constructor`/);

  const executionPacket = fs.readFileSync(out.executionPacketFile, 'utf8');
  assert.match(executionPacket, /`Head of Platform Constructor`/);
  assert.match(executionPacket, /`Head of SRE Constructor`/);

  const brief = fs.readFileSync(out.searchBriefFile, 'utf8');
  assert.match(brief, /Apollo search query: `Head of Platform Constructor`/);
  assert.match(brief, /Apollo search query: `Head of SRE Constructor`/);

  const fillGuide = fs.readFileSync(out.fillGuideFile, 'utf8');
  assert.match(fillGuide, /Apollo search: `Head of Platform Constructor`/);
  assert.match(fillGuide, /Apollo search: `Head of SRE Constructor`/);

  const minimumFillPass = fs.readFileSync(out.minimumFillPassFile, 'utf8');
  assert.match(minimumFillPass, /1\. Constructor Lead 1 — VP Engineering or Head of Platform/);
  assert.match(minimumFillPass, /2\. Constructor Lead 2 — Head of SRE or Engineering Manager/);
});
