import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractCoreDdlStatements, splitMysqlStatements } from '../scripts/mariadb-bootstrap.js';

const schemaPath = fileURLToPath(new URL('../../database/migrations/database/schema_completo_mariadb.sql', import.meta.url));
const schema = readFileSync(schemaPath, 'utf8');

test('fresh MariaDB bootstrap extracts all core tables and defers the template foreign key', () => {
  const statements = extractCoreDdlStatements(schema);
  assert.equal(statements.length, 15);
  assert.ok(statements.every(statement => statement.startsWith('CREATE TABLE IF NOT EXISTS')));
  const campaign = statements.find(statement => statement.startsWith('CREATE TABLE IF NOT EXISTS `CAMPANHA`'));
  assert.match(campaign, /`templateId` CHAR\(36\) NULL/);
  assert.doesNotMatch(campaign, /fk_campanha_template/);
});

test('schema SQL parser keeps stored routines and triggers as single statements', () => {
  const statements = splitMysqlStatements(schema);
  assert.equal(statements.filter(statement => statement.startsWith('CREATE PROCEDURE')).length, 3);
  assert.equal(statements.filter(statement => statement.startsWith('CREATE OR REPLACE TRIGGER')).length, 5);
  assert.ok(statements.every(statement => statement.trim().length > 0));
});
