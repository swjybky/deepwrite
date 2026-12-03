import { inflateRawSync } from "node:zlib";
import type { AgentTeamProfile } from "@deepwrite/contracts";
import {
  ZIP_CENTRAL_DIRECTORY_SIGNATURE,
  ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE,
  ZIP_LOCAL_FILE_SIGNATURE,
  crc32,
  createZip
} from "@deepwrite/shared/node";
import {
  AGENT_TEAM_CONFIG_MAX_BYTES,
  createAgentTeamPackageJson,
  readAgentTeamPackageJson
} from "./agent-team-package-json";

const PACKAGE_ENTRY_NAME = "deepwrite-agent-team.json";
export const AGENT_TEAM_PACKAGE_MAX_BYTES = 5 * 1024 * 1024;

function readPackageEntry(archive: Buffer): Buffer {
  if (archive.length === 0 || archive.length > AGENT_TEAM_PACKAGE_MAX_BYTES) {
    throw new Error("智能体团队压缩包为空或超过 5 MB 上限。");
  }
  if (
    archive.length < 30 ||
    archive.readUInt32LE(0) !== ZIP_LOCAL_FILE_SIGNATURE
  ) {
    throw new Error("所选文件不是有效的智能体团队压缩包。");
  }
  const flags = archive.readUInt16LE(6);
  const method = archive.readUInt16LE(8);
  const checksum = archive.readUInt32LE(14);
  const compressedSize = archive.readUInt32LE(18);
  const uncompressedSize = archive.readUInt32LE(22);
  const nameLength = archive.readUInt16LE(26);
  const extraLength = archive.readUInt16LE(28);
  if ((flags & 0x0001) !== 0 || (flags & 0x0008) !== 0) {
    throw new Error("智能体团队压缩包使用了不支持的加密或流式格式。");
  }
  if (method !== 0 && method !== 8) {
    throw new Error("智能体团队压缩包使用了不支持的压缩格式。");
  }
  if (uncompressedSize > AGENT_TEAM_CONFIG_MAX_BYTES) {
    throw new Error("智能体团队配置超过 4 MB 上限。");
  }
  const nameStart = 30;
  const dataStart = nameStart + nameLength + extraLength;
  const dataEnd = dataStart + compressedSize;
  if (dataEnd > archive.length) {
    throw new Error("智能体团队压缩包内容不完整。");
  }
  const name = archive
    .subarray(nameStart, nameStart + nameLength)
    .toString("utf8");
  if (name !== PACKAGE_ENTRY_NAME) {
    throw new Error(`智能体团队压缩包缺少 ${PACKAGE_ENTRY_NAME}。`);
  }
  const compressed = archive.subarray(dataStart, dataEnd);
  let data: Buffer;
  try {
    data =
      method === 0
        ? Buffer.from(compressed)
        : inflateRawSync(compressed, {
            maxOutputLength: AGENT_TEAM_CONFIG_MAX_BYTES
          });
  } catch {
    throw new Error("智能体团队压缩包中的配置无法解压。");
  }
  if (data.length !== uncompressedSize || crc32(data) !== checksum) {
    throw new Error("智能体团队压缩包校验失败，文件可能已损坏。");
  }
  const nextSignature =
    dataEnd + 4 <= archive.length ? archive.readUInt32LE(dataEnd) : 0;
  if (
    nextSignature !== ZIP_CENTRAL_DIRECTORY_SIGNATURE &&
    nextSignature !== ZIP_END_OF_CENTRAL_DIRECTORY_SIGNATURE
  ) {
    throw new Error("智能体团队压缩包包含未识别的额外内容。");
  }
  return data;
}

export function createAgentTeamPackage(
  team: AgentTeamProfile,
  now = new Date()
): Buffer {
  return createZip(
    [{ name: PACKAGE_ENTRY_NAME, data: createAgentTeamPackageJson(team, now) }],
    now
  );
}

export function readAgentTeamPackage(archive: Buffer): AgentTeamProfile {
  return readAgentTeamPackageJson(readPackageEntry(archive));
}
