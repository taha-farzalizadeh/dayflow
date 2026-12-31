import indexHtml from '../../index.html?raw';
import { describe, expect, it } from 'vitest';
import { schemaRegistry } from './data';
import { DATA_TABLES, SECURE_TABLE } from '../core/db/tableNames';

/**
 * Integrity guards born from real integration-review findings:
 * 1. The backup registry drifted from DATA_TABLES once already ("cards" was
 *    exported but unregistered, breaking every restore). These assertions
 *    make that class of drift impossible to merge silently.
 * 2. The strict CSP in index.html must keep its critical directives.
 */

describe('schema registry ↔ data tables (backup integrity)', () => {
  it('every data table has a registered validation schema', () => {
    for (const table of DATA_TABLES) {
      expect(schemaRegistry[table], `missing schema for table "${table}"`).toBeDefined();
    }
  });

  it('registers nothing outside the known tables, and NEVER the secure table', () => {
    const known = new Set<string>(DATA_TABLES);
    for (const key of Object.keys(schemaRegistry)) {
      expect(known.has(key), `registry contains unknown table "${key}"`).toBe(true);
    }
    expect(Object.keys(schemaRegistry)).not.toContain(SECURE_TABLE);
  });
});

describe('Content-Security-Policy hardening (static guard)', () => {
  const html = indexHtml;

  it('ships a strict CSP meta policy', () => {
    const match = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
    expect(match, 'CSP meta tag missing from index.html').toBeTruthy();
    const policy = match![1]!;
    const directive = (name: string): string | undefined =>
      policy.split(';').map((d: string) => d.trim()).find((d: string) => d.startsWith(`${name} `));

    expect(directive('default-src')).toBe("default-src 'self'");
    // No inline / eval scripts — the historical XSS sink classes stay closed.
    expect(directive('script-src')).toBe("script-src 'self'");
    expect(policy).not.toContain('unsafe-eval');
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(directive('base-uri')).toBe('base-uri \'self\'');
    // No wildcard origins anywhere (exfiltration channel guard).
    expect(policy).not.toMatch(/\s\*([;"']|$)/);
  });
});