/**
 * RFC-0048: the admin Worker's settings for agents' upload links, from its vars (written by
 * `cloudhal deploy` from `cloudhal.json` `media`, or set by a self-host operator):
 * `CLOUDHAL_AGENT_UPLOADS=off` turns them off, `CLOUDHAL_AGENT_UPLOAD_BYTES` caps a file (1 byte to
 * 100 MB; default 25 MB). Anything else is ignored.
 */
export interface AgentUploadsEnv {
  CLOUDHAL_AGENT_UPLOADS?: string;
  CLOUDHAL_AGENT_UPLOAD_BYTES?: string;
}

const MAX_BYTES = 100 * 1024 * 1024;

/** The MCP media options they set (`MediaToolOptions.agentUploads`, `agentUploadBytes`). */
export function agentUploadMedia(env: AgentUploadsEnv): {
  agentUploads?: false;
  agentUploadBytes?: number;
} {
  const bytes = Number(env.CLOUDHAL_AGENT_UPLOAD_BYTES);
  return {
    ...(env.CLOUDHAL_AGENT_UPLOADS?.trim().toLowerCase() === "off"
      ? { agentUploads: false as const }
      : {}),
    ...(Number.isInteger(bytes) && bytes >= 1 && bytes <= MAX_BYTES
      ? { agentUploadBytes: bytes }
      : {}),
  };
}
