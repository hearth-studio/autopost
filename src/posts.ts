import {
  ActionRowBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  type Client,
  type GuildBasedChannel,
  type Role,
} from "discord.js";
import { randomUUID } from "node:crypto";
import type { PostRow } from "./db.js";
import { repeatLabel } from "./time.js";

export const BRAND_COLOR = 0x5865f2;
/** Free tier: scheduled posts per server. */
export const MAX_POSTS = 5;
/** Discord's 2000-character message limit, minus room for a role ping line. */
export const MAX_CONTENT = 1950;
/** Consecutive failed sends before a post is paused automatically. */
export const MAX_FAILURES = 3;

/** Settings chosen in the slash command, held while the user writes the message in a modal. */
export interface Draft {
  postId: number | null; // null = new post
  guildId: string;
  channelId: string;
  anchorAt: number;
  runs: number;
  nextAt: number;
  repeat: string;
  timezone: string;
  pingRole: string | null;
  notes: string[]; // warnings to show after saving
}

const DRAFT_TTL_MS = 15 * 60_000;
const drafts = new Map<string, { draft: Draft; expires: number }>();

export function saveDraft(draft: Draft): string {
  const nowMs = Date.now();
  for (const [k, v] of drafts) if (v.expires < nowMs) drafts.delete(k);
  const key = randomUUID().slice(0, 18);
  drafts.set(key, { draft, expires: nowMs + DRAFT_TTL_MS });
  return key;
}

export function takeDraft(key: string): Draft | undefined {
  const entry = drafts.get(key);
  drafts.delete(key);
  return entry && entry.expires >= Date.now() ? entry.draft : undefined;
}

export function buildComposeModal(key: string, title: string, content = ""): ModalBuilder {
  const input = new TextInputBuilder()
    .setCustomId("content")
    .setLabel("Message")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(MAX_CONTENT)
    .setPlaceholder("What should be posted? Markdown, emoji and links all work.");
  if (content) input.setValue(content);
  return new ModalBuilder()
    .setCustomId(`compose:${key}`)
    .setTitle(title.slice(0, 45))
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
}

/** Returns what's stopping the bot from posting in this channel, or null if it can. */
export function postingProblem(channel: GuildBasedChannel): string | null {
  const me = channel.guild.members.me;
  const perms = me && channel.permissionsFor(me);
  if (!perms) return `I can't check my permissions in ${channel}.`;
  const missing: string[] = [];
  if (!perms.has(PermissionFlagsBits.ViewChannel)) missing.push("View Channel");
  if (!perms.has(PermissionFlagsBits.SendMessages)) missing.push("Send Messages");
  return missing.length ? `I need **${missing.join(", ")}** in ${channel}.` : null;
}

/** Returns a warning if pinging this role won't actually notify anyone, otherwise null. */
export function pingProblem(channel: GuildBasedChannel, role: Role): string | null {
  if (role.id === channel.guild.id) return "Use a regular role, not @everyone.";
  if (role.mentionable) return null;
  const me = channel.guild.members.me;
  if (me && channel.permissionsFor(me)?.has(PermissionFlagsBits.MentionEveryone)) return null;
  return `${role} isn't mentionable, so the ping won't notify anyone. Turn on **Allow anyone to @mention this role** in Server Settings → Roles, or give me **Mention @everyone, @here and All Roles**.`;
}

/** Sends a post's message. Throws with a readable reason if it can't. */
export async function sendPost(client: Client, post: PostRow): Promise<void> {
  const channel = await client.channels.fetch(post.channel_id).catch(() => null);
  if (!channel || channel.isDMBased()) throw new Error("The channel was deleted or I can't see it.");
  if (!channel.isSendable()) throw new Error("I can't post in that channel.");
  const problem = postingProblem(channel);
  if (problem) throw new Error(problem.replace(/\*\*/g, ""));
  const content = post.ping_role ? `<@&${post.ping_role}>\n${post.content}` : post.content;
  // Only the chosen role can ping. Mentions typed in the message body show up but don't notify.
  await channel.send({ content, allowedMentions: { parse: [], roles: post.ping_role ? [post.ping_role] : [] } });
}

export function preview(content: string, max = 60): string {
  const line = content.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** One line describing a post, for /post list and confirmations. */
export function describe(post: PostRow): string {
  const status = post.paused ? "⏸️ paused" : `next <t:${post.next_at}:f> (<t:${post.next_at}:R>)`;
  const ping = post.ping_role ? ` · pings <@&${post.ping_role}>` : "";
  return `**#${post.id}** in <#${post.channel_id}> · ${repeatLabel(post.repeat)} · ${status}${ping}`;
}
