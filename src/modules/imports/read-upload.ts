import { AppError } from '../../common/errors/app-error';
import type { ImportLine, ImportValues } from './import-handlers';
import { MAX_IMPORT_ROWS } from './imports.dto';

export interface UploadedJson {
  buffer: Buffer;
}

export function readJson(text: string | undefined, field: string): unknown {
  try {
    return JSON.parse(text ?? '');
  } catch {
    throw wrong(field);
  }
}

const wrong = (field: string, message = 'This is not in the expected form') => AppError.onField('VALIDATION_FAILED', field, message);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.length <= MAX_IMPORT_ROWS && value.every((text) => typeof text === 'string');

/** `{keys, names}` of the check before an import. */
export function readCheck(file: UploadedJson | undefined) {
  const data = readJson(file?.buffer.toString('utf8'), 'data');
  if (!isObject(data) || !isTexts(data.keys) || !isObject(data.names)) throw wrong('data');
  const names = Object.entries(data.names).map(([field, list]) => {
    if (!isTexts(list)) throw wrong('data');
    return [field, list] as const;
  });
  return { keys: data.keys, names: Object.fromEntries(names) };
}

/** The rows of an import, with only the fields that it named. */
export function readLines(file: UploadedJson | undefined, fields: string[]): ImportLine[] {
  const data = readJson(file?.buffer.toString('utf8'), 'records');
  if (!Array.isArray(data) || !data.length) throw wrong('records', 'There are no rows to import');
  if (data.length > MAX_IMPORT_ROWS) throw wrong('records', `Import at most ${MAX_IMPORT_ROWS.toLocaleString('en')} rows at once. Split the file.`);
  const seen = new Set<number>();
  return data.map((line: unknown) => {
    if (!isObject(line) || !isObject(line.values) || !Number.isSafeInteger(line.row) || seen.has(line.row as number)) throw wrong('records');
    const row = line.row as number;
    seen.add(row);
    const values: ImportValues = {};
    for (const key of fields) {
      const value = Object.hasOwn(line.values, key) ? line.values[key] : undefined;
      if (value === undefined || value === '') continue;
      if (typeof value === 'string' ? value.length > 5000 : typeof value !== 'boolean' && !Number.isFinite(value)) throw wrong('records');
      values[key] = value as string | number | boolean;
    }
    return { row, values };
  });
}
