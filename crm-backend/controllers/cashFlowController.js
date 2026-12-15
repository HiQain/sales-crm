import db from '../config/db.js';
import { getCompanyId } from '../utils/company.js';
import { toDateOnly } from '../utils/date.js';

const TEXT_FIELDS = ['notes', 'platform', 'payment_method', 'company'];
const NUMBER_FIELDS = ['debit', 'credit', 'usd', 'rate'];

// Typed-in values that replace the calculated Balance / PKR; null means "calculate it".
const OVERRIDE_FIELDS = ['balance', 'pkr'];

const toNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const toOptionalNumber = (value) => {
  if (value == null || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

// Keeps only known columns and normalizes their values, so the SET clause is never built from user input.
const pickCashFlowFields = (payload = {}) => {
  const picked = {};

  if ('entry_date' in payload) picked.entry_date = toDateOnly(payload.entry_date);
  for (const field of NUMBER_FIELDS) {
    if (field in payload) picked[field] = toNumber(payload[field]);
  }
  for (const field of TEXT_FIELDS) {
    if (field in payload) picked[field] = payload[field] == null ? '' : String(payload[field]);
  }
  for (const field of OVERRIDE_FIELDS) {
    if (field in payload) picked[field] = toOptionalNumber(payload[field]);
  }

  return picked;
};

const serializeCashFlow = (row) => ({
  ...row,
  entry_date: toDateOnly(row.entry_date) || '',
  debit: toNumber(row.debit),
  credit: toNumber(row.credit),
  usd: toNumber(row.usd),
  rate: toNumber(row.rate),
  balance: toOptionalNumber(row.balance),
  pkr: toOptionalNumber(row.pkr),
  notes: row.notes ?? '',
});

const OPTION_FIELDS = new Set(['platform', 'payment_method', 'company']);

export const getCashFlowOptions = async (_req, res) => {
  try {
    const [rows] = await db.execute('SELECT field, value FROM cash_flow_options ORDER BY id ASC');
    const options = {};
    for (const field of OPTION_FIELDS) options[field] = [];
    for (const row of rows) options[row.field]?.push(row.value);
    res.json(options);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: { message: 'Failed to fetch options' } });
  }
};

export const addCashFlowOption = async (req, res) => {
  const field = String(req.body?.field ?? '');
  const value = String(req.body?.value ?? '').trim();

  if (!OPTION_FIELDS.has(field) || !value || value.length > 255) {
    return res.status(400).json({ error: { message: 'Invalid option' } });
  }

  try {
    await db.execute(
      'INSERT IGNORE INTO cash_flow_options (field, value, created_by) VALUES (?, ?, ?)',
      [field, value, req.user.id],
    );
    res.status(201).json({ field, value });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: { message: 'Failed to add option' } });
  }
};

export const getCashFlows = async (req, res) => {
  try {
    const [rows] = await db.execute(
      'SELECT * FROM cash_flows WHERE company_id = ? ORDER BY COALESCE(entry_date, DATE(created_at)) ASC, id ASC',
      [getCompanyId(req)],
    );
    res.json(rows.map(serializeCashFlow));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: { message: 'Failed to fetch cash flow' } });
  }
};

export const createCashFlow = async (req, res) => {
  const companyId = getCompanyId(req);
  const payload = pickCashFlowFields(req.body);

  try {
    const [result] = await db.execute(`
      INSERT INTO cash_flows
      (company_id, entry_date, debit, credit, notes, platform, payment_method, company, usd, rate, balance, pkr, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      companyId,
      payload.entry_date ?? null,
      payload.debit ?? 0,
      payload.credit ?? 0,
      payload.notes ?? '',
      payload.platform ?? '',
      payload.payment_method ?? '',
      payload.company ?? '',
      payload.usd ?? 0,
      payload.rate ?? 0,
      payload.balance ?? null,
      payload.pkr ?? null,
      req.user.id,
    ]);

    const [rows] = await db.execute('SELECT * FROM cash_flows WHERE id = ?', [result.insertId]);
    res.status(201).json(serializeCashFlow(rows[0]));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: { message: 'Failed to create cash flow entry' } });
  }
};

export const updateCashFlow = async (req, res) => {
  const updates = pickCashFlowFields(req.body);

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: { message: 'No fields to update' } });
  }

  try {
    const setClause = Object.keys(updates).map((key) => `\`${key}\` = ?`).join(', ');
    const [result] = await db.execute(
      `UPDATE cash_flows SET ${setClause} WHERE id = ? AND company_id = ?`,
      [...Object.values(updates), req.params.id, getCompanyId(req)],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: { message: 'Cash flow entry not found' } });
    }

    res.json({ message: 'Cash flow entry updated successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: { message: 'Failed to update cash flow entry' } });
  }
};

export const deleteCashFlow = async (req, res) => {
  try {
    const [result] = await db.execute(
      'DELETE FROM cash_flows WHERE id = ? AND company_id = ?',
      [req.params.id, getCompanyId(req)],
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: { message: 'Cash flow entry not found' } });
    }

    res.json({ message: 'Cash flow entry deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: { message: 'Failed to delete cash flow entry' } });
  }
};
