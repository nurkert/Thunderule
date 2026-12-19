/**
 * Dry runs for rules as Thunderule shows them. A rule with alternatives is
 * several Thunderbird filters, so its preview is the union of the previews
 * of its parts, with every message counted once.
 */
import { splitIntoParts } from '../../shared/alternatives';
import type { PreviewId, PreviewRequest, PreviewResult, StoredRule } from '../../shared/model';

/** Filters are addressed by their raw position; a merged rule knows it through its parts. */
export function withRawIndex<T extends { index?: number }>(rule: T): T {
  const parts = (rule as Partial<StoredRule>).parts;
  return parts?.length ? { ...rule, index: parts[0]!.index } : rule;
}

export async function previewRule(request: PreviewRequest): Promise<PreviewResult> {
  const api = messenger.thunderule;
  if (request.rule.match !== 'blocks') {
    return api.preview({ ...request, rule: withRawIndex(request.rule) });
  }
  const limit = request.limit ?? 200;
  const results: PreviewResult[] = [];
  for (const [i, part] of splitIntoParts(request.rule).entries()) {
    const result = await api.preview({
      ...request,
      channel: `${request.channel}#${i}`,
      rule: part,
      collectIds: true,
    });
    if (result.cancelled) {
      return { ...result, channel: request.channel };
    }
    results.push(result);
  }
  const first = results[0];
  if (!first) {
    return {
      channel: request.channel,
      cancelled: false,
      scanned: 0,
      matched: 0,
      watched: 0,
      messages: [],
      truncated: false,
      warnings: [],
      folders: [],
    };
  }

  const ids = new Map<string, PreviewId>();
  const messages = new Map<number, PreviewResult['messages'][number]>();
  const warnings = new Map<string, PreviewResult['warnings'][number]>();
  for (const result of results) {
    for (const id of result.ids ?? []) {
      ids.set(`${id.accountId}\n${id.folder}\n${id.id}`, id);
    }
    for (const message of result.messages) {
      messages.set(message.id, message);
    }
    for (const warning of result.warnings) {
      warnings.set(`${warning.code}\n${warning.folder.path}`, warning);
    }
  }
  const sorted = [...messages.values()].sort((a, b) => b.date - a.date);
  const merged: PreviewResult = {
    channel: request.channel,
    cancelled: false,
    scanned: first.scanned,
    matched: ids.size,
    // A message in two alternatives may be counted twice here; never more than there are matches.
    watched: Math.min(
      ids.size,
      results.reduce((sum, result) => sum + result.watched, 0)
    ),
    messages: sorted.slice(0, Math.max(limit, 0)),
    truncated: ids.size > limit,
    warnings: [...warnings.values()],
    folders: first.folders,
  };
  if (request.collectIds) {
    merged.ids = [...ids.values()];
  }
  return merged;
}
