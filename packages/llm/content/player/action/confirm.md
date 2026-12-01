仔细阅读 `task.prompt` 与已送达的正式信息，确认接收无误后返回 `{"kind":"confirm"}`。若需同步调整 `strategy` 或 `persona.mood` 可做极简更新，否则直接写 `"update":{}`，不得包含 `memory`。
