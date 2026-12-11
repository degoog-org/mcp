import { z } from "zod";
import type { ApiSchema } from "./api-docs.ts";

export type ZodShape = Record<string, z.ZodType>;

type Literal = string | number | boolean | null;

const isLiteral = (value: unknown): value is Literal =>
  value === null || ["string", "number", "boolean"].includes(typeof value);

const listedValues = (values: readonly unknown[]): z.ZodType | null => {
  if (!values.length || !values.every(isLiteral)) return null;
  return values.every((value) => typeof value === "string")
    ? z.enum(values as [string, ...string[]])
    : z.literal(values as Literal[]);
};

const bounded = (base: z.ZodNumber, schema: ApiSchema): z.ZodNumber => {
  let out = base;
  if (schema.minimum !== undefined) out = out.min(schema.minimum);
  if (schema.maximum !== undefined) out = out.max(schema.maximum);
  return out;
};

const baseOf = (schema: ApiSchema): z.ZodType => {
  const listed = schema.enum ? listedValues(schema.enum) : null;
  if (listed) return listed;

  switch (schema.type) {
    case "string":
      return z.string();
    case "integer":
      return bounded(z.number().int(), schema);
    case "number":
      return bounded(z.number(), schema);
    case "boolean":
      return z.boolean();
    case "array":
      return z.array(schema.items ? toZod(schema.items) : z.unknown());
    case "object":
      return schema.properties
        ? z.object(objectShape(schema))
        : z.record(z.string(), z.unknown());
    default:
      return z.unknown();
  }
};

export const toZod = (schema: ApiSchema, optional = false): z.ZodType => {
  const base = optional ? baseOf(schema).optional() : baseOf(schema);
  return schema.description ? base.describe(schema.description) : base;
};

export const objectShape = (
  schema: ApiSchema | undefined,
  skip: ReadonlySet<string> = new Set(),
): ZodShape => {
  const required = new Set(schema?.required ?? []);
  return Object.fromEntries(
    Object.entries(schema?.properties ?? {})
      .filter(([key]) => !skip.has(key))
      .map(([key, prop]) => [key, toZod(prop, !required.has(key))]),
  );
};
