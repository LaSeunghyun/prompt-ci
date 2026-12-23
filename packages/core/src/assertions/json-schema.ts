import Ajv, { type Schema } from 'ajv';
import type { Assertion, AssertionResult } from '../types.js';

const ajv = new Ajv({ allErrors: true });

/**
 * Evaluate a json-schema assertion.
 *
 * First checks that the response is valid JSON, then validates the parsed
 * value against the provided JSON Schema. A missing or invalid schema is
 * reported as a failed assertion instead of throwing out of Ajv.
 */
export function evaluateJsonSchema(
  response: string,
  schema: unknown,
  assertion: Assertion,
  durationMs: number,
): AssertionResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(response);
  } catch {
    return {
      assertion,
      passed: false,
      message: 'Response is not valid JSON',
      score: 0,
      durationMs,
    };
  }

  if (schema === null || (typeof schema !== 'object' && typeof schema !== 'boolean')) {
    return {
      assertion,
      passed: false,
      message: 'json-schema assertion requires a JSON Schema in "value" (object or boolean)',
      score: 0,
      durationMs,
    };
  }

  let validate: ReturnType<typeof ajv.compile>;
  try {
    validate = ajv.compile(schema as Schema);
  } catch (err) {
    return {
      assertion,
      passed: false,
      message: `Invalid JSON Schema in "value": ${err instanceof Error ? err.message : String(err)}`,
      score: 0,
      durationMs,
    };
  }

  const valid = validate(parsed);

  if (valid) {
    return {
      assertion,
      passed: true,
      message: 'Response matches the JSON schema',
      score: 1,
      durationMs,
    };
  }

  const errors = ajv.errorsText(validate.errors);
  return {
    assertion,
    passed: false,
    message: `Response does not match JSON schema: ${errors}`,
    score: 0,
    durationMs,
  };
}

/**
 * Evaluate an is-json assertion (no schema, just valid JSON check).
 */
export function evaluateIsJson(
  response: string,
  assertion: Assertion,
  durationMs: number,
): AssertionResult {
  try {
    JSON.parse(response);
    return {
      assertion,
      passed: true,
      message: 'Response is valid JSON',
      score: 1,
      durationMs,
    };
  } catch {
    return {
      assertion,
      passed: false,
      message: 'Response is not valid JSON',
      score: 0,
      durationMs,
    };
  }
}
