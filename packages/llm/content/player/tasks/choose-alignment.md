根据 `task.prompt` 描述的具体问题、现有证据链与本席获胜目标，从 `candidates` 给出的合法阵营值（`good` 或 `evil`）中做出准确选择，返回 `{"kind":"chooseAlignment","alignment":"good"}` 或 `{"kind":"chooseAlignment","alignment":"evil"}`。
