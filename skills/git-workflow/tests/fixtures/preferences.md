# Git Preferences

- 基线：使用 `main`，禁止任何删除基线分支的操作。
- Branch/Worktree：沿用当前分支。
- Sync：prepare 时刷新并同步，push 前再次刷新并 rebase；语义冲突时询问。
- Commit：工作单元完成且验证通过后自动 commit。
- Merge：任务完成且工作树干净时合入 `main`，不创建 PR。
- Push：finalize 时 push 当前分支；合入后再 push 基线，并核对实际远端 SHA。
- Cleanup：合入并 push `main` 后自动删除干净的任务分支和 worktree；否则全部保留；永不删除基线。
- 最后更新：2026-12-12。
