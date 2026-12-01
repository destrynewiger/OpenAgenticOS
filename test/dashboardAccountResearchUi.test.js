import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const appJs = fs.readFileSync(new URL('../src/dashboard/app.js', import.meta.url), 'utf8');

test('account detail auto-refreshes missing/stale/placeholder account research through the research endpoint', () => {
  assert.match(appJs, /maybeAutoRefreshAccountResearch\(a\.id, d\.accountResearch\)/);
  assert.match(appJs, /if \(!status\?\.needsResearch\) return;/);
  assert.match(appJs, /api\(`\/accounts\/\$\{id\}\/research`, 'POST'\)/);
});

test('account detail exposes a visible Refresh research button', () => {
  assert.match(appJs, />Refresh research<\/button>/);
  assert.match(appJs, /onclick="runResearch\(\$\{a\.id\}\)">Refresh research<\/button>/);
});

test('account detail renders relationship intelligence from the API payload', () => {
  assert.match(appJs, /relationshipIntelHtml\(d\.relationshipIntel\)/);
  assert.match(appJs, /Warm intro paths/);
  assert.match(appJs, /Suggested next action/);
});

test('rootly operator card exposes copy buttons for booking-link unblock commands', () => {
  assert.match(appJs, /Do this<\/span><br><code>\$\{esc\(snapshot\.primaryCommand\)\}<\/code> <button class="copy-btn" data-copy-text="\$\{attr\(snapshot\.primaryCommand\)\}"/);
  assert.match(appJs, /Packet arm command<\/span><br><code>\$\{esc\(unblockPacket\.armCommand\)\}<\/code> <button class="copy-btn" data-copy-text="\$\{attr\(unblockPacket\.armCommand\)\}"/);
  assert.match(appJs, /Packet verify command<\/span><br><code>\$\{esc\(unblockPacket\.verifyCommand\)\}<\/code> <button class="copy-btn" data-copy-text="\$\{attr\(unblockPacket\.verifyCommand\)\}"/);
  assert.match(appJs, /Packet provider check<\/span><br><code>\$\{esc\(unblockPacket\.providerCommand\)\}<\/code> <button class="copy-btn" data-copy-text="\$\{attr\(unblockPacket\.providerCommand\)\}"/);
  assert.match(appJs, /Booking launcher<\/span><br><code>\$\{esc\(bookingOperatorNote\.launcherPath\)\}<\/code> <button class="copy-btn" data-copy-text="\$\{attr\(bookingOperatorNote\.launcherPath\)\}"/);
  assert.match(appJs, /Booking unblock command<\/span><br><code>\$\{esc\(bookingOperatorNote\.unblockCommand\)\}<\/code> <button class="copy-btn" data-copy-text="\$\{attr\(bookingOperatorNote\.unblockCommand\)\}"/);
  assert.match(appJs, /Booking verify command<\/span><br><code>\$\{esc\(bookingOperatorNote\.verifyCommand\)\}<\/code> <button class="copy-btn" data-copy-text="\$\{attr\(bookingOperatorNote\.verifyCommand\)\}"/);
  assert.match(appJs, /After arming<\/span><br><code>\$\{esc\(bookingOperatorNote\.afterArmingCommand\)\}<\/code> <button class="copy-btn" data-copy-text="\$\{attr\(bookingOperatorNote\.afterArmingCommand\)\}"/);
});
