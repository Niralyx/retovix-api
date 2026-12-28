import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, Matches } from 'class-validator';
import { AppError } from '../errors/app-error';

const DAY = 86_400_000;

const Day = (example: string, description: string) => applyDecorators(
  ApiPropertyOptional({ example, description }), IsOptional(), Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Choose a date' }), IsISO8601({ strict: true }, { message: 'Choose a date' }),
);

/** For lists that can be limited to some business days. */
export class DaysQueryDto {
  @Day('2026-12-01', 'First business day') from?: string;
  @Day('2026-12-31', 'Last business day') to?: string;
}

/**
 * Part of a filter for records with a business `date`. The day decides.
 * `moment`: an indexed time of the same day. It is wide enough for any timezone, and only lets the index find them.
 */
export function onDays({ from, to }: DaysQueryDto, moment?: string) {
  if (from && to && to < from) throw AppError.onField('VALIDATION_FAILED', 'to', 'The last day is before the first one');
  if (!from && !to) return {};
  return {
    date: { ...(from && { $gte: from }), ...(to && { $lte: to }) },
    ...(moment && { [moment]: { ...(from && { $gte: new Date(Date.parse(from) - DAY) }), ...(to && { $lt: new Date(Date.parse(to) + 2 * DAY) }) } }),
  };
}
