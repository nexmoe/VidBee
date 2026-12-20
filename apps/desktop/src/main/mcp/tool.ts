import path from 'node:path'
import type { Tool, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'
import * as S from 'effect/Schema'
import { z } from 'zod'

export interface DesktopMcpTool {
  definition: Tool
  execute: (input: unknown, signal: AbortSignal) => Promise<unknown>
}

export const mcpExportDirectory = z
  .string()
  .max(4096)
  .refine((value) => path.isAbsolute(value) && !value.includes('\0'), 'Use an absolute directory')
  .optional()
export const mcpId = z.string().min(1).max(200)
export const mcpOffset = z.number().int().nonnegative().default(0)
export const mcpLimit = z.number().int().min(1).max(100).default(25)
export const mcpWebUrl = z
  .url()
  .max(4096)
  .refine((value) => {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !(url.username || url.password)
  }, 'Provide an HTTP(S) URL without embedded credentials')

/** Declare a typed tool once so discovery and invocation share exactly the same validation. */
export function defineMcpTool<Shape extends z.ZodRawShape>(
  name: string,
  description: string,
  schema: z.ZodObject<Shape>,
  handler: (input: z.output<z.ZodObject<Shape>>, signal: AbortSignal) => unknown | Promise<unknown>,
  annotations: ToolAnnotations = {}
): DesktopMcpTool {
  const strictSchema = schema.strict()
  return {
    definition: {
      name,
      description,
      inputSchema: z.toJSONSchema(strictSchema, {
        target: 'draft-7',
        io: 'input'
      }) as Tool['inputSchema'],
      outputSchema: { type: 'object', properties: { result: {} }, required: ['result'] },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
        ...annotations
      }
    },
    /** Validate before any side effect, then propagate request cancellation into the host. */
    async execute(input, signal) {
      signal.throwIfAborted()
      return await handler(strictSchema.parse(input ?? {}), signal)
    }
  }
}

/** Return stable pagination metadata alongside a bounded slice. */
export function mcpPage<T>(items: T[], offset: number, limit: number) {
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null
  }
}

type JsonObject = Record<string, unknown>
const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Compile an Effect Schema into a self-contained MCP input schema. MCP requires an object at the
 * root, so a root reference is inlined; every other reference resolves through `$defs`.
 */
export function toMcpInputSchema(schema: S.Top): Tool['inputSchema'] {
  const document = S.toJsonSchemaDocument(schema, { onExcessProperty: 'error' })
  const definitions: JsonObject = { ...document.definitions }
  let root: unknown = document.schema
  for (let depth = 0; isJsonObject(root) && typeof root.$ref === 'string' && depth < 8; depth++) {
    const key = root.$ref
      .replace(/^#\/\$defs\//, '')
      .replaceAll('~1', '/')
      .replaceAll('~0', '~')
    root = definitions[key]
  }
  if (!(isJsonObject(root) && root.type === 'object')) {
    throw new Error('MCP tool input must be an object schema')
  }
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    ...root,
    type: 'object',
    ...(Object.keys(definitions).length ? { $defs: definitions } : {})
  }
}

/**
 * Declare a tool whose input is an Effect Schema shared with the Desktop RPC contract, so the
 * agent and the window validate exactly the same payload. Unknown keys are rejected.
 */
export function defineMcpSchemaTool<Input extends S.Codec<unknown, unknown, never, never>>(
  name: string,
  description: string,
  schema: Input,
  handler: (input: Input['Type'], signal: AbortSignal) => unknown | Promise<unknown>,
  annotations: ToolAnnotations = {}
): DesktopMcpTool {
  const decode = S.decodeUnknownPromise(schema, { onExcessProperty: 'error' })
  return {
    definition: {
      name,
      description,
      inputSchema: toMcpInputSchema(schema),
      outputSchema: { type: 'object', properties: { result: {} }, required: ['result'] },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
        ...annotations
      }
    },
    async execute(input, signal) {
      signal.throwIfAborted()
      return await handler(await decode(input ?? {}), signal)
    }
  }
}
