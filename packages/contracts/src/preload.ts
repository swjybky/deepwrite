// Zero-Zod runtime primitives shared between contracts and Electron Preload.
// Keeping this module free of `zod` lets Preload avoid bundling the full
// contract schema graph while keeping IPC channel names, envelope creation,
// and device-sync error sanitization on a single source of truth.

export const PROTOCOL_VERSION = 1 as const;

export interface PreloadEnvelopeContext {
  correlationId: string;
  sessionId?: string | undefined;
  runId?: string | undefined;
  resourceId?: string | undefined;
}

export interface PreloadEnvelope<TPayload, TType extends string = string> {
  protocolVersion: typeof PROTOCOL_VERSION;
  id: string;
  type: TType;
  timestamp: string;
  payload: TPayload;
  context: PreloadEnvelopeContext;
}

export interface PreloadEnvelopeOptions {
  id: string;
  timestamp?: string;
  correlationId?: string;
  context?: Omit<PreloadEnvelopeContext, "correlationId"> & {
    correlationId?: string;
  };
}

export function createEnvelope<TType extends string, TPayload>(
  type: TType,
  payload: TPayload,
  options: PreloadEnvelopeOptions
): PreloadEnvelope<TPayload, TType> {
  return {
    protocolVersion: PROTOCOL_VERSION,
    id: options.id,
    type,
    timestamp: options.timestamp ?? new Date().toISOString(),
    payload,
    context: {
      correlationId:
        options.context?.correlationId ?? options.correlationId ?? options.id,
      ...(options.context?.sessionId
        ? { sessionId: options.context.sessionId }
        : {}),
      ...(options.context?.runId ? { runId: options.context.runId } : {}),
      ...(options.context?.resourceId
        ? { resourceId: options.context.resourceId }
        : {})
    }
  };
}

export const IPC_COMMAND_CHANNEL = "deepwrite:command";
export const IPC_EVENT_CHANNEL = "deepwrite:event";
export const UPDATE_GET_STATE_CHANNEL = "deepwrite:update:get-state";
export const UPDATE_CHECK_CHANNEL = "deepwrite:update:check";
export const UPDATE_DOWNLOAD_CHANNEL = "deepwrite:update:download";
export const UPDATE_INSTALL_CHANNEL = "deepwrite:update:install";
export const UPDATE_STATE_EVENT_CHANNEL = "deepwrite:update:state";
export const APP_ALERT_GET_CHANNEL = "deepwrite:app-alert:get";
export const APP_ALERT_ACKNOWLEDGE_DESKTOP_CHANNEL =
  "deepwrite:app-alert:acknowledge-desktop";
export const MARKETPLACE_IPC_CHANNEL = "deepwrite:marketplace" as const;
export const AGENT_TEAM_MARKETPLACE_IPC_CHANNEL =
  "deepwrite:agent-team-marketplace" as const;
export const PLAZA_IPC_CHANNEL = "deepwrite:plaza" as const;
export const FEEDBACK_IPC_CHANNEL = "deepwrite:feedback" as const;
export const RANK_RADAR_IPC_CHANNEL = "deepwrite:rank-radar" as const;
export const DEVICE_SYNC_IPC_CHANNEL = "deepwrite:device-sync";
export const CLOUD_BACKUP_IPC_CHANNEL = "deepwrite:cloud-backup" as const;
export const WINDOW_FRAME_COMMAND_CHANNEL = "deepwrite:window-frame:command";
export const WINDOW_FRAME_EVENT_CHANNEL = "deepwrite:window-frame:event";
export const TEXT_CONTEXT_MENU_EVENT_CHANNEL =
  "deepwrite:text-context-menu:event";
export const TEXT_CONTEXT_MENU_COMMAND_CHANNEL =
  "deepwrite:text-context-menu:command";
export const VOICE_TTS_EVENT_CHANNEL = "deepwrite:voice-tts:event" as const;

