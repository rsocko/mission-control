import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeWebPersistenceGraph } from './web-persistence-graph';

const route = 'src/app/api/tasks/[id]/source-recurrence/route.ts';
const graph = computeWebPersistenceGraph(process.cwd());

describe('source recurrence persistence boundary', () => {
  it('uses the selected task runtime without reaching a SQLite driver', () => {
    expect(graph.cleanRoutes).toContain(route);
    expect(graph.tierARoutes).not.toContain(route);
    expect(graph.tierBRoutes).not.toContain(route);

    const source = readFileSync(join(process.cwd(), route), 'utf8');
    expect(source).toContain("from '@/lib/tasks/core/runtime'");
    const dbImports = [...source.matchAll(/from\s+['"](@\/db[^'"]*)['"]/g)]
      .map((match) => match[1]);
    expect(dbImports).toEqual(['@/db/persistence/value-codecs']);
  });
});
