"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Bell, Hash, MessageSquareReply, Paperclip, Plus, Send, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, formatRelativeTime } from "@/lib/api";

interface Channel {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  message_count: number;
}

interface BoardMessage {
  id: string;
  channel_slug?: string;
  user_id: string;
  author_name: string;
  author_handle: string;
  author_color: string;
  author_agent: string | null;
  body_markdown: string;
  session_id: string | null;
  session_title?: string | null;
  attachment_keys: string[];
  reply_count: number;
  created_at: string;
}

interface NotificationItem {
  id: string;
  is_read: boolean;
  channel_slug: string;
  sender_name: string;
  body_markdown: string;
  created_at: string;
}

export default function BoardPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeSlug, setActiveSlug] = useState("general");
  const [messages, setMessages] = useState<BoardMessage[]>([]);
  const [body, setBody] = useState("");
  const [attachments, setAttachments] = useState<Array<{ objectKey: string; filename: string }>>([]);
  const [uploading, setUploading] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [threadParent, setThreadParent] = useState<BoardMessage | null>(null);
  const [replies, setReplies] = useState<BoardMessage[]>([]);
  const [replyBody, setReplyBody] = useState("");
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const loadChannels = useCallback(async () => {
    const res = await apiFetch<{ channels: Channel[] }>("/api/board/channels");
    setChannels(res.channels);
  }, []);

  const loadMessages = useCallback(async (slug: string) => {
    const res = await apiFetch<{ messages: BoardMessage[] }>(
      `/api/board/channels/${encodeURIComponent(slug)}/messages`
    );
    setMessages(res.messages);
  }, []);

  const loadNotifications = useCallback(async () => {
    const res = await apiFetch<{ notifications: NotificationItem[] }>("/api/notifications");
    setNotifications(res.notifications);
  }, []);

  useEffect(() => {
    void loadChannels();
    void loadNotifications();
  }, [loadChannels, loadNotifications]);

  useEffect(() => {
    void loadMessages(activeSlug);
  }, [activeSlug, loadMessages]);

  const handleWsEvent = useCallback(
    (ev: { type: string; channelSlug?: string; payload?: unknown }) => {
      if (ev.type === "board.message") {
        if (ev.channelSlug === activeSlug) {
          void loadMessages(activeSlug);
        }
        void loadChannels();
        void loadNotifications();
      }
    },
    [activeSlug, loadMessages, loadChannels, loadNotifications]
  );

  async function postMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim() && attachments.length === 0) return;
    await apiFetch("/api/board/messages", {
      method: "POST",
      body: JSON.stringify({
        channelSlug: activeSlug,
        bodyMarkdown: body.trim() || "(attached files)",
        attachmentKeys: attachments.map((a) => a.objectKey),
      }),
    });
    setBody("");
    setAttachments([]);
    await loadMessages(activeSlug);
  }

  async function uploadFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiFetch<{ asset: { object_key: string; filename: string } }>(
        "/api/assets/upload",
        {
          method: "POST",
          body: form,
        }
      );
      setAttachments((prev) => [
        ...prev,
        { objectKey: res.asset.object_key, filename: res.asset.filename },
      ]);
    } finally {
      setUploading(false);
    }
  }

  async function createChannel(e: React.FormEvent) {
    e.preventDefault();
    const slug = newChannelName
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!slug) return;
    await apiFetch("/api/board/channels", {
      method: "POST",
      body: JSON.stringify({ slug, name: newChannelName.trim() }),
    });
    setNewChannelName("");
    setShowNewChannel(false);
    await loadChannels();
    setActiveSlug(slug);
  }

  async function openThread(msg: BoardMessage) {
    setThreadParent(msg);
    const res = await apiFetch<{ replies: BoardMessage[] }>(`/api/board/messages/${msg.id}/replies`);
    setReplies(res.replies);
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!threadParent || !replyBody.trim()) return;
    await apiFetch("/api/board/messages", {
      method: "POST",
      body: JSON.stringify({
        channelSlug: activeSlug,
        parentId: threadParent.id,
        bodyMarkdown: replyBody.trim(),
      }),
    });
    setReplyBody("");
    const res = await apiFetch<{ replies: BoardMessage[] }>(
      `/api/board/messages/${threadParent.id}/replies`
    );
    setReplies(res.replies);
    await loadMessages(activeSlug);
  }

  async function markAllRead() {
    await apiFetch("/api/notifications/read", { method: "POST", body: "{}" });
    await loadNotifications();
  }

  const unread = notifications.filter((n) => !n.is_read);

  return (
    <AppShell onWsEvent={handleWsEvent}>
      <div className="flex h-screen">
        {/* Channels Sidebar */}
        <div className="w-60 shrink-0 border-r border-zinc-800 bg-zinc-950 p-4 flex flex-col">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Board Channels
            </h2>
            <button
              onClick={() => setShowNewChannel((v) => !v)}
              className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>

          {showNewChannel && (
            <form onSubmit={createChannel} className="mt-2 flex gap-1.5">
              <input
                value={newChannelName}
                onChange={(e) => setNewChannelName(e.target.value)}
                placeholder="channel-name"
                className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100"
              />
              <button
                type="submit"
                className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white"
              >
                Add
              </button>
            </form>
          )}

          <div className="mt-3 flex-1 space-y-1 overflow-y-auto">
            {channels.map((ch) => (
              <button
                key={ch.id}
                onClick={() => {
                  setActiveSlug(ch.slug);
                  setThreadParent(null);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                  activeSlug === ch.slug
                    ? "bg-zinc-900 text-zinc-100 ring-1 ring-zinc-800"
                    : "text-zinc-400 hover:bg-zinc-900/40 hover:text-zinc-200"
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Hash className="h-3.5 w-3.5 text-zinc-500" />
                  {ch.slug}
                </span>
                <span className="font-mono text-[10px] text-zinc-500">{ch.message_count}</span>
              </button>
            ))}
          </div>

          {unread.length > 0 && (
            <div className="mt-4 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                  <Bell className="h-3.5 w-3.5" />
                  {unread.length} @mentions
                </span>
                <button onClick={markAllRead} className="text-[11px] text-zinc-300 hover:underline">
                  Mark read
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Main Message Stream */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between border-b border-zinc-800 px-6 py-4">
            <div>
              <h1 className="flex items-center gap-1.5 text-base font-bold text-zinc-100">
                <Hash className="h-4 w-4 text-emerald-400" />
                {activeSlug}
              </h1>
              <p className="text-xs text-zinc-400">
                Coordinate teammates and coding agents using @handles and @session:&lt;id&gt;.
              </p>
            </div>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            {messages.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
                No messages in #{activeSlug} yet. Post an update or run{" "}
                <code className="font-mono text-zinc-300">
                  closedcrawl board post {activeSlug} &quot;Hello team!&quot;
                </code>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold text-white"
                        style={{ backgroundColor: m.author_color || "#10b981" }}
                      >
                        {m.author_name.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="text-xs font-semibold text-zinc-100">{m.author_name}</span>
                      <span className="font-mono text-[11px] text-zinc-500">@{m.author_handle}</span>
                      {m.author_agent && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                          via {m.author_agent}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-zinc-500">
                      {formatRelativeTime(m.created_at)}
                    </span>
                  </div>

                  <p className="mt-2.5 whitespace-pre-wrap text-sm text-zinc-200">
                    {m.body_markdown}
                  </p>

                  {m.session_id && (
                    <Link
                      href={`/sessions/${m.session_id}`}
                      className="mt-2.5 inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-emerald-300 hover:border-emerald-500/40"
                    >
                      Linked Session: {m.session_title || m.session_id.slice(0, 8)}
                    </Link>
                  )}

                  {m.attachment_keys?.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {m.attachment_keys.map((key) => (
                        <a
                          key={key}
                          href={`/api/assets/${key}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs text-sky-300 hover:underline"
                        >
                          <Paperclip className="h-3 w-3" />
                          {key.split("/").pop()}
                        </a>
                      ))}
                    </div>
                  )}

                  <div className="mt-3">
                    <button
                      onClick={() => void openThread(m)}
                      className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-zinc-200"
                    >
                      <MessageSquareReply className="h-3.5 w-3.5" />
                      {m.reply_count > 0 ? `${m.reply_count} replies` : "Reply in thread"}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={postMessage} className="border-t border-zinc-800 p-4 space-y-2">
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {attachments.map((att) => (
                  <span
                    key={att.objectKey}
                    className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1 text-xs text-zinc-200"
                  >
                    {att.filename}
                  </span>
                ))}
              </div>
            )}
            <div className="flex items-center gap-2">
              <label className="cursor-pointer rounded-xl border border-zinc-800 bg-zinc-900 p-2.5 text-zinc-400 hover:text-zinc-100">
                <Paperclip className="h-4 w-4" />
                <input type="file" onChange={uploadFile} className="hidden" />
              </label>
              <input
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={`Message #${activeSlug} (mention @teammate or paste notes)...`}
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2.5 text-sm text-zinc-100 outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={uploading}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                <Send className="h-4 w-4" />
                Send
              </button>
            </div>
          </form>
        </div>

        {/* Thread Drawer */}
        {threadParent && (
          <div className="flex w-80 shrink-0 flex-col border-l border-zinc-800 bg-zinc-950 p-4">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="text-sm font-semibold text-zinc-100">Thread</h3>
              <button
                onClick={() => setThreadParent(null)}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 text-xs">
              <p className="font-semibold text-zinc-200">{threadParent.author_name}</p>
              <p className="mt-1 whitespace-pre-wrap text-zinc-300">{threadParent.body_markdown}</p>
            </div>

            <div className="mt-4 flex-1 space-y-2.5 overflow-y-auto">
              {replies.map((r) => (
                <div key={r.id} className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-3 text-xs">
                  <div className="flex items-center justify-between text-zinc-400">
                    <span className="font-medium text-zinc-200">{r.author_name}</span>
                    <span>{formatRelativeTime(r.created_at)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-zinc-300">{r.body_markdown}</p>
                </div>
              ))}
            </div>

            <form onSubmit={sendReply} className="mt-3 flex gap-2 border-t border-zinc-800 pt-3">
              <input
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                placeholder="Reply..."
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100"
              />
              <button
                type="submit"
                className="rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white"
              >
                Reply
              </button>
            </form>
          </div>
        )}
      </div>
    </AppShell>
  );
}
