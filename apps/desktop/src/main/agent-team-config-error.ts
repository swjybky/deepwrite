export function invalidAgentTeamConfig(issue?: {
  path: PropertyKey[];
  message: string;
}): Error {
  return new Error(
    `智能体团队配置内容无效，已停止加载以避免覆盖原文件${
      issue ? `：${issue.path.join(".") || "root"} ${issue.message}` : "。"
    }`
  );
}

export class AgentTeamBindingConflictError extends Error {
  constructor() {
    super("书籍绑定的团队已被修改，请重新读取后再更新。");
    this.name = "AgentTeamBindingConflictError";
  }
}
