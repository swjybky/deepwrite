import { Type, type TUnsafe } from "typebox";

// Pi 1.7.0 returns a pi-schema `Schema`, which TypeBox's `Static` cannot infer.
export function StringEnum<T extends readonly string[]>(
  values: T,
  options?: { description?: string; default?: T[number] }
): TUnsafe<T[number]> {
  return Type.Unsafe<T[number]>({
    type: "string",
    enum: values,
    ...(options?.description && { description: options.description }),
    ...(options?.default && { default: options.default })
  });
}
