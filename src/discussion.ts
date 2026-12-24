export type DiscussionKey = string

export interface DiscussionDirectory {
  isPublicDiscussion(key: DiscussionKey): boolean | Promise<boolean>
}

// A stable, case-sensitive application key. Never infer publication from its shape.
export function parseDiscussionKey(
  input: unknown
): { ok: true; key: DiscussionKey } | { ok: false } {
  return typeof input === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(input)
    ? { ok: true, key: input }
    : { ok: false }
}
