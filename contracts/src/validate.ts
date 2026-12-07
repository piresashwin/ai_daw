// Minimal JSON-schema validator for the subset used in commands.json.
// Returns a list of error strings (empty = valid).

export interface JsonSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean';
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minItems?: number;
  description?: string;
}

export function validate(schema: JsonSchema, value: unknown, path = 'args'): string[] {
  const errs: string[] = [];
  switch (schema.type) {
    case 'object': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return [`${path} must be an object`];
      const obj = value as Record<string, unknown>;
      for (const r of schema.required ?? []) if (obj[r] === undefined) errs.push(`${path}.${r} is required`);
      const props = schema.properties ?? {};
      for (const [k, v] of Object.entries(obj)) {
        const p = props[k];
        if (!p) { errs.push(`${path}.${k} is not a known parameter`); continue; }
        errs.push(...validate(p, v, `${path}.${k}`));
      }
      return errs;
    }
    case 'array': {
      if (!Array.isArray(value)) return [`${path} must be an array`];
      if (schema.minItems && value.length < schema.minItems) errs.push(`${path} needs at least ${schema.minItems} items`);
      value.forEach((v, i) => errs.push(...validate(schema.items ?? {}, v, `${path}[${i}]`)));
      return errs;
    }
    case 'string': {
      if (typeof value !== 'string') return [`${path} must be a string`];
      if (schema.enum && !schema.enum.includes(value)) errs.push(`${path} must be one of ${schema.enum.join(', ')}`);
      return errs;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || Number.isNaN(value)) return [`${path} must be a number`];
      if (schema.type === 'integer' && !Number.isInteger(value)) errs.push(`${path} must be an integer`);
      if (schema.enum && !schema.enum.includes(value)) errs.push(`${path} must be one of ${schema.enum.join(', ')}`);
      if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path} must be >= ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path} must be <= ${schema.maximum}`);
      if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errs.push(`${path} must be > ${schema.exclusiveMinimum}`);
      return errs;
    }
    case 'boolean':
      return typeof value === 'boolean' ? [] : [`${path} must be true or false`];
    default:
      return errs;
  }
}
