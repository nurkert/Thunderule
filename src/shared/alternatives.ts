/**
 * Alternatives: "(A and B) or (C and D), then …".
 *
 * A single Thunderbird filter can only say "all of these" or "any of
 * these", and mixing both inside one filter is evaluated inconsistently by
 * Thunderbird itself. Thunderule therefore stores a rule with alternatives
 * as several ordinary filters, one per alternative, with identical actions
 * and names like "Customers [1/2]", "Customers [2/2]". This module splits
 * such a rule into its parts and recognises the parts again in a filter list.
 */
import type { Rule, RuleTarget, StoredRule, Term } from './model';

const PART_NAME = /^(.*) \[(\d+)\/(\d+)\]$/;

/** Name of part `index` (0-based) of a rule that is stored in `count` filters. */
export function partName(base: string, index: number, count: number): string {
  return count <= 1 ? base : `${base} [${index + 1}/${count}]`;
}

export function parsePartName(name: string): { base: string; index: number; count: number } | null {
  const match = PART_NAME.exec(name);
  if (!match) {
    return null;
  }
  const index = Number(match[2]) - 1;
  const count = Number(match[3]);
  return count >= 2 && index >= 0 && index < count ? { base: match[1]!, index, count } : null;
}

/** The name a filter is known by in Thunderule: without the part marker. */
export function baseName(name: string): string {
  return parsePartName(name)?.base ?? name;
}

/** Groups the conditions of a rule into its alternatives. */
export function blocksOf(rule: Pick<Rule, 'match' | 'terms'>): Term[][] {
  if (rule.match !== 'blocks') {
    return rule.terms.length ? [rule.terms] : [];
  }
  const blocks: Term[][] = [];
  rule.terms.forEach((term, i) => {
    if (i === 0 || term.startsBlock) {
      blocks.push([]);
    }
    blocks[blocks.length - 1]!.push(term);
  });
  return blocks;
}

function plainTerm(term: Term): Term {
  const { startsBlock: _startsBlock, ...rest } = term;
  return rest;
}

/**
 * The plain filters a rule is stored as. A rule without alternatives is
 * returned unchanged; one with a single alternative becomes an ordinary
 * "all conditions" rule.
 */
export function splitIntoParts(rule: Rule): Rule[] {
  if (rule.match !== 'blocks') {
    return [rule];
  }
  const blocks = blocksOf(rule);
  if (blocks.length <= 1) {
    return [{ ...rule, match: 'all', terms: rule.terms.map(plainTerm) }];
  }
  return blocks.map((block, index) => ({
    ...rule,
    name: partName(rule.name, index, blocks.length),
    match: 'all' as const,
    terms: block.map(plainTerm),
  }));
}

function sameBehaviour(a: StoredRule, b: StoredRule): boolean {
  const comparable = (rule: StoredRule): string =>
    JSON.stringify([
      rule.actions.map((action) => [
        action.type,
        action.value ?? null,
        action.folder?.uri ?? action.folder?.path ?? null,
        action.customId ?? null,
      ]),
      rule.triggers,
    ]);
  return comparable(a) === comparable(b);
}

/**
 * Turns a raw filter list into the list Thunderule shows: consecutive
 * filters that are the parts of one rule become a single rule with
 * alternatives. Every returned rule knows the filters it consists of
 * (`parts`), and its `index` is its position in the returned list.
 *
 * Parts are only merged when nothing about them contradicts it: complete
 * and in order, plain "all conditions" rules, same actions and triggers.
 * Anything else stays visible as the separate filters it is.
 */
export function mergeParts(raw: StoredRule[]): StoredRule[] {
  const merged: StoredRule[] = [];
  let i = 0;
  while (i < raw.length) {
    const first = raw[i]!;
    const head = parsePartName(first.name);
    let parts: StoredRule[] | null = null;
    if (head && head.index === 0 && i + head.count <= raw.length) {
      const candidates = raw.slice(i, i + head.count);
      const fits = candidates.every((rule, offset) => {
        const parsed = parsePartName(rule.name);
        return (
          parsed?.base === head.base &&
          parsed.count === head.count &&
          parsed.index === offset &&
          rule.match === 'all' &&
          !rule.lock &&
          rule.terms.length > 0 &&
          sameBehaviour(rule, first)
        );
      });
      if (fits) {
        parts = candidates;
      }
    }
    const members = parts ?? [first];
    const targets: RuleTarget[] = members.map((rule) => ({ index: rule.index, name: rule.name }));
    if (parts) {
      merged.push({
        ...first,
        name: head!.base,
        index: merged.length,
        // A rule with alternatives is on when every alternative is on.
        enabled: parts.every((rule) => rule.enabled),
        match: 'blocks',
        terms: parts.flatMap((rule) =>
          rule.terms.map((term, k) =>
            k === 0 && rule !== first ? { ...term, startsBlock: true } : term
          )
        ),
        parts: targets,
      });
    } else {
      merged.push({ ...first, index: merged.length, parts: targets });
    }
    i += members.length;
  }
  return merged;
}

/** The filters a rule consists of; older callers without `parts` get the rule itself. */
export function targetsOf(rule: Pick<StoredRule, 'index' | 'name' | 'parts'>): RuleTarget[] {
  return rule.parts?.length ? rule.parts : [{ index: rule.index, name: rule.name }];
}

/** Names of all filters behind the rules, in order: the raw list a merged list stands for. */
export function rawNames(rules: Pick<StoredRule, 'index' | 'name' | 'parts'>[]): string[] {
  return rules.flatMap((rule) => targetsOf(rule).map((target) => target.name));
}
