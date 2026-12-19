/**
 * Minimal, typed localisation. German is the source language; the English
 * dictionary must provide exactly the same keys (enforced by its type).
 */
import { de } from './de';
import { en } from './en';
import { phrasesDe, phrasesEn } from './phrases';

export type MessageKey = keyof typeof de;
export type Dictionary = Record<MessageKey, string>;
export type Params = Record<string, string | number>;

function detectLanguage(): 'de' | 'en' {
  try {
    return messenger.i18n.getUILanguage().toLowerCase().startsWith('de') ? 'de' : 'en';
  } catch {
    return 'en';
  }
}

export const language = detectLanguage();
export const locale = language === 'de' ? 'de-DE' : 'en-GB';
export const phrases = language === 'de' ? phrasesDe : phrasesEn;

const dictionary: Dictionary = language === 'de' ? de : en;

const numberFormat = new Intl.NumberFormat(locale);

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

function interpolate(template: string, params?: Params): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    if (value === undefined) {
      return whole;
    }
    return typeof value === 'number' ? formatNumber(value) : value;
  });
}

export function t(key: MessageKey, params?: Params): string {
  return interpolate(dictionary[key] ?? key, params);
}

type PluralBase<K> = K extends `${infer Base}_one` ? Base : never;
export type PluralKey = PluralBase<MessageKey>;

/** Picks "<key>_one" or "<key>_other" and fills in {count}. */
export function plural(key: PluralKey, count: number, params?: Params): string {
  const variant = (count === 1 ? `${key}_one` : `${key}_other`) as MessageKey;
  return interpolate(dictionary[variant] ?? variant, { ...params, count });
}

const dateShort = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
const dateLong = new Intl.DateTimeFormat(locale, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const monthYear = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' });
const timeShort = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });

/** Compact date for list rows: time today, "12 Dec" this year, otherwise a full date. */
export function formatListDate(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp);
  const today = new Date(now);
  if (date.toDateString() === today.toDateString()) {
    return timeShort.format(date);
  }
  return date.getFullYear() === today.getFullYear()
    ? dateShort.format(date)
    : dateLong.format(date);
}

export function formatDate(timestamp: number): string {
  return dateLong.format(new Date(timestamp));
}

export function formatMonth(timestamp: number): string {
  return monthYear.format(new Date(timestamp));
}

export function formatDateTime(timestamp: number): string {
  return dateTime.format(new Date(timestamp));
}

export function formatIsoDate(iso: string): string {
  return phrases.formatDate(iso);
}

export function formatPercent(part: number, whole: number): string {
  if (whole <= 0) {
    return '0 %';
  }
  return `${formatNumber(Math.round((part / whole) * 100))} %`;
}
