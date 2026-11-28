const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  // Private key blocks
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  // OpenAI / Anthropic / Stripe style keys
  {
    pattern: /\bsk-(?:ant|proj|live|test|svcacct)?-?[A-Za-z0-9_-]{18,}\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  // GitHub tokens
  {
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
    replacement: "[REDACTED_GITHUB_TOKEN]",
  },
  {
    pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replacement: "[REDACTED_GITHUB_PAT]",
  },
  // ClosedCrawl Personal Access Tokens
  {
    pattern: /\bcc_pat_[A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED_CLOSEDCRAWL_TOKEN]",
  },
  // AWS Access Key IDs
  {
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: "[REDACTED_AWS_KEY]",
  },
  // Slack tokens
  {
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replacement: "[REDACTED_SLACK_TOKEN]",
  },
  // Bearer headers
  {
    pattern: /\b(Bearer\s+)[A-Za-z0-9._-]{16,}\b/gi,
    replacement: "$1[REDACTED_BEARER_TOKEN]",
  },
  // Connection strings with embedded credentials
  {
    pattern: /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|https?):\/\/[^:\s/]+:)[^@\s]+@/gi,
    replacement: "$1[REDACTED_PASSWORD]@",
  },
  // Common ENV var secret assignments
  {
    pattern:
      /\b([A-Z0-9_]*(?:API_KEY|SECRET_KEY|SECRET|PASSWORD|PASSWD|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY|JWT_SECRET|DATABASE_URL)\s*[:=]\s*['"]?)([^\s'"\n]{8,})(['"]?)/g,
    replacement: "$1[REDACTED_SECRET]$3",
  },
];

export function redactSecrets(input: string): { text: string; redactedCount: number } {
  if (!input) return { text: input, redactedCount: 0 };
  let text = input;
  let redactedCount = 0;

  for (const { pattern, replacement } of SECRET_PATTERNS) {
    pattern.lastIndex = 0;
    text = text.replace(pattern, (...args) => {
      redactedCount += 1;
      // Handle capture-group replacements ($1, $3) cleanly
      return replacement
        .replace(/\$1/g, String(args[1] ?? ""))
        .replace(/\$3/g, String(args[3] ?? ""));
    });
  }

  return { text, redactedCount };
}

export function redactPayload<T>(value: T): T {
  if (typeof value === "string") {
    return redactSecrets(value).text as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactPayload(item)) as unknown as T;
  }
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (
        /^(password|secret|token|apiKey|api_key|accessKey|secretKey|authorization)$/i.test(key) &&
        typeof val === "string" &&
        val.length > 0
      ) {
        result[key] = "[REDACTED_FIELD]";
      } else {
        result[key] = redactPayload(val);
      }
    }
    return result as T;
  }
  return value;
}

function globToRegex(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, "/").trim();
  const escaped = normalized
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, "::DOUBLE_STAR::")
    .replace(/\*/g, "[^/]*")
    .replace(/::DOUBLE_STAR::/g, ".*");
  return new RegExp(`(^|/)${escaped}($|/)`, "i");
}

export function isPathExcluded(
  cwd: string | undefined,
  repoName: string | undefined,
  excludedPatterns: string[]
): boolean {
  if (!excludedPatterns.length) return false;
  const targets = [cwd, repoName]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map((v) => v.replace(/\\/g, "/"));

  for (const pattern of excludedPatterns) {
    const trimmed = pattern.trim();
    if (!trimmed) continue;
    const regex = globToRegex(trimmed);
    for (const target of targets) {
      if (regex.test(target) || target.toLowerCase().includes(trimmed.toLowerCase())) {
        return true;
      }
    }
  }
  return false;
}
