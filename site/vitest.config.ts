import { defineProject } from 'vitest/config';
import { TEST_FILES } from '../vitest.shared.ts';

export default defineProject({
  test: {
    name: 'site',
    include: TEST_FILES,
  },
});
