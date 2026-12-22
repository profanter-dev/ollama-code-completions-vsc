import * as vscode from 'vscode';

const USERNAME_KEY = 'ollamaCodeCompletions.username';
const PASSWORD_KEY = 'ollamaCodeCompletions.password';
const TOKEN_KEY = 'ollamaCodeCompletions.token';

export type AuthCredentials =
    | { type: 'basic'; username: string; password: string }
    | { type: 'token'; token: string };

export function authorizationHeader(creds: AuthCredentials): string {
    if (creds.type === 'token') {
        return `Bearer ${creds.token}`;
    }
    const encoded = Buffer.from(`${creds.username}:${creds.password}`).toString('base64');
    return `Basic ${encoded}`;
}

export class Credentials {
    constructor(private readonly secrets: vscode.SecretStorage) {}

    async get(): Promise<AuthCredentials | undefined> {
        const token = await this.secrets.get(TOKEN_KEY);
        if (token !== undefined) {
            return { type: 'token', token };
        }
        const username = await this.secrets.get(USERNAME_KEY);
        const password = await this.secrets.get(PASSWORD_KEY);
        if (username === undefined || password === undefined) {
            return undefined;
        }
        return { type: 'basic', username, password };
    }

    /** Replaces whatever is stored, so only one kind of credentials exists at a time. */
    async set(creds: AuthCredentials): Promise<void> {
        if (creds.type === 'token') {
            await this.secrets.store(TOKEN_KEY, creds.token);
            await this.secrets.delete(USERNAME_KEY);
            await this.secrets.delete(PASSWORD_KEY);
            return;
        }
        await this.secrets.store(USERNAME_KEY, creds.username);
        await this.secrets.store(PASSWORD_KEY, creds.password);
        // A stored token takes precedence, so remove it only once the login is complete.
        await this.secrets.delete(TOKEN_KEY);
    }

    async clear(): Promise<void> {
        await this.secrets.delete(USERNAME_KEY);
        await this.secrets.delete(PASSWORD_KEY);
        await this.secrets.delete(TOKEN_KEY);
    }
}
