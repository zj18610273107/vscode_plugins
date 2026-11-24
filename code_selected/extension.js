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
			'codeSelected.setPrefix',
			() => setPrefix()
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
	const commands = vscode.workspace.getConfiguration('codeSelected').get('commonCommands');
	const items = [];

	for (const entry of Array.isArray(commands) ? commands : []) {
		if (typeof entry?.label !== 'string' || typeof entry.command !== 'string')
			continue;

		const label = entry.label.trim();
		const command = entry.command.trim();
		if (label && command)
			items.push({ label, command });
	}

	if (!items.length) {
		vscode.window.showInformationMessage('没有可用的常用命令，请检查用户设置 codeSelected.commonCommands。');
		return;
	}

	const picked = await vscode.window.showQuickPick(items, { placeHolder: '选择要执行的命令' });
	if (!picked)
		return;

	try {
		await vscode.commands.executeCommand(picked.command);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		vscode.window.showErrorMessage(`无法执行命令 ${picked.command}：${message}`);
	}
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

	await updateSetting(config, key, picked.value);
}

async function setPrefix() {
	const cli = vscode.workspace.getConfiguration('codeSelected').get('cli', 'claude');
	const isCodex = cli === 'codex';
	const config = vscode.workspace.getConfiguration(isCodex ? 'codex' : 'easyClaude');
	const current = config.get('prefix', '');
	const prefix = await vscode.window.showInputBox({
		title: `设置 ${isCodex ? 'Codex' : 'Claude'} 发送前缀`,
		value: current,
		prompt: '按 Enter 保存，留空表示不加前缀',
	});

	if (prefix !== undefined && prefix !== current)
		await updateSetting(config, 'prefix', prefix);
}

function updateSetting(config, key, value) {
	// Write where the effective value lives, otherwise a workspace value hides the change.
	const target = config.inspect(key)?.workspaceValue !== undefined
		? vscode.ConfigurationTarget.Workspace
		: vscode.ConfigurationTarget.Global;

	return config.update(key, value, target);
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
