import { enCore } from './en.core';
import { enFlows } from './en.flows';
import { enLog } from './en.log';
import { enSettings } from './en.settings';
import type { Dictionary } from './index';

export const en: Dictionary = { ...enCore, ...enFlows, ...enLog, ...enSettings };
