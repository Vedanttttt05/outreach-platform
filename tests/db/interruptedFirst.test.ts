import { describe, vi } from 'vitest';
import { interruptions } from './interruptions.js';

vi.mock('../../src/utils/dns.js', () => ({ mailDeliverability: async () => 'yes', hasMailServer: async () => true }));

describe('a first email', () => interruptions('INITIAL', 'READY', 'SENT'));
