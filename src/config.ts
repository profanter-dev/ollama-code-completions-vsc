import * as vscode from 'vscode';

const SECTION = 'ollamaCodeCompletions';

export interface ConfigSnapshot {
    serverUrl: string;
    model: string;
    promptMode: 'auto' | 'template' | 'raw';
    fimTemplate: string;
    useAuthentication: boolean;
    enabled: boolean;
    debounceMs: number;
    maxPrefixChars: number;
    maxSuffixChars: number;
    maxPredict: number;
    timeoutSeconds: number;
    logToFile: boolean;
    logToOutputChannel: boolean;
    showStatusBarItem: boolean;
    midLineMode: 'smart' | 'never';
    multilineMode: 'auto' | 'always' | 'never';
    maxCompletionLines: number;
    disabledLanguages: Set<string>;
}

export interface ConfigChangeEvent {
    previous: ConfigSnapshot;
    current: ConfigSnapshot;
    modelChanged: boolean;
    enabledChanged: boolean;
    authChanged: boolean;
    showStatusBarItemChanged: boolean;
}

export class Config implements vscode.Disposable {
    private readonly _onDidChange = new vscode.EventEmitter<ConfigChangeEvent>();
    readonly onDidChange = this._onDidChange.event;

    private snapshot: ConfigSnapshot;
    private readonly disposables: vscode.Disposable[] = [];

    constructor() {
        this.snapshot = this.read();
        this.disposables.push(
            vscode.workspace.onDidChangeConfiguration((e) => {
                if (!e.affectsConfiguration(SECTION)) {
                    return;
                }
                const previous = this.snapshot;
                this.snapshot = this.read();
                this._onDidChange.fire({
                    previous,
                    current: this.snapshot,
                    modelChanged: previous.model !== this.snapshot.model,
                    enabledChanged: previous.enabled !== this.snapshot.enabled,
                    authChanged: previous.useAuthentication !== this.snapshot.useAuthentication,
                    showStatusBarItemChanged: previous.showStatusBarItem !== this.snapshot.showStatusBarItem,
                });
            })
        );
    }

    get current(): ConfigSnapshot {
        return this.snapshot;
    }

    get serverUrl(): string { return this.snapshot.serverUrl; }
    get model(): string { return this.snapshot.model; }
    get useAuthentication(): boolean { return this.snapshot.useAuthentication; }
    get promptMode(): 'auto' | 'template' | 'raw' { return this.snapshot.promptMode; }
    get fimTemplate(): string { return this.snapshot.fimTemplate; }
    get enabled(): boolean { return this.snapshot.enabled; }
    get debounceMs(): number { return this.snapshot.debounceMs; }
    get maxPrefixChars(): number { return this.snapshot.maxPrefixChars; }
    get maxSuffixChars(): number { return this.snapshot.maxSuffixChars; }
    get maxPredict(): number { return this.snapshot.maxPredict; }
    get timeoutSeconds(): number { return this.snapshot.timeoutSeconds; }
    get logToFile(): boolean { return this.snapshot.logToFile; }
    get logToOutputChannel(): boolean { return this.snapshot.logToOutputChannel; }
    get showStatusBarItem(): boolean { return this.snapshot.showStatusBarItem; }
    get midLineMode(): 'smart' | 'never' { return this.snapshot.midLineMode; }
    get multilineMode(): 'auto' | 'always' | 'never' { return this.snapshot.multilineMode; }
    get maxCompletionLines(): number { return this.snapshot.maxCompletionLines; }
    get disabledLanguages(): Set<string> { return this.snapshot.disabledLanguages; }

    async setModel(model: string): Promise<void> {
        const cfg = vscode.workspace.getConfiguration(SECTION);
        await cfg.update('model', model, vscode.ConfigurationTarget.Global);
    }

    async enableAuthentication(): Promise<void> {
        const cfg = vscode.workspace.getConfiguration(SECTION);
        await cfg.update('useAuthentication', true, vscode.ConfigurationTarget.Global);
    }

    private read(): ConfigSnapshot {
        const cfg = vscode.workspace.getConfiguration(SECTION);
        return {
            serverUrl: trimTrailingSlash(cfg.get<string>('serverUrl', 'http://localhost:11434')),
            model: cfg.get<string>('model', 'qwen2.5-coder:1.5b'),
            promptMode: normalizePromptMode(cfg.get<string>('promptMode', 'auto')),
            fimTemplate: cfg.get<string>('fimTemplate', '<|fim_prefix|>{prefix}<|fim_suffix|>{suffix}<|fim_middle|>'),
            useAuthentication: cfg.get<boolean>('useAuthentication', false),
            enabled: cfg.get<boolean>('enabled', true),
            debounceMs: cfg.get<number>('debounceMs', 300),
            maxPrefixChars: cfg.get<number>('maxPrefixChars', 4096),
            maxSuffixChars: cfg.get<number>('maxSuffixChars', 1024),
            maxPredict: cfg.get<number>('maxPredict', 128),
            timeoutSeconds: cfg.get<number>('timeoutSeconds', 30),
            logToFile: cfg.get<boolean>('logToFile', false),
            logToOutputChannel: cfg.get<boolean>('logToOutputChannel', false),
            showStatusBarItem: cfg.get<boolean>('showStatusBarItem', true),
            midLineMode: cfg.get<string>('midLineMode', 'smart') === 'never' ? 'never' : 'smart',
            multilineMode: normalizeMultilineMode(cfg.get<string>('multilineMode', 'auto')),
            maxCompletionLines: Math.max(1, cfg.get<number>('maxCompletionLines', 6)),
            disabledLanguages: normalizeDisabledLanguages(cfg.get<string[]>('disabledLanguages', [])),
        };
    }

    dispose(): void {
        this._onDidChange.dispose();
        this.disposables.forEach((d) => d.dispose());
    }
}

function trimTrailingSlash(url: string): string {
    return url.endsWith('/') ? url.slice(0, -1) : url;
}

function normalizeMultilineMode(value: string): 'auto' | 'always' | 'never' {
    switch (value) {
        case 'always':
        case 'never':
            return value;
        default:
            return 'auto';
    }
}

function normalizePromptMode(value: string): 'auto' | 'template' | 'raw' {
    switch (value) {
        case 'template':
        case 'raw':
            return value;
        default:
            return 'auto';
    }
}

function normalizeDisabledLanguages(disabledLanguages: string[]): Set<string> {
    return disabledLanguages.reduce((acc, lang) => {
        lang = lang.trim().toLowerCase();

        if (lang) {
            acc.add(lang);
        }

        return acc;
    }, new Set<string>());
}
