import { defineConfig } from 'vitest/config';

// Dates in the tests are those of a church in this zone, whatever the machine's own zone is.
process.env.TZ = 'Europe/Berlin';

export default defineConfig({
    test: {
        include: ['src/**/*.test.ts'],
        environment: 'node',
    },
});
