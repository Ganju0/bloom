const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const CTRL_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

/**
 * Redacts credentials, URLs, host filesystem paths (POSIX & Windows), ANSI codes,
 * and control characters from external error text before storing or exposing to clients.
 */
export function sanitizeErrorText(raw, maxLen = 260) {
  const s = String(raw ?? '')
    .replace(ANSI_RE, '')
    .replace(CTRL_RE, ' ')
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[url]')
    .replace(/(\b(?:Authorization:\s*Bearer\s+|Bearer\s+))[^\s"']+/gi, '$1[redacted]')
    .replace(
      /(--(?:api[-_]?key|access[-_]?token|hf[-_]?token|token|password|passwd|secret)(?:=|\s+))([^\s"']+)/gi,
      '$1[redacted]',
    )
    .replace(
      /(\b[A-Z0-9_]*(?:API_KEY|ACCESS_TOKEN|HF_TOKEN|PASSWORD|SECRET|TOKEN)=["']?)([^\s"']+)/gi,
      '$1[redacted]',
    )
    .replace(
      /(\b(?:api[_-]?key|access[_-]?token|hf[_-]?token|token|password|secret)\s*[:=]\s*["']?)([^\s"',;}\]]+)/gi,
      '$1[redacted]',
    )
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|hf_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|AIza[A-Za-z0-9_-]{10,})\b/g, '[redacted]')
    .replace(/(?<![A-Za-z0-9_.-])\/(?:home|Users|mnt|tmp|var|etc|opt|root|srv|proc|sys|private|Volumes|usr)\/[^\s"':;,)}\]]+/g, '[path]')
    .replace(/\b[A-Za-z]:\\[^\s"':;,)}\]]+/g, '[path]')
    .replace(/\s+/g, ' ')
    .trim();
  return s.slice(0, maxLen);
}
