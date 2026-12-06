import type zh from "./zh-CN";

export default {
  title: "Remote MCP (experimental)",
  enabledLabel: "Allow remote MCP connections",
  capabilities:
    "Approved clients can read works, edit manuscripts, use paid models, and request an app restart. The relay can read the content it forwards.",
  serviceUrl: "Relay service address",
  urlExample: "https://relay.example.com",
  deviceId: "Device ID",
  credential: "One-time pairing code or device key",
  pair: "Pair and connect",
  trust:
    "Pair this computer with {origin}? This service forwards client requests and can read the works and tool results sent through it.",
  trustConfirm: "Trust this service and pair",
  invalidAddress: "Enter the full HTTPS service address.",
  invalidDevice:
    "Enter the lowercase UUIDv4 provided by the administrator for this device.",
  failed:
    "The action could not be completed. Check the connection status and try again.",
  pairFailed:
    "Pairing failed. Check the relay address, device ID, credentials, and the availability of secure key storage.",
  status: "Connection status",
  disabled: "Disabled",
  unpaired: "Waiting for pairing",
  disconnected: "Disconnected",
  connecting: "Connecting",
  online: "Online",
  backoff: "Waiting to reconnect",
  retryIn: "Retrying in {seconds} seconds",
  conflict: "Another computer is connected as this device",
  unauthorized: "Credentials are invalid. Pair again.",
  incompatible: "Protocol version incompatible",
  draining: "Closing connection",
  relay: "Relay service",
  device: "Device",
  key: "Device key",
  keyExpiry: "Key expires",
  expiring: "Device key expires soon",
  heartbeat: "Last heartbeat",
  disconnect: "Disconnect",
  reconnect: "Reconnect",
  forget: "Disable and clear pairing",
  forgetMessage:
    "This disconnects remote clients and removes the device key stored on this computer. Pair again to reconnect.",
  clientUrl: "MCP address for this device",
  clientConfig: "Client configuration",
  configHint:
    "In the client's environment, set DEEPWRITE_MCP_TOKEN to its administrator-issued token, then run this command.",
  copyUrl: "Copy MCP address",
  copyConfig: "Copy Codex configuration",
  copied: "Copied.",
  copyFailed: "Couldn't copy. Select the text to copy it manually.",
  allowed: "Approved remote clients",
  revoke: "Revoke local approval",
  activity: "Recent remote activity",
  transfer: "Transfer run",
  chooseClient: "Select a new owner",
  transferMessage:
    "Transfer control of run {run} from {owner} to {recipient}? The new owner can read the results and stop this run. The previous owner loses access.",
  permanentNotice:
    "This permanently removes the affected documents. They cannot be restored from the external agent trash.",
  sharedNotice:
    "This changes plot stages shared by all short works and scripts.",
  restoreNotice:
    "This replaces the current long-form structure and affected content with the selected recovery point.",
  paidNotice: "This starts a model call that may incur charges.",
  running: "Started remote runs",
  stop: "Stop run",
  pending: "Pending approval",
  accepted: "Accepted",
  committed: "Committed",
  returned: "Returned",
  unknown: "Outcome unknown",
  denied: "Denied",
  grantTitle: "Allow this remote client to access this computer?",
  forceNotice:
    "A forced restart can interrupt running tasks and discard unsaved changes.",
  openNotice:
    "This operation changes the page currently open on this computer.",
  operationTitle: "Allow this remote operation?",
  grantDescription:
    "This client can read local works and request manuscript edits, paid model calls, or an app restart.",
  operationDescription:
    "Check the requester, tool, and affected resources before allowing this operation.",
  subject: "Requester",
  grant: "Grant ID",
  tool: "Tool",
  target: "Target and impact",
  grantExpiry: "Client grant expires",
  deadline: "Request expires",
  reject: "Deny",
  allowGrant: "Approve client",
  allowOnce: "Allow this operation",
  unavailable: "Remote MCP status is unavailable.",
  retry: "Retry"
} satisfies typeof zh;
