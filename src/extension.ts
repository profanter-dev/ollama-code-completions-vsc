import * as vscode from 'vscode';
import { Config } from './config';
import { Logger } from './logger';
import { AuthCredentials, Credentials } from './auth/credentials';
import { OllamaClient } from './ollama/client';
import { CompletionCache } from './completion/cache';
import { AiIgnore } from './completion/aiIgnore';
import { InlineProvider } from './completion/provider';
import { StatusBar } from './statusBar';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
    const config = new Config();
    const logger = Logger.init(config);
    const credentials = new Credentials(context.secrets);
    const client = new OllamaClient(config, credentials);
    const cache = new CompletionCache(100);
    const statusBar = new StatusBar(config);
    const aiIgnore = new AiIgnore();
    const provider = new InlineProvider(config, client, cache, aiIgnore, statusBar);

    logger.log('Attach', 'Ollama Code Completions activated');

    // Set status bar to correct initial state.
    await applyInitialState(config, credentials, statusBar);

    const selector: vscode.DocumentSelector = [
        { scheme: 'file' },
        { scheme: 'untitled' },
        { scheme: 'vscode-scm' }
    ];

    context.subscriptions.push(
        config,
        logger,
        aiIgnore,
        statusBar,
        vscode.languages.registerInlineCompletionItemProvider(selector, provider),
        config.onDidChange(async (e) => {
            if (e.modelChanged || e.previous.promptMode !== e.current.promptMode ||
                e.previous.fimTemplate !== e.current.fimTemplate ||
                e.previous.serverUrl !== e.current.serverUrl || e.authChanged) {
                cache.clear();
                logger.log('Cache', 'cleared (completion settings changed)');
            }
            if (e.modelChanged || e.previous.serverUrl !== e.current.serverUrl ||
                e.authChanged) {
                client.clearCapabilities();
            }
            if (e.enabledChanged || e.authChanged) {
                await applyInitialState(config, credentials, statusBar);
            }
            if (e.showStatusBarItemChanged) {
                statusBar.applyVisibility();
            }
        }),
        context.secrets.onDidChange(async () => {
            if (config.useAuthentication) {
                cache.clear();
                client.clearCapabilities();
            }
            await refreshAuthState(config, credentials, statusBar);
        }),
        vscode.commands.registerCommand('ollamaCodeCompletions.setCredentials', () =>
            cmdSetCredentials(credentials, config)
        ),
        vscode.commands.registerCommand('ollamaCodeCompletions.clearCredentials', () =>
            cmdClearCredentials(credentials)
        ),
        vscode.commands.registerCommand('ollamaCodeCompletions.pickModel', () =>
            cmdPickModel(client, config)
        ),
        vscode.commands.registerCommand('ollamaCodeCompletions.testConnection', () =>
            cmdTestConnection(client, config)
        ),
        vscode.commands.registerCommand('ollamaCodeCompletions.showLog', () => logger.show()),
        vscode.commands.registerCommand('ollamaCodeCompletions.statusBarClicked', () =>
            cmdStatusBarClicked(statusBar, config, credentials, client, logger)
        )
    );
}

export function deactivate(): void {
    // VS Code disposes context.subscriptions automatically.
}

async function applyInitialState(
    config: Config,
    credentials: Credentials,
    statusBar: StatusBar
): Promise<void> {
    if (!config.enabled) {
        statusBar.setDisabled();
        return;
    }
    await refreshAuthState(config, credentials, statusBar);
}

async function refreshAuthState(
    config: Config,
    credentials: Credentials,
    statusBar: StatusBar
): Promise<void> {
    if (!config.enabled) {
        return;
    }
    if (config.useAuthentication) {
        const creds = await credentials.get();
        if (!creds) {
            statusBar.setNoAuth();
            return;
        }
    }
    if (statusBar.currentState === 'disabled' || statusBar.currentState === 'no_auth') {
        statusBar.setIdle();
    }
}

