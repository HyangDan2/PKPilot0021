/**
 * LJÓMA final closure QA — entry point.
 *
 *   node tools/qa-final-closure.mjs --mode all
 *   node tools/qa-final-closure.mjs --mode audit
 *   node tools/qa-final-closure.mjs --mode scenarios
 *   node tools/qa-final-closure.mjs --mode matrix
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { DIRS, openCompanion, openStudio, prepareDirs, type Check } from './common';
import { runAudit } from './audit';
import { runMatrix } from './matrix';
import { runScenarios } from './scenarios';

export async function main(mode: string): Promise<void> {
  await prepareDirs();
  const report: Record<string, unknown> = { mode, startedAt: new Date().toISOString(), checks: [] as Check[], scenarios: [] };
  const allChecks: Check[] = [];
  const push = (checks: Check[]) => allChecks.push(...checks);
  let studioClosed = false;
  let studio: Awaited<ReturnType<typeof openStudio>> | null = null;
  let companion: Awaited<ReturnType<typeof openCompanion>> | null = null;

  try {
    if (mode === 'matrix' || mode === 'all') {
      const matrix = await runMatrix();
      push(matrix.checks);
      report.matrix = { file: matrix.file, combinations: matrix.combinations };
    }

    if (mode === 'audit' || mode === 'scenarios' || mode === 'all') {
      studio = await openStudio();
      companion = await openCompanion();
      if (mode === 'audit' || mode === 'all') {
        const audit = await runAudit(studio);
        push(audit.checks);
        report.audit = { checks: audit.checks };
      }
      if (mode === 'scenarios' || mode === 'all') {
        const scenarios = await runScenarios(studio);
        push(scenarios.checks);
        report.scenarios = scenarios.scenarios;
      }
      await studio.close();
      studioClosed = true;
      await companion.close();
      companion = null;
    }
  } finally {
    if (studio && !studioClosed) await studio.close().catch(() => undefined);
    if (companion) await companion.close().catch(() => undefined);
  }

  const failed = allChecks.filter((check) => !check.ok);
  report.checks = allChecks;
  report.passed = allChecks.length - failed.length;
  report.total = allChecks.length;
  report.finishedAt = new Date().toISOString();
  const file = path.join(DIRS.root, `final-closure-${mode}.json`);
  await writeFile(file, JSON.stringify(report, null, 2));
  console.log(`\n${allChecks.length - failed.length}/${allChecks.length} checks passed → ${file}`);
  if (failed.length) {
    console.log(`FAILED: ${failed.map((check) => check.id).join(', ')}`);
    process.exitCode = 1;
  }
}
