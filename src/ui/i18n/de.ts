import { deCore } from './de.core';
import { deFlows } from './de.flows';
import { deLog } from './de.log';
import { deSettings } from './de.settings';

/** German is the source language; its keys define what every dictionary must contain. */
export const de = { ...deCore, ...deFlows, ...deLog, ...deSettings };
