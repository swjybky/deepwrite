import type { ModelConfig } from "../model-configuration";

type ModelSource = Pick<ModelConfig, "managedBy">;

/** In More Features, only chat may use the DeepWrite free catalog. */
export function isNonChatExtrasModelAllowed(model: ModelSource): boolean {
  return model.managedBy !== "deepwrite-free";
}

export function assertNonChatExtrasModelAllowed(model: ModelSource): void {
  if (!isNonChatExtrasModelAllowed(model))
    throw new Error(
      "在「更多功能」中，只有聊天可以使用 DeepWrite 免费模型。请选择其他模型。"
    );
}