/** A message this app wrote itself; anything else may carry server responses or addresses. */
export function knownSyncErrorMessage(error: unknown): string | null {
  const message = error instanceof Error ? error.message : "";
  const allowed = [
    "这个同步方式需要重新连接，请重新填写连接信息。",
    "该记录没有可恢复的作品内容。",
    "同步空间不存在，请重新选择。",
    "请先选择本机工作目录。",
    "网盘账号或应用密码不正确。",
    "没有访问该同步目录的权限。",
    "服务器不支持所需的 WebDAV 操作。",
    "文件超过网盘允许的大小。",
    "网盘请求过于频繁，请稍后重试。",
    "网盘空间不足，请清理后重试。",
    "连接网盘超时，请重试。",
    "无法连接网盘，请检查网络和服务器地址。",
    "无法解析网盘服务器地址，请检查地址和 DNS 设置。",
    "网盘安全证书验证失败，请检查服务器证书和系统时间。",
    "无法通过代理连接网盘，请检查系统代理设置。",
    "网盘连接被拒绝或中断，请检查网络后重试。",
    "网盘重定向地址不安全，请填写服务商提供的 HTTPS WebDAV 直连地址。",
    "网盘重定向次数过多，请检查服务器地址。",
    "网盘读写验证失败。",
    "网盘暂时拒绝了请求（503），可能是请求太多，请过半小时再同步。",
    "上传内容读回校验失败。",
    "同步提交读回校验失败。",
    "同步已取消。",
    "请填写有效的 HTTPS 地址、账号和同步目录。",
    "请先连接网盘。",
    "请先建立或加入同步空间。",
    "请填写应用密码。",
    "请在连接设置中重新填写应用密码。",
    "同步正在进行，请稍候。",
    "作品正在生成或保存，请完成后再同步。",
    "正文保存失败，请先保存后同步。",
    "正文已发生新修改，请重新同步。",
    "同步恢复计划已暂停并保留，请重新同步。",
    "作品文件数量超过同步上限，请减少单个作品的文件后重试。",
    "作品缺少索引引用的文件，请在来源设备更新应用并重新上传。",
    "长篇 manifest 与工作区索引的 book id 不一致。",
    "长篇 manifest 与工作区索引的更新时间不一致。",
    "请先连接并选择同步空间。",
    "修改连接请重新验证网盘。",
    "设备同步记录损坏，请从历史恢复。",
    "设备同步记录无法验证。",
    "服务器未返回有效的 WebDAV 目录。",
    "网盘目录不完整。",
    "网盘目录部分读取失败。",
    "网盘目录缺少文件路径。",
    "网盘返回了目录以外的路径。",
    "网盘目录路径无效。",
    "网盘目录编码无效。",
    "网盘分页重复，未使用不完整目录。",
    "网盘目录可能被截断，未使用不完整列表。",
    "网盘分页地址无效。",
    "网盘目录分页过多。",
    "同步文件超过安全读取限制。",
    "系统安全存储不可用。",
    "官方同步登录已失效，请重新登录官方小站。",
    "当前账号已达到免费官方同步设备上限（5 台），请先移除旧设备。",
    "云端 3 天临时中转空间已达上限（200 MB），请同时打开另一台设备直传同步，或精简同步范围。",
    "单个同步文件超过 20 MB 限制，无法写入云端中转。",
    "其他设备 3 天前的临时中转已自动清除。请同时打开两台设备直传同步，或在源设备重新点一次同步。",
    "对端设备正在写作或生成中，已切换为 3 天云端中转或请稍后重试。",
    "对端设备已离线，请同时打开两台设备直传同步，或改用 3 天云端中转。",
    "同步文件内容校验失败，已拒绝写入。",
    "同步批次文件不完整，未提交生效。",
    "同步状态已发生变化，请刷新后重试。",
    "请先登录官方小站账号后再开启官方同步。",
    "官方同步服务暂时不可用，请稍后重试。",
    "官方同步无需接入码，在另一台设备登录同一官方小站账号即可自动同步。"
  ];
  return allowed.includes(message) ||
    /^网盘请求失败（[1-5]\d{2}），请稍后重试。$/.test(message) ||
    /^远端设备（[^）\r\n]{1,160}）还有未合并的版本，请先在(?:来源设备|电脑端)完成同步后重试，或选择忽略其他设备继续初始化。$/.test(
      message
    ) ||
    /^远端作品不完整或不兼容（[^）\r\n]{1,120}），请先在(?:来源设备|来源电脑)更新并重新上传。$/.test(
      message
    ) ||
    /^远端作品不完整或不兼容（[^）\r\n]{1,120}）：[^：\r\n]{1,160}$/.test(
      message
    )
    ? message
    : null;
}
export function syncErrorMessage(error: unknown): string {
  return (
    knownSyncErrorMessage(error) ??
    "同步未完成，请检查连接、作品保存状态后重试。"
  );
}

export const DETACHED_COMMAND_CHANNEL = "deepwrite:detached:command";
export const DETACHED_EVENT_CHANNEL = "deepwrite:detached:event";
