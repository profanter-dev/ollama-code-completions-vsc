import * as assert from 'assert';
import type * as vscode from 'vscode';

import type { Credentials as CredentialsType } from '../auth/credentials';

// VS Code is not available in the Node unit-test runner.
const loader = require('module') as { _load: (id: string, ...args: unknown[]) => unknown };
const originalLoad = loader._load;
loader._load = function (id, ...args) {
    return id === 'vscode' ? {} : originalLoad.call(this, id, ...args);
};

let Credentials: typeof CredentialsType;
let authorizationHeader: typeof import('../auth/credentials').authorizationHeader;
try {
    ({ Credentials, authorizationHeader } = require('../auth/credentials'));
} finally {
    loader._load = originalLoad;
}

const USERNAME = 'ollamaCodeCompletions.username';
const PASSWORD = 'ollamaCodeCompletions.password';

describe('Credentials', () => {
    let stored: Map<string, string>;
    let credentials: CredentialsType;

    beforeEach(() => {
        stored = new Map();
        credentials = new Credentials({
            get: async (key: string) => stored.get(key),
            store: async (key: string, value: string) => { stored.set(key, value); },
            delete: async (key: string) => { stored.delete(key); },
        } as unknown as vscode.SecretStorage);
    });

    it('reads logins saved before token support', async () => {
        stored.set(USERNAME, 'bob');
        stored.set(PASSWORD, 'password');
        assert.deepStrictEqual(await credentials.get(), { type: 'basic', username: 'bob', password: 'password' });
    });

    it('replaces a login with a token and back', async () => {
        const basic = { type: 'basic', username: 'bob', password: 'password' } as const;
        const token = { type: 'token', token: 'abc123' } as const;

        await credentials.set(basic);
        await credentials.set(token);
        assert.deepStrictEqual(await credentials.get(), token);
        assert.strictEqual(stored.size, 1);

        await credentials.set(basic);
        assert.deepStrictEqual(await credentials.get(), basic);
        assert.strictEqual(stored.size, 2);
    });

    it('clears either kind', async () => {
        await credentials.set({ type: 'token', token: 'abc123' });
        await credentials.clear();
        assert.strictEqual(await credentials.get(), undefined);

        await credentials.set({ type: 'basic', username: 'bob', password: 'password' });
        await credentials.clear();
        assert.strictEqual(stored.size, 0);
    });

    it('builds the matching Authorization header', () => {
        assert.strictEqual(authorizationHeader({ type: 'token', token: 'abc123' }), 'Bearer abc123');
        assert.strictEqual(
            authorizationHeader({ type: 'basic', username: 'bob', password: 'password' }),
            'Basic Ym9iOnBhc3N3b3Jk'
        );
    });
});
