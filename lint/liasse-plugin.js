// JavaScript, not TypeScript: Oxlint loads a TypeScript plugin only on Node 22.18 or later, and
// the engines of the workspace start at 22.12. `defineRule` types the nodes all the same.
import { definePlugin, defineRule } from '@oxlint/plugins';

const WAIT_CALL = /^(find(All)?By|waitFor)/;

const noWaitTimeout = defineRule({
  meta: {
    type: 'problem',
    messages: {
      ownTimeout:
        'The web tests have one wait limit, set in apps/web/src/test/time-limits.ts: no wait has its own.',
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const { callee } = node;
      const name =
        callee.type === 'Identifier'
          ? callee.name
          : callee.type === 'MemberExpression' &&
              (callee.property.type === 'Identifier' ||
                callee.property.type === 'PrivateIdentifier')
            ? callee.property.name
            : undefined;
      if (name === undefined || !WAIT_CALL.test(name)) return;
      node.arguments
        .flatMap((argument) => (argument.type === 'ObjectExpression' ? argument.properties : []))
        .filter(
          (property) =>
            property.type === 'Property' &&
            property.key.type === 'Identifier' &&
            property.key.name === 'timeout',
        )
        .forEach((property) => {
          context.report({ node: property, messageId: 'ownTimeout' });
        });
    },
  }),
});

// Oxlint loads a JS plugin from the default export of its module.
export default definePlugin({
  meta: { name: 'liasse' },
  rules: { 'no-wait-timeout': noWaitTimeout },
});
