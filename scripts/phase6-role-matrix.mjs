import assert from 'node:assert/strict';
import console from 'node:console';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { rolesFor } = require('../apps/api/dist/auth/roles.js');
const routes = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete', 'Head', 'Options', 'All', 'Sse']);
const decorators = (node) => (ts.getDecorators(node) ?? []).flatMap(({ expression }) =>
  ts.isCallExpression(expression) && ts.isIdentifier(expression.expression)
    ? [{ name: expression.expression.text, args: expression.arguments }] : []);

let checked = 0;
function visit(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { visit(path); continue; }
    if (!path.endsWith('.controller.ts')) continue;
    const ast = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const controller of ast.statements.filter(ts.isClassDeclaration)) {
      const defaults = decorators(controller);
      for (const method of controller.members.filter(ts.isMethodDeclaration)) {
        const annotations = decorators(method);
        if (!annotations.some(({ name }) => routes.has(name))) continue;
        checked++;
        const scope = [...annotations, ...defaults];
        if (scope.some(({ name }) => name === 'Public')) continue;
        const role = scope.find(({ name }) => name === 'Roles');
        assert.ok(role, path + ':' + method.name.getText(ast) + ' must declare a policy');
        const args = role.args.map((argument) => {
          assert.ok(ts.isStringLiteral(argument));
          return argument.text;
        });
        assert.deepEqual([...rolesFor(args)].sort(), args.sort(), path + ':' + method.name.getText(ast));
      }
    }
  }
}
visit('apps/api/src');
assert.ok(checked >= 50);
console.log('PASS explicit role policy on ' + checked + ' controller handlers');
