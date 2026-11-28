export interface ExtractedMentions {
  handles: string[];
  sessionIds: string[];
}

export function extractMentions(markdown: string): ExtractedMentions {
  const handles = new Set<string>();
  const sessionIds = new Set<string>();

  const sessionPattern = /@session:([0-9a-f-]{8,36})/gi;
  for (const match of markdown.matchAll(sessionPattern)) {
    if (match[1]) sessionIds.add(match[1].toLowerCase());
  }

  const handlePattern = /(?:^|[\s(])@([a-zA-Z0-9._-]{2,40})/g;
  for (const match of markdown.matchAll(handlePattern)) {
    const handle = match[1]?.toLowerCase();
    if (handle && !handle.startsWith("session:")) {
      handles.add(handle);
    }
  }

  return {
    handles: [...handles],
    sessionIds: [...sessionIds],
  };
}
