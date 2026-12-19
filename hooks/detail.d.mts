export type FamilyRow = {
  kind: 'builtin' | 'mcp'
  name: string
  calls: number
  seenTokens: number
  sentTokens: number
  savedTokens: number
  reducedPercent: number
}
export type SkillRow = { name: string; calls: number; seenTokens: number }
export type Detail = {
  tools: FamilyRow[]
  mcp: FamilyRow[]
  skills: SkillRow[]
  timeline: { unit: 'hour' | 'day'; buckets: { label: string; tokens: number }[] }
}
export function family(tool: string | undefined): { kind: 'builtin' | 'mcp'; name: string }
export function detail(entries: any[], opts?: { maxBuckets?: number }): Detail
export function spark(values: number[]): string
