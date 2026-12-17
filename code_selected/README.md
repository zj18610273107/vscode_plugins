# Code Selected (Claude)

将 VS Code 编辑器中选中的代码直接发送到已经打开的 Claude Code CLI 终端。

## 前置条件

- VS Code 1.85 或更高版本，扩展安装在 WSL / Linux 侧。
- 已在 VS Code 集成终端中启动 Claude CLI，并且它正在等待输入。

## 常用命令

在命令面板（`Ctrl+Shift+P`）输入 `cc`，执行 `CC: 常用命令`。默认按以下顺序显示：

1. 重新加载窗口。
2. 选择是否按 Enter 发送：在列表中选择粘贴后是否按 Enter，对应 `codeSelected.autoSubmit`。
3. 设置发送前缀：输入框预填当前前缀。按 `Enter` 保存，清空后保存表示不加前缀，按 `Esc` 取消。这个命令只保存设置，不会发送内容。

选择是否按 Enter 发送时，选项列表会标出“当前”值。更改设置时，工作区已有该项就更新工作区设置，否则写入用户设置。

也可以在设置里直接改前缀 `easyClaude.prefix`，仅在使用“带前缀”发送选中代码时生效。

要添加命令，在命令面板打开 `Preferences: Open User Settings (JSON)`，编辑 `codeSelected.commonCommands`。如果已经自定义了列表，要把 `codeSelected.setPrefix` 加进去。以下示例保留所有默认项，再加上“显示/隐藏面板”：

```json
{
  "codeSelected.commonCommands": [
    { "label": "重新加载窗口", "command": "workbench.action.reloadWindow" },
    { "label": "选择是否按 Enter 发送", "command": "codeSelected.selectAutoSubmit" },
    { "label": "设置发送前缀", "command": "codeSelected.setPrefix" },
    { "label": "显示/隐藏面板", "command": "workbench.action.togglePanel" }
  ]
}
```

这个数组会替换默认列表，按填写顺序显示。`label` 是显示名，`command` 是 VS Code 内置或扩展提供的命令 ID，不是 Shell 或 CLI 文本。可以在键盘快捷键界面（`Ctrl+K Ctrl+S`）找到目标命令，右键选择“复制命令 ID”。保存后重新打开菜单即可看到新列表，无需重载窗口。

## 使用方法

1. 在 VS Code 集成终端中启动 Claude CLI：

   ```bash
   claude
   ```

2. 回到编辑器，把光标放到目标行，或选择一段跨多行的代码。
3. 按 `Ctrl+Alt+L`，或右键选择以下任一命令：
   - `Claude: 发送选中代码到 CLI（带前缀）`
   - `Claude: 发送选中代码到 CLI（不带前缀）`
4. 扩展以 Claude 的 `@` 引用格式发送工作区相对路径和行号，Claude CLI 会自动附带对应行的代码：
   - 选区没有跨行时发送光标所在行，例如 `@src/foo.c#L141`；行内选中了文字时，再附上用反引号括起的选中部分，例如 ``@src/foo.c#L141 `ring_init` ``。
   - 选区跨多行时发送行号范围，例如 `@src/foo.c#L10-20`。选区结束在某行第 0 列时（例如用 `Shift+↓` 整行选中），不包含该行。
   - 在 git 历史版本里选择时（GitLens 或 VS Code 自带 Git 打开的某个提交、diff 的左侧等），改发 `提交:路径#L行号`，例如 `a284be9:src/foo.c#L10-20`，不带 `@`。`@` 会让 Claude CLI 附带工作区里的当前文件，与历史版本对不上；Claude 会用 `git show a284be9:src/foo.c` 读取该版本。暂存区的版本发送为 `:src/foo.c#L10`。
   - 引用末尾带一个空格，方便接着输入问题。
5. 默认不会自动回车提交；需要自动提交时，将 `codeSelected.autoSubmit` 设置为 `true`。

### 发送文件路径

在资源管理器中右键文件或文件夹，或在编辑器标签页上右键，选择 `Claude: 发送路径到 CLI`，扩展发送工作区相对路径，例如 `@src/foo.c `，不带行号和前缀。多选时依次发送全部路径，例如 `@src/foo.c @include `。从命令面板执行时发送当前编辑器的文件。在 git 历史版本的标签页上发送时，和选中代码一样改发 `提交:路径`，例如 `a284be9:src/foo.c `，不带 `@`。代码区的右键菜单只在 git 历史版本和 diff 里有这一项，普通文件请在标签页或资源管理器上右键。多文件 diff 里文件名那一栏加不了右键菜单，要在该文件的代码区右键发送，发送的是右键那一侧的版本。

### 复制提交号

看 git 历史版本时（例如多文件 diff 里某个提交的文件），在代码区右键选择 `Git: 复制当前版本的提交号`，把右键那一侧版本所在的提交号（短哈希）复制到剪贴板。diff 左侧是改动前的版本，复制的是父提交。该项只在 git 历史版本和 diff 的代码区右键菜单里出现；在 diff 里的工作区文件或暂存区版本上执行时只提示没有提交号。

### 终端选择

扩展通过 `/proc` 检查每个终端的进程树，找到正在运行 `claude` 进程的终端：

1. 当前活动终端里运行着 `claude` 时，优先发送到它。
2. 否则发送到第一个运行着 `claude` 的终端。
3. 都没有找到时，退回到名称中包含 `claude` 的终端。
4. 仍然找不到时提示错误，不会把代码发送到普通 Shell。

### 配置

- `easyClaude.prefix`：每次发送时添加到路径和行号前面的文字，默认为空。前缀非空时，扩展会在前缀后添加一个换行，再附加路径和行号。
- `codeSelected.autoSubmit`：粘贴后是否自动按回车提交，默认为 `false`。

### 注意事项

- 文本通过 bracketed paste 直接写入目标终端，不会覆盖系统剪贴板。
- Claude 在 tmux 等终端复用器里运行时，进程不在终端的进程树中，只能靠终端名称匹配。

## 打包安装

在 `vscode_plugins` 仓库根目录执行：

```bash
scripts/package-install-all.sh code_selected
```

扩展 ID 沿用 `codex-publisher.codex-code-selected`，改动 ID 会被 VS Code 当成另一个扩展，旧版本不会被替换。

从旧的 Easy Claude 扩展迁移时，先卸载它，避免右键菜单和快捷键重复：

```bash
code --uninstall-extension local.easy-claude
```
