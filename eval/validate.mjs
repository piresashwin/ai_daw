// Minimal JSON-schema validator for the subset used in catalog.mjs.
// Returns a list of error strings (empty = valid).

export function validate(schema, value, path = 'args') {
  const errs = [];
  const t = schema.type;
  if (t === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return [`${path} must be an object`];
    for (const r of schema.required || []) if (value[r] === undefined) errs.push(`${path}.${r} is required`);
    const props = schema.properties || {};
    for (const [k, v] of Object.entries(value)) {
      if (!props[k]) { errs.push(`${path}.${k} is not a known parameter`); continue; }
      errs.push(...validate(props[k], v, `${path}.${k}`));
    }
    return errs;
  }
  if (t === 'array') {
    if (!Array.isArray(value)) return [`${path} must be an array`];
    if (schema.minItems && value.length < schema.minItems) errs.push(`${path} needs at least ${schema.minItems} items`);
    value.forEach((v, i) => errs.push(...validate(schema.items || {}, v, `${path}[${i}]`)));
    return errs;
  }
  if (t === 'string') {
    if (typeof value !== 'string') return [`${path} must be a string`];
    if (schema.enum && !schema.enum.includes(value)) errs.push(`${path} must be one of ${schema.enum.join(', ')}`);
    return errs;
  }
  if (t === 'number' || t === 'integer') {
    if (typeof value !== 'number' || Number.isNaN(value)) return [`${path} must be a number`];
    if (t === 'integer' && !Number.isInteger(value)) errs.push(`${path} must be an integer`);
    if (schema.enum && !schema.enum.includes(value)) errs.push(`${path} must be one of ${schema.enum.join(', ')}`);
    if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path} must be >= ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path} must be <= ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errs.push(`${path} must be > ${schema.exclusiveMinimum}`);
    return errs;
  }
  if (t === 'boolean') return typeof value === 'boolean' ? [] : [`${path} must be true or false`];
  return errs;
}
