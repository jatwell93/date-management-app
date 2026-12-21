import { PRODUCT_OVER_PLAN_CODE } from '@shared/base-list';
import { ApiError } from './api.service';

/** The API found no match (a 404). */
export function isNotFound(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 404;
}

/** The product exists but the plan's product limit has frozen it. */
export function isPlanFrozen(err: unknown): err is ApiError {
  return err instanceof ApiError && err.code === PRODUCT_OVER_PLAN_CODE;
}
