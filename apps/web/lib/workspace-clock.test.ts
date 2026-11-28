import assert from 'node:assert/strict';
import test from 'node:test';
import {workspaceSchedule,validWorkspaceTimezone} from './workspace-clock';
test('workspace scheduling honors timezone and rejects ambiguous or impossible times',()=>{
 assert.equal(workspaceSchedule('2026-11-29T10:00','Africa/Cairo').toISOString(),'2026-11-29T08:00:00.000Z');
 assert.equal(workspaceSchedule('2026-11-29T10:00','UTC').toISOString(),'2026-11-29T10:00:00.000Z');
 assert.ok(Number.isNaN(workspaceSchedule('2026-11-01T01:30','America/New_York').getTime()));
 assert.ok(Number.isNaN(workspaceSchedule('2026-03-08T02:30','America/New_York').getTime()));
 assert.ok(Number.isNaN(workspaceSchedule('2026-02-30T10:00','UTC').getTime()));
 assert.equal(validWorkspaceTimezone('Mars/Unknown'),'UTC');
});
