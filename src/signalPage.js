import { getDb } from './db.js';

export function signalPage({ kind = '', include_gaps = false, limit = 100, offset = 0 } = {}) {
  const database = getDb();
  limit = Number.isFinite(Number(limit)) ? Math.max(1, Math.min(500, Math.floor(Number(limit)))) : 100;
  offset = Number.isFinite(Number(offset)) ? Math.max(0, Math.floor(Number(offset))) : 0;
  const args = [];
  const filters = [];
  if (!include_gaps) filters.push("s.kind != 'missing_data'");
  if (kind) { filters.push('s.kind = ?'); args.push(kind); }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
  const total = database.prepare(`SELECT COUNT(*) n FROM signals s ${where}`).get(...args).n;
  const totals = database.prepare("SELECT COUNT(*) total_all, SUM(kind='missing_data') missing_data_signals FROM signals").get();
  const rows = database.prepare(`SELECT s.*, a.name account_name, a.domain account_domain
    FROM signals s JOIN accounts a ON a.id = s.account_id ${where}
    ORDER BY s.detected_at DESC, s.id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
  return { rows, total, ...totals, limit, offset, returned: rows.length, has_more: offset + rows.length < total,
    definition: include_gaps ? 'Stored observations and research-gap records; not verified buyer intent' : 'Stored non-gap observations; source dates and qualification still require verification' };
}
