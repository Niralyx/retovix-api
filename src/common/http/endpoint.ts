import { applyDecorators, HttpCode, SetMetadata, type Type } from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiExtraModels, ApiOperation, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Permission } from '../../modules/organization/access/permissions';
import type { PlanFeature } from '../../modules/organization/billing/plans';
import { type ErrorCode, ERRORS } from '../errors/error-codes';
import { ErrorResponse, SuccessResponse } from './api-response';

export const PUBLIC = 'endpoint:public';
export const CHECK_ORIGIN = 'endpoint:check-origin';
/** For our own team; AdminGuard decides. */
export const ADMIN = 'endpoint:admin';
export const MESSAGE = 'endpoint:message';
export const BUSINESS_PERMISSIONS = 'endpoint:business-permissions';
export const PLAN_FEATURE = 'endpoint:plan-feature';

export interface EndpointOptions {
  summary: string;
  description?: string;
  /** Text in the `message` of a successful answer. */
  message: string;
  /** Class of `data`, or [Class] for a list. Without it `data` is null. */
  data?: Type | [Type];
  status?: number;
  /** Errors besides the ones every endpoint has. */
  errors?: ErrorCode[];
  /** Works without sign-in. Everything else needs an access token. */
  public?: boolean;
  /** Works on the open business, for members with one of these permissions. See BusinessGuard. */
  business?: Permission[];
  /** With `business`: only on plans with this feature. See PlanGuard. */
  plan?: PlanFeature;
  /** For the owner console only. A token of a shop does not work here. */
  admin?: boolean;
  /** Sets or reads the refresh cookie, or belongs to signing in: only our own pages may call it. */
  cookie?: 'sets' | 'reads' | 'checks';
  /** Lower limit per minute, for endpoints that check a secret or send an email. */
  strict?: boolean;
}

/** Access, limits, response and Swagger of an endpoint in one place, so they cannot disagree. */
export function Endpoint(options: EndpointOptions) {
  const { summary, description, message, data, status = 200, errors = [], cookie, strict, business, plan } = options;
  const codes: ErrorCode[] = [
    ...errors,
    ...(options.public ? [] : (['UNAUTHENTICATED'] as const)),
    ...(cookie ? (['WRONG_ORIGIN'] as const) : []),
    ...(business ? (['NO_BUSINESS_OPEN', 'NOT_FOUND', 'FORBIDDEN', 'ORGANIZATION_NOT_READY', 'ORGANIZATION_SUSPENDED'] as const) : []),
    ...(plan ? (['PLAN_FEATURE_MISSING', 'PAYMENT_REQUIRED'] as const) : []),
    'TOO_MANY_REQUESTS', 'INTERNAL_ERROR',
  ];
  const model = Array.isArray(data) ? data[0] : data;

  return applyDecorators(
    HttpCode(status),
    SetMetadata(MESSAGE, message),
    SetMetadata(PUBLIC, Boolean(options.public)),
    SetMetadata(ADMIN, Boolean(options.admin)),
    SetMetadata(CHECK_ORIGIN, Boolean(cookie)),
    SetMetadata(BUSINESS_PERMISSIONS, business),
    SetMetadata(PLAN_FEATURE, plan),
    ...(strict ? [Throttle({ default: { ttl: 60_000, limit: () => Number(process.env.AUTH_RATE_LIMIT_PER_MINUTE || 10) } })] : []),
    ApiOperation({ summary, ...describe(description, business) }),
    ...(options.public ? [] : [ApiBearerAuth()]),
    ...(cookie === 'reads' ? [ApiCookieAuth()] : []),
    ApiExtraModels(SuccessResponse, ErrorResponse, ...(model ? [model] : [])),
    ApiResponse({
      status, description: message,
      schema: {
        allOf: [
          { $ref: getSchemaPath(SuccessResponse) },
          { type: 'object', required: ['data'], properties: { message: { type: 'string', example: message }, data: dataSchema(model, Array.isArray(data)) } },
        ],
      },
    }),
    ...errorDocs([...new Set(codes)]),
  );
}

function describe(description?: string, business?: Permission[]) {
  const text = [description, business && `Needs the permission ${business.map((one) => `\`${one}\``).join(' or ')}.`].filter(Boolean).join(' ');
  return text ? { description: text } : {};
}

function dataSchema(model: Type | undefined, list: boolean) {
  if (!model) return { type: 'object', nullable: true, example: null };
  const item = { $ref: getSchemaPath(model) };
  return list ? { type: 'array', items: item } : item;
}

const FIELD: Partial<Record<ErrorCode, string>> = {
  VALIDATION_FAILED: 'email', EMAIL_EXISTS: 'email', WEAK_PASSWORD: 'password', WRONG_PASSWORD: 'currentPassword',
  CODE_INVALID: 'code', CODE_EXPIRED: 'code', CODE_LOCKED: 'code',
};

/** One Swagger response per status, with an example for each code. */
function errorDocs(codes: ErrorCode[]) {
  const statuses = [...new Set(codes.map((code) => ERRORS[code].status))];
  return statuses.map((status) => {
    const group = codes.filter((code) => ERRORS[code].status === status);
    return ApiResponse({
      status, description: group.join(', '),
      content: {
        'application/json': {
          schema: { $ref: getSchemaPath(ErrorResponse) },
          examples: Object.fromEntries(group.map((code) => [code, { summary: ERRORS[code].message, value: example(code) }])),
        },
      },
    });
  });
}

function example(code: ErrorCode) {
  const field = FIELD[code];
  const text = code === 'VALIDATION_FAILED' ? 'Enter a valid email address' : ERRORS[code].message;
  return {
    success: false, message: ERRORS[code].message, code, errors: field ? [{ field, message: text }] : [],
    meta: { requestId: '0193f5a2-7c1e-7b52-9d0f-3f6f0c9a4e11', timestamp: '2026-01-15T09:30:00.000Z' },
  };
}