async function cmdStatusBarClicked(
    statusBar: StatusBar,
    config: Config,
    credentials: Credentials,
    client: OllamaClient,
    logger: Logger
): Promise<void> {
    const state = statusBar.currentState;

    type ActionItem = vscode.QuickPickItem & { run(): Thenable<unknown> | void };

    const contextual: ActionItem[] = [];

    if (state === 'disabled') {
        contextual.push({
            label: '$(check) Enable Extension',
            run: async () => {
                const cfg = vscode.workspace.getConfiguration('ollamaCodeCompletions');
                await cfg.update('enabled', true, vscode.ConfigurationTarget.Global);
            },
        });
    }
    if (state === 'no_auth') {
        contextual.push({
            label: '$(key) Set Credentials',
            run: () => cmdSetCredentials(credentials, config),
        });
    }
    if (state === 'error') {
        contextual.push(
            {
                label: '$(error) Show Error Details',
                run: () => logger.show(),
            },
            {
                label: '$(plug) Test Connection',
                run: () => cmdTestConnection(client, config),
            }
        );
    }

    const always: ActionItem[] = [
        { label: '$(server) Pick Model', run: () => cmdPickModel(client, config) },
        // Skip Test Connection in always list when already shown in the error section.
        ...(state !== 'error'
            ? [{ label: '$(plug) Test Connection', run: () => cmdTestConnection(client, config) } satisfies ActionItem]
            : []),
        { label: '$(output) Show Log', run: () => logger.show() },
        {
            label: '$(gear) Open Settings',
            run: () =>
                vscode.commands.executeCommand(
                    'workbench.action.openSettings',
                    'ollamaCodeCompletions'
                ),
        },
    ];

    const separator: ActionItem = {
        label: '',
        kind: vscode.QuickPickItemKind.Separator,
        run: () => {},
    };

    const items: ActionItem[] = [
        ...contextual,
        ...(contextual.length > 0 ? [separator] : []),
        ...always,
    ];

    const picked = await vscode.window.showQuickPick(items, {
        placeHolder: 'Ollama Code Completions',
    });
    if (picked) {
        await picked.run();
    }
}

async function cmdSetCredentials(credentials: Credentials, config: Config): Promise<void> {
    const method = await vscode.window.showQuickPick(
        [
            { label: 'Username & password', description: 'HTTP Basic auth', type: 'basic' as const },
            { label: 'API token', description: 'Authorization: Bearer', type: 'token' as const },
        ],
        { placeHolder: 'How does your Ollama server authenticate?', ignoreFocusOut: true }
    );
    if (!method) { return; }

    const creds = method.type === 'token' ? await promptToken() : await promptBasic();
    if (!creds) { return; }

    await credentials.set(creds);

    if (config.useAuthentication) {
        vscode.window.showInformationMessage('Ollama credentials saved.');
        return;
    }
    const choice = await vscode.window.showInformationMessage(
        'Ollama credentials saved, but authentication is turned off, so they will not be sent.',
        'Enable Authentication'
    );
    if (choice === 'Enable Authentication') {
        await config.enableAuthentication();
    }
}

async function promptBasic(): Promise<AuthCredentials | undefined> {
    const username = await vscode.window.showInputBox({
        prompt: 'Ollama username',
        ignoreFocusOut: true,
    });
    if (username === undefined) { return undefined; }

    const password = await vscode.window.showInputBox({
        prompt: 'Ollama password',
        password: true,
        ignoreFocusOut: true,
    });
    if (password === undefined) { return undefined; }

    return { type: 'basic', username, password };
}

async function promptToken(): Promise<AuthCredentials | undefined> {
    const token = await vscode.window.showInputBox({
        prompt: 'Ollama API token',
        password: true,
        ignoreFocusOut: true,
        // Anything else would be rejected as an HTTP header value.
        validateInput: (value) => /^[\x21-\x7e]+$/.test(value.trim())
            ? undefined
            : 'Enter only the token, without "Bearer" or spaces.',
    });
    if (token === undefined) { return undefined; }

    return { type: 'token', token: token.trim() };
}

async function cmdClearCredentials(credentials: Credentials): Promise<void> {
    const choice = await vscode.window.showWarningMessage(
        'Clear stored Ollama credentials?',
        { modal: true },
        'Clear'
    );
    if (choice !== 'Clear') { return; }
    await credentials.clear();
    vscode.window.showInformationMessage('Ollama credentials cleared.');
}

async function cmdPickModel(client: OllamaClient, config: Config): Promise<void> {
    let models: string[];
    try {
        models = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Loading Ollama models…' },
            () => client.listModels()
        );
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Could not reach Ollama: ${msg}`);
        return;
    }

    if (models.length === 0) {
        vscode.window.showWarningMessage('No models returned by the Ollama server.');
        return;
    }

    const picked = await vscode.window.showQuickPick(models, {
        placeHolder: `Current: ${config.model}`,
    });
    if (!picked) { return; }

    await config.setModel(picked);
    vscode.window.showInformationMessage(`Ollama model set to ${picked}.`);
}

async function cmdTestConnection(client: OllamaClient, config: Config): Promise<void> {
    const start = Date.now();
    let models: string[];
    try {
        models = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Testing Ollama connection…' },
            () => client.listModels()
        );
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`Connection failed: ${msg}`);
        return;
    }

    const elapsed = Date.now() - start;
    if (!models.includes(config.model)) {
        vscode.window.showWarningMessage(
            `Reached server in ${elapsed} ms, but model "${config.model}" is not installed. ` +
            `Available: ${models.join(', ') || '(none)'}`
        );
        return;
    }
    vscode.window.showInformationMessage(
        `Ollama OK in ${elapsed} ms. Model "${config.model}" is available.`
    );
}
