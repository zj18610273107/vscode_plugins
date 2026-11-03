const vscode = require('vscode');
const claude = require('./claude');
const codex = require('./codex');

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
	context.subscriptions.push(
		vscode.commands.registerCommand(
			'easyClaude.sendSelectedCode',
			() => claude.sendSelectedCode(true)
		),
		vscode.commands.registerCommand(
			'easyClaude.sendSelectedCodeWithoutPrefix',
			() => claude.sendSelectedCode(false)
		),
		vscode.commands.registerCommand(
			'codex.sendSelectedCode',
			() => codex.sendSelectedCode(true)
		),
		vscode.commands.registerCommand(
			'codex.sendSelectedCodeWithoutPrefix',
			() => codex.sendSelectedCode(false)
		),
		vscode.commands.registerCommand(
			'easyClaude.sendFilePath',
			(uri, uris) => sendFilePaths(claude.sendFilePaths, uri, uris)
		),
		vscode.commands.registerCommand(
			'codex.sendFilePath',
			(uri, uris) => sendFilePaths(codex.sendFilePaths, uri, uris)
		),
		vscode.commands.registerCommand(
			'codeSelected.showMenu',
			() => showMenu()
		),
		vscode.commands.registerCommand(
			'codeSelected.selectCli',
			() => pickSetting('cli', '选择发送到哪个 CLI', [
				{ label: 'Claude', value: 'claude' },
				{ label: 'Codex', value: 'codex' },
			])
		),
		vscode.commands.registerCommand(
			'codeSelected.selectAutoSubmit',
			() => pickSetting('autoSubmit', '粘贴到 CLI 后是否按 Enter 发送', [
				{ label: '按 Enter 发送', value: true },
				{ label: '只粘贴，不按 Enter', value: false },
			])
		),
		vscode.commands.registerCommand(
			'codex.smartTerminalPaste',
			() => smartTerminalPaste()
		),
		vscode.window.registerUriHandler({
			handleUri: (uri) => codex.handleCodeBlockCopyUri(uri),
		})
	);
}

function sendFilePaths(send, uri, uris) {
	// Explorer passes the clicked item and the whole selection; the palette passes nothing.
	const editor = vscode.window.activeTextEditor;
	let targets = [];

	if (Array.isArray(uris) && uris.length)
		targets = uris;
	else if (uri instanceof vscode.Uri)
		targets = [uri];
	else if (editor)
		targets = [editor.document.uri];

	if (!targets.length) {
		vscode.window.showWarningMessage('请先在资源管理器中选择文件或文件夹。');
		return;
	}

	return send(targets.map((target) => vscode.workspace.asRelativePath(target, false)));
}

async function showMenu() {
	// The command palette sorts by recent use, so keep a fixed order here.
	const picked = await vscode.window.showQuickPick(
		[
			{ label: '重新加载窗口', command: 'workbench.action.reloadWindow' },
			{ label: '选择 CLI', command: 'codeSelected.selectCli' },
			{ label: '选择是否按 Enter 发送', command: 'codeSelected.selectAutoSubmit' },
		],
		{ placeHolder: '选择要执行的命令' }
	);

	if (picked)
		await vscode.commands.executeCommand(picked.command);
}

async function pickSetting(key, placeHolder, choices) {
	const config = vscode.workspace.getConfiguration('codeSelected');
	const current = config.get(key);
	const picked = await vscode.window.showQuickPick(
		choices.map((choice) => ({ ...choice, description: choice.value === current ? '当前' : '' })),
		{ placeHolder }
	);

	if (!picked || picked.value === current)
		return;

	// Write where the effective value lives, otherwise a workspace value hides the change.
	const target = config.inspect(key)?.workspaceValue !== undefined
		? vscode.ConfigurationTarget.Workspace
		: vscode.ConfigurationTarget.Global;

	await config.update(key, picked.value, target);
}

function smartTerminalPaste() {
	// User keybindings ignore the contributed when clause, so check the mode here too.
	if (vscode.workspace.getConfiguration('codeSelected').get('cli', 'claude') !== 'codex')
		return vscode.commands.executeCommand('workbench.action.terminal.paste');

	return codex.smartTerminalPaste();
}

function deactivate() {}

module.exports = {
	activate,
	deactivate,
};
