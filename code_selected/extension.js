const vscode = require('vscode');
const path = require('path');
const { execFile } = require('child_process');
const claude = require('./claude');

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
			'easyClaude.sendFilePath',
			(uri, uris) => sendFilePaths(claude.sendFilePaths, uri, uris)
		),
		vscode.commands.registerCommand(
			'codeSelected.copyCommitId',
			(uri) => copyCommitId(uri)
		),
		vscode.commands.registerCommand(
			'codeSelected.showMenu',
			() => showMenu()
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
		)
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

	return send(targets);
}

async function copyCommitId(uri) {
	// The context menu passes the clicked side; the palette passes nothing.
	const target = uri instanceof vscode.Uri
		? uri
		: vscode.window.activeTextEditor?.document.uri;
	const ref = target ? claude.revisionOf(target) : undefined;

	// The index ('') and merge stages (':1') are not commits.
	if (!ref || ref.startsWith(':')) {
		vscode.window.showWarningMessage(
			'当前不是某个提交里的版本，没有提交号。');
		return;
	}

	const id = await commitId(ref, path.dirname(target.fsPath));

	await vscode.env.clipboard.writeText(id);
	vscode.window.setStatusBarMessage(`已复制提交号 ${id}`, 3000);
}

// Resolves refs such as `a284be9^` to a short commit id; falls back to ref.
function commitId(ref, cwd) {
	const args = ['rev-parse', '--short', `${ref}^{commit}`];

	return new Promise((resolve) => {
		execFile('git', args, { cwd }, (error, stdout) =>
			resolve(error ? ref : stdout.trim()));
	});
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
	const config = vscode.workspace.getConfiguration('easyClaude');
	const current = config.get('prefix', '');
	const prefix = await vscode.window.showInputBox({
		title: '设置 Claude 发送前缀',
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

function deactivate() {}

module.exports = {
	activate,
	deactivate,
};
